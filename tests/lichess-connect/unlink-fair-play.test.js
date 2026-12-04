import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileKnownLichessGames } from '../../js/lichess/lichess-fair-play.js';

test('known game markers survive missing, active, or mismatched public exports', async () => {
    const gameId = 'Abcd1234';
    const account = 'original';
    const gate = {
        scopedGames: () => [{ account, gameId }],
        clear: () => assert.fail('An unverified game must retain its Fair Play marker')
    };
    const samples = [
        new Response(null, { status: 404 }),
        Response.json({ id: gameId, status: 'started', players: { white: { user: { id: account } } } }),
        Response.json({ id: 'Abcd4321', status: 'mate', players: { white: { user: { id: account } } } }),
        Response.json({ id: gameId, status: 'mate', players: { white: { user: { id: 'other' } } } })
    ];
    for (const response of samples) {
        await reconcileKnownLichessGames(gate, { fetchImpl: async () => response });
    }
});

test('only the positively identified terminal game clears its own account marker without a token', async () => {
    const cleared = [];
    const gate = {
        scopedGames: () => [{ account: 'original', gameId: 'Abcd1234' }],
        clear: (...args) => cleared.push(args)
    };
    await reconcileKnownLichessGames(gate, {
        fetchImpl: async (url, options) => {
            assert.equal(new URL(url).pathname, '/game/export/Abcd1234');
            assert.equal(options.credentials, 'omit');
            assert.equal(options.referrerPolicy, 'no-referrer');
            return Response.json({ id: 'Abcd1234', status: 'mate', players: { black: { user: { id: 'original' } } } });
        }
    });
    assert.deepEqual(cleared, [['Abcd1234', 'original']]);
});
