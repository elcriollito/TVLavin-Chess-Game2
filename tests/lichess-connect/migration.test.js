import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const sql = fs.readFileSync(new URL('../../supabase/migrations/20261201015626_caissa_lichess_connect_s001.sql', import.meta.url), 'utf8');
const unlinkSql = fs.readFileSync(new URL('../../supabase/migrations/20261204010458_caissa_lichess_secure_unlink_hfx003.sql', import.meta.url), 'utf8');
test('server-only credential tables use RLS, explicit revokes, and provider-separated history', () => {
    for (const table of ['caissa_lichess_oauth_transactions', 'caissa_lichess_connections', 'caissa_external_games']) {
        assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'u'));
        assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, 'u'));
    }
    assert.match(sql, /check \(provider = 'lichess'\)/u);
    assert.doesNotMatch(sql, /grant .* to authenticated/u);
});

test('unlink migration preserves history, releases only the unique identifier, and secures atomic functions', () => {
    assert.match(unlinkSql, /status = 'unlinked'[\s\S]*lichess_user_id is null/u);
    assert.match(unlinkSql, /insert into public\.caissa_lichess_unlink_events/u);
    assert.match(unlinkSql, /pg_advisory_xact_lock/u);
    assert.match(unlinkSql, /LICHESS_STALE_OAUTH_CALLBACK/u);
    assert.match(unlinkSql, /update public\.caissa_lichess_oauth_transactions[\s\S]*consumed_at/u);
    assert.doesNotMatch(unlinkSql, /delete from public\.caissa_external_games/u);
    assert.match(sql, /lichess_user_id text not null unique/u);
    assert.doesNotMatch(unlinkSql, /drop constraint caissa_lichess_connections_lichess_user_id_key/u);
    for (const fn of ['caissa_lichess_begin_unlink', 'caissa_lichess_cancel_unlink',
        'caissa_lichess_complete_unlink', 'caissa_lichess_link_connection']) {
        assert.match(unlinkSql, new RegExp(`revoke all on function public\\.${fn}`, 'u'));
        assert.match(unlinkSql, new RegExp(`grant execute on function public\\.${fn}.*to service_role`, 'u'));
    }
});
