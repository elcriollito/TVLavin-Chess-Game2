import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const sql = fs.readFileSync(new URL('../../supabase/migrations/20261201015626_caissa_lichess_connect_s001.sql', import.meta.url), 'utf8');
test('server-only credential tables use RLS, explicit revokes, and provider-separated history', () => {
    for (const table of ['caissa_lichess_oauth_transactions', 'caissa_lichess_connections', 'caissa_external_games']) {
        assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, 'u'));
        assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, 'u'));
    }
    assert.match(sql, /check \(provider = 'lichess'\)/u);
    assert.doesNotMatch(sql, /grant .* to authenticated/u);
});
