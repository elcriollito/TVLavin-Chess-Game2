import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getSupabase, getSupabaseServerKey, serverConfigured } from '../api/_lib/supabase.js';

const modern = () => ['sb', 'secret', randomBytes(32).toString('base64url')].join('_');
const legacy = (alg, role) => [Buffer.from(JSON.stringify({ alg })).toString('base64url'),
    Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.');

test('unsigned, blank, malformed and public classes cannot become legacy server credentials', () => {
    for (const value of [legacy('none', 'service_role'), legacy('HS256', 'anon'), 'broken',
        legacy('HS256', 'service_role') + ' ', legacy('HS256', 'service_role').replace(/signature$/, '')]) {
        assert.throws(() => getSupabaseServerKey({ SUPABASE_SERVICE_ROLE_KEY: value }));
    }
    assert.equal(serverConfigured({ SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: '' }), false);
});

test('conflicting projects, userinfo, insecure and non-origin URLs fail before client setup', () => {
    const env = { SUPABASE_SECRET_KEY: modern() };
    for (const url of ['http://example.invalid', 'https://user@example.invalid', 'https://example.invalid/path',
        'https://example.invalid?x', 'https://example.invalid#x']) {
        assert.equal(serverConfigured({ ...env, SUPABASE_URL: url }), false);
    }
    assert.equal(serverConfigured({ ...env, SUPABASE_URL: 'https://example.invalid',
        NEXT_PUBLIC_SUPABASE_URL: 'https://different.invalid' }), false);
});

test('a warm worker never returns a cached client for changed, removed or broken credentials', () => {
    const names = ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY',
        'SUPABASE_SERVICE_ROLE_KEY', 'CAISSA_SUPABASE_KEY_MODE'];
    const saved = names.map(k => [k, process.env[k]]);
    try {
        for (const k of names) delete process.env[k];
        process.env.SUPABASE_URL = 'https://example.invalid';
        process.env.SUPABASE_SERVICE_ROLE_KEY = legacy('HS256', 'service_role');
        const first = getSupabase();
        assert.equal(first, getSupabase());
        process.env.SUPABASE_SECRET_KEY = modern();
        const second = getSupabase();
        assert.notEqual(first, second);
        process.env.SUPABASE_SECRET_KEY = modern();
        assert.notEqual(second, getSupabase());
        process.env.SUPABASE_SECRET_KEY = 'bad';
        assert.throws(() => getSupabase());
        process.env.CAISSA_SUPABASE_KEY_MODE = 'modern';
        delete process.env.SUPABASE_SECRET_KEY;
        assert.throws(() => getSupabase());
    } finally {
        for (const [k, v] of saved) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
});
