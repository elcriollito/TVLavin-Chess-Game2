\set ON_ERROR_STOP on

do $$
begin
  if current_database() <> 'caissa_chronicles_lab_cron'
     or inet_server_addr() is distinct from '127.0.0.1'::inet
     or inet_server_port() = 45437 then
    raise exception 'Use a separate loopback caissa_chronicles_lab_cron database';
  end if;
  if (select count(*) from cron.job where active and
      (jobname = 'caissa-tournament-scheduler-s001' or command like '%caissa_online_tournament_scheduler_tick%')) <> 1
     or not exists (select from cron.job where active and database = current_database()
        and jobname = 'caissa-tournament-scheduler-s001' and schedule = '* * * * *'
        and command = 'select public.caissa_online_tournament_scheduler_tick(pg_catalog.clock_timestamp());') then
    raise exception 'Expected exactly one canonical tournament job in this database';
  end if;
end $$;

select extversion from pg_extension where extname = 'pg_cron';
select jobid, jobname, schedule, database, command from cron.job where jobname = 'caissa-tournament-scheduler-s001';

create temp table deadline_fixture (
  kind text primary key, game_id uuid not null, deadline timestamptz not null
);

do $$
declare
  fixture text := 'cron-daily-' || gen_random_uuid();
  player text;
  fixture_tournament_id uuid;
  players uuid[];
begin
  for n in 1..4 loop
    player := fixture || '-' || n;
    insert into public.users(clerk_id, role) values (player, 'user');
    perform public.caissa_public_identity_get_or_create(player);
    perform public.caissa_online_heartbeat(player, 'Cron Player ' || n);
  end loop;
  perform public.caissa_online_daily_create(fixture || '-1', fixture, 'Daily cron test',
    'Synthetic deadline checks', clock_timestamp() + interval '2 minutes', 7, 4, 1, 4, false);
  select id into strict fixture_tournament_id from public.caissa_online_tournaments where creation_event_id = fixture;
  for n in 1..4 loop
    perform public.caissa_online_daily_join(fixture || '-' || n, fixture_tournament_id, fixture || '-join-' || n);
  end loop;
  select array_agg(p.user_id order by p.rating_at_join desc, p.joined_at, p.user_id) into players
  from public.caissa_online_tournament_participants p where p.tournament_id = fixture_tournament_id;
  perform caissa_online_private.daily_create_round(fixture_tournament_id, 1, players);
  insert into deadline_fixture
    select 'expires', id, clock_timestamp() + interval '18 seconds'
    from public.caissa_online_games g where g.tournament_id = fixture_tournament_id order by id limit 1;
  insert into deadline_fixture
    select 'in_time', id, clock_timestamp() + interval '15 minutes'
    from public.caissa_online_games g where g.tournament_id = fixture_tournament_id order by id offset 1 limit 1;
  update public.caissa_online_games g set move_deadline_at = f.deadline
    from deadline_fixture f where g.id = f.game_id;
end $$;

select * from deadline_fixture order by kind;

create temp view deadline_snapshot as
select f.kind, f.game_id, f.deadline, g.status, g.result, g.termination, g.completed_at,
  g.deadline_processed_at, g.move_deadline_at, g.version, l.scored_at, l.white_points, l.black_points,
  (select count(*) from public.caissa_online_game_events e
    where e.game_id = f.game_id and e.event_type = 'game.result') as results
from deadline_fixture f
join public.caissa_online_games g on g.id = f.game_id
join public.caissa_online_tournament_games l on l.game_id = g.id;

do $$
declare
  expired record;
  live record;
  first_run record;
  second_run record;
  poll_until timestamptz := clock_timestamp() + interval '100 seconds';
begin
  loop
    select * into strict expired from deadline_snapshot where kind = 'expires';
    select r.* into first_run from cron.job_run_details r join cron.job j using (jobid)
      where j.jobname = 'caissa-tournament-scheduler-s001' and r.status = 'succeeded'
        and expired.deadline_processed_at between r.start_time and r.end_time
      order by r.runid limit 1;
    exit when found;
    if clock_timestamp() > poll_until then raise exception 'No pg_cron run processed the deadline'; end if;
    perform pg_sleep(1);
  end loop;
  if expired.deadline_processed_at < expired.deadline
     or row(expired.status, expired.result, expired.termination, expired.white_points, expired.black_points, expired.results)
        is distinct from row('completed'::text, '0-1'::text, 'timeout'::text, 0::smallint, 2::smallint, 1::bigint)
     or expired.completed_at is distinct from expired.deadline_processed_at
     or expired.move_deadline_at is not null or expired.scored_at is null then
    raise exception 'Unexpected expiry or score: %', row_to_json(expired);
  end if;
  select * into strict live from deadline_snapshot where kind = 'in_time';
  if live.status <> 'active' or live.move_deadline_at is distinct from live.deadline
     or live.scored_at is not null or live.results <> 0 then
    raise exception 'The unexpired game changed: %', row_to_json(live);
  end if;
  raise notice 'First scheduler run % from % to %', first_run.runid, first_run.start_time, first_run.end_time;
  raise notice 'Expired game: %', row_to_json(expired);

  poll_until := clock_timestamp() + interval '80 seconds';
  loop
    select r.* into second_run from cron.job_run_details r
      where r.jobid = first_run.jobid and r.runid > first_run.runid and r.status = 'succeeded'
      order by r.runid limit 1;
    exit when found;
    if clock_timestamp() > poll_until then raise exception 'No subsequent successful scheduler run'; end if;
    perform pg_sleep(1);
  end loop;
  if (select to_jsonb(s) from deadline_snapshot s where kind = 'expires') is distinct from to_jsonb(expired)
     or (select to_jsonb(s) from deadline_snapshot s where kind = 'in_time') is distinct from to_jsonb(live) then
    raise exception 'A subsequent scheduler run changed the recorded result or the unexpired game';
  end if;
  raise notice 'Subsequent scheduler run % from % to %, both rows unchanged', second_run.runid, second_run.start_time, second_run.end_time;
end $$;
