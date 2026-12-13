\set ON_ERROR_STOP on
begin;

insert into public.caissa_lichess_connections (
  clerk_user_id, lichess_user_id, lichess_username,
  token_ciphertext, token_iv, token_tag, token_scopes, profile
) values (
  'user_ownerA', 'alice', 'Alice', 'cipher-a', 'iv-a', 'tag-a', array['board:play'], '{}'::jsonb
);

insert into public.caissa_external_games (
  clerk_user_id, provider, external_game_id, status, source_url
) values (
  'user_ownerA', 'lichess', 'abcdEF12', 'completed', 'https://lichess.org/abcdEF12'
);

insert into public.caissa_lichess_oauth_transactions (
  state_hash, clerk_user_id, verifier_ciphertext, verifier_iv, verifier_tag,
  created_at, expires_at, connection_version
) values (
  repeat('a', 64), 'user_ownerA', 'oauth-cipher', 'oauth-iv', 'oauth-tag',
  clock_timestamp(), clock_timestamp() + interval '10 minutes', 1
);

do $$
declare
  v_result jsonb;
  v_old_oauth timestamptz;
begin
  select created_at into v_old_oauth
  from public.caissa_lichess_oauth_transactions where clerk_user_id = 'user_ownerA';

  v_result := public.caissa_lichess_begin_unlink(
    'user_ownerA', '50000000-0000-4000-8000-000000000005', repeat('1', 64), repeat('2', 64), 1
  );
  if v_result->>'status' <> 'READY' then raise exception 'begin unlink failed'; end if;
  if not exists (
    select 1 from public.caissa_lichess_connections
    where clerk_user_id = 'user_ownerA' and status = 'unlinking' and version = 2
  ) then raise exception 'unlink reservation/version failed'; end if;
  if exists (
    select 1 from public.caissa_lichess_oauth_transactions
    where clerk_user_id = 'user_ownerA' and consumed_at is null
  ) then raise exception 'pending OAuth transaction survived unlink reservation'; end if;

  v_result := public.caissa_lichess_complete_unlink(
    'user_ownerA', '50000000-0000-4000-8000-000000000005'
  );
  if v_result->>'status' <> 'UNLINKED' then raise exception 'complete unlink failed'; end if;
  if not exists (
    select 1 from public.caissa_lichess_connections
    where clerk_user_id = 'user_ownerA' and status = 'unlinked'
      and lichess_user_id is null and token_ciphertext is null and version = 3
  ) then raise exception 'released tombstone invalid'; end if;
  if not exists (
    select 1 from public.caissa_external_games
    where clerk_user_id = 'user_ownerA' and external_game_id = 'abcdEF12'
  ) then raise exception 'history was not preserved'; end if;

  begin
    perform public.caissa_lichess_link_connection(
      'user_ownerB', 'alice', 'Alice', 'cipher-stale', 'iv-stale', 'tag-stale',
      array['board:play'], null, '{}'::jsonb, 0, v_old_oauth
    );
    raise exception 'stale OAuth callback was accepted';
  exception when others then
    if sqlerrm not like '%LICHESS_STALE_OAUTH_CALLBACK%' then raise; end if;
  end;

  perform public.caissa_lichess_link_connection(
    'user_ownerB', 'alice', 'Alice', 'cipher-b', 'iv-b', 'tag-b',
    array['board:play'], null, '{}'::jsonb, 0, clock_timestamp() + interval '1 millisecond'
  );
  if not exists (
    select 1 from public.caissa_lichess_connections
    where clerk_user_id = 'user_ownerB' and lichess_user_id = 'alice' and status = 'connected'
  ) then raise exception 'new owner could not link after release'; end if;

  v_result := public.caissa_lichess_begin_unlink(
    'user_ownerB', '60000000-0000-4000-8000-000000000006', repeat('3', 64), repeat('4', 64), 1
  );
  begin
    perform public.caissa_lichess_begin_unlink(
      'user_ownerB', '60000000-0000-4000-8000-000000000006', repeat('3', 64), repeat('4', 64), 1
    );
    raise exception 'concurrent unlink was accepted';
  exception when others then
    if sqlerrm not like '%LICHESS_UNLINK_IN_PROGRESS%' then raise; end if;
  end;
  if not public.caissa_lichess_cancel_unlink(
    'user_ownerB', '60000000-0000-4000-8000-000000000006'
  ) then raise exception 'unlink cancellation failed'; end if;
  begin
    perform public.caissa_lichess_begin_unlink(
      'user_ownerB', '60000000-0000-4000-8000-000000000006', repeat('3', 64), repeat('4', 64), 1
    );
    raise exception 'stale confirmation was accepted';
  exception when others then
    if sqlerrm not like '%LICHESS_UNLINK_STATE_CONFLICT%' then raise; end if;
  end;
end;
$$;

do $$
begin
  if has_function_privilege('anon', 'public.caissa_lichess_begin_unlink(text,uuid,text,text,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.caissa_lichess_begin_unlink(text,uuid,text,text,bigint)', 'EXECUTE') then
    raise exception 'public role can execute unlink function';
  end if;
  if not has_function_privilege('service_role', 'public.caissa_lichess_begin_unlink(text,uuid,text,text,bigint)', 'EXECUTE') then
    raise exception 'service role cannot execute unlink function';
  end if;
end;
$$;
rollback;
