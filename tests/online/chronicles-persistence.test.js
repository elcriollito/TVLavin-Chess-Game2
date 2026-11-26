import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createChroniclesPublisher, createPostgresChroniclesTransaction, simulateChroniclesBackfill } from '../../api/_lib/chronicles-persistence.js';

const load = () => JSON.parse(readFileSync(new URL('../fixtures/tournament-chronicles/arena-completed.json', import.meta.url)));
const captureTime = '2026-11-25T18:00:00Z';

function memoryTransaction() {
    let current;
    let tail = Promise.resolve();
    const revisions = [];
    const corrections = new Map();
    const fixture = { revisions, current: () => current, failPublication: false };
    fixture.transaction = async (_, work) => {
        const preceding = tail;
        let release;
        tail = new Promise(resolve => { release = resolve; });
        await preceding;
        let staged;
        let correction;
        let published = false;
        try {
            const result = await work({
                current: () => current, findCorrection: id => corrections.get(id),
                insert(snapshot, metadata) { staged = snapshot; correction = metadata; },
                publish() {
                    if (fixture.failPublication) throw new Error('failure after insertion');
                    published = true;
                }
            });
            if (published) {
                current = staged;
                revisions.push(staged);
                if (correction) corrections.set(correction.id, { ...correction, snapshot: staged });
            }
            return result;
        } finally { release(); }
    };
    return fixture;
}

test('concurrent fixture captures yield one initial revision and a stable replay', async () => {
    const store = memoryTransaction();
    let source = load();
    const publish = createChroniclesPublisher({
        transaction: store.transaction, readCanonical: () => source, now: () => captureTime
    });
    const first = await Promise.all([publish('arena-001'), publish('arena-001')]);
    assert.deepEqual(first.map(result => result.status), ['published', 'unchanged']);
    source = { ...source, games: [...source.games].reverse() };
    assert.equal((await publish('arena-001')).snapshot.inputDigest, first[0].snapshot.inputDigest);
    assert.equal(store.revisions.length, 1);
    assert.equal(store.current().podium, null);
});

test('failure before publication leaves no revision and authorized corrections are immutable and idempotent', async () => {
    const store = memoryTransaction();
    const source = load();
    const publish = createChroniclesPublisher({
        transaction: store.transaction, readCanonical: () => source, now: () => captureTime,
        authorizeCorrection: correction => correction.actor === 'operator'
    });
    store.failPublication = true;
    await assert.rejects(publish('arena-001'), /failure after insertion/u);
    assert.equal(store.current(), undefined);
    assert.equal(store.revisions.length, 0);
    store.failPublication = false;
    const initial = (await publish('arena-001')).snapshot;
    source.tournament.name = 'Corrected name';
    assert.equal((await publish('arena-001')).status, 'conflict');
    const correction = { id: 'case-1', actor: 'operator', reason: 'Correct spelling', evidence: 'Verified source', expectedRevision: 1 };
    assert.equal((await publish('arena-001', { ...correction, actor: 'player' })).status, 'correction-denied');
    assert.equal((await publish('arena-001', correction)).snapshot.revision, 2);
    assert.equal((await publish('arena-001', correction)).status, 'unchanged');
    assert.equal((await publish('arena-001', { ...correction, reason: 'Different reason' })).status, 'conflict');
    assert.equal(store.revisions[0].name, initial.name);
});

test('capture retries a serialization failure and never publishes incomplete evidence', async () => {
    const store = memoryTransaction();
    let attempts = 0;
    const publish = createChroniclesPublisher({
        transaction: (...args) => {
            if (++attempts === 1) throw Object.assign(new Error('serialization'), { code: '40001' });
            return store.transaction(...args);
        },
        readCanonical: () => null
    });
    assert.equal((await publish('arena-001')).status, 'pending');
    assert.equal(attempts, 2);
    assert.equal(store.revisions.length, 0);
});

test('backfill simulation reports discrepancies and resumes via an explicit cursor', async () => {
    const rows = ['a', 'b', 'c'].map(id => ({ id, completedAt: '2026-11-21T12:00:00Z' }));
    const opts = {
        list: ({ cursor, limit }) => rows.filter(row => !cursor || row.id > cursor.id).slice(0, limit),
        inspect: id => ({ evidence: id === 'b' ? null : load() }),
        limit: 2
    };
    const first = await simulateChroniclesBackfill(opts);
    assert.deepEqual(first.report.map(row => row.status), ['candidate', 'pending']);
    assert.equal(first.nextCursor.id, 'b');
    const last = await simulateChroniclesBackfill({ ...opts, cursor: first.nextCursor });
    assert.deepEqual(last.report.map(row => row.id), ['c']);
    assert.equal(last.nextCursor, null);
});

test('Postgres adapter binds values, rolls back failed writes and releases its connection', async () => {
    const calls = [];
    let released = false;
    const adapter = createPostgresChroniclesTransaction({
        connect: async () => ({
            query: async (sql, params) => { calls.push([sql.trim(), params]); return { rows: [] }; },
            release: () => { released = true; }
        })
    });
    await assert.rejects(adapter('fixture-id', async tx => {
        await tx.current();
        throw new Error('fault');
    }), /fault/u);
    assert.equal(calls[0][0], 'BEGIN ISOLATION LEVEL SERIALIZABLE');
    assert.deepEqual(calls[2][1], ['fixture-id']);
    assert.equal(calls.at(-1)[0], 'ROLLBACK');
    assert.equal(released, true);
});

