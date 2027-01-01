import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { claimResource } from '../api/_lib/resource-admission.js';
import { createScannerPublicRecognitionService } from '../api/_lib/scanner-public-recognition-service.js';
import { createScannerBetaRecognitionService } from '../api/_lib/scanner-beta-recognition-service.js';
import relay from '../api/lichess/games.js';
import push from '../api/library/push.js';
import pull from '../api/library/pull.js';
import remove from '../api/library/delete.js';

const env = {
    CAISSA_SHARED_ADMISSION_MODE: 'enforced',
    CAISSA_SHARED_ADMISSION_KEY: randomBytes(32).toString('base64url'),
    CAISSA_SCANNER_PUBLIC_STAGE: 'public-beta', CAISSA_SCANNER_BETA_STAGE: 'internal'
};
const req = { method: 'POST', body: {}, headers: { host: 'test.invalid', origin: 'https://test.invalid',
    'content-type': 'application/json' }, socket: { remoteAddress: '192.0.2.7' } };
const response = () => Object.assign(new EventEmitter(), {
    setHeader() {}, status(code) { this.code = code; return this; }, json(data) { this.data = data; return this; }
});

test('shared admission prevents implicit downgrade and never sends a raw principal or secret', async () => {
    for (const bad of [{ CAISSA_SHARED_ADMISSION_MODE: undefined }, { CAISSA_SHARED_ADMISSION_KEY: '' },
        { CAISSA_SHARED_ADMISSION_MODE: 'wrong' }, { CLERK_SECRET_KEY: env.CAISSA_SHARED_ADMISSION_KEY }]) {
        let touched = false;
        const result = await claimResource('library', 'private-example', 30,
            { env: { ...env, ...bad }, getDatabase() { touched = true; } });
        assert.equal(result.status, 503);
        assert.equal(touched, false);
    }
    const calls = [];
    const getDatabase = () => ({ rpc(name, args) { calls.push([name, args]); return { data: 'acquired' }; } });
    const lease = await claimResource('library', 'private-example', 30, { env, getDatabase });
    await lease.release();
    await lease.release();
    assert.equal(calls.length, 2);
    assert.equal(calls[0][1].p_ticket, calls[1][1].p_ticket);
    for (const value of ['private-example', env.CAISSA_SHARED_ADMISSION_KEY]) {
        assert.equal(JSON.stringify(calls).includes(value), false);
    }
});

test('both Scanner services retain a timed-out lease until native completion', async () => {
    for (const create of [createScannerPublicRecognitionService, createScannerBetaRecognitionService]) {
        const events = [];
        const work = Promise.withResolvers();
        const service = create({
            env, rateLimit: () => ({ allowed: true }), timeoutMs: 5, log() {},
            getDatabase: () => ({ rpc(name) { events.push(name); return { data: 'acquired' }; } }),
            infer: () => work.promise, authenticate: async () => ({ authenticated: false }),
            authorizeExperiment: async () => ({ ok: true, user: { id: 'synthetic' } })
        });
        assert.equal((await service.recognize(req, response())).code, 504);
        assert.deepEqual(events, ['caissa_claim_resource_s004']);
        assert.equal((await service.recognize(req, response())).code, 503);
        work.resolve({ metrics: {}, response: {} });
        await new Promise(resolve => setImmediate(resolve));
        assert.deepEqual(events, ['caissa_claim_resource_s004', 'caissa_release_resource_s004']);
    }
});

test('limited and unavailable backends deny expensive activity without fallback', async () => {
    for (const [data, status] of [['rate', 429], ['busy', 503], [null, 503]]) {
        let work = 0;
        const getDatabase = () => ({ rpc() { return { data }; }, from() { work++; } });
        const options = { env, getDatabase, getSupabase: getDatabase, log() {},
            verifyAuth: async () => ({ authenticated: true, userId: 'lab' }),
            rateLimit: () => ({ allowed: true }), infer() { work++; }, fetchImpl() { work++; },
            authenticate: async () => ({ authenticated: false }),
            authorizeExperiment: async () => ({ ok: true, user: { id: 'lab' } }) };
        for (const create of [createScannerPublicRecognitionService, createScannerBetaRecognitionService]) {
            assert.equal((await create(options).recognize(req, response())).code, status);
        }
        for (const route of [pull, push, remove, relay]) {
            const r = response();
            await route({ method: route === pull || route === relay ? 'GET' : 'POST', headers: {},
                query: { username: 'synthetic' }, body: { items: [{ type: 'position', localId: 1 }] } }, r, options);
            assert.equal(r.code, status);
        }
        assert.equal(work, 0);
    }
});

test('identical public relay requests coalesce and one disconnect leaves other subscribers intact', async () => {
    const pending = Promise.withResolvers();
    const started = Promise.withResolvers();
    let calls = 0;
    const request = { method: 'GET', headers: {}, query: { username: 'synthetic' } };
    const deps = { env: {}, rateLimit: () => ({ allowed: true }),
        fetchImpl: (_url, options) => { calls++; started.resolve(options.signal); return pending.promise; } };
    const r1 = response(), r2 = response();
    const a = relay(request, r1, deps), b = relay(request, r2, deps);
    const signal = await started.promise;
    r1.emit('close');
    await a;
    assert.equal(r1.code, undefined);
    assert.equal(signal.aborted, false);
    pending.resolve(Response.json({ pgn: 'sample' }));
    await b;
    assert.equal(r2.code, 200);
    assert.equal(calls, 1);
});
