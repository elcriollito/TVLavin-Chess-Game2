begin;
set local lock_timeout = '5s';

-- Reject catalog drift, including changed effective grants or a missing barrier.
do $guard$
declare matched integer;
begin
  select count(*) into matched
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  join (values
    ('caissa_online_private','apply_rating','531b9e1ec45917b3aa7faca22f8320f6'),
    ('caissa_online_private','daily_create_round','fc90d6eaa6783eaaf49e82822a5fa125'),
    ('caissa_online_private','daily_process','4f0e2ec76fd661ffd7d80fc64d6b0240'),
    ('caissa_online_private','daily_score_and_advance','41e5db2f1159b84352a097a45859a17e'),
    ('public','caissa_online_daily_commit_move','0c3462349fc9599f7689eb0c3cd36521'),
    ('public','caissa_online_daily_finish_game','7d1c581f7e7c3f302c811cf975cf958c'),
    ('public','caissa_online_tournament_scheduler_tick','ceac703bb9e58cbf79f582491011abe9')
  ) expected(ns,fn,body) on n.nspname=expected.ns and p.proname=expected.fn
  where md5(pg_get_functiondef(p.oid))=expected.body
    and not p.prosecdef
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and has_function_privilege('service_role',p.oid,'execute');
  if matched<>7 or to_regprocedure('caissa_online_private.daily_reconcile_round(uuid,smallint)') is not null
    or not exists(select 1 from pg_trigger t join pg_proc p on p.oid=t.tgfoid
      where t.tgrelid='public.caissa_online_games'::regclass and t.tgname='caissa_account_write_barrier'
        and t.tgenabled='O' and md5(pg_get_functiondef(p.oid))='93fade16ce12f0f6a647adb2ac0a8c2e')
    or md5(pg_get_functiondef('public.caissa_account_assert_writable(uuid)'::regprocedure))<>'72c6d0f1be4d588b9933def5218171bf' then
    raise exception 'Unexpected Daily function or permission baseline';
  end if;
end;
$guard$;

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

  if not exists(select 1 from public.caissa_online_tournaments
    where id=p_tournament_id and play_category='daily' and status='active'
  ) or not exists(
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

-- Reconcile a completed game on retries without replaying moves or rating writes.
-- Preserve the participant checks, grants and idempotent payload of both RPCs.
create or replace function public.caissa_online_daily_commit_move(
  p_clerk_id text,p_game_id uuid,p_event_id text,p_expected_version integer,p_from text,p_to text,p_promotion text,
  p_san text,p_uci text,p_next_fen text,p_next_turn text,p_result text,p_termination text,p_pgn text,
  p_white_can_mate boolean,p_black_can_mate boolean,p_next_deadline_at timestamptz
) returns jsonb language plpgsql security invoker set search_path=''
as $$
declare v_game public.caissa_online_games%rowtype; v_actor uuid; v_sequence integer;
begin
  select * into v_game from public.caissa_online_games where id=p_game_id for update;
  if v_game.id is null or v_game.play_category<>'daily' then raise exception 'CAISSA_ONLINE_GAME_NOT_FOUND'; end if;
  if p_clerk_id is null or p_clerk_id not in(v_game.white_clerk_id,v_game.black_clerk_id) then raise exception 'CAISSA_ONLINE_NOT_PARTICIPANT'; end if;
  if exists(select 1 from public.caissa_online_game_events where game_id=p_game_id and event_id=p_event_id)
    then
    if v_game.status='completed' then perform caissa_online_private.daily_score_and_advance(p_game_id); end if;
    return caissa_online_private.daily_payload(p_clerk_id,v_game.tournament_id,p_game_id);
  end if;
  if v_game.status<>'active' then raise exception 'CAISSA_ONLINE_GAME_NOT_ACTIVE'; end if;
  if v_game.move_deadline_at<=clock_timestamp() then raise exception 'CAISSA_ONLINE_TIME_EXPIRED'; end if;
  if v_game.version<>p_expected_version then raise exception 'CAISSA_ONLINE_STALE_VERSION'; end if;
  if (v_game.turn='white' and p_clerk_id<>v_game.white_clerk_id) or (v_game.turn='black' and p_clerk_id<>v_game.black_clerk_id)
    then raise exception 'CAISSA_ONLINE_NOT_YOUR_TURN'; end if;
  if p_from!~'^[a-h][1-8]$' or p_to!~'^[a-h][1-8]$' or p_next_turn not in('white','black')
    or p_white_can_mate is null or p_black_can_mate is null or octet_length(p_pgn)>524288 or v_game.ply>=6000
    then raise exception 'CAISSA_ONLINE_INVALID_MOVE'; end if;
  select id into v_actor from public.users where clerk_id=p_clerk_id; v_sequence:=v_game.ply+1;
  -- Lock before the account-write triggers and the rating upserts. Account
  -- Control rejects concurrent writers of the same player without waiting.
  -- Unrelated tournaments can finish independently.
  if p_result is not null and v_game.tournament_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_game.tournament_id::text,701305));
  end if;
  update public.caissa_online_games set fen=p_next_fen,moves=moves||jsonb_build_array(jsonb_build_object(
    'ply',v_sequence,'from',p_from,'to',p_to,'promotion',p_promotion,'san',p_san,'uci',p_uci,'color',v_game.turn,'serverTimestamp',clock_timestamp())),
    pgn=p_pgn,white_can_mate=p_white_can_mate,black_can_mate=p_black_can_mate,ply=v_sequence,turn=p_next_turn,
    version=version+1,move_deadline_at=case when p_result is null then clock_timestamp()+days_per_move*interval '1 day' else null end,
    draw_offer_by=null,status=case when p_result is null then status else 'completed' end,result=p_result,termination=p_termination,
    completed_at=case when p_result is null then null else clock_timestamp() end,updated_at=clock_timestamp() where id=p_game_id;
  insert into public.caissa_online_game_events(game_id,sequence,event_id,event_type,actor_user_id,payload)
    values(p_game_id,v_sequence,p_event_id,case when p_result is null then 'game.moveAccepted' else 'game.result' end,v_actor,
      jsonb_build_object('from',p_from,'to',p_to,'san',p_san));
  if p_result is not null then perform caissa_online_private.apply_rating(p_game_id); perform caissa_online_private.daily_score_and_advance(p_game_id); end if;
  return caissa_online_private.daily_payload(p_clerk_id,v_game.tournament_id,p_game_id);
end;
$$;

create or replace function public.caissa_online_daily_finish_game(p_clerk_id text,p_game_id uuid,p_event_id text,p_reason text)
returns jsonb language plpgsql security invoker set search_path=''
as $$
declare v_game public.caissa_online_games%rowtype; v_actor uuid; v_result text; v_termination text;
begin
  select * into v_game from public.caissa_online_games where id=p_game_id for update;
  if v_game.id is null or v_game.play_category<>'daily' then raise exception 'CAISSA_ONLINE_GAME_NOT_FOUND'; end if;
  if p_clerk_id is null or p_clerk_id not in(v_game.white_clerk_id,v_game.black_clerk_id) then raise exception 'CAISSA_ONLINE_NOT_PARTICIPANT'; end if;
  if exists(select 1 from public.caissa_online_game_events where game_id=p_game_id and event_id=p_event_id)
    then
    if v_game.status='completed' then perform caissa_online_private.daily_score_and_advance(p_game_id); end if;
    return caissa_online_private.daily_payload(p_clerk_id,v_game.tournament_id,p_game_id);
  end if;
  if v_game.status<>'active' then
    if v_game.status='completed' then perform caissa_online_private.daily_score_and_advance(p_game_id); end if;
    return caissa_online_private.daily_payload(p_clerk_id,v_game.tournament_id,p_game_id);
  end if;
  if p_reason in ('timeout','resignation','agreement') and v_game.move_deadline_at<=clock_timestamp() then
    v_result:=caissa_online_private.timeout_result(v_game.turn,v_game.white_can_mate,v_game.black_can_mate); v_termination:='timeout';
  elsif p_reason='agreement' then
    if v_game.draw_offer_by is null or v_game.draw_offer_by=p_clerk_id then raise exception 'CAISSA_ONLINE_DRAW_OFFER_REQUIRED'; end if;
    v_result:='1/2-1/2';v_termination:='agreement';
  elsif p_reason='resignation' then v_result:=case when p_clerk_id=v_game.white_clerk_id then '0-1' else '1-0' end;v_termination:='resignation';
  else raise exception 'CAISSA_ONLINE_INVALID_TERMINATION'; end if;
  select id into v_actor from public.users where clerk_id=p_clerk_id;
  -- Lock before the account-write triggers and the rating upserts. Account
  -- Control rejects concurrent writers of the same player without waiting.
  -- Unrelated tournaments can finish independently.
  if v_game.tournament_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_game.tournament_id::text,701305));
  end if;
  update public.caissa_online_games set status='completed',result=v_result,termination=v_termination,completed_at=clock_timestamp(),
    move_deadline_at=null,deadline_processed_at=case when v_termination='timeout' then clock_timestamp() else null end,
    version=version+1,updated_at=clock_timestamp() where id=p_game_id;
  insert into public.caissa_online_game_events(game_id,sequence,event_id,event_type,actor_user_id,payload)
    values(p_game_id,v_game.ply+1,p_event_id,'game.result',v_actor,jsonb_build_object('result',v_result,'termination',v_termination));
  perform caissa_online_private.apply_rating(p_game_id); perform caissa_online_private.daily_score_and_advance(p_game_id);
  return caissa_online_private.daily_payload(p_clerk_id,v_game.tournament_id,p_game_id);
end;
$$;

CREATE OR REPLACE FUNCTION caissa_online_private.daily_process(p_now timestamp with time zone, p_limit integer DEFAULT 100)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_t record; v_game record; v_players uuid[]; v_count integer:=0; v_result text;
  v_timeout text:=current_setting('lock_timeout');
  v_busy uuid[]:='{}';
  v_limit integer:=least(greatest(p_limit,1),500);
  v_remaining integer:=v_limit;
  v_after timestamp with time zone;
  v_after_id uuid;
  v_refill boolean;
begin
  -- Same reentrant mutex as the public tick. A direct worker must not take
  -- tournament locks in the opposite order to another deadline batch.
  perform pg_advisory_xact_lock(hashtextextended('caissa-tournament-scheduler-s001',701401));
  update public.caissa_online_tournaments set status='registration_open',version=version+1,updated_at=p_now
    where play_category='daily' and status='scheduled' and registration_opens_at<=p_now;
  for v_t in select t.id,t.min_players from public.caissa_online_tournaments t
    where t.play_category='daily' and t.status in('scheduled','registration_open') and t.starts_at<=p_now
    order by t.starts_at for update skip locked loop
    select array_agg(p.user_id order by p.rating_at_join desc,p.joined_at,p.user_id),count(*) into v_players,v_count
      from public.caissa_online_tournament_participants p where p.tournament_id=v_t.id and p.state<>'withdrawn';
    if v_count<v_t.min_players then
      update public.caissa_online_tournaments set status='cancelled',cancelled_at=p_now,version=version+1,updated_at=p_now where id=v_t.id;
    else perform caissa_online_private.daily_create_round(v_t.id,1,v_players); end if;
  end loop;
  v_count:=0;
  -- A blocked tournament must not fill the entire oldest-deadlines page.
  -- Resume strictly after its first blocked row and exclude it before LIMIT.
  -- Bound refills by the batch size and use nonblocking probes after a deferral.
  for v_pass in 1..(v_limit+1) loop
    v_refill:=false;
    for v_game in
      select g.* from public.caissa_online_games g
      where g.play_category='daily' and g.status='active' and g.move_deadline_at<=p_now
        and (v_after is null or (g.move_deadline_at,g.id)>(v_after,v_after_id))
        and (g.tournament_id is null or g.tournament_id<>all(v_busy))
      order by g.move_deadline_at,g.id limit v_remaining for update skip locked
    loop
      begin
        if v_game.tournament_id is not null then
          -- Keep an open finisher from starving other tournaments in this tick.
          -- Never lengthen a caller's shorter timeout. Subtransaction rollback
          -- also restores the setting when acquisition fails.
          if v_timeout::interval=interval '0' or v_timeout::interval>interval '250 milliseconds' then
            perform set_config('lock_timeout','250ms',true);
          end if;
          if cardinality(v_busy)=0 then
            perform pg_advisory_xact_lock(hashtextextended(v_game.tournament_id::text,701305));
          elsif not pg_try_advisory_xact_lock(hashtextextended(v_game.tournament_id::text,701305)) then
            raise lock_not_available using message='Daily tournament busy';
          end if;
          perform set_config('lock_timeout',v_timeout,true);
        end if;
        v_result:=caissa_online_private.timeout_result(v_game.turn,v_game.white_can_mate,v_game.black_can_mate);
        update public.caissa_online_games set status='completed',result=v_result,termination='timeout',completed_at=p_now,
          move_deadline_at=null,deadline_processed_at=p_now,version=version+1,updated_at=p_now where id=v_game.id and status='active';
        insert into public.caissa_online_game_events(game_id,sequence,event_id,event_type,payload)
          values(v_game.id,v_game.ply+1,'daily-timeout:'||v_game.id::text||':'||v_game.version::text,'game.result',
            jsonb_build_object('result',v_result,'termination','timeout')) on conflict(game_id,event_id) do nothing;
        perform caissa_online_private.apply_rating(v_game.id); perform caissa_online_private.daily_score_and_advance(v_game.id); v_count:=v_count+1;
      exception
        when lock_not_available then
          if v_game.tournament_id is not null then
            v_busy:=array_append(v_busy,v_game.tournament_id);
            v_refill:=true;
          end if;
          raise warning 'Daily deadline deferred: lock contention';
        when sqlstate '55000' then
          if sqlerrm<>'CAISSA_ACCOUNT_WRITE_BLOCKED' then raise; end if;
          -- Never bypass an account hold. Leave this game active for a later tick.
          raise warning 'Daily deadline deferred: account write blocked';
      end;
      if v_refill then
        v_after:=v_game.move_deadline_at;
        v_after_id:=v_game.id;
        exit;
      end if;
      -- Account holds still consume one attempt and are never retried here.
      v_remaining:=v_remaining-1;
    end loop;
    exit when not v_refill or v_remaining=0;
  end loop;
  return v_count;
end;
$function$;

commit;
