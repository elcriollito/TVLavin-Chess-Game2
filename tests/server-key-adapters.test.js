import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createInsightsHandler } from '../api/_lib/insights-handlers.js';
import { insightsDependencies } from '../api/_lib/insights-runtime.js';
import { createPlayBetaStore } from '../api/_lib/play-beta-store.js';
import { createScannerPublicSupabaseStore } from '../api/_lib/scanner-public-store.js';

test('Supabase SDK uses the selected server key and owner filters across a warm rotation', async t => {
    const env = { SUPABASE_URL: 'https://aqizagaskicotorfpwfn.supabase.co',
        CAISSA_SUPABASE_KEY_MODE: 'modern', VERCEL_ENV: 'preview',
        SUPABASE_SERVICE_ROLE_KEY: undefined, NEXT_PUBLIC_SUPABASE_URL: undefined,
        CAISSA_INSIGHTS_QA: undefined, SUPABASE_SECRET_KEY: undefined };
    const initial = Object.keys(env).map(k => [k, process.env[k]]);
    t.after(() => {
        for (const [k, v] of initial) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    });
    for (const [k, v] of Object.entries(env)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }

    const seen = [];
    let user;
    t.mock.method(globalThis, 'fetch', async (input, options) => {
        const url = new URL(input);
        assert.equal(url.origin, env.SUPABASE_URL);
        assert.ok(new Headers(options.headers).get('apikey') === process.env.SUPABASE_SECRET_KEY);
        const route = url.pathname.split('/').pop();
        seen.push(route);
        const json = value => Response.json(value);
        if (route === 'users') {
            assert.equal(url.searchParams.get('clerk_id'), 'eq.' + user);
            return json([{ id: 'owner-' + user }]);
        }
        if (route === 'insight_reports') {
            assert.equal(url.searchParams.get('user_id'), 'eq.owner-' + user);
            return json([]);
        }
        if (route === 'read_scanner_owned_snapshot') {
            assert.deepEqual(JSON.parse(options.body), { p_user_id: 'owner-' + user, p_scan_id: 'scan' });
            return json([{ scan: user }]);
        }
        if (route === 'get_play_beta_program') return json([{ enabled: false }]);
        assert.fail('unexpected SDK action');
    });
    const handler = createInsightsHandler('list', { ...insightsDependencies,
        authenticate: async () => ({ authenticated: true, userId: user }),
        rate: () => ({ allowed: true }), log: { error() {}, warn() {} } });
    for (user of ['a', 'b']) {
        process.env.SUPABASE_SECRET_KEY = ['sb', 'secret', randomBytes(32).toString('base64url')].join('_');
        const res = { setHeader() {}, status(v) { this.code = v; return this; }, json(v) { this.body = v; } };
        await handler({ method: 'GET', headers: {} }, res);
        assert.equal(res.code, 200);
        assert.deepEqual(res.body.reports, []);
        assert.equal(JSON.stringify(res.body).includes(process.env.SUPABASE_SECRET_KEY), false);
        assert.deepEqual(await createPlayBetaStore().program(), { enabled: false });
        assert.deepEqual(await createScannerPublicSupabaseStore().getScan('scan', 'owner-' + user), { scan: user });
    }
    const calls = ['users', 'insight_reports', 'get_play_beta_program', 'read_scanner_owned_snapshot'];
    assert.deepEqual(seen, [...calls, ...calls]);
});
