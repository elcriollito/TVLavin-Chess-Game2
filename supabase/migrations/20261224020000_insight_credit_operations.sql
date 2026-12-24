-- Existing account erasure and event retention apply to the receipt itself.
-- Apply before serving the new Insights client and handler.
begin;
alter table public.credit_events add column insight_operation_id uuid;
create unique index credit_events_insight_owner_operation
  on public.credit_events(user_id, insight_operation_id)
  where insight_operation_id is not null;

create function public.consume_insight_once(p_clerk_id text, p_operation_id uuid)
returns table(success boolean, new_balance integer, consumed integer, replayed boolean)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  account public.users%rowtype;
begin
  if p_operation_id is null or p_clerk_id is null or length(p_clerk_id) not between 1 and 255 then
    raise exception 'INSIGHT_OPERATION_REQUIRED' using errcode = '22023';
  end if;
  -- Serialize with consume_credits and every other writer of this wallet.
  select u.* into account from public.users u where u.clerk_id=p_clerk_id for update;
  if not found then
    return query select false, 0, 0, false;
    return;
  end if;
  if exists (select 1 from public.credit_events e
             where e.user_id=account.id and e.insight_operation_id=p_operation_id) then
    return query select true, account.credits, 0, true;
    return;
  end if;
  if account.is_premium then
    return query select true, account.credits, 0, false;
    return;
  end if;
  if account.credits < 2 then
    return query select false, account.credits, 0, false;
    return;
  end if;
  update public.users set credits=account.credits-2, updated_at=pg_catalog.now()
    where id=account.id;
  insert into public.credit_events(user_id,action,delta,balance_after,insight_operation_id)
    values(account.id,'insight',-2,account.credits-2,p_operation_id);
  return query select true, account.credits-2, 2, false;
end $$;
revoke all on function public.consume_insight_once(text,uuid) from public,anon,authenticated;
grant execute on function public.consume_insight_once(text,uuid) to service_role;
commit;
