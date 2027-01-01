-- Disposable database only, after #174 and the premium receipt migration.
\set ON_ERROR_STOP on
begin;
do $$
declare
  a text := 'user_' || replace(gen_random_uuid()::text,'-','');
  b text := 'user_' || replace(gen_random_uuid()::text,'-','');
  op uuid := overlay(gen_random_uuid()::text placing '8' from 15 for 1)::uuid;
  who uuid;
  r record;
begin
  insert into public.users(clerk_id,credits,is_premium) values(a,4,true) returning id into who;
  insert into public.users(clerk_id,credits,is_premium) values(b,2,false);
  select * into strict r from public.consume_insight_receipted(a,op);
  if (r.success,r.new_balance,r.consumed,r.replayed) is distinct from (true,4,0,false)
     then raise exception 'premium'; end if;
  update public.users set is_premium=false where id=who;
  select * into strict r from public.consume_insight_receipted(a,op);
  if (r.success,r.new_balance,r.consumed,r.replayed) is distinct from (true,4,0,true)
     then raise exception 'downgrade charged a replay'; end if;
  if exists(select 1 from public.credit_events where user_id=who)
     then raise exception 'zero receipt mixed into financial ledger'; end if;
  select * into strict r from public.consume_insight_receipted(b,op);
  if (r.success,r.new_balance,r.consumed,r.replayed) is distinct from (true,0,2,false)
     then raise exception 'wrong account'; end if;
  update public.users set is_premium=true where clerk_id=b;
  select * into strict r from public.consume_insight_receipted(b,op);
  if (r.success,r.new_balance,r.consumed,r.replayed) is distinct from (true,0,0,true)
     then raise exception 'upgrade replay'; end if;
  if exists(select from (values ('anon'),('authenticated'),('service_role')) t(role_name)
    where has_schema_privilege(role_name,'caissa_insight_private','USAGE')
       or has_table_privilege(role_name,'caissa_insight_private.premium_receipts','SELECT,INSERT,UPDATE,DELETE'))
    then raise exception 'direct access'; end if;
  if not exists(select from pg_class where oid='caissa_insight_private.premium_receipts'::regclass
    and relrowsecurity and relforcerowsecurity) then raise exception 'RLS'; end if;
  if (select count(*) from caissa_insight_private.premium_receipts where user_id=who)<>1
    then raise exception 'premium receipt missing'; end if;
  -- Preserve receipts on a normal identity update. Rehearse just the users
  -- transition in erase_caissa_account_data, with the row still present.
  update public.users set clerk_id=a || '_renamed' where id=who;
  if not exists(select from caissa_insight_private.premium_receipts where user_id=who)
     then raise exception 'receipt lost on rename'; end if;
  update public.users set clerk_id='deleted_' || replace(id::text,'-',''), is_premium=false where id=who;
  if exists(select from caissa_insight_private.premium_receipts where user_id=who)
     then raise exception 'receipt survived account erasure'; end if;
  insert into public.users(clerk_id,credits,is_premium) values(a,0,true) returning id into who;
  perform public.consume_insight_receipted(a,op);
  if not exists(select from caissa_insight_private.premium_receipts where user_id=who)
     then raise exception 'second receipt missing'; end if;
  delete from public.users where id=who;
  if exists(select from caissa_insight_private.premium_receipts where user_id=who)
    then raise exception 'orphaned receipt'; end if;
end $$;
rollback;
