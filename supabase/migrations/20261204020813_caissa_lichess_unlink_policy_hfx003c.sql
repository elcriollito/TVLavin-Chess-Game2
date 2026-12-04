-- Additive only. Existing board grants and normal OAuth transactions retain
-- their prior schema contract when unlink is disabled.
alter table public.caissa_lichess_oauth_transactions
  add column unlink_session_hash text,
  add column unlink_request_hash text,
  add constraint caissa_lichess_unlink_oauth_binding check (
    (unlink_session_hash is null and unlink_request_hash is null)
    or (unlink_session_hash is not null and unlink_request_hash is not null
        and unlink_session_hash ~ '^[a-f0-9]{64}$' and unlink_request_hash ~ '^[a-f0-9]{64}$')
  );

alter table public.caissa_lichess_connections
  add column unlink_verifier jsonb,
  add column unlink_checks_at timestamptz,
  add constraint caissa_lichess_policy_checkpoint_scope check (
    (unlink_verifier is null and unlink_checks_at is null)
    or (status = 'unlinking' and unlink_verifier is not null and jsonb_typeof(unlink_verifier) = 'object')
  );

create function public.caissa_lichess_policy_begin(
  p_owner text, p_account text, p_version bigint, p_operation uuid,
  p_request_hash text, p_session_hash text, p_grant jsonb
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_row public.caissa_lichess_connections%rowtype;
  v_result jsonb;
begin
  select * into v_row from public.caissa_lichess_connections
    where clerk_user_id = p_owner for update;
  if not found or v_row.lichess_user_id is distinct from p_account or p_account is null
      or v_row.version is distinct from p_version then
    raise exception 'LICHESS_UNLINK_STATE_CONFLICT';
  end if;
  -- Never overwrite a held grant. It must be revoked or resumed first.
  if v_row.unlink_verifier is not null then
    raise exception 'LICHESS_UNLINK_IN_PROGRESS';
  end if;
  if jsonb_typeof(p_grant) is distinct from 'object'
      or not coalesce(p_grant ?& array['ciphertext', 'iv', 'tag'], false) then
    raise exception 'LICHESS_UNLINK_REQUEST_INVALID';
  end if;
  v_result := public.caissa_lichess_begin_unlink(
    p_owner, p_operation, p_request_hash, p_session_hash, p_version
  );
  if v_result->>'status' is distinct from 'READY' then
    raise exception 'LICHESS_UNLINK_STATE_CONFLICT';
  end if;
  update public.caissa_lichess_connections set unlink_verifier = p_grant
    where clerk_user_id = p_owner and unlink_operation_id = p_operation;
  return v_result;
end;
$$;

create function public.caissa_lichess_policy_finish(
  p_owner text, p_operation uuid, p_release boolean
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_row public.caissa_lichess_connections%rowtype;
begin
  select * into v_row from public.caissa_lichess_connections
    where clerk_user_id = p_owner for update;
  if not found or v_row.status <> 'unlinking' or v_row.unlink_operation_id is distinct from p_operation
      or v_row.unlink_verifier is null or p_release is null then
    raise exception 'LICHESS_UNLINK_STATE_CONFLICT';
  end if;
  if p_release and (v_row.unlink_checks_at is null
      or v_row.unlink_checks_at <= clock_timestamp() - interval '30 seconds') then
    raise exception 'LICHESS_UNLINK_CHECKS_EXPIRED';
  end if;
  update public.caissa_lichess_connections
    set unlink_verifier = null, unlink_checks_at = null
    where clerk_user_id = p_owner and unlink_operation_id = p_operation;
  if p_release then
    return public.caissa_lichess_complete_unlink(p_owner, p_operation);
  end if;
  if not public.caissa_lichess_cancel_unlink(p_owner, p_operation) then
    raise exception 'LICHESS_UNLINK_STATE_CONFLICT';
  end if;
  return jsonb_build_object('status', 'RETRY_AUTHORIZATION');
end;
$$;

revoke all on function public.caissa_lichess_policy_begin(text,text,bigint,uuid,text,text,jsonb) from public, anon, authenticated;
revoke all on function public.caissa_lichess_policy_finish(text,uuid,boolean) from public, anon, authenticated;
grant execute on function public.caissa_lichess_policy_begin(text,text,bigint,uuid,text,text,jsonb) to service_role;
grant execute on function public.caissa_lichess_policy_finish(text,uuid,boolean) to service_role;
