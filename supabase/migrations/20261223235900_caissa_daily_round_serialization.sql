begin;
set local lock_timeout = '5s';

-- A scheduler transaction may adjudicate several rated Daily games before
-- committing. Use one lease before rating writes so another finisher cannot
-- hold a Daily rating row while waiting for that scheduler's tournament lease.
create function caissa_online_private.daily_lock_rated_completion()
returns trigger language plpgsql security invoker set search_path=''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('caissa-daily-rated-completion',701306));
  return new;
end;
$$;

revoke all on function caissa_online_private.daily_lock_rated_completion() from public,anon,authenticated;
grant execute on function caissa_online_private.daily_lock_rated_completion() to service_role;

create trigger caissa_daily_lock_rated_completion
before update of status on public.caissa_online_games
for each row when (old.status='active' and new.status='completed' and new.play_category='daily' and new.rated)
execute function caissa_online_private.daily_lock_rated_completion();

create or replace function caissa_online_private.daily_reconcile_round(
  p_tournament_id uuid,
  p_round smallint
) returns void language plpgsql security invoker set search_path=''
as $$
declare
  v_qualifiers uuid[];
  v_total integer;
begin
  -- All group completions for one tournament share this transaction-scoped
  -- lock. Re-entrant calls are safe and retries reconcile an already-scored
  -- final game instead of returning before round creation.
  perform pg_advisory_xact_lock(hashtextextended(p_tournament_id::text,701305));

  if not exists(
    select 1 from public.caissa_online_daily_groups
    where tournament_id=p_tournament_id and round_number=p_round
  ) or exists(
    select 1 from public.caissa_online_daily_groups
    where tournament_id=p_tournament_id and round_number=p_round and state<>'completed'
  ) then return; end if;

  select array_agg(m.user_id order by g.group_number,m.rank,m.seed),count(*)
    into v_qualifiers,v_total
    from public.caissa_online_daily_groups g
    join public.caissa_online_daily_group_members m on m.group_id=g.id and m.qualified
    where g.tournament_id=p_tournament_id and g.round_number=p_round;

  if coalesce(v_total,0)<=1 then
    update public.caissa_online_tournaments
      set status='completed',completed_at=coalesce(completed_at,clock_timestamp()),
        version=version+1,updated_at=clock_timestamp()
      where id=p_tournament_id and status<>'completed';
  elsif not exists(
    select 1 from public.caissa_online_daily_groups
    where tournament_id=p_tournament_id and round_number=p_round+1
  ) then
    perform caissa_online_private.daily_create_round(p_tournament_id,(p_round+1)::smallint,v_qualifiers);
  end if;
end;
$$;

create or replace function caissa_online_private.daily_score_and_advance(p_game_id uuid)
returns void language plpgsql security invoker set search_path=''
as $$
declare
  v_game public.caissa_online_games%rowtype;
  v_link public.caissa_online_tournament_games%rowtype;
  v_group public.caissa_online_daily_groups%rowtype;
  v_tournament_id uuid;
  v_white_score numeric;
  v_black_score numeric;
begin
  select * into v_game from public.caissa_online_games where id=p_game_id for update;
  if v_game.id is null or v_game.status<>'completed' or v_game.result is null then return; end if;
  select * into v_link from public.caissa_online_tournament_games where game_id=p_game_id for update;
  if v_link.daily_group_id is null then return; end if;
  select tournament_id into v_tournament_id from public.caissa_online_daily_groups where id=v_link.daily_group_id;
  if v_tournament_id is null then return; end if;
  -- The scheduler can score several groups in a single transaction. Take
  -- the tournament lease before any group row lock to avoid lock inversion.
  perform pg_advisory_xact_lock(hashtextextended(v_tournament_id::text,701305));
  select * into v_group from public.caissa_online_daily_groups where id=v_link.daily_group_id for update;
  if v_group.id is null then return; end if;
  if v_link.scored_at is not null then
    perform caissa_online_private.daily_reconcile_round(v_group.tournament_id,v_group.round_number);
    return;
  end if;

  v_white_score:=case v_game.result when '1-0' then 1 when '0-1' then 0 else 0.5 end;
  v_black_score:=1-v_white_score;
  update public.caissa_online_daily_group_members set score=score+v_white_score,games_played=games_played+1,
    wins=wins+(v_white_score=1)::integer,draws=draws+(v_white_score=0.5)::integer,
    losses=losses+(v_white_score=0)::integer
    where group_id=v_group.id and user_id=v_game.white_user_id;
  update public.caissa_online_daily_group_members set score=score+v_black_score,games_played=games_played+1,
    wins=wins+(v_black_score=1)::integer,draws=draws+(v_black_score=0.5)::integer,
    losses=losses+(v_black_score=0)::integer
    where group_id=v_group.id and user_id=v_game.black_user_id;
  update public.caissa_online_tournament_games set scored_at=clock_timestamp(),
    white_points=(v_white_score*2)::smallint,black_points=(v_black_score*2)::smallint
    where game_id=p_game_id and scored_at is null;

  if exists(
    select 1 from public.caissa_online_tournament_games l
    join public.caissa_online_games g on g.id=l.game_id
    where l.daily_group_id=v_group.id and g.status='active'
  ) then return; end if;

  with opponents as (
    select me.user_id,sum((case when g.white_user_id=me.user_id then l.white_points else l.black_points end)::numeric
      *opp.score/2) tie_break
    from public.caissa_online_daily_group_members me
    join public.caissa_online_tournament_games l on l.daily_group_id=me.group_id
    join public.caissa_online_games g on g.id=l.game_id and me.user_id in(g.white_user_id,g.black_user_id)
    join public.caissa_online_daily_group_members opp on opp.group_id=me.group_id and opp.user_id=
      case when g.white_user_id=me.user_id then g.black_user_id else g.white_user_id end
    where me.group_id=v_group.id group by me.user_id
  ) update public.caissa_online_daily_group_members m set tie_break=o.tie_break from opponents o
    where m.group_id=v_group.id and m.user_id=o.user_id;
  with ranked as (
    select group_id,user_id,row_number() over(order by score desc,tie_break desc,wins desc,seed,user_id)::integer rank
    from public.caissa_online_daily_group_members where group_id=v_group.id
  ) update public.caissa_online_daily_group_members m set rank=r.rank,qualified=r.rank<=v_group.qualifier_count
    from ranked r where m.group_id=r.group_id and m.user_id=r.user_id;
  update public.caissa_online_daily_groups set state='completed',completed_at=coalesce(completed_at,clock_timestamp())
    where id=v_group.id and state<>'completed';
  perform caissa_online_private.daily_reconcile_round(v_group.tournament_id,v_group.round_number);
end;
$$;

revoke all on function caissa_online_private.daily_reconcile_round(uuid,smallint) from public,anon,authenticated;
grant execute on function caissa_online_private.daily_reconcile_round(uuid,smallint) to service_role;
revoke all on function caissa_online_private.daily_score_and_advance(uuid) from public,anon,authenticated;
grant execute on function caissa_online_private.daily_score_and_advance(uuid) to service_role;

comment on function caissa_online_private.daily_reconcile_round(uuid,smallint) is
  'Serializes Daily round completion per tournament and idempotently creates the next round or finalizes the event.';

commit;
