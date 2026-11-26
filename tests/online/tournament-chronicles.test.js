import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    assembleFinalTournamentResult,
    validateFinalTournamentResult
} from '../../api/_lib/online-tournament-chronicles.js';

const CAPTURED_AT = '2026-11-25T15:00:00Z';
const fixture = name => JSON.parse(readFileSync(
    new URL(`../fixtures/tournament-chronicles/${name}.json`, import.meta.url), 'utf8'
));
const assemble = input => assembleFinalTournamentResult(input, { capturedAt: CAPTURED_AT });
const codes = assembled => assembled.diagnostics.map(row => row.code);

test('assembles an Arena snapshot from persisted ranks and scored game links', () => {
    const assembled = assemble(fixture('arena-completed'));
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.deepEqual(assembled.result.standings[0].rows.map(row => row.participantId),
        ['user-a', 'user-b', 'user-c']);
    assert.deepEqual(assembled.result.standings[0].rows.map(row => row.pointsHalfUnits), [8, 2, 2]);
    assert.deepEqual(assembled.result.games.map(row => row.gameId),
        ['arena-game-1', 'arena-game-2', 'arena-game-3']);
    assert.equal(assembled.result.games[1].publicGameRef, null);
    assert.equal(assembled.result.games[1].whitePointsHalfUnits, 4);
    assert.equal(assembled.result.podium, null);
    assert.equal(assembled.result.podiumPolicy.status, 'pending-owner-approval');
    assert.match(assembled.result.inputDigest, /^[a-f0-9]{64}$/u);
});

test('assembles Daily exact units and preserves its persisted final ordering', () => {
    const assembled = assemble(fixture('daily-completed'));
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.deepEqual(assembled.result.standings[0].rows.map(row => [
        row.participantId, row.pointsHalfUnits, row.sonnebornBergerQuarterUnits, row.rank
    ]), [
        ['user-a', 5, 18, 1],
        ['user-b', 4, 14, 2],
        ['user-c', 3, 14, 3]
    ]);
    assert.deepEqual(assembled.result.podiumPolicy.questions,
        ['played-game eligibility', 'multiple terminal Daily groups']);
});

test('multiple terminal Daily groups remain documented without an inferred podium', () => {
    const source = fixture('daily-completed');
    const secondGroup = structuredClone(source.groups[0]);
    secondGroup.id = 'daily-group-final-b';
    secondGroup.groupNumber = 2;
    const secondGames = source.games.map(game => ({
        ...structuredClone(game), id: `${game.id}-b`, groupId: secondGroup.id
    }));
    source.groups.push(secondGroup);
    source.games.push(...secondGames);
    const assembled = assemble(source);
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.equal(assembled.result.standings.length, 2);
    assert.equal(assembled.result.playedCount, 3);
    assert.equal(assembled.result.podium, null);
    assert.ok(assembled.result.podiumPolicy.questions.includes('multiple terminal Daily groups'));
});

test('canonicalization makes input order and identical retries digest-stable', () => {
    const source = fixture('daily-completed');
    const first = assemble(source);
    const reordered = structuredClone(source);
    reordered.groups[0].members.reverse();
    reordered.games.reverse();
    reordered.games.push(structuredClone(reordered.games[0]));
    reordered.games[0].publicGameRef = 'permission-dependent-reference';
    const second = assemble(reordered);
    assert.equal(second.ok, true, JSON.stringify(second.diagnostics));
    assert.equal(second.result.inputDigest, first.result.inputDigest);
});

test('contradictory duplicate game evidence retains certification', () => {
    const source = fixture('daily-completed');
    source.games.push({ ...source.games[0], result: '0-1', whitePoints: 0, blackPoints: 2 });
    const assembled = assemble(source);
    assert.equal(assembled.ok, false);
    assert.equal(assembled.result, null);
    assert.ok(codes(assembled).includes('CONTRADICTORY_GAME_DUPLICATE'));
});

test('Daily verifies persisted Sonneborn-Berger against distinct scored game links', () => {
    const source = fixture('daily-completed');
    source.groups[0].members[0].tieBreak += 0.25;
    assert.ok(codes(assemble(source)).includes('DAILY_TIE_BREAK_MISMATCH'));
});

test('partial, cancelled, empty, and inconsistent captures are rejected', () => {
    const active = fixture('arena-completed');
    active.tournament.status = 'finishing';
    assert.ok(codes(assemble(active)).includes('TOURNAMENT_NOT_COMPLETED'));

    const cancelled = fixture('arena-completed');
    cancelled.tournament.status = 'cancelled';
    assert.ok(codes(assemble(cancelled)).includes('TOURNAMENT_NOT_COMPLETED'));

    const empty = fixture('arena-completed');
    empty.participants = [];
    empty.games = [];
    assert.ok(codes(assemble(empty)).includes('EMPTY_STANDINGS'));

    const unscored = fixture('arena-completed');
    unscored.games[0].scoredAt = null;
    assert.ok(codes(assemble(unscored)).includes('COMPLETED_GAME_NOT_SCORED'));

    const wrongGroup = fixture('daily-completed');
    wrongGroup.games[0].groupId = 'not-a-persisted-group';
    assert.ok(codes(assemble(wrongGroup)).includes('GAME_SCOPE_MISMATCH'));

    const wrongRound = fixture('daily-completed');
    wrongRound.games[0].roundNumber = 1;
    assert.ok(codes(assemble(wrongRound)).includes('GAME_SCOPE_MISMATCH'));
});

test('Arena deadline aborts are audit-preserved and never scored', () => {
    const source = fixture('arena-completed');
    source.tournament.finishingPolicy = 'abort_at_deadline';
    source.tournament.endsAt = source.tournament.completedAt;
    source.games.push({
        id: 'arena-deadline-abort', whiteUserId: 'user-a', blackUserId: 'user-b',
        status: 'aborted', result: null, termination: 'tournament_deadline',
        completedAt: source.tournament.completedAt, scoredAt: null,
        whitePoints: null, blackPoints: null, publicGameRef: null
    });
    const assembled = assemble(source);
    assert.equal(assembled.ok, true, JSON.stringify(assembled.diagnostics));
    assert.equal(assembled.result.games.find(row => row.gameId === 'arena-deadline-abort').counted, false);

    source.games[0].completedAt = source.tournament.endsAt;
    assert.ok(codes(assemble(source)).includes('GAME_AT_OR_AFTER_DEADLINE'));
});

test('official classification conflicts and unverified series block certification', () => {
    const conflict = fixture('daily-completed');
    conflict.identity.source = 'community';
    assert.ok(codes(assemble(conflict)).includes('IDENTITY_SOURCE_CONFLICT'));

    const unverified = fixture('daily-completed');
    unverified.identity.seriesId = null;
    assert.ok(codes(assemble(unverified)).includes('OFFICIAL_SERIES_UNVERIFIED'));
});

test('the validator detects later mutation of certified evidence', () => {
    const result = structuredClone(assemble(fixture('arena-completed')).result);
    result.name = 'Mutated after capture';
    assert.ok(validateFinalTournamentResult(result).some(row => row.code === 'INPUT_DIGEST_MISMATCH'));
    result.podium = [];
    assert.ok(validateFinalTournamentResult(result).some(row => row.code === 'PODIUM_POLICY_PENDING'));
});
