-- Isolated rehearsal only. The owner must choose and authenticate the
-- budget separately. Count logical UTF-8 JSON bytes across both tables;
-- do not mistake this for physical backing-store usage or billing.
begin;
set local lock_timeout = '5s';
set local timezone = 'UTC';
lock table public.library_positions, public.library_collections in share row exclusive mode;
create table caissa_admission_private.library_policy (
    singleton boolean primary key default true check (singleton),
    max_rows bigint not null check (max_rows > 0),
    max_bytes bigint not null check (max_bytes > 0)
);
create table caissa_admission_private.library_usage (
    owner_id uuid primary key,
    item_count bigint not null check (item_count >= 0),
    size_bytes bigint not null check (size_bytes >= 0)
);
alter table caissa_admission_private.library_policy enable row level security;
alter table caissa_admission_private.library_policy force row level security;
alter table caissa_admission_private.library_usage enable row level security;
alter table caissa_admission_private.library_usage force row level security;
revoke all on caissa_admission_private.library_policy, caissa_admission_private.library_usage
    from public, anon, authenticated, service_role;

-- Parameterized owner-only setup. No implicit production defaults.
insert into caissa_admission_private.library_policy(max_rows, max_bytes)
    values (current_setting('caissa.rehearsal_library_rows')::bigint,
            current_setting('caissa.rehearsal_library_bytes')::bigint);
insert into caissa_admission_private.library_usage(owner_id, item_count, size_bytes)
    select owner_id, count(*), sum(bytes) from (
        select p.user_id as owner_id, octet_length(convert_to(to_jsonb(p)::text,'UTF8')) as bytes
            from public.library_positions p
        union all
        select c.user_id, octet_length(convert_to(to_jsonb(c)::text,'UTF8'))
            from public.library_collections c
    ) records group by owner_id;

create function caissa_admission_private.account_library_usage()
returns trigger language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
    owner uuid;
    change_rows bigint := 0;
    change_bytes bigint := 0;
    usage_row caissa_admission_private.library_usage%rowtype;
    limits caissa_admission_private.library_policy%rowtype;
begin
    if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
        raise exception 'LIBRARY_OWNER_IMMUTABLE';
    end if;
    if tg_op <> 'INSERT' then
        owner := old.user_id;
        change_rows := -1;
        change_bytes := -octet_length(convert_to(to_jsonb(old)::text,'UTF8'));
    end if;
    if tg_op <> 'DELETE' then
        owner := new.user_id;
        change_rows := change_rows + 1;
        change_bytes := change_bytes + octet_length(convert_to(to_jsonb(new)::text,'UTF8'));
    end if;
    insert into caissa_admission_private.library_usage values (owner, 0, 0)
        on conflict (owner_id) do nothing;
    update caissa_admission_private.library_usage
        set item_count = item_count + change_rows, size_bytes = size_bytes + change_bytes
        where owner_id = owner returning * into strict usage_row;
    if change_rows > 0 or change_bytes > 0 then
        select * into strict limits from caissa_admission_private.library_policy where singleton;
        if (change_rows > 0 and usage_row.item_count > limits.max_rows)
           or (change_bytes > 0 and usage_row.size_bytes > limits.max_bytes) then
            raise exception 'LIBRARY_QUOTA_EXCEEDED';
        end if;
    end if;
    if usage_row.item_count = 0 then
        delete from caissa_admission_private.library_usage where owner_id = owner;
    end if;
    return null;
end;
$$;
revoke all on function caissa_admission_private.account_library_usage()
    from public, anon, authenticated, service_role;
create trigger account_library_positions after insert or update or delete on public.library_positions
    for each row execute function caissa_admission_private.account_library_usage();
create trigger account_library_collections after insert or update or delete on public.library_collections
    for each row execute function caissa_admission_private.account_library_usage();
commit;
