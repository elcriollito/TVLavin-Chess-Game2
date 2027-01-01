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

// Each limit() represents a separate read. A write can commit between them.
function libraryReads(read) {
    return { from(table) {
        let since, options;
        return {
            select(_columns, settings) { options = settings; return this; },
            eq() { return this; }, single() { return { data: { id: 'owner' } }; },
            gte(_key, value) { since = value; return this; }, order() { return this; },
            limit(max) { return read(table, since, max, options); }
        };
    } };
}

test('library watermark precedes both reads and replays a concurrent position inclusively', async t => {
    const start = Date.parse('2026-01-01T00:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now: start });
    const rows = [];
    const db = libraryReads((table, since) => {
        const data = table === 'library_positions' ? rows.filter(p => Date.parse(p.synced_at) >= Date.parse(since)) : [];
        if (table === 'library_positions' && !rows.length) {
            rows.push({ local_id: 'concurrent', synced_at: new Date().toISOString() });
            t.mock.timers.tick(500);
        }
        return { data, count: data.length };
    });
    const pull = async since => {
        const res = response();
        await pullHandler({ method: 'GET', headers: {}, query: { since } }, res, { verifyAuth, getSupabase: () => db });
        assert.equal(res.statusCode, 200);
        return res.body;
    };
    const first = await pull('0');
    assert.deepEqual(first.positions, []);
    assert.equal(Date.parse(first.serverTime), start);
    assert.deepEqual((await pull(first.serverTime)).positions, rows);
});

test('library refuses truncated or unconfirmed lists without returning rows or a watermark', async () => {
    for (const target of ['library_positions', 'library_collections']) {
        for (const issue of ['overflow', 'upstream-cap', 'unknown-count', 'complete']) {
            const db = libraryReads((table, _since, max, options) => {
                if (table !== target) return { data: [], count: 0 };
                const length = issue === 'overflow' || issue === 'complete' ? max : 1;
                const count = issue === 'unknown-count' ? null : length + Number(issue !== 'complete');
                return { data: Array(length).fill({ local_id: 'fixture' }), count: options?.count === 'exact' ? count : null };
            });
            const res = response();
            await pullHandler({ method: 'GET', headers: {} }, res, { verifyAuth, getSupabase: () => db });
            if (issue === 'complete') {
                assert.equal(res.statusCode, 200);
                assert.equal(res.body.complete, true);
            } else {
                assert.ok([409, 503].includes(res.statusCode));
                assert.equal(res.body.positions, undefined);
                assert.equal(res.body.collections, undefined);
                assert.equal(res.body.serverTime, undefined);
            }
        }
    }
});
