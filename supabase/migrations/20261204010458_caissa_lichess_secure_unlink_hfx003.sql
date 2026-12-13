-- HFX-003: secure, recoverable Lichess account unlink.
-- The connection row becomes an owner tombstone after unlink so historical
-- CAISSA data remains isolated while the unique Lichess identifier is released.

alter table public.caissa_lichess_oauth_transactions
  add column connection_version bigint not null default 0 check (connection_version >= 0);

alter table public.caissa_lichess_connections
  alter column lichess_user_id drop not null,
  alter column lichess_username drop not null,
  alter column token_ciphertext drop not null,
  alter column token_iv drop not null,
  alter column token_tag drop not null;

alter table public.caissa_lichess_connections
  drop constraint caissa_lichess_connections_status_check,
  add constraint caissa_lichess_connections_status_check
    check (status in ('connected', 'revoked', 'error', 'unlinking', 'unlinked')),
  add column unlink_previous_status text
    check (unlink_previous_status in ('connected', 'revoked', 'error')),
  add column unlink_operation_id uuid,
  add column unlink_idempotency_hash text check (unlink_idempotency_hash ~ '^[a-f0-9]{64}$'),
  add column unlink_reverification_hash text check (unlink_reverification_hash ~ '^[a-f0-9]{64}$'),
  add column unlink_started_at timestamptz,
  add column unlinked_at timestamptz,
  add column board_mutation_until timestamptz,
  add column board_mutation_id uuid,
  add column unlink_attempts integer not null default 0 check (unlink_attempts >= 0),
  add column unlink_window_started_at timestamptz,
  add constraint caissa_lichess_connection_material_check check (
    (status = 'unlinked'
      and lichess_user_id is null and lichess_username is null
      and token_ciphertext is null and token_iv is null and token_tag is null
      and unlinked_at is not null)
    or
    (status <> 'unlinked'
      and lichess_user_id is not null and lichess_username is not null
      and token_ciphertext is not null and token_iv is not null and token_tag is not null)
  ),
  add constraint caissa_lichess_unlink_state_check check (
    (status = 'unlinking'
      and unlink_previous_status is not null
      and unlink_operation_id is not null
      and unlink_idempotency_hash is not null
      and unlink_reverification_hash is not null
      and unlink_started_at is not null)
    or
    (status <> 'unlinking'
      and unlink_previous_status is null
      and unlink_operation_id is null
      and unlink_idempotency_hash is null
      and unlink_reverification_hash is null
      and unlink_started_at is null)
  );

create table public.caissa_lichess_unlink_events (
  id bigint generated always as identity primary key,
  clerk_user_id text not null check (clerk_user_id ~ '^user_[A-Za-z0-9]{1,128}$'),
  lichess_user_id text not null check (lichess_user_id ~ '^[a-z0-9_-]{1,64}$'),
  operation_id uuid not null unique,
  unlinked_at timestamptz not null default clock_timestamp()
);

create index caissa_lichess_unlink_events_account_idx
  on public.caissa_lichess_unlink_events (lichess_user_id, unlinked_at desc);

alter table public.caissa_lichess_unlink_events enable row level security;
alter table public.caissa_lichess_unlink_events force row level security;
revoke all on table public.caissa_lichess_unlink_events from public, anon, authenticated;
grant select, insert on table public.caissa_lichess_unlink_events to service_role;
revoke all on sequence public.caissa_lichess_unlink_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.caissa_lichess_unlink_events_id_seq to service_role;

create or replace function public.caissa_lichess_begin_unlink(
  p_clerk_user_id text,
  p_operation_id uuid,
  p_idempotency_hash text,
  p_reverification_hash text,
  p_expected_version bigint
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.caissa_lichess_connections%rowtype;
  v_now timestamptz := clock_timestamp();
  v_attempts integer;
  v_window timestamptz;
begin
  if p_clerk_user_id is null or p_operation_id is null or p_expected_version is null
     or p_idempotency_hash is null or p_reverification_hash is null
     or p_clerk_user_id !~ '^user_[A-Za-z0-9]{1,128}$'
     or p_idempotency_hash !~ '^[a-f0-9]{64}$'
     or p_reverification_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'LICHESS_UNLINK_REQUEST_INVALID';
  end if;

  select * into v_row
  from public.caissa_lichess_connections
  where clerk_user_id = p_clerk_user_id
  for update;

  if not found or v_row.status = 'unlinked' then
    return jsonb_build_object('status', 'ALREADY_UNLINKED');
  end if;

  if v_row.status = 'unlinking' and v_row.unlink_started_at > v_now - interval '2 minutes' then
    raise exception 'LICHESS_UNLINK_IN_PROGRESS';
  end if;
  if v_row.version is distinct from p_expected_version then
    raise exception 'LICHESS_UNLINK_STATE_CONFLICT';
  end if;
  if v_row.board_mutation_until > v_now then
    raise exception 'LICHESS_BOARD_OPERATION_PENDING';
  end if;

  v_window := case
    when v_row.unlink_window_started_at is null
      or v_row.unlink_window_started_at <= v_now - interval '15 minutes' then v_now
    else v_row.unlink_window_started_at
  end;
  v_attempts := case when v_window = v_now then 1 else v_row.unlink_attempts + 1 end;
  if v_attempts > 5 then raise exception 'LICHESS_UNLINK_RATE_LIMITED'; end if;

  update public.caissa_lichess_connections
  set status = 'unlinking',
      unlink_previous_status = case when v_row.status = 'unlinking'
        then coalesce(v_row.unlink_previous_status, 'revoked') else v_row.status end,
      unlink_operation_id = p_operation_id,
      unlink_idempotency_hash = p_idempotency_hash,
      unlink_reverification_hash = p_reverification_hash,
      unlink_started_at = v_now,
      unlink_attempts = v_attempts,
      unlink_window_started_at = v_window,
      version = version + 1,
      updated_at = v_now
  where clerk_user_id = p_clerk_user_id
  returning * into v_row;

  update public.caissa_lichess_oauth_transactions
  set consumed_at = coalesce(consumed_at, v_now)
  where clerk_user_id = p_clerk_user_id and consumed_at is null;

  return jsonb_build_object(
    'status', 'READY', 'operation_id', v_row.unlink_operation_id,
    'lichess_user_id', v_row.lichess_user_id,
    'lichess_username', v_row.lichess_username,
    'token_ciphertext', v_row.token_ciphertext,
    'token_iv', v_row.token_iv, 'token_tag', v_row.token_tag
  );
end;
$$;

create or replace function public.caissa_lichess_cancel_unlink(
  p_clerk_user_id text,
  p_operation_id uuid
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.caissa_lichess_connections
  set status = coalesce(unlink_previous_status, 'revoked'),
      unlink_previous_status = null, unlink_operation_id = null,
      unlink_idempotency_hash = null, unlink_reverification_hash = null,
      unlink_started_at = null, updated_at = clock_timestamp()
  where clerk_user_id = p_clerk_user_id
    and status = 'unlinking' and unlink_operation_id = p_operation_id;
  return found;
end;
$$;

create or replace function public.caissa_lichess_complete_unlink(
  p_clerk_user_id text,
  p_operation_id uuid
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.caissa_lichess_connections%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_row
  from public.caissa_lichess_connections
  where clerk_user_id = p_clerk_user_id
  for update;

  if not found or v_row.status = 'unlinked' then
    return jsonb_build_object('status', 'ALREADY_UNLINKED');
  end if;
  if v_row.status <> 'unlinking' or v_row.unlink_operation_id is distinct from p_operation_id then
    raise exception 'LICHESS_UNLINK_STATE_CONFLICT';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('caissa-lichess:' || v_row.lichess_user_id, 0)
  );
  v_now := clock_timestamp();
  insert into public.caissa_lichess_unlink_events
    (clerk_user_id, lichess_user_id, operation_id, unlinked_at)
  values (p_clerk_user_id, v_row.lichess_user_id, p_operation_id, v_now)
  on conflict (operation_id) do nothing;

  update public.caissa_lichess_connections
  set lichess_user_id = null, lichess_username = null,
      token_ciphertext = null, token_iv = null, token_tag = null,
      token_scopes = '{}', token_expires_at = null, profile = '{}',
      status = 'unlinked', disconnected_at = coalesce(disconnected_at, v_now),
      unlinked_at = v_now, unlink_previous_status = null,
      unlink_operation_id = null, unlink_idempotency_hash = null,
      unlink_reverification_hash = null, unlink_started_at = null,
      version = version + 1, updated_at = v_now
  where clerk_user_id = p_clerk_user_id;

  return jsonb_build_object('status', 'UNLINKED', 'unlinked_at', v_now);
end;
$$;

create or replace function public.caissa_lichess_link_connection(
  p_clerk_user_id text,
  p_lichess_user_id text,
  p_lichess_username text,
  p_token_ciphertext text,
  p_token_iv text,
  p_token_tag text,
  p_token_scopes text[],
  p_token_expires_at timestamptz,
  p_profile jsonb,
  p_expected_version bigint,
  p_oauth_created_at timestamptz
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.caissa_lichess_connections%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if p_expected_version is null or p_oauth_created_at is null then
    raise exception 'LICHESS_STALE_OAUTH_CALLBACK';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('caissa-lichess-owner:' || p_clerk_user_id, 0)
  );
  select * into v_row from public.caissa_lichess_connections
  where clerk_user_id = p_clerk_user_id for update;

  if (found and v_row.version <> p_expected_version)
     or (not found and p_expected_version <> 0) then
    raise exception 'LICHESS_STALE_OAUTH_CALLBACK';
  end if;
  if found and v_row.status <> 'unlinked'
     and v_row.lichess_user_id <> p_lichess_user_id then
    raise exception 'LICHESS_DIFFERENT_ACCOUNT_RESERVED';
  end if;
  if v_row.status in ('connected', 'unlinking') then
    raise exception 'LICHESS_STALE_OAUTH_CALLBACK';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('caissa-lichess:' || p_lichess_user_id, 0)
  );
  if exists (
    select 1 from public.caissa_lichess_unlink_events
    where lichess_user_id = p_lichess_user_id and unlinked_at >= p_oauth_created_at
  ) then
    raise exception 'LICHESS_STALE_OAUTH_CALLBACK';
  end if;
  if exists (
    select 1 from public.caissa_lichess_connections
    where lichess_user_id = p_lichess_user_id and clerk_user_id <> p_clerk_user_id
  ) then
    raise exception 'LICHESS_ACCOUNT_ALREADY_LINKED';
  end if;

  insert into public.caissa_lichess_connections (
    clerk_user_id, lichess_user_id, lichess_username,
    token_ciphertext, token_iv, token_tag, token_scopes,
    token_expires_at, profile, status, connected_at, updated_at, version,
    disconnected_at, unlinked_at
  ) values (
    p_clerk_user_id, p_lichess_user_id, p_lichess_username,
    p_token_ciphertext, p_token_iv, p_token_tag, coalesce(p_token_scopes, '{}'),
    p_token_expires_at, coalesce(p_profile, '{}'), 'connected', v_now, v_now, 1,
    null, null
  )
  on conflict (clerk_user_id) do update set
    lichess_user_id = excluded.lichess_user_id,
    lichess_username = excluded.lichess_username,
    token_ciphertext = excluded.token_ciphertext,
    token_iv = excluded.token_iv, token_tag = excluded.token_tag,
    token_scopes = excluded.token_scopes,
    token_expires_at = excluded.token_expires_at,
    profile = excluded.profile, status = 'connected',
    connected_at = v_now, updated_at = v_now,
    disconnected_at = null, unlinked_at = null,
    unlink_previous_status = null, unlink_operation_id = null,
    unlink_idempotency_hash = null, unlink_reverification_hash = null,
    unlink_started_at = null,
    version = public.caissa_lichess_connections.version + 1;

  return jsonb_build_object('status', 'CONNECTED');
exception
  when unique_violation then raise exception 'LICHESS_ACCOUNT_ALREADY_LINKED';
end;
$$;

revoke all on function public.caissa_lichess_begin_unlink(text, uuid, text, text, bigint) from public, anon, authenticated;
revoke all on function public.caissa_lichess_cancel_unlink(text, uuid) from public, anon, authenticated;
revoke all on function public.caissa_lichess_complete_unlink(text, uuid) from public, anon, authenticated;
revoke all on function public.caissa_lichess_link_connection(text, text, text, text, text, text, text[], timestamptz, jsonb, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.caissa_lichess_begin_unlink(text, uuid, text, text, bigint) to service_role;
grant execute on function public.caissa_lichess_cancel_unlink(text, uuid) to service_role;
grant execute on function public.caissa_lichess_complete_unlink(text, uuid) to service_role;
grant execute on function public.caissa_lichess_link_connection(text, text, text, text, text, text, text[], timestamptz, jsonb, bigint, timestamptz) to service_role;

comment on table public.caissa_lichess_unlink_events is
  'Server-only unlink chronology used to reject OAuth grants created before an account release.';
