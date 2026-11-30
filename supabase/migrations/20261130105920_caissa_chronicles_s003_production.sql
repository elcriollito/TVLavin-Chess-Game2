begin;

create role caissa_chronicles_s003_production
  nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;

create table caissa_online_private.chronicles_release_control (
  singleton boolean primary key default true check (singleton),
  enabled_from timestamptz not null
);
create table caissa_online_private.chronicles_pending (
  tournament_id uuid primary key,
  completed_at timestamptz not null,
  next_attempt_at timestamptz not null default clock_timestamp(),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text check (last_error in ('EVIDENCE_CONFLICT','EVIDENCE_PENDING','PUBLISH_UNAVAILABLE')),
  published_revision integer,
  foreign key (tournament_id, published_revision)
    references caissa_online_private.chronicles_revision (tournament_id, revision)
);
create index chronicles_pending_ready_idx on caissa_online_private.chronicles_pending (next_attempt_at, tournament_id)
  where published_revision is null;

alter table caissa_online_private.chronicles_release_control enable row level security;
alter table caissa_online_private.chronicles_pending enable row level security;
revoke all on caissa_online_private.chronicles_release_control, caissa_online_private.chronicles_pending
  from public, anon, authenticated, service_role;

grant usage on schema public, caissa_online_private to caissa_chronicles_s003_production;
grant select (id, clerk_id) on public.users to caissa_chronicles_s003_production;
grant select (id, version, status, name, source, rated, capacity, play_category, format, configuration,
  starts_at, ends_at, completed_at, cancelled_at, visibility, pool, base_ms, increment_ms, days_per_move,
  series_id, owner_user_id, finishing_policy, scoring_contract, registration_closes_at, group_size,
  qualifiers_per_group) on public.caissa_online_tournaments to caissa_chronicles_s003_production;
grant select (id, series_kind) on public.caissa_online_tournament_series to caissa_chronicles_s003_production;
grant select (tournament_id, user_id, state, rank, score, joined_at, games_played, wins, draws, losses)
  on public.caissa_online_tournament_participants to caissa_chronicles_s003_production;
grant select (tournament_id, event_type, event_id, id) on public.caissa_online_arena_events to caissa_chronicles_s003_production;
grant select (id, tournament_id, round_number, group_number, qualifier_count, state, completed_at)
  on public.caissa_online_daily_groups to caissa_chronicles_s003_production;
grant select (group_id, user_id, seed, rank, score, tie_break, games_played, wins, draws, losses, qualified)
  on public.caissa_online_daily_group_members to caissa_chronicles_s003_production;
grant select (game_id, tournament_id, daily_group_id, round, scored_at, white_points, black_points)
  on public.caissa_online_tournament_games to caissa_chronicles_s003_production;
grant select (id, white_user_id, black_user_id, status, result, termination, completed_at)
  on public.caissa_online_games to caissa_chronicles_s003_production;

create policy chronicles_s003_read on public.caissa_online_tournaments for select to caissa_chronicles_s003_production
  using (play_category = 'daily' or (format = 'arena' and configuration->>'betaSeason' = 'S001'));
create policy chronicles_s003_read on public.caissa_online_tournament_series for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_tournaments t where t.series_id = caissa_online_tournament_series.id));
create policy chronicles_s003_read on public.caissa_online_tournament_participants for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_tournaments t where t.id = tournament_id));
create policy chronicles_s003_read on public.users for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_tournament_participants p where p.user_id = users.id)
      or exists (select 1 from public.caissa_online_tournaments t where t.owner_user_id = users.id));
create policy chronicles_s003_read on public.caissa_online_arena_events for select to caissa_chronicles_s003_production
  using (event_type = 'tournament.completed'
    and exists (select 1 from public.caissa_online_tournaments t where t.id = tournament_id));
create policy chronicles_s003_read on public.caissa_online_daily_groups for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_tournaments t where t.id = tournament_id));
create policy chronicles_s003_read on public.caissa_online_daily_group_members for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_daily_groups g where g.id = group_id));
create policy chronicles_s003_read on public.caissa_online_tournament_games for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_tournaments t where t.id = tournament_id));
create policy chronicles_s003_read on public.caissa_online_games for select to caissa_chronicles_s003_production
  using (exists (select 1 from public.caissa_online_tournament_games g where g.game_id = caissa_online_games.id));

grant select (tournament_id, revision, snapshot), insert (
  tournament_id, revision, digest, completed_at, captured_at, snapshot, predecessor,
  correction_id, correction_actor, correction_reason, correction_evidence
) on caissa_online_private.chronicles_revision to caissa_chronicles_s003_production;
grant select (tournament_id, revision), insert (tournament_id, revision), update (revision)
  on caissa_online_private.chronicles_current to caissa_chronicles_s003_production;
grant select (tournament_id, next_attempt_at, attempts, published_revision),
  update (next_attempt_at, attempts, last_error, published_revision)
  on caissa_online_private.chronicles_pending to caissa_chronicles_s003_production;

create policy chronicles_s003_read on caissa_online_private.chronicles_pending
  for select to caissa_chronicles_s003_production using (true);
create policy chronicles_s003_ack on caissa_online_private.chronicles_pending
  for update to caissa_chronicles_s003_production using (published_revision is null)
  with check (published_revision is null or published_revision = 1);
create policy chronicles_s003_read on caissa_online_private.chronicles_revision
  for select to caissa_chronicles_s003_production using (true);
create policy chronicles_s003_insert_initial on caissa_online_private.chronicles_revision
  for insert to caissa_chronicles_s003_production with check (
    revision = 1 and exists (select 1 from caissa_online_private.chronicles_pending p
      where p.tournament_id = chronicles_revision.tournament_id and p.published_revision is null)
  );
create policy chronicles_s003_read on caissa_online_private.chronicles_current
  for select to caissa_chronicles_s003_production using (true);
create policy chronicles_s003_insert_initial on caissa_online_private.chronicles_current
  for insert to caissa_chronicles_s003_production with check (
    revision = 1 and exists (select 1 from caissa_online_private.chronicles_pending p
      where p.tournament_id = chronicles_current.tournament_id and p.published_revision is null)
  );
create policy chronicles_s003_update_initial on caissa_online_private.chronicles_current
  for update to caissa_chronicles_s003_production using (revision = 1) with check (revision = 1);

-- Only the canonical transition writes a work item. The migration leaves
-- activation unset and does not enqueue existing tournaments.
create function caissa_online_private.chronicles_enqueue_on_close()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.play_category = 'daily' or (new.format = 'arena' and new.configuration->>'betaSeason' = 'S001'))
     and exists (select 1 from caissa_online_private.chronicles_release_control c
        where new.created_at >= c.enabled_from and new.completed_at >= c.enabled_from) then
    insert into caissa_online_private.chronicles_pending(tournament_id, completed_at)
    values (new.id, new.completed_at)
    on conflict (tournament_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function caissa_online_private.chronicles_enqueue_on_close()
  from public, anon, authenticated, service_role, caissa_chronicles_s003_production;

create trigger caissa_chronicles_s003_after_close
after update of status on public.caissa_online_tournaments
for each row when (old.status is distinct from new.status and new.status = 'completed')
execute function caissa_online_private.chronicles_enqueue_on_close();

-- The operator may switch the existing cron job to this function after
-- installing pg_net and provisioning the production Vault secret.
create function caissa_online_private.chronicles_tick_and_dispatch()
returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  scheduler_token text;
begin
  perform public.caissa_online_tournament_scheduler_tick(pg_catalog.clock_timestamp());
  begin
    if exists (select 1 from caissa_online_private.chronicles_release_control)
       and exists (select 1 from caissa_online_private.chronicles_pending
          where published_revision is null and next_attempt_at <= pg_catalog.clock_timestamp()) then
      select decrypted_secret into strict scheduler_token from vault.decrypted_secrets
        where name = 'caissa_chronicles_s003_scheduler_token';
      if scheduler_token is null or scheduler_token !~ '^[a-zA-Z0-9_-]{43,128}$' then
        raise exception using errcode = '22023';
      end if;
      perform net.http_post(
        url => 'https://www.caissa-chess.org/api/cron/chronicles-s003',
        headers => pg_catalog.jsonb_build_object('Authorization','Bearer ' || scheduler_token,
          'Content-Type','application/json'),
        timeout_milliseconds => 25000
      );
    end if;
  exception when others then
    raise warning 'Chronicles dispatch unavailable (%)', sqlstate;
  end;
end;
$$;

revoke all on function caissa_online_private.chronicles_tick_and_dispatch()
  from public, anon, authenticated, service_role, caissa_chronicles_s003_production;

commit;
