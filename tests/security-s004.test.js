import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import deleteHandler from '../api/library/delete.js';
import pullHandler from '../api/library/pull.js';
import pushHandler from '../api/library/push.js';
import { fetchLichessGames } from '../api/_lib/lichess-games.js';

function response() {
    return { headers: {}, setHeader(k, v) { this.headers[k] = v; },
        status(s) { this.statusCode = s; return this; }, json(body) { this.body = body; return this; } };
}
const verifyAuth = async () => ({ authenticated: true, userId: 'private-fixture-owner' });

test('library deletion does not silently treat unknown types as positions or truncate lists', async () => {
    for (const items of [[{ type: 'mistake', localId: 1 }], [{ type: 'collection' }],
        Array(201).fill({ type: 'position', localId: 3 }), [{ type: 'position', localId: {} }]]) {
        for (const [route, body] of [[deleteHandler, { items }], [pushHandler, { deletions: items }]]) {
            let accessed = false;
            const res = response();
            await route({ headers: {}, method: 'POST', body }, res, { verifyAuth, getSupabase() { accessed = true; } });
            assert.equal(accessed, false);
            assert.ok([400, 413].includes(res.statusCode));
        }
    }
});

test('library private reads never acknowledge partial data or log subject, query and database text', async t => {
    const logs = [];
    for (const method of ['log', 'error']) t.mock.method(console, method, entry => logs.push(entry));
    const query = { select() { return this; }, eq() { return this; }, gte() { return this; },
        order() { return this; }, single() { return { data: { id: 'owner' } }; },
        limit() { return { error: new Error('private-fixture-text') }; } };
    const res = response();
    await pullHandler({ headers: {}, method: 'GET', query: { since: '2026-01-01T00:00:00.000Z' } }, res,
        { verifyAuth, getSupabase: () => ({ from: () => query }) });
    assert.equal(res.statusCode, 503);
    assert.match(res.headers['Cache-Control'], /private, no-store/);
    assert.doesNotMatch(logs.join(), /private-fixture|2026-01-01/);
});

test('worker excludes close reasons, external messages and raw origins from logs', () => {
    const worker = readFileSync('gateway/fics-cloudflare-worker/src/worker.js', 'utf8');
    for (const line of worker.split('\n').filter(x => /\blog\(sessionId,/u.test(x))) {
        assert.doesNotMatch(line, /event\.reason|\.message|origin|event\.data|\$\{host\}/u);
    }
});

test('Lichess request remains pinned to origin and rejects non-JSON media types', async () => {
    let redirect;
    const r = await fetchLichessGames({ username: 'synthetic' }, { fetchImpl: async (_url, opts) => {
        redirect = opts.redirect;
        return new Response('{}', { headers: { 'content-type': 'text/html; description=json' } });
    } });
    assert.equal(redirect, 'error');
    assert.equal(r.status, 502);
});

test('storage quota and partial writes return generic errors without confirming synchronization', async t => {
    t.mock.method(console, 'error', () => {});
    for (const [message, status] of [['LIBRARY_QUOTA_EXCEEDED', 409], ['sensitive database text', 503]]) {
        const builder = { select() { return this; }, eq() { return this; }, single() { return { data: { id: 'owner' } }; },
            upsert() { return { error: { message } }; } };
        const res = response();
        await pushHandler({ method: 'POST', headers: {}, body: { positions: [{ localId: 1, fen: 'test' }] } }, res,
            { verifyAuth, getSupabase: () => ({ from: () => builder }) });
        assert.equal(res.statusCode, status);
        assert.equal(res.body.synced, undefined);
        assert.doesNotMatch(JSON.stringify(res.body), /sensitive|owner/);
    }
});
