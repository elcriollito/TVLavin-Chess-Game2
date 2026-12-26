\set ON_ERROR_STOP on

do $$
begin
  if current_database() !~ '^caissa_chronicles_lab_[a-z0-9_]+$'
     or inet_server_addr() is distinct from '127.0.0.1'::inet then
    raise exception 'Use an isolated caissa_chronicles_lab_* database';
  end if;
end $$;

\ir tournament-expansion-postgres-base.sql
\if :{?chronicles_expansion_sql}
\i :chronicles_expansion_sql
\else
\ir ../../supabase/migrations/20261121042618_caissa_tournaments_expansion_weekly_daily_s001.sql
\endif
\ir ../../supabase/migrations/20261121052600_caissa_tournaments_expansion_fk_indexes.sql
\ir ../../supabase/migrations/20261121054500_caissa_tournament_creation_ux_hfx_002.sql
\ir ../../supabase/migrations/20261121055000_caissa_daily_legacy_deadline_rpc_revoke.sql
\ir ../../supabase/migrations/20261121220000_caissa_recurring_tournaments_s002.sql
\ir ../../supabase/migrations/20261121232000_caissa_recurring_tournaments_s002_arena_engine_hfx.sql
\ir ../../supabase/migrations/20261122000532_caissa_tournaments_ux_scheduler_hfx_003.sql
\ir ../../supabase/migrations/20261122002401_caissa_recurring_unskip_audit_hfx_003.sql
\ir ../../supabase/migrations/20261126023746_caissa_tournament_chronicles_s003.sql

-- Rated completion under service_role reads the public identity mapping.
-- Mirror only the SELECT part of the bootstrap grant in this loopback lab.
grant select on table public.users to service_role;

insert into public.users(clerk_id,email,role)
select 'chronicles_test_'||n, 'chronicles'||n||'@example.test', 'user' from generate_series(1,8) n;
do $$
declare n integer;
begin
  for n in 1..8 loop
    perform public.caissa_public_identity_get_or_create('chronicles_test_'||n);
    perform public.caissa_online_heartbeat('chronicles_test_'||n, 'Chronicles Player '||n);
  end loop;
end $$;

select public.caissa_online_daily_create(
  'chronicles_test_1','daily-create:chronicles-lab','Chronicles Daily Lab',
  'Chronicles parity fixture',clock_timestamp()+interval '2 minutes',7,3,1,4,false
);
select public.caissa_online_arena_create(
  'chronicles_test_5','arena-create:chronicles-lab','Chronicles Arena Lab',
  clock_timestamp()+interval '2 minutes',60,'blitz',300000,0,16,true,false
);
do $$
declare daily_id uuid; arena_id uuid; n integer; game record; leg_result text;
begin
  select id into daily_id from public.caissa_online_tournaments where creation_event_id='daily-create:chronicles-lab';
  select id into arena_id from public.caissa_online_tournaments where creation_event_id='arena-create:chronicles-lab';
  for n in 1..4 loop
    perform public.caissa_online_daily_join('chronicles_test_'||n,daily_id,'chronicles-daily-join:'||n);
    perform public.caissa_online_arena_join('chronicles_test_'||(n+4),arena_id,'chronicles-arena-join:'||n);
  end loop;
  update public.caissa_online_tournaments
    set starts_at=clock_timestamp()-interval '2 seconds',registration_closes_at=clock_timestamp()-interval '1 second'
    where id=daily_id;
  perform caissa_online_private.daily_process(clock_timestamp(),100);
  for n in 1..2 loop
    for game in select game_id,leg from public.caissa_online_tournament_games
      where tournament_id=daily_id and round=n order by board_number,game_id
    loop
      leg_result := case when game.leg=1 then '1-0' else '1/2-1/2' end;
      update public.caissa_online_games set status='completed',result=leg_result,
        termination=case when game.leg=1 then 'checkmate' else 'agreement' end,
        completed_at=clock_timestamp() where id=game.game_id;
      perform caissa_online_private.daily_score_and_advance(game.game_id);
      perform caissa_online_private.daily_score_and_advance(game.game_id);
    end loop;
  end loop;
  if (select status from public.caissa_online_tournaments where id=daily_id)<>'completed' then
    raise exception 'Expected a completed two-round Daily';
  end if;

  update public.caissa_online_tournaments set starts_at=clock_timestamp()-interval '1 second',
    ends_at=clock_timestamp()+interval '60 minutes',registration_closes_at=clock_timestamp()+interval '60 minutes'
    where id=arena_id;
  perform public.caissa_online_arena_sync('chronicles_test_5',arena_id);
  update public.caissa_online_tournaments set ends_at=clock_timestamp()-interval '1 millisecond' where id=arena_id;
  for game in select id from public.caissa_online_games where tournament_id=arena_id and status='active' order by id
  loop
    update public.caissa_online_games set status='completed',result='1-0',termination='resignation',
      completed_at=clock_timestamp() where id=game.id;
  end loop;
  perform caissa_online_private.arena_reconcile(arena_id);
  if (select status from public.caissa_online_tournaments where id=arena_id)<>'completed' then
    raise exception 'Expected a completed Arena';
  end if;
end $$;
