-- Run only on disposable PostgreSQL with the bootstrap and 20261224020000.
\set ON_ERROR_STOP on
begin;
do $$
declare
    a text := 'user_' || replace(gen_random_uuid()::text,'-','');
    b text := 'user_' || replace(gen_random_uuid()::text,'-','');
    op uuid := gen_random_uuid();
    result record;
begin
    if has_function_privilege('anon','public.consume_insight_once(text,uuid)','execute')
       or has_function_privilege('authenticated','public.consume_insight_once(text,uuid)','execute')
       or not has_function_privilege('service_role','public.consume_insight_once(text,uuid)','execute')
    then raise exception 'invalid execution grants'; end if;
    insert into public.users(clerk_id,credits) values(a,4),(b,2);
    select * into strict result from public.consume_insight_once(a,op);
    if not result.success or result.consumed<>2 or result.new_balance<>2 or result.replayed
       then raise exception 'debit'; end if;
    perform public.consume_insight_once(a,gen_random_uuid());
    select * into strict result from public.consume_insight_once(a,op);
    if not result.success or result.consumed<>0 or result.new_balance<>0 or not result.replayed
       then raise exception 'retry after zero balance'; end if;
    select * into strict result from public.consume_insight_once(a,gen_random_uuid());
    if result.success or result.consumed<>0 then raise exception 'unfunded'; end if;
    select * into strict result from public.consume_insight_once(b,op);
    if not result.success or result.replayed or result.consumed<>2 or result.new_balance<>0
       then raise exception 'cross-account operation'; end if;
    if (select count(*) from public.credit_events e join public.users u on u.id=e.user_id
        where u.clerk_id in (a,b) and e.action='insight' and e.delta=-2)<>3
       then raise exception 'wrong event count'; end if;
end $$;
rollback;
