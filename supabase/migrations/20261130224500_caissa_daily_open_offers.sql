begin;

create table caissa_online_private.daily_offers (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  event_id text not null,
  days_per_move smallint not null check (days_per_move in (1,3,5,7)),
  created_at timestamptz not null default clock_timestamp(),
  cancelled boolean not null default false,
  game_id uuid unique references public.caissa_online_games(id) on delete cascade,
  unique(owner_id,event_id),
  check (not cancelled or game_id is null)
);
create unique index daily_offers_one_open on caissa_online_private.daily_offers(owner_id)
  where not cancelled and game_id is null;
alter table caissa_online_private.daily_offers enable row level security;
revoke all on caissa_online_private.daily_offers from public, anon, authenticated;
grant select, insert, update on caissa_online_private.daily_offers to service_role;

create function public.caissa_online_daily_offer(p_clerk_id text,p_event_id text,p_action text,p_offer_id uuid,p_days integer)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  actor public.users%rowtype;
  creator public.users%rowtype;
  offer caissa_online_private.daily_offers%rowtype;
  actor_white boolean;
begin
  select * into strict actor from public.users where clerk_id=p_clerk_id;
  if p_action='create' then
    -- Serialize creation and retries for this player, including a replay after acceptance.
    perform 1 from public.users where id=actor.id for update;
    select * into offer from caissa_online_private.daily_offers where owner_id=actor.id and event_id=p_event_id;
    if found then return null; end if;
    if exists(select 1 from caissa_online_private.daily_offers where owner_id=actor.id and not cancelled and game_id is null)
      then raise exception 'CAISSA_ONLINE_DAILY_OFFER_OPEN'; end if;
    perform public.caissa_public_identity_get_or_create(p_clerk_id);
    insert into caissa_online_private.daily_offers(owner_id,event_id,days_per_move) values(actor.id,p_event_id,p_days);
    return null;
  end if;

  select * into offer from caissa_online_private.daily_offers where id=p_offer_id for update;
  if not found then raise exception 'CAISSA_ONLINE_DAILY_OFFER_UNAVAILABLE'; end if;
  if p_action='cancel' and actor.id=offer.owner_id and offer.game_id is null then
    update caissa_online_private.daily_offers set cancelled=true where id=offer.id;
    return null;
  end if;
  if p_action<>'accept' or offer.cancelled or actor.id=offer.owner_id then
    raise exception 'CAISSA_ONLINE_DAILY_OFFER_UNAVAILABLE';
  end if;
  if offer.game_id is not null then
    if exists(select 1 from public.caissa_online_games where id=offer.game_id and actor.id in (white_user_id,black_user_id))
      then return offer.game_id; end if;
    raise exception 'CAISSA_ONLINE_DAILY_OFFER_UNAVAILABLE';
  end if;
  select * into strict creator from public.users where id=offer.owner_id;
  perform public.caissa_public_identity_get_or_create(p_clerk_id);
  actor_white := random()<0.5;
  insert into public.caissa_online_games(pool,play_category,rated,days_per_move,base_ms,increment_ms,
    white_user_id,black_user_id,white_clerk_id,black_clerk_id,white_display_name,black_display_name,
    white_time_ms,black_time_ms,move_deadline_at)
  values('daily','daily',false,offer.days_per_move,86400000,0,
    case when actor_white then actor.id else creator.id end,case when actor_white then creator.id else actor.id end,
    case when actor_white then actor.clerk_id else creator.clerk_id end,case when actor_white then creator.clerk_id else actor.clerk_id end,
    'White','Black',0,0,clock_timestamp()+offer.days_per_move*interval '1 day') returning id into offer.game_id;
  update caissa_online_private.daily_offers set game_id=offer.game_id where id=offer.id;
  return offer.game_id;
end;
$$;
revoke all on function public.caissa_online_daily_offer(text,text,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.caissa_online_daily_offer(text,text,text,uuid,integer) to service_role;

-- Preserve the tournament projection and append only the viewer's standalone games.
alter function caissa_online_private.daily_payload(text,uuid,uuid) rename to daily_tournament_payload;
create function caissa_online_private.daily_payload(p_clerk_id text,p_tournament_id uuid default null,p_game_id uuid default null)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  viewer uuid;
  state jsonb := caissa_online_private.daily_tournament_payload(p_clerk_id,p_tournament_id,p_game_id);
  selected jsonb;
  tournament uuid := (state#>>'{current,id}')::uuid;
  final_group uuid;
  standings jsonb;
begin
  select id into viewer from public.users where clerk_id=p_clerk_id;
  if state#>>'{current,status}'='completed' then
    if exists(select 1 from public.caissa_online_tournaments t where t.id=tournament and
      (t.visibility='public' or t.owner_user_id=viewer or exists(select 1 from public.caissa_online_tournament_participants p
        where p.tournament_id=t.id and p.user_id=viewer and p.state<>'withdrawn'))) then
      select g.id into final_group from public.caissa_online_daily_groups g
        where g.tournament_id=tournament and g.state='completed' order by g.round_number desc,g.group_number limit 1;
      select jsonb_agg(jsonb_build_object('userId',m.user_id,'clerkId',p.clerk_id,'displayName',p.display_name,
        'rank',m.rank,'points',m.score,'score',m.score,'tieBreak',m.tie_break,'wins',m.wins,'draws',m.draws,
        'losses',m.losses,'qualified',m.qualified,'isCurrentPlayer',m.user_id=viewer) order by m.rank,m.seed)
        into standings from public.caissa_online_daily_group_members m join public.caissa_online_tournament_participants p
          on p.tournament_id=tournament and p.user_id=m.user_id where m.group_id=final_group;
    end if;
    state := jsonb_set(state,'{current,standings}',coalesce(standings,'[]'::jsonb));
    state := jsonb_set(state,'{current,finalGroupId}',coalesce(to_jsonb(final_group),'null'::jsonb));
  end if;
  if viewer is null then return state; end if;
  select to_jsonb(g) into selected from public.caissa_online_games g where id=p_game_id
    and pool='daily' and tournament_id is null and viewer in (white_user_id,black_user_id);
  return state || jsonb_build_object(
    'game',coalesce(selected,state->'game'),
    'games',coalesce(state->'games','[]') || coalesce((select jsonb_agg(to_jsonb(g) order by g.move_deadline_at,g.id)
      from public.caissa_online_games g where g.pool='daily' and g.tournament_id is null and g.status='active'
      and viewer in (g.white_user_id,g.black_user_id)), '[]'),
    'recentGames',coalesce(state->'recentGames','[]') || coalesce((select jsonb_agg(to_jsonb(g) order by g.completed_at desc)
      from (select * from public.caissa_online_games where pool='daily' and tournament_id is null and status='completed'
        and viewer in (white_user_id,black_user_id) order by completed_at desc limit 20) g),'[]'),
    'offers',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'mine',o.owner_id=viewer,'daysPerMove',o.days_per_move)
      order by o.owner_id=viewer desc,o.created_at) from (select * from caissa_online_private.daily_offers
      where not cancelled and game_id is null order by owner_id=viewer desc,created_at limit 100) o),'[]'));
end;
$$;
revoke all on function caissa_online_private.daily_payload(text,uuid,uuid) from public,anon,authenticated;
grant execute on function caissa_online_private.daily_payload(text,uuid,uuid) to service_role;
commit;
