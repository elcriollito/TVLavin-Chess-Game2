\set ON_ERROR_STOP on

do $$
declare
  strict_id uuid := gen_random_uuid();
  scored_id uuid := gen_random_uuid();
  aborted_id uuid := gen_random_uuid();
  deadline timestamptz := date_trunc('milliseconds', clock_timestamp() - interval '1 minute')
    + interval '500 microseconds';
  users uuid[];
  subjects text[];
  before_retry jsonb;
begin
  if current_database() !~ '^caissa_chronicles_lab_[a-z0-9_]+$'
     or inet_server_addr() is distinct from '127.0.0.1'::inet then
    raise exception 'Expected a loopback Chronicles lab';
  end if;
  select array_agg(id order by clerk_id), array_agg(clerk_id order by clerk_id)
  into users, subjects from public.users where clerk_id ~ '^chronicles_test_[1-4]$';
  if cardinality(users) is distinct from 4 then raise exception 'Expected four synthetic players'; end if;

  insert into public.caissa_online_tournaments(
    id,name,source,format,status,pool,base_ms,increment_ms,rated,visibility,
    starts_at,ends_at,registration_opens_at,registration_closes_at,duration_minutes,
    late_join,capacity,min_players,configuration,created_by_clerk_id,play_category,
    finishing_policy,creation_event_id)
  values(strict_id,'Chronicles strict deadline lab','community','arena','active','blitz',180000,2000,
    false,'private',deadline-interval '60 minutes',deadline,deadline-interval '2 hours',deadline,
    60,true,64,4,'{"betaSeason":"S001","finishingPolicy":"abort_at_deadline"}',
    subjects[1],'live','abort_at_deadline','arena-create:chronicles-lab-strict');

  insert into public.caissa_online_tournament_participants(
    tournament_id,user_id,clerk_id,display_name,rating_at_join,state)
  select strict_id,users[i],subjects[i],'Chronicles Player '||i,1500,'playing'
  from generate_series(1,4) i;

  insert into public.caissa_online_games(
    id,status,pool,rated,base_ms,increment_ms,white_user_id,black_user_id,
    white_clerk_id,black_clerk_id,white_display_name,black_display_name,
    white_time_ms,black_time_ms,clock_started_at,result,termination,completed_at,tournament_id,pgn)
  values
    (scored_id,'completed','blitz',false,180000,2000,users[1],users[2],subjects[1],subjects[2],
      'Chronicles Player 1','Chronicles Player 2',180000,180000,null,'1-0','checkmate',
      deadline-interval '1 microsecond',strict_id,''),
    (aborted_id,'active','blitz',false,180000,2000,users[3],users[4],subjects[3],subjects[4],
      'Chronicles Player 3','Chronicles Player 4',180000,180000,deadline-interval '30 seconds',
      null,null,null,strict_id,'');

  insert into public.caissa_online_tournament_games(tournament_id,game_id,board_number)
  values(strict_id,scored_id,1),(strict_id,aborted_id,2);

  perform caissa_online_private.arena_reconcile(strict_id);

  if not exists(select from public.caissa_online_tournaments
      where id=strict_id and status='completed') then raise exception 'Strict event did not complete'; end if;
  if not exists(select from public.caissa_online_games g
      join public.caissa_online_tournament_games l on l.game_id=g.id and l.tournament_id=strict_id
      where g.id=aborted_id and g.completed_at=deadline and g.status='aborted'
        and g.termination='tournament_deadline' and g.result is null and g.rating_processed_at is null
        and l.scored_at is null and l.white_points is null and l.black_points is null) then
    raise exception 'Aborted game was not recorded as unscored';
  end if;
  if not exists(select from public.caissa_online_tournament_games
      where tournament_id=strict_id and game_id=scored_id and scored_at is not null and white_points=2 and black_points=0) then
    raise exception 'Pre-deadline result was lost';
  end if;
  if (select sum(games_played) from public.caissa_online_tournament_participants where tournament_id=strict_id) <> 2
     or (select count(*) from public.caissa_online_arena_events
         where tournament_id=strict_id and event_type='game.aborted') <> 1 then
    raise exception 'Incorrect standings or abort audit';
  end if;

  select jsonb_build_array(to_jsonb(t),to_jsonb(g)) into before_retry
    from public.caissa_online_tournaments t cross join public.caissa_online_games g
    where t.id=strict_id and g.id=aborted_id;
  if caissa_online_private.arena_apply_deadline(strict_id,clock_timestamp()) <> 0 then
    raise exception 'Deadline retry processed games';
  end if;
  perform caissa_online_private.arena_reconcile(strict_id);
  if before_retry is distinct from (select jsonb_build_array(to_jsonb(t),to_jsonb(g))
      from public.caissa_online_tournaments t cross join public.caissa_online_games g
      where t.id=strict_id and g.id=aborted_id)
      or (select count(*) from public.caissa_online_arena_events
          where tournament_id=strict_id and event_type='game.aborted') <> 1 then
    raise exception 'Deadline retry changed terminal evidence';
  end if;
  raise notice 'Strict Arena canonical deadline, points, abort and retry passed';
end $$;
