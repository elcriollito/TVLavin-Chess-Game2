import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../../api/cron/chronicles-s003.js';
import { authorizeChroniclesScheduler, resolveChroniclesProduction } from '../../api/_lib/chronicles-production.js';

const front = Buffer.from('clerk.caissa-chess.org$').toString('base64url');
const ref = 'jczauvkfkweuvdpurpem';
const role = 'caissa_chronicles_s003_production';
const baseEnv = {
    VERCEL_ENV: 'production',
    VERCEL_PROJECT_ID: 'prj_SU3FQKbxjztMccLO5TYBSpU6XvDf',
    SUPABASE_URL: 'https://' + ref + '.supabase.co',
    CAISSA_CHRONICLES_PRODUCTION: '1',
    CAISSA_CLERK_AUTHORITY: 'production',
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_live_' + front,
    CLERK_SECRET_KEY: 'sk_live_' + 'fixture',
    CAISSA_CHRONICLES_DATABASE_URL: 'postgresql://' + role + ':fixture@db.' + ref + '.supabase.co:5432/postgres'
};

test('production adapter requires the authoritative deployment, backend, Live Clerk and named low-privilege role', () => {
    assert.ok(resolveChroniclesProduction(baseEnv));
    assert.ok(resolveChroniclesProduction({ ...baseEnv, CAISSA_CHRONICLES_DATABASE_URL:
        'postgresql://' + role + '.' + ref + ':fixture@aws-1-us-east-1.pooler.supabase.com:5432/postgres' }));
    for (const override of [
        { VERCEL_ENV: 'preview' }, { VERCEL_PROJECT_ID: 'wrong' }, { CAISSA_CHRONICLES_PRODUCTION: '0' },
        { SUPABASE_URL: 'https://imtwlzicxaaqjyvrkdsv.supabase.co' }, { CAISSA_CLERK_AUTHORITY: 'legacy_development' },
        { CLERK_SECRET_KEY: 'sk_test_' + 'fixture' }, { NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_live_' + Buffer.from('other.invalid$').toString('base64url') },
        { CAISSA_CHRONICLES_DATABASE_URL: baseEnv.CAISSA_CHRONICLES_DATABASE_URL.replace(role, 'postgres') },
        { CAISSA_CHRONICLES_DATABASE_URL: baseEnv.CAISSA_CHRONICLES_DATABASE_URL + '?sslmode=disable' },
        { CAISSA_CHRONICLES_DATABASE_URL: baseEnv.CAISSA_CHRONICLES_DATABASE_URL.replace(ref, 'imtwlzicxaaqjyvrkdsv') }
    ]) assert.equal(resolveChroniclesProduction({ ...baseEnv, ...override }), null);
});

test('scheduled worker is POST-only and unavailable without the production adapter', async () => {
    const response = {
        headers: new Map(),
        setHeader(key, value) { this.headers.set(key, value); },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; }
    };
    await handler({ method: 'GET', headers: {} }, response);
    assert.deepEqual([response.statusCode, response.headers.get('Allow')], [405, 'POST']);
    await handler({ method: 'POST', headers: {} }, response);
    assert.deepEqual([response.statusCode, response.body.code], [404, 'NOT_FOUND']);
    const token = 'x'.repeat(43);
    assert.equal(authorizeChroniclesScheduler('Bearer ' + token, token), true);
    for (const bearer of [undefined, 'Bearer wrong', 'Bearer ' + 'y'.repeat(43), 'Basic ' + token]) {
        assert.equal(authorizeChroniclesScheduler(bearer, token), false);
    }
    assert.equal(authorizeChroniclesScheduler('Bearer short', 'short'), false);
});
