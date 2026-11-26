import test from 'node:test';
import assert from 'node:assert/strict';
import {
    calculateDailyStandings,
    selectDailyQualifiers
} from '../../api/_lib/online-daily.js';

test('a duplicate result contributes once to points and Sonneborn-Berger', () => {
    const members = [{ id: 'A', seed: 1 }, { id: 'B', seed: 2 }, { id: 'C', seed: 3 }];
    const games = [['ab', 'A', 'B'], ['bc', 'B', 'C'], ['ca', 'C', 'A']]
        .map(([id, whiteUserId, blackUserId]) => ({
            id, whiteUserId, blackUserId, result: '1-0'
        }));
    const summary = rows => rows.map(row => [
        row.id, row.points, row.played, row.sonnebornBerger, row.rank
    ]);
    const expected = [['A', 1, 2, 1, 1], ['B', 1, 2, 1, 2], ['C', 1, 2, 1, 3]];
    assert.deepEqual(summary(calculateDailyStandings(members, games)), expected);
    const duplicate = calculateDailyStandings(members, [...games, { ...games[1] }]);
    assert.deepEqual(summary(duplicate), expected);
    assert.deepEqual(selectDailyQualifiers(duplicate, 1), ['A']);
});
