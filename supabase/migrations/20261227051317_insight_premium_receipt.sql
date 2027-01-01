-- Run after 20261224020000 under the existing trusted RPC owner.
-- A premium retry must stay free, without creating a financial event.
begin;
set local lock_timeout = '2s';
do $guard$
begin
  if not exists (
    select from pg_catalog.pg_proc p
    join pg_catalog.pg_roles r on r.oid=p.proowner
    where p.oid='public.consume_insight_once(text,uuid)'::regprocedure
      and p.prosecdef and r.rolname=current_user and r.rolbypassrls
      and pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        pg_catalog.replace(p.prosrc,chr(13),''),'UTF8')),'hex')=
        'b6a575451892e2261c1af583a2e4c3c3ebdf65564429d74530766d47a99b2b34'
  ) or pg_catalog.to_regprocedure('public.caissa_account_assert_writable(uuid)') is null then
    raise exception 'Unexpected Insights RPC, owner or Account Control prerequisite';
  end if;
end $guard$;

create schema caissa_insight_private;
revoke all on schema caissa_insight_private from public,anon,authenticated,service_role;
create table caissa_insight_private.premium_receipts (
  user_id uuid not null references public.users(id) on delete cascade,
  operation_id uuid not null,
  primary key (user_id,operation_id)
);
alter table caissa_insight_private.premium_receipts enable row level security;
alter table caissa_insight_private.premium_receipts force row level security;
revoke all on caissa_insight_private.premium_receipts from public,anon,authenticated,service_role;

-- Account Control retains the financial ledger and retires the identity
-- by rewriting users.clerk_id. Non-financial retry tokens must not survive.
create function caissa_insight_private.erase_retired_receipts()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  delete from caissa_insight_private.premium_receipts where user_id=new.id;
  return new;
end $$;
revoke all on function caissa_insight_private.erase_retired_receipts()
  from public,anon,authenticated,service_role;
create trigger caissa_retire_insight_receipts after update of clerk_id on public.users
  for each row when (new.clerk_id is distinct from old.clerk_id
    and new.clerk_id='deleted_' || pg_catalog.replace(new.id::text,'-',''))
  execute function caissa_insight_private.erase_retired_receipts();

create or replace function public.consume_insight_once(p_clerk_id text, p_operation_id uuid)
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
  -- Pre-cutover UUIDs have no reliable negative proof of prior use.
  if exists (select 1 from public.credit_events e
             where e.user_id=account.id and e.insight_operation_id=p_operation_id) then
    return query select true, account.credits, 0, true;
    return;
  end if;
  raise exception 'INSIGHT_RECEIPT_REQUIRED' using errcode='P0001';
end $$;
revoke all on function public.consume_insight_once(text,uuid) from public,anon,authenticated;
grant execute on function public.consume_insight_once(text,uuid) to service_role;

create function public.consume_insight_receipted(p_clerk_id text, p_operation_id uuid)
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
             where e.user_id=account.id and e.insight_operation_id=p_operation_id)
     or exists (select 1 from caissa_insight_private.premium_receipts r
                where r.user_id=account.id and r.operation_id=p_operation_id) then
    return query select true, account.credits, 0, true;
    return;
  end if;
  if substr(p_operation_id::text,15,1) <> '8' or substr(p_operation_id::text,20,1) not in ('8','9','a','b') then
    raise exception 'INSIGHT_RECEIPT_REQUIRED' using errcode='P0001';
  end if;
  perform public.caissa_account_assert_writable(account.id);
  if account.is_premium then
    insert into caissa_insight_private.premium_receipts(user_id,operation_id)
      values(account.id,p_operation_id);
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
revoke all on function public.consume_insight_receipted(text,uuid) from public,anon,authenticated;
grant execute on function public.consume_insight_receipted(text,uuid) to service_role;
commit;
