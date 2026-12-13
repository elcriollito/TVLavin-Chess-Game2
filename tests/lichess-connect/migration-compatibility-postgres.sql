\set ON_ERROR_STOP on
-- Run only in an empty disposable database with the Supabase roles installed.
begin;
\ir ../../supabase/migrations/20261201015626_caissa_lichess_connect_s001.sql

insert into public.caissa_lichess_connections (
    clerk_user_id, lichess_user_id, lichess_username, token_ciphertext, token_iv, token_tag, token_scopes
) values ('user_migration', 'migrationfixture', 'MigrationFixture', 'old-cipher', 'old-iv', 'old-tag', array['board:play']);

insert into public.caissa_lichess_oauth_transactions (
    state_hash, clerk_user_id, verifier_ciphertext, verifier_iv, verifier_tag, expires_at
) values (
    repeat('a', 64), 'user_migration', 'old-verifier', 'old-iv', 'old-tag', clock_timestamp() + interval '10 minutes'
);

\ir ../../supabase/migrations/20261204010458_caissa_lichess_secure_unlink_hfx003.sql

set local role service_role;
do $$
declare
    association public.caissa_lichess_connections%rowtype;
    original public.caissa_lichess_oauth_transactions%rowtype;
begin
    select * into strict association from public.caissa_lichess_connections where clerk_user_id = 'user_migration';
    select * into strict original from public.caissa_lichess_oauth_transactions where clerk_user_id = 'user_migration';
    if association.status <> 'connected' or association.token_ciphertext <> 'old-cipher'
        or association.token_scopes <> array['board:play'] or original.connection_version <> 0 then
        raise exception 'Migration did not preserve the legacy grant and OAuth row';
    end if;

    -- Old deployment's ordinary Disconnect statement works on the new schema.
    update public.caissa_lichess_connections
    set status = 'revoked', disconnected_at = clock_timestamp(), updated_at = clock_timestamp()
    where clerk_user_id = association.clerk_user_id and status = 'connected';

    begin
        perform public.caissa_lichess_link_connection(
            original.clerk_user_id, 'migrationfixture', 'MigrationFixture', 'stale-cipher', 'iv', 'tag',
            array['board:play'], null, '{}'::jsonb, original.connection_version, original.created_at
        );
        raise exception 'Pre-migration reconnect was accepted without a version stamp';
    exception when raise_exception then
        if sqlerrm <> 'LICHESS_STALE_OAUTH_CALLBACK' then raise; end if;
    end;

    perform public.caissa_lichess_link_connection(
        association.clerk_user_id, 'migrationfixture', 'MigrationFixture', 'new-cipher', 'iv', 'tag',
        array['board:play'], null, '{}'::jsonb, association.version, clock_timestamp()
    );
    if not exists (select from public.caissa_lichess_connections
        where clerk_user_id = association.clerk_user_id and status = 'connected'
            and version = association.version + 1 and token_ciphertext = 'new-cipher') then
        raise exception 'Fresh same-owner OAuth failed after migration';
    end if;
end;
$$;
reset role;

do $$
begin
    if has_table_privilege('anon', 'public.caissa_lichess_connections', 'SELECT')
        or has_table_privilege('authenticated', 'public.caissa_lichess_connections', 'SELECT')
        or has_function_privilege('authenticated',
            'public.caissa_lichess_link_connection(text,text,text,text,text,text,text[],timestamptz,jsonb,bigint,timestamptz)',
            'EXECUTE') then
        raise exception 'Migration exposed private Lichess data or RPC';
    end if;
end;
$$;
rollback;
