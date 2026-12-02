import assert from 'node:assert/strict';
import test from 'node:test';
import { validateChallenge, validateSeek, validGameId, validMove } from '../../api/_lib/lichess-board-policy.js';

test('public seeks reject Board API blitz while accepting rapid and correspondence', () => {
    assert.equal(validateSeek({ time: 5, increment: 0 }).code, 'LICHESS_MATCHMAKING_REQUIRES_RAPID');
    assert.equal(validateSeek({ time: 10, increment: 0, rated: true }).ok, true);
    assert.equal(validateSeek({ days: 3 }).ok, true);
    assert.equal(validateSeek({ days: 4 }).ok, false);
});

test('direct challenges permit documented blitz clocks and validate identifiers', () => {
    assert.equal(validateChallenge({ username: 'Friend_1', limit: 180, increment: 2 }).ok, true);
    assert.equal(validateChallenge({ username: '../bad', limit: 180, increment: 2 }).ok, false);
    assert.equal(validGameId('abcdEF12'), true);
    assert.equal(validMove('e7e8q'), true);
    assert.equal(validMove('../e4'), false);
});
