\set ON_ERROR_STOP on
begin;
\ir ../../supabase/migrations/20261201015626_caissa_lichess_connect_s001.sql
\ir ../../supabase/migrations/20261204010458_caissa_lichess_secure_unlink_hfx003.sql
\ir ../../supabase/migrations/20261204020813_caissa_lichess_unlink_policy_hfx003c.sql

set local role service_role;
do $$
declare
  attempt uuid := '50000000-0000-4000-8000-000000000005';
  grant_record jsonb := '{"ciphertext":"fixture","iv":"fixture","tag":"fixture"}';
begin
  insert into public.caissa_lichess_connections (
    clerk_user_id, lichess_user_id, lichess_username, token_ciphertext, token_iv, token_tag,
    status, token_scopes
  ) values ('user_policyFixture', 'alice', 'Alice', 'old', 'iv', 'tag', 'revoked', array['board:play']);
  begin
    perform public.caissa_lichess_policy_begin(
      'user_policyFixture', 'bob', 1, attempt, repeat('a',64), repeat('b',64), grant_record
    );
    raise exception 'Different account was accepted';
  exception when raise_exception then
    if sqlerrm <> 'LICHESS_UNLINK_STATE_CONFLICT' then raise; end if;
  end;
  perform public.caissa_lichess_policy_begin(
    'user_policyFixture', 'alice', 1, attempt, repeat('a',64), repeat('b',64), grant_record
  );
  begin
    perform public.caissa_lichess_policy_finish('user_policyFixture', attempt, true);
    raise exception 'Release without checkpoint succeeded';
  exception when raise_exception then
    if sqlerrm <> 'LICHESS_UNLINK_CHECKS_EXPIRED' then raise; end if;
  end;
  update public.caissa_lichess_connections set unlink_checks_at = clock_timestamp() - interval '31 seconds'
    where clerk_user_id = 'user_policyFixture';
  begin
    perform public.caissa_lichess_policy_finish('user_policyFixture', attempt, true);
    raise exception 'Stale checkpoint released association';
  exception when raise_exception then
    if sqlerrm <> 'LICHESS_UNLINK_CHECKS_EXPIRED' then raise; end if;
  end;
  update public.caissa_lichess_connections set unlink_checks_at = clock_timestamp()
    where clerk_user_id = 'user_policyFixture';
  perform public.caissa_lichess_policy_finish('user_policyFixture', attempt, true);
  if not exists (select from public.caissa_lichess_connections where clerk_user_id = 'user_policyFixture'
      and status = 'unlinked' and unlink_verifier is null and lichess_user_id is null) then
    raise exception 'Release failed to clear reserved ID and read-only grant';
  end if;
end;
$$;
reset role;

do $$
begin
  if has_function_privilege('authenticated', 'public.caissa_lichess_policy_finish(text,uuid,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.caissa_lichess_policy_begin(text,text,bigint,uuid,text,text,jsonb)', 'EXECUTE') then
    raise exception 'Client role can manage policy checkpoints';
  end if;
end;
$$;
rollback;
