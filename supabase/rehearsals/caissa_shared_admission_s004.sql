-- Isolated rehearsal only. No automatic installation or default quota.
begin;
set local lock_timeout = '5s';
create schema caissa_admission_private;
revoke all on schema caissa_admission_private from public, anon, authenticated, service_role;
create table caissa_admission_private.policy (
    pool text primary key check (pool in ('scanner', 'library', 'lichess')),
    tag text not null check (tag ~ '^[0-9a-f]{64}$'),
    concurrency integer not null check (concurrency between 1 and 128),
    rpm integer not null check (rpm between 1 and 10000)
);
create table caissa_admission_private.lease (
    ticket uuid primary key,
    pool text not null references caissa_admission_private.policy(pool),
    subject text not null check (subject ~ '^[0-9a-f]{64}$'),
    admitted timestamptz not null,
    released boolean not null default false
);
create index caissa_lease_expiry on caissa_admission_private.lease(pool,admitted);
alter table caissa_admission_private.policy enable row level security;
alter table caissa_admission_private.policy force row level security;
alter table caissa_admission_private.lease enable row level security;
alter table caissa_admission_private.lease force row level security;
revoke all on all tables in schema caissa_admission_private from public, anon, authenticated, service_role;

create function public.caissa_claim_resource_s004(
    p_pool text, p_ticket uuid, p_subject text, p_tag text, p_rpm integer
) returns text language plpgsql security definer set search_path='' set lock_timeout='1500ms' as $$
declare
    limits caissa_admission_private.policy%rowtype;
    ts timestamptz;
    total_rpm integer;
    personal_rpm integer;
    active_count integer;
begin
    if p_ticket is null or p_subject is null or p_subject !~ '^[0-9a-f]{64}$'
       or p_rpm is null or p_rpm not between 1 and 120
       or current_setting('transaction_isolation') <> 'read committed' then
        raise exception 'RESOURCE_INPUT';
    end if;
    -- Serialize decisions for this pool across PostgREST processes.
    select * into strict limits from caissa_admission_private.policy
        where pool = p_pool and tag = p_tag for update;
    ts := clock_timestamp();
    delete from caissa_admission_private.lease
        where pool = p_pool and admitted <= ts - interval '5 minutes';
    select count(*) filter (where admitted > ts - interval '1 minute'),
           count(*) filter (where admitted > ts - interval '1 minute' and subject = p_subject),
           count(*) filter (where not released)
       into total_rpm, personal_rpm, active_count
       from caissa_admission_private.lease where pool = p_pool;
    if personal_rpm >= p_rpm or total_rpm >= limits.rpm then return 'rate'; end if;
    if active_count >= limits.concurrency then return 'busy'; end if;
    insert into caissa_admission_private.lease(ticket,pool,subject,admitted)
        values (p_ticket,p_pool,p_subject,ts);
    return 'acquired';
end;
$$;
create function public.caissa_release_resource_s004(p_pool text, p_ticket uuid)
returns void language sql security definer set search_path='' set lock_timeout='1500ms' as $$
    update caissa_admission_private.lease set released = true
        where ticket = p_ticket and pool = p_pool and not released;
$$;
revoke all on function public.caissa_claim_resource_s004(text,uuid,text,text,integer),
    public.caissa_release_resource_s004(text,uuid) from public, anon, authenticated, service_role;
grant execute on function public.caissa_claim_resource_s004(text,uuid,text,text,integer),
    public.caissa_release_resource_s004(text,uuid) to service_role;
commit;
