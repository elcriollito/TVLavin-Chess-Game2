begin;

create or replace function caissa_online_private.daily_payload(p_clerk_id text,p_tournament_id uuid default null,p_game_id uuid default null)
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
    'liveQueue',coalesce((select jsonb_agg(jsonb_build_object(
      'id',q.id,'ownerId',q.user_id,'ownerClerkId',q.clerk_id,'rating',q.rating,
      'mine',q.user_id=viewer,'baseMs',q.base_ms,'incrementMs',q.increment_ms,'rated',q.rated)
      order by q.created_at,q.id) from (select * from public.caissa_online_matchmaking_tickets ticket
      where ticket.state='queued' and pool in ('bullet','blitz','rapid') and expires_at>statement_timestamp()
      order by created_at,id limit 100) q),'[]'),
    'offers',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'mine',o.owner_id=viewer,'daysPerMove',o.days_per_move,
      'ownerId',o.owner_id,'ownerClerkId',u.clerk_id,'rating',r.rating)
      order by o.owner_id=viewer desc,o.created_at) from (select * from caissa_online_private.daily_offers
      where not cancelled and game_id is null order by owner_id=viewer desc,created_at,id limit 100) o
      join public.users u on u.id=o.owner_id
      left join public.caissa_online_ratings r on r.user_id=o.owner_id and r.pool='daily'),'[]'));
end;
$$;
revoke all on function caissa_online_private.daily_payload(text,uuid,uuid) from public,anon,authenticated;
grant execute on function caissa_online_private.daily_payload(text,uuid,uuid) to service_role;
commit;
