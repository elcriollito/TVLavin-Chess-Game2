import test from 'node:test';
import assert from 'node:assert/strict';
import { startChroniclesLocal } from '../../scripts/chronicles-local.mjs';
import { createChroniclesReader } from '../../api/_lib/chronicles-read.js';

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
