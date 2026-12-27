\set ON_ERROR_STOP on
\ir chronicles-postgres-setup.sql
\ir ../../supabase/migrations/20261122183216_caissa_tournaments_hfx_005.sql
\ir ../../supabase/migrations/20261122191500_caissa_tournaments_hfx_005_fk_index.sql
\ir ../../supabase/migrations/20261123023000_caissa_prime_time_deadline_s001.sql
\ir ../../supabase/migrations/20261123024955_caissa_saturdays_operator_audit_hardening.sql
\ir ../../supabase/migrations/20261123031500_caissa_prime_time_deadline_race_hardening.sql
\ir ../../supabase/migrations/20261123040628_caissa_prime_time_deadline_pgn_consistency.sql
\ir ../../supabase/migrations/20261123232049_caissa_community_creation_hfx_007.sql
\ir ../../supabase/migrations/20261130105920_caissa_chronicles_s003_production.sql
\ir ../../supabase/migrations/20261130224500_caissa_daily_open_offers.sql
\ir ../../supabase/migrations/20261130224600_caissa_live_matchmaking_during_correspondence.sql
\ir ../../supabase/migrations/20261130230000_caissa_daily_lobby_directory.sql

-- Minimal empty account catalog for the two unmodified Account Control functions
-- from 20261018181749. No deletion workflow is run in this loopback fixture.
create table public.caissa_account_control_operations(id uuid,kind text,status text);
create table public.caissa_account_states(user_id uuid primary key,state text);
create or replace function public.caissa_account_assert_writable(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text;
  v_erasure_operation text := pg_catalog.current_setting('caissa.account_control_erasure_operation',true);
begin
  if p_user_id is null then return; end if;
  if v_erasure_operation ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     and exists(select 1 from public.caissa_account_control_operations o
       where o.id=v_erasure_operation::uuid and o.kind='ACCOUNT_DELETION' and o.status='LOCKED') then
    return;
  end if;
  -- Fail fast instead of waiting from a row trigger that may already hold a
  -- tuple needed by the erasure transaction holding this advisory lock.
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text,0)) then
    raise exception 'CAISSA_ACCOUNT_WRITE_BLOCKED' using errcode='55000';
  end if;
  select s.state into v_state from public.caissa_account_states s where s.user_id=p_user_id;
  if v_state is null or v_state not in ('DELETION_PENDING','DELETED','REVIEW_REQUIRED') then return; end if;
  raise exception 'CAISSA_ACCOUNT_WRITE_BLOCKED' using errcode='55000';
end;
$$;

create or replace function public.caissa_account_write_barrier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_column text;
  v_user_id uuid;
  v_old_user_id uuid;
begin
  foreach v_column in array tg_argv loop
    v_old_user_id := null;
    if tg_op <> 'INSERT' then
      v_old_user_id := nullif(to_jsonb(old)->>v_column,'')::uuid;
      perform public.caissa_account_assert_writable(v_old_user_id);
    end if;
    if tg_op <> 'DELETE' then
      v_user_id := nullif(to_jsonb(new)->>v_column,'')::uuid;
      if v_user_id is distinct from v_old_user_id then
        perform public.caissa_account_assert_writable(v_user_id);
      end if;
    end if;
  end loop;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.caissa_account_assert_writable(uuid),public.caissa_account_write_barrier() from public,anon,authenticated;
create trigger caissa_account_write_barrier before insert or delete or update on public.caissa_online_game_events for each row execute function public.caissa_account_write_barrier('actor_user_id');
create trigger caissa_account_write_barrier before insert or delete or update on public.caissa_online_games for each row execute function public.caissa_account_write_barrier('black_user_id','white_user_id');
create trigger caissa_account_write_barrier before insert or delete or update on public.caissa_online_ratings for each row execute function public.caissa_account_write_barrier('user_id');
create trigger caissa_account_write_barrier before insert or delete or update on public.caissa_online_tournament_participants for each row execute function public.caissa_account_write_barrier('user_id');
create trigger caissa_account_write_barrier before insert or delete or update on public.caissa_online_tournaments for each row execute function public.caissa_account_write_barrier('owner_user_id');
