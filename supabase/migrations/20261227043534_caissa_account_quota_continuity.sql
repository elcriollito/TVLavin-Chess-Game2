-- Additive. This does not enroll a generation or change Scanner collection.
-- Tags are domain-separated HMACs. Do not pass any secret or subject to SQL.
begin;
set local lock_timeout = '5s';
do $guard$
begin
    if encode(sha256(convert_to(pg_get_functiondef(
        'public.consume_caissa_account_control_rate_limit(text,text,integer,integer)'::regprocedure),
        'UTF8')), 'hex') is distinct from 'dd797cf2ee8bf7ebee3cec01a17dbcfdf542aa73b6b63adb849078cc0f405b2e'
        or not exists (select from pg_class where oid='public.caissa_account_control_rate_limits'::regclass
            and relrowsecurity and relforcerowsecurity) then
        raise exception 'QUOTA_SCHEMA_MISMATCH';
    end if;
end;
$guard$;
create schema caissa_quota_private;
revoke all on schema caissa_quota_private from public, anon, authenticated, service_role;

create table caissa_quota_private.rotation (
    singleton boolean primary key default true check (singleton),
    current_tag text not null check (current_tag ~ '^[0-9a-f]{64}$'),
    previous_tag text not null check (previous_tag ~ '^[0-9a-f]{64}$' and previous_tag <> current_tag),
    phase text not null check (phase in ('bridge','drained','stable')),
    drained_at timestamptz,
    check ((phase = 'bridge') = (drained_at is null))
);
create table caissa_quota_private.aliases (
    scope_hash text primary key check (scope_hash ~ '^[0-9a-f]{64}$'),
    canonical text not null check (canonical ~ '^[0-9a-f]{64}$'),
    touched_at timestamptz not null
);
create index quota_alias_expiry on caissa_quota_private.aliases(touched_at);
create table caissa_quota_private.receipts (
    request_id uuid primary key,
    canonical text not null,
    bucket text not null,
    allowed boolean not null,
    created_at timestamptz not null
);
create index quota_receipt_expiry on caissa_quota_private.receipts(created_at);
alter table caissa_quota_private.rotation enable row level security;
alter table caissa_quota_private.rotation force row level security;
alter table caissa_quota_private.aliases enable row level security;
alter table caissa_quota_private.aliases force row level security;
alter table caissa_quota_private.receipts enable row level security;
alter table caissa_quota_private.receipts force row level security;
revoke all on all tables in schema caissa_quota_private from public, anon, authenticated, service_role;
-- Existing v1 already runs with definer rights. No direct service writes needed.
revoke all on public.caissa_account_control_rate_limits from public, anon, authenticated, service_role;

-- Run as migration owner only. The operator must independently verify the
-- initial tag against the exact v1 key. Later transitions require a match.
create function caissa_quota_private.begin_rotation(p_old text, p_new text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
    insert into caissa_quota_private.rotation as r (current_tag, previous_tag, phase)
    values (p_new, p_old, 'bridge')
    on conflict (singleton) do update set current_tag = p_new, previous_tag = p_old,
        phase = 'bridge', drained_at = null
    where r.phase = 'stable' and r.current_tag = p_old and r.previous_tag <> p_new;
    if not found then raise exception 'QUOTA_ROTATION_CONFLICT'; end if;
end;
$$;

create function caissa_quota_private.mark_drained(p_current text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
    update caissa_quota_private.rotation set phase = 'drained', drained_at = clock_timestamp()
    where current_tag = p_current and phase = 'bridge';
    if not found then raise exception 'QUOTA_ROTATION_CONFLICT'; end if;
    revoke execute on function public.consume_caissa_account_control_rate_limit(text,text,integer,integer)
        from public, anon, authenticated, service_role;
    if has_function_privilege('service_role',
        'public.consume_caissa_account_control_rate_limit(text,text,integer,integer)','execute') then
        raise exception 'QUOTA_LEGACY_GRANT';
    end if;
end;
$$;

create function caissa_quota_private.finish_rotation(p_current text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
    -- Even an untouched v1 subject must be beyond the longest legal v1 window.
    update caissa_quota_private.rotation set phase = 'stable'
    where current_tag = p_current and phase = 'drained'
        and drained_at + interval '24 hours' <= clock_timestamp();
    if not found then raise exception 'QUOTA_NOT_DRAINED'; end if;
end;
$$;
revoke all on all functions in schema caissa_quota_private from public, anon, authenticated, service_role;

create function public.consume_caissa_account_control_rate_limit_v2(
    p_scope_hash text, p_bucket text, p_max_attempts integer, p_window_seconds integer,
    p_current_tag text, p_previous_tag text, p_previous_hash text, p_request_id uuid
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
    r caissa_quota_private.rotation%rowtype;
    receipt caissa_quota_private.receipts%rowtype;
    v_source text;
    v_canonical text;
    v_result boolean;
    v_now timestamptz;
begin
    if p_request_id is null or p_scope_hash is null or p_scope_hash !~ '^[0-9a-f]{64}$'
       or p_current_tag is null or (p_previous_tag is null) <> (p_previous_hash is null)
       or p_previous_hash !~ '^[0-9a-f]{64}$' or p_previous_hash = p_scope_hash
       or p_bucket is null or p_max_attempts is null or p_window_seconds is null
       or (p_bucket,p_max_attempts,p_window_seconds) not in (
           ('session_lookup',60,60), ('summary',60,60), ('status',30,60),
           ('export',3,3600), ('prepare',5,900), ('confirm',5,900)
       ) then raise exception 'QUOTA_INPUT'; end if;

    select * into r from caissa_quota_private.rotation where singleton for share;
    if not found then raise exception 'QUOTA_NOT_ENROLLED'; end if;
    if p_current_tag = r.current_tag and p_previous_tag = r.previous_tag then
        v_source := case when r.phase = 'stable' then p_scope_hash else p_previous_hash end;
    elsif p_previous_tag is null and (
        (r.phase = 'stable' and p_current_tag = r.current_tag) or
        (r.phase = 'bridge' and p_current_tag = r.previous_tag)
    ) then
        v_source := p_scope_hash;
    else
        raise exception 'QUOTA_GENERATION_MISMATCH';
    end if;

    -- Random ID is minted by the server per admission, never supplied by a browser.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_id::text, 3));
    v_now := clock_timestamp();
    delete from caissa_quota_private.receipts where created_at < v_now - interval '2 days';
    delete from caissa_quota_private.aliases where touched_at < v_now - interval '2 days';
    update caissa_quota_private.aliases set touched_at = v_now
        where scope_hash = v_source returning canonical into v_canonical;
    v_canonical := coalesce(v_canonical, v_source);

    if v_source <> p_scope_hash then
        -- Only the new alias is attached. All generations use one existing
        -- physical counter, including concurrent v1 admissions during overlap.
        insert into caissa_quota_private.aliases as a (scope_hash, canonical, touched_at)
        values (p_scope_hash, v_canonical, v_now)
        on conflict (scope_hash) do update set touched_at = excluded.touched_at
        where a.canonical = excluded.canonical;
        if not found then raise exception 'QUOTA_ALIAS_CONFLICT'; end if;
    end if;

    select * into receipt from caissa_quota_private.receipts where request_id = p_request_id;
    if found then
        if receipt.canonical <> v_canonical or receipt.bucket <> p_bucket then
            raise exception 'QUOTA_RECEIPT_MISMATCH';
        end if;
        return receipt.allowed;
    end if;

    v_result := public.consume_caissa_account_control_rate_limit(
        v_canonical, p_bucket, p_max_attempts, p_window_seconds);
    insert into caissa_quota_private.receipts values (p_request_id,v_canonical,p_bucket,v_result,v_now);
    return v_result;
end;
$$;
revoke all on function public.consume_caissa_account_control_rate_limit_v2(text,text,integer,integer,text,text,text,uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.consume_caissa_account_control_rate_limit_v2(text,text,integer,integer,text,text,text,uuid)
    to service_role;
commit;
