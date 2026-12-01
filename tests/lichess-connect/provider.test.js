import assert from 'node:assert/strict';
import test from 'node:test';
import { createLichessProvider, projectGame } from '../../js/lichess/lichess-provider.js';

test('game stream projection makes Lichess authoritative state usable by the CAISSA board', () => {
    const projected = projectGame({ id: 'abcdEF12', initialFen: 'startpos', rated: true,
        white: { id: 'alice', name: 'Alice', rating: 1600 }, black: { id: 'bob', name: 'Bob', rating: 1700 } },
    { type: 'gameState', moves: 'e2e4 e7e5 g1f3', wtime: 590000, btime: 600000, winc: 1000, binc: 1000, status: 'started' },
    { username: 'Alice' });
    assert.equal(projected.provider, 'lichess');
    assert.equal(projected.playerColor, 'white');
    assert.equal(projected.turn, 'black');
    assert.deepEqual(projected.moves.map(move => move.san), ['e4', 'e5', 'Nf3']);
    assert.match(projected.fen, / b /);
});

test('a game stream resumes from the new authoritative snapshot and stops on game over', async () => {
    let requests = 0;
    const games = [];
    const provider = createLichessProvider({
        tokenProvider: async () => 'mock',
        fetchImpl: async () => {
            requests++;
            const full = {
                type: 'gameFull', id: 'abcdEF12', initialFen: 'startpos',
                state: { status: requests === 1 ? 'started' : 'mate', moves: requests === 1 ? '' : 'e2e4' }
            };
            return new Response(JSON.stringify(full) + '\n');
        },
        onGame: game => games.push(game)
    });
    try {
        const first = provider.openGame('abcdEF12');
        await provider.openGame('abcdEF12');
        await first;
        assert.equal(requests, 2);
        assert.deepEqual(games.map(game => [game.status, game.moves.length]), [['active', 0], ['completed', 1]]);
    } finally { provider.dispose(); }
});

test('cancelling a seek while its request opens does not report an error', async () => {
    const states = [];
    const provider = createLichessProvider({
        tokenProvider: async () => 'mock',
        fetchImpl: async (_, { signal }) => {
            assert.equal(signal.aborted, true);
            throw new DOMException('Aborted', 'AbortError');
        },
        onSearching: searching => states.push(searching)
    });
    try {
        const seek = provider.seek({ time: 10, increment: 0 });
        provider.cancelSeek();
        await seek;
        assert.deepEqual(states, [true, false]);
    } finally { provider.dispose(); }
});
