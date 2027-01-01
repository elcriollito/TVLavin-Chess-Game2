-- Disposable PostgreSQL only. Run after 20261227051317 with #174 installed.
\set ON_ERROR_STOP on
begin;
do $$
declare
  a text := 'user_' || replace(gen_random_uuid()::text,'-','');
  who uuid;
  old_op uuid := gen_random_uuid();
  paid uuid := gen_random_uuid();
  r record;
begin
  if has_function_privilege('anon','public.consume_insight_receipted(text,uuid)','execute')
     or has_function_privilege('authenticated','public.consume_insight_receipted(text,uuid)','execute')
     or not has_function_privilege('service_role','public.consume_insight_receipted(text,uuid)','execute')
  then raise exception 'incorrect receipt RPC grants'; end if;
  insert into public.users(clerk_id,credits) values(a,6) returning id into who;
  insert into public.credit_events(user_id,action,delta,balance_after,insight_operation_id)
    values(who,'insight',-2,6,paid);
  select * into strict r from public.consume_insight_once(a,paid);
  if (r.success,r.new_balance,r.consumed,r.replayed) is distinct from (true,6,0,true)
    then raise exception 'confirmed legacy payment'; end if;
  select * into strict r from public.consume_insight_receipted(a,paid);
  if (r.success,r.new_balance,r.consumed,r.replayed) is distinct from (true,6,0,true)
    then raise exception 'confirmed legacy payment via receipt RPC'; end if;
  begin
    perform public.consume_insight_once(a,old_op);
    raise exception 'unverified legacy retry accepted';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'INSIGHT_RECEIPT_REQUIRED' then raise; end if;
  end;
  begin
    perform public.consume_insight_receipted(a,old_op);
    raise exception 'legacy UUID accepted by new RPC';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'INSIGHT_RECEIPT_REQUIRED' then raise; end if;
  end;
  if (select credits from public.users where id=who)<>6
     or (select count(*) from public.credit_events where user_id=who)<>1
     or exists(select from caissa_insight_private.premium_receipts where user_id=who)
    then raise exception 'legacy retry changed wallet'; end if;
end $$;
rollback;
