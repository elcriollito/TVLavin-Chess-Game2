import assert from 'node:assert/strict';
import test from 'node:test';
import { projectGame } from '../../js/online/lichess-provider.js';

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
