-- An asynchronous Daily game can remain open while its players play live.
-- Keep live pairing locks, timeouts and filters from the current RPCs.
begin;

create or replace function caissa_online_private.game_state(p_subject text)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.caissa_online_profiles p where p.clerk_id = p_subject),
    'ticket', (select to_jsonb(t) from public.caissa_online_matchmaking_tickets t
      where t.clerk_id = p_subject and t.state = 'queued' order by t.created_at desc limit 1),
    'game', (select to_jsonb(g) from public.caissa_online_games g
      where g.play_category = 'live' and g.status = 'active' and p_subject in (g.white_clerk_id, g.black_clerk_id)
      order by g.created_at desc limit 1),
    'recentGames', coalesce((select jsonb_agg(to_jsonb(recent_game) order by recent_game.created_at desc)
      from (select * from public.caissa_online_games g
        where p_subject in (g.white_clerk_id, g.black_clerk_id)
        order by g.created_at desc limit 12) recent_game), '[]'::jsonb),
    'players', coalesce((select jsonb_agg(jsonb_build_object(
        'clerkId', pr.clerk_id,
        'displayName', pr.display_name,
        'status', pr.status,
        'rating', coalesce(rt.rating, 1500),
        'pool', coalesce(rt.pool, 'rapid')
      ) order by pr.display_name)
      from public.caissa_online_presence pr
      left join lateral (select * from public.caissa_online_ratings r where r.user_id = pr.user_id order by r.games desc limit 1) rt on true
      where pr.clerk_id <> p_subject and pr.expires_at > clock_timestamp()), '[]'::jsonb),
    'challenges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'direction', case when challenger.clerk_id = p_subject then 'outgoing' else 'incoming' end,
        'otherClerkId', case when challenger.clerk_id = p_subject then challenged.clerk_id else challenger.clerk_id end,
        'otherDisplayName', case when challenger.clerk_id = p_subject then challenged.display_name else challenger.display_name end,
        'pool', c.pool, 'baseMs', c.base_ms, 'incrementMs', c.increment_ms,
        'rated', c.rated, 'state', c.state, 'expiresAt', c.expires_at
      ) order by c.created_at desc)
      from public.caissa_online_challenges c
      join public.caissa_online_profiles challenger on challenger.user_id = c.challenger_user_id
      join public.caissa_online_profiles challenged on challenged.user_id = c.challenged_user_id
      where p_subject in (challenger.clerk_id, challenged.clerk_id)
        and c.state = 'pending' and c.expires_at > clock_timestamp()), '[]'::jsonb)
  )
$$;

create or replace function public.caissa_online_join_queue(
  p_clerk_id text,
  p_display_name text,
  p_pool text,
  p_base_ms integer,
  p_increment_ms integer,
  p_rated boolean
) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_rating integer;
  v_ticket public.caissa_online_matchmaking_tickets%rowtype;
  v_opponent public.caissa_online_matchmaking_tickets%rowtype;
  v_game_id uuid;
  v_white_user uuid;
  v_black_user uuid;
  v_white_clerk text;
  v_black_clerk text;
  v_white_name text;
  v_black_name text;
begin
  if p_pool not in ('bullet', 'blitz', 'rapid', 'daily')
    or p_base_ms not between 10000 and 86400000
    or p_increment_ms not between 0 and 600000 then
    raise exception 'CAISSA_ONLINE_INVALID_QUEUE';
  end if;

  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
      'caissa-online-queue:' || p_pool || ':' || p_base_ms::text || ':'
        || p_increment_ms::text || ':' || p_rated::text,
      701002
    )) then
    raise exception 'CAISSA_ONLINE_QUEUE_BUSY' using errcode = '55P03';
  end if;

  select id into v_user_id from public.users where clerk_id = p_clerk_id;
  if v_user_id is null then raise exception 'CAISSA_ONLINE_IDENTITY_NOT_FOUND'; end if;
  if exists(select 1 from public.caissa_online_games where play_category = 'live' and status = 'active'
    and p_clerk_id in (white_clerk_id, black_clerk_id)) then
    return caissa_online_private.game_state(p_clerk_id);
  end if;
  insert into public.caissa_online_profiles(user_id, clerk_id, display_name)
    values (v_user_id, p_clerk_id, left(p_display_name, 40))
    on conflict (user_id) do update set display_name = excluded.display_name, updated_at = clock_timestamp();
  insert into public.caissa_online_ratings(user_id, pool) values (v_user_id, p_pool)
    on conflict (user_id, pool) do nothing;
  select rating into v_rating from public.caissa_online_ratings where user_id = v_user_id and pool = p_pool;
  update public.caissa_online_matchmaking_tickets set state = 'expired', updated_at = clock_timestamp()
    where state = 'queued' and expires_at <= clock_timestamp();
  select * into v_ticket from public.caissa_online_matchmaking_tickets
    where user_id = v_user_id and state = 'queued' for update;
  if found then
    if (v_ticket.pool, v_ticket.base_ms, v_ticket.increment_ms, v_ticket.rated)
      is distinct from (p_pool, p_base_ms, p_increment_ms, p_rated) then
      update public.caissa_online_matchmaking_tickets set state = 'cancelled', updated_at = clock_timestamp()
        where id = v_ticket.id;
      v_ticket := null;
    end if;
  end if;
  if v_ticket.id is null then
    insert into public.caissa_online_matchmaking_tickets(user_id, clerk_id, pool, base_ms, increment_ms, rated, rating)
      values (v_user_id, p_clerk_id, p_pool, p_base_ms, p_increment_ms, p_rated, v_rating)
      returning * into v_ticket;
  end if;
  select * into v_opponent from public.caissa_online_matchmaking_tickets candidate
    where candidate.state = 'queued' and candidate.user_id <> v_user_id
      and candidate.pool = p_pool and candidate.base_ms = p_base_ms
      and candidate.increment_ms = p_increment_ms and candidate.rated = p_rated
      and abs(candidate.rating - v_rating) <= greatest(
        least(600, 100 + floor(extract(epoch from (clock_timestamp() - candidate.created_at)) / 15) * 50),
        100
      )
    order by candidate.created_at, candidate.id
    limit 1 for update skip locked;
  if v_opponent.id is null then return caissa_online_private.game_state(p_clerk_id); end if;

  perform pg_advisory_xact_lock(hashtextextended(least(v_user_id::text, v_opponent.user_id::text), 701001));
  perform pg_advisory_xact_lock(hashtextextended(greatest(v_user_id::text, v_opponent.user_id::text), 701001));
  if exists(select 1 from public.caissa_online_games where play_category = 'live' and status = 'active'
    and (white_user_id = v_user_id or black_user_id = v_user_id)) then
    update public.caissa_online_matchmaking_tickets set state = 'cancelled', updated_at = clock_timestamp()
      where id = v_ticket.id;
    return caissa_online_private.game_state(p_clerk_id);
  end if;
  if exists(select 1 from public.caissa_online_games where play_category = 'live' and status = 'active'
    and (white_user_id = v_opponent.user_id or black_user_id = v_opponent.user_id)) then
    update public.caissa_online_matchmaking_tickets set state = 'cancelled', updated_at = clock_timestamp()
      where id = v_opponent.id;
    return caissa_online_private.game_state(p_clerk_id);
  end if;

  if random() < 0.5 then
    v_white_user := v_user_id; v_black_user := v_opponent.user_id;
    v_white_clerk := p_clerk_id; v_black_clerk := v_opponent.clerk_id;
  else
    v_white_user := v_opponent.user_id; v_black_user := v_user_id;
    v_white_clerk := v_opponent.clerk_id; v_black_clerk := p_clerk_id;
  end if;
  select display_name into v_white_name from public.caissa_online_profiles where user_id = v_white_user;
  select display_name into v_black_name from public.caissa_online_profiles where user_id = v_black_user;
  insert into public.caissa_online_games(
    pool, rated, base_ms, increment_ms, white_user_id, black_user_id,
    white_clerk_id, black_clerk_id, white_display_name, black_display_name,
    white_time_ms, black_time_ms, clock_started_at
  ) values (
    p_pool, p_rated, p_base_ms, p_increment_ms, v_white_user, v_black_user,
    v_white_clerk, v_black_clerk, v_white_name, v_black_name,
    p_base_ms, p_base_ms, clock_timestamp() + interval '5 seconds'
  ) returning id into v_game_id;
  update public.caissa_online_matchmaking_tickets set state = 'matched', matched_game_id = v_game_id,
    updated_at = clock_timestamp() where id in (v_ticket.id, v_opponent.id);
  update public.caissa_online_challenges set state = 'cancelled', updated_at = clock_timestamp()
    where state = 'pending'
      and (challenger_user_id in (v_white_user, v_black_user)
        or challenged_user_id in (v_white_user, v_black_user));
  update public.caissa_online_presence set active_game_id = v_game_id, status = 'playing',
    last_seen_at = clock_timestamp(), expires_at = clock_timestamp() + interval '45 seconds'
    where user_id in (v_white_user, v_black_user);
  insert into public.caissa_online_game_events(game_id, sequence, event_id, event_type, payload)
    values (v_game_id, 0, 'match:' || v_game_id::text, 'match.found',
      jsonb_build_object('pool', p_pool, 'rated', p_rated));
  return caissa_online_private.game_state(p_clerk_id);
end;
$$;

create or replace function public.caissa_online_create_challenge(
  p_clerk_id text,
  p_target_clerk_id text,
  p_pool text,
  p_base_ms integer,
  p_increment_ms integer,
  p_rated boolean
) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_challenger uuid;
  v_challenged uuid;
begin
  if p_clerk_id = p_target_clerk_id then raise exception 'CAISSA_ONLINE_INVALID_CHALLENGE'; end if;
  if p_pool not in ('bullet', 'blitz', 'rapid', 'daily')
    or p_base_ms not between 10000 and 86400000 or p_increment_ms not between 0 and 600000 then
    raise exception 'CAISSA_ONLINE_INVALID_CHALLENGE';
  end if;
  select id into v_challenger from public.users where clerk_id = p_clerk_id;
  select id into v_challenged from public.users where clerk_id = p_target_clerk_id;
  if v_challenger is null or v_challenged is null then raise exception 'CAISSA_ONLINE_IDENTITY_NOT_FOUND'; end if;
  if not exists(select 1 from public.caissa_online_profiles where user_id = v_challenged) then
    raise exception 'CAISSA_ONLINE_PLAYER_NOT_AVAILABLE';
  end if;
  update public.caissa_online_challenges set state = 'expired', updated_at = clock_timestamp()
    where state = 'pending' and expires_at <= clock_timestamp();
  if exists(select 1 from public.caissa_online_games where play_category = 'live' and status = 'active'
    and (p_clerk_id in (white_clerk_id, black_clerk_id) or p_target_clerk_id in (white_clerk_id, black_clerk_id))) then
    raise exception 'CAISSA_ONLINE_PLAYER_BUSY';
  end if;
  insert into public.caissa_online_challenges(
    challenger_user_id, challenged_user_id, pool, base_ms, increment_ms, rated
  ) values (v_challenger, v_challenged, p_pool, p_base_ms, p_increment_ms, p_rated)
  on conflict (challenger_user_id, challenged_user_id) where state = 'pending'
  do update set pool = excluded.pool, base_ms = excluded.base_ms, increment_ms = excluded.increment_ms,
    rated = excluded.rated, updated_at = clock_timestamp(), expires_at = clock_timestamp() + interval '2 minutes';
  return caissa_online_private.game_state(p_clerk_id);
end;
$$;

create or replace function public.caissa_online_respond_challenge(
  p_clerk_id text,
  p_challenge_id uuid,
  p_action text
) returns jsonb
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_challenge public.caissa_online_challenges%rowtype;
  v_actor uuid;
  v_white uuid;
  v_black uuid;
  v_white_clerk text;
  v_black_clerk text;
  v_white_name text;
  v_black_name text;
  v_game_id uuid;
begin
  select id into v_actor from public.users where clerk_id = p_clerk_id;
  if v_actor is null then raise exception 'CAISSA_ONLINE_IDENTITY_NOT_FOUND'; end if;
  select * into v_challenge from public.caissa_online_challenges where id = p_challenge_id for update;
  if v_challenge.id is null then raise exception 'CAISSA_ONLINE_CHALLENGE_NOT_FOUND'; end if;
  if v_challenge.state <> 'pending' or v_challenge.expires_at <= clock_timestamp() then
    update public.caissa_online_challenges set state = 'expired', updated_at = clock_timestamp()
      where id = p_challenge_id and state = 'pending';
    raise exception 'CAISSA_ONLINE_CHALLENGE_EXPIRED';
  end if;
  if v_actor is distinct from v_challenge.challenged_user_id then raise exception 'CAISSA_ONLINE_NOT_CHALLENGED_PLAYER'; end if;
  if p_action = 'decline' then
    update public.caissa_online_challenges set state = 'declined', updated_at = clock_timestamp() where id = p_challenge_id;
    return caissa_online_private.game_state(p_clerk_id);
  end if;
  if p_action <> 'accept' then raise exception 'CAISSA_ONLINE_INVALID_CHALLENGE_ACTION'; end if;
  perform 1 from public.caissa_online_matchmaking_tickets
    where user_id in (v_challenge.challenger_user_id, v_challenge.challenged_user_id) and state = 'queued'
    order by user_id for update;
  perform pg_advisory_xact_lock(hashtextextended(
    least(v_challenge.challenger_user_id::text, v_challenge.challenged_user_id::text), 701001
  ));
  perform pg_advisory_xact_lock(hashtextextended(
    greatest(v_challenge.challenger_user_id::text, v_challenge.challenged_user_id::text), 701001
  ));
  if exists(select 1 from public.caissa_online_games where play_category = 'live' and status = 'active'
    and (white_user_id in (v_challenge.challenger_user_id, v_challenge.challenged_user_id)
      or black_user_id in (v_challenge.challenger_user_id, v_challenge.challenged_user_id))) then
    raise exception 'CAISSA_ONLINE_PLAYER_BUSY';
  end if;
  if random() < 0.5 then v_white := v_challenge.challenger_user_id; v_black := v_challenge.challenged_user_id;
  else v_white := v_challenge.challenged_user_id; v_black := v_challenge.challenger_user_id; end if;
  select clerk_id, display_name into v_white_clerk, v_white_name from public.caissa_online_profiles where user_id = v_white;
  select clerk_id, display_name into v_black_clerk, v_black_name from public.caissa_online_profiles where user_id = v_black;
  insert into public.caissa_online_ratings(user_id, pool)
    values (v_white, v_challenge.pool), (v_black, v_challenge.pool) on conflict (user_id, pool) do nothing;
  insert into public.caissa_online_games(
    pool, rated, base_ms, increment_ms, white_user_id, black_user_id,
    white_clerk_id, black_clerk_id, white_display_name, black_display_name,
    white_time_ms, black_time_ms, clock_started_at
  ) values (
    v_challenge.pool, v_challenge.rated, v_challenge.base_ms, v_challenge.increment_ms, v_white, v_black,
    v_white_clerk, v_black_clerk, v_white_name, v_black_name,
    v_challenge.base_ms, v_challenge.base_ms, clock_timestamp() + interval '5 seconds'
  ) returning id into v_game_id;
  update public.caissa_online_challenges set state = 'accepted', game_id = v_game_id,
    updated_at = clock_timestamp() where id = p_challenge_id;
  update public.caissa_online_challenges set state = 'cancelled', updated_at = clock_timestamp()
    where id <> p_challenge_id and state = 'pending'
      and (challenger_user_id in (v_white, v_black) or challenged_user_id in (v_white, v_black));
  update public.caissa_online_matchmaking_tickets set state = 'cancelled', updated_at = clock_timestamp()
    where user_id in (v_white, v_black) and state = 'queued';
  update public.caissa_online_presence set active_game_id = v_game_id, status = 'playing',
    last_seen_at = clock_timestamp(), expires_at = clock_timestamp() + interval '45 seconds'
    where user_id in (v_white, v_black);
  insert into public.caissa_online_game_events(game_id, sequence, event_id, event_type, actor_user_id, payload)
    values (v_game_id, 0, 'challenge:' || p_challenge_id::text, 'match.found', v_actor,
      jsonb_build_object('challengeId', p_challenge_id));
  return caissa_online_private.game_state(p_clerk_id);
end;
$$;

create or replace function public.caissa_online_state(p_clerk_id text)
returns jsonb
language plpgsql
security invoker
set search_path=''
as $$
declare
  v_game public.caissa_online_games%rowtype;
  v_result text;
  v_tournament_id uuid;
  v_now timestamptz:=pg_catalog.statement_timestamp();
begin
  for v_tournament_id in
    select distinct tournament.id
    from public.caissa_online_games game
    join public.caissa_online_tournaments tournament on tournament.id=game.tournament_id
    where game.status='active' and p_clerk_id in(game.white_clerk_id,game.black_clerk_id)
      and tournament.play_category='live'
      and tournament.finishing_policy='abort_at_deadline'
      and tournament.ends_at<=v_now
    order by tournament.id
  loop perform caissa_online_private.arena_reconcile(v_tournament_id); end loop;

  select * into v_game from public.caissa_online_games
  where play_category='live' and status='active' and p_clerk_id in(white_clerk_id,black_clerk_id)
  order by created_at desc limit 1 for update;
  if v_game.id is not null and v_game.clock_started_at is not null
    and v_game.clock_started_at
      +(case when v_game.turn='white' then v_game.white_time_ms else v_game.black_time_ms end)
        *interval '1 millisecond'<=v_now then
    v_result:=caissa_online_private.timeout_result(
      v_game.turn,v_game.white_can_mate,v_game.black_can_mate);
    update public.caissa_online_games
    set status='completed',result=v_result,termination='timeout',
      white_time_ms=case when v_game.turn='white' then 0 else white_time_ms end,
      black_time_ms=case when v_game.turn='black' then 0 else black_time_ms end,
      clock_started_at=null,completed_at=v_now,version=version+1,updated_at=v_now,
      pgn=case when pgn='' then '[Event "CAISSA Online"]'||E'\n'
          ||'[Result "'||v_result||'"]'||E'\n\n'||v_result
        else pg_catalog.regexp_replace(pg_catalog.regexp_replace(
          pgn,'\[Result "\*"\]','[Result "'||v_result||'"]'),'\s\*\s*$',' '||v_result) end
    where id=v_game.id and status='active';
    insert into public.caissa_online_game_events(game_id,sequence,event_id,event_type,payload)
    values(v_game.id,v_game.ply+1,'timeout:'||v_game.id::text||':'||v_game.version::text,
      'game.result',pg_catalog.jsonb_build_object('result',v_result,'termination','timeout'))
    on conflict(game_id,event_id) do nothing;
    perform caissa_online_private.apply_rating(v_game.id);
    update public.caissa_online_presence set active_game_id=null,status='online'
      where active_game_id=v_game.id;
    if v_game.tournament_id is not null then
      perform caissa_online_private.arena_reconcile(v_game.tournament_id);
    end if;
  end if;
  return caissa_online_private.game_state(p_clerk_id);
end;
$$;

alter function public.caissa_online_join_queue(text,text,text,integer,integer,boolean) set lock_timeout='2s';
alter function public.caissa_online_respond_challenge(text,uuid,text) set lock_timeout='2s';
alter function public.caissa_online_state(text) set lock_timeout='2s';
commit;
