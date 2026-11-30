import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startChroniclesLocal } from '../../scripts/chronicles-local.mjs';
import { createChroniclesHandler, createChroniclesReader } from '../../api/_lib/chronicles-read.js';
import { createPostgresChroniclesReader } from '../../api/_lib/chronicles-postgres-read.js';
import { assembleFinalTournamentResult } from '../../api/_lib/online-tournament-chronicles.js';

async function personalHistory({ authenticate, query, params = '' }) {
    const reader = createPostgresChroniclesReader({ authenticate, query });
    const res = {
        setHeader() {},
        end(body) { this.body = JSON.parse(body); }
    };
    await createChroniclesHandler({ reader })({
        method: 'GET', url: '/api/tournament-chronicles?view=personal' + params
    }, res);
    return { status: res.statusCode, data: res.body };
}

test('personal history returns an empty result for a verified session with no visible participant', async () => {
    const queries = [];
    const response = await personalHistory({
        authenticate: async () => ({ authenticated: true, userId: 'clerk-a' }),
        query: async (_sql, values) => {
            queries.push(values);
            return { rows: [] };
        },
        params: '&subject=clerk-b&participantId=user-b'
    });
    assert.deepEqual(response, { status: 200, data: { events: [] } });
    assert.deepEqual(queries, [['clerk-a']]);
});

test('personal history denies missing and invalid sessions without querying PostgreSQL', async () => {
    for (const session of [null, { authenticated: false, status: 401, code: 'INVALID_TOKEN' }]) {
        assert.deepEqual(await personalHistory({
            authenticate: async () => session,
            query: async () => assert.fail('Unauthenticated history must not touch PostgreSQL'),
            params: '&subject=clerk-b&participantId=user-b'
        }), { status: 401, data: { error: 'Sign in to see My Tournaments.' } });
    }
});

test('personal history preserves service errors from verification, identity lookup and result lookup', async () => {
    for (const failure of ['verification', 'identity', 'results']) {
        const response = await personalHistory({
            authenticate: async () => failure === 'verification'
                ? { authenticated: false, status: 503 }
                : { authenticated: true, userId: 'clerk-a' },
            query: async (_sql, values) => {
                if (failure === 'identity' || values[0] === 'personal') throw new Error('Private database error');
                return { rows: [{ id: 'user-a' }] };
            }
        });
        assert.deepEqual(response, {
            status: 503, data: { error: 'Tournament Chronicles is temporarily unavailable.' }
        });
    }
});

test('personal history uses the verified participant in both SQL and the final projection', async () => {
    const fixture = JSON.parse(readFileSync(new URL('../fixtures/tournament-chronicles/arena-completed.json', import.meta.url), 'utf8'));
    const { result: snapshot } = assembleFinalTournamentResult(fixture, { capturedAt: '2026-11-25T15:00:00Z' });
    const tournamentId = '010e17bb-0dc4-4b66-9bb4-7e90d281bfa3';
    const queries = [];
    const response = await personalHistory({
        authenticate: async () => ({ authenticated: true, userId: 'clerk-a' }),
        query: async (sql, values) => {
            queries.push(values);
            if (values[0] === 'clerk-a') return { rows: [{ id: 'user-a' }] };
            if (values[0] === 'personal') {
                assert.match(sql, /jsonb_build_object\('participantId', \$2::uuid::text\)/u);
                return { rows: [{ tournamentId }] };
            }
            return { rows: [{ snapshot }] };
        },
        params: '&subject=clerk-b&participantId=user-b&userId=user-b'
    });
    assert.equal(response.status, 200);
    assert.deepEqual(queries, [['clerk-a'], ['personal', 'user-a', null, null], [tournamentId, 'user-a']]);
    assert.deepEqual(response.data.events.map(event => event.standings[0].rank), [1]);
});

test('fixture archive filters before paging and isolates private responses by session', async t => {
    const server = await startChroniclesLocal({ port: 0 });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const get = (params, cookie) => fetch(origin + '/api/tournament-chronicles?' + params, { headers: cookie ? { cookie } : {} });
    const page = await (await get('')).json();
    const next = await (await get('cursor=' + encodeURIComponent(page.nextCursor))).json();
    assert.equal(page.events.length, 8);
    assert.ok(!next.events.some(row => page.events.some(previous => previous.tournamentId === row.tournamentId)));
    const arena = await (await get('format=arena&classification=community&pace=Blitz&q=Autumn&date=2026-11-20')).json();
    assert.deepEqual(arena.events.map(row => row.tournamentId), ['arena-001']);

    assert.equal((await get('view=personal&subject=user-a')).status, 401);
    const personal = await get('view=personal&subject=user-b', 'fixture_subject=ada');
    assert.match(personal.headers.get('cache-control'), /no-store/u);
    assert.equal(personal.headers.get('vary'), 'Cookie, Authorization');
    const [ada, bela] = await Promise.all([personal.json(), get('view=personal', 'fixture_subject=bela').then(r => r.json())]);
    assert.equal(ada.events.find(row => row.tournamentId === 'arena-001').standings[0].rank, 1);
    assert.equal(bela.events.find(row => row.tournamentId === 'arena-001').standings[0].rank, 2);
    const revoked = await (await get('view=detail&id=arena-001', 'fixture_permissions=revoked')).json();
    assert.equal(revoked.games[0].ref, null);
    assert.equal(revoked.games[0].result, '1-0');
    assert.equal((await get('view=game&id=sample-arena-game', 'fixture_permissions=revoked')).status, 404);
});

test('normal data-unavailable mode exposes neither local accounts nor synthetic results', async t => {
    const server = await startChroniclesLocal({ port: 0, fixtures: false });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const response = await fetch(origin + '/api/tournament-chronicles');
    assert.equal(response.status, 503);
    assert.equal((await response.json()).fixture, undefined);
    assert.equal((await fetch(origin + '/__chronicles/session/ada')).status, 404);
    assert.equal((await fetch(origin + '/tests/fixtures/tournament-chronicles/arena-completed.json')).status, 404);
});

test('Daily reads current lifecycle transitions and handles an empty directory', async () => {
    const row = { tournamentId: 'daily-one', name: 'Daily', format: 'daily', status: 'scheduled' };
    let records = [row];
    const reader = createChroniclesReader({
        readEvents: async () => records, readSnapshot: async () => null
    });
    const read = () => reader({ method: 'GET' }, new URL('http://localhost/?view=daily'));
    for (const [status, expected] of [['scheduled', 'upcoming'], ['registration_open', 'open'],
        ['active', 'active'], ['finishing', 'active'], ['completed', 'completed']]) {
        row.status = status;
        assert.equal((await read()).data.events[0].lifecycle, expected);
    }
    records = [];
    assert.deepEqual((await read()).data.events, []);
});
