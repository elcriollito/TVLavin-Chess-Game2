import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { calculateDailyStandings } from '../../api/_lib/online-daily.js';
import { createChroniclesPublisher, createPostgresChroniclesTransaction, readCanonicalTournament } from '../../api/_lib/chronicles-persistence.js';

const connection = process.env.CAISSA_CHRONICLES_LAB_URL;
if (!connection || process.env.CAISSA_CHRONICLES_LAB_EXECUTE !== '1') throw new Error('Explicit lab execution opt-in is required.');
const url = new URL(connection);
if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
    || !/^\/caissa_chronicles_lab_[a-z0-9_]+$/u.test(url.pathname) || url.search || url.hash) {
    throw new Error('Use a loopback PostgreSQL URL for caissa_chronicles_lab_*.');
}
const install = process.env.CAISSA_CHRONICLES_PG_DEPS;
const require = install ? createRequire(resolve(install, 'package.json')) : createRequire(import.meta.url);
const { Pool } = require('pg');
const pool = new Pool({ connectionString: connection, max: 4 });
try {
    const { rows } = await pool.query(`
        select id, play_category from public.caissa_online_tournaments
        where creation_event_id in ('daily-create:chronicles-lab', 'arena-create:chronicles-lab')`);
    assert.equal(rows.length, 2, 'bootstrap both canonical tournaments first');
    const transaction = createPostgresChroniclesTransaction(pool);
    const faultedTransaction = (id, work) => transaction(id, tx => work({
        ...tx,
        publish() {
            throw new Error('injected-rollback');
        }
    }));
    const publish = createChroniclesPublisher({
        transaction, readCanonical: readCanonicalTournament,
        authorizeCorrection: ({ actor }) => actor === 'lab-operator'
    });
    const failPublisher = createChroniclesPublisher({ transaction: faultedTransaction, readCanonical: readCanonicalTournament });
    for (const row of rows) {
        await assert.rejects(failPublisher(row.id), /injected-rollback/u);
        assert.equal((await pool.query('select count(*)::int as n from caissa_online_private.chronicles_revision where tournament_id=$1', [row.id])).rows[0].n, 0);
        const results = await Promise.all([publish(row.id), publish(row.id)]);
        assert.deepEqual(results.map(r => r.status).sort(), ['published', 'unchanged']);
        const [first, second] = results.map(r => r.snapshot);
        assert.equal(first.inputDigest, second.inputDigest);
        assert.equal(first.revision, 1);
        assert.equal(first.podium, null);
        const evidence = await transaction(row.id, tx => readCanonicalTournament(tx, row.id));
        if (row.play_category === 'daily') {
            for (const group of evidence.groups) {
                const js = calculateDailyStandings(group.members.map(m => ({ id: m.userId, seed: m.seed })),
                    evidence.games.filter(g => g.groupId === group.id));
                assert.deepEqual(js.map(r => [r.id, r.rank, r.points, r.sonnebornBerger, r.played]),
                    [...group.members].sort((a,b) => a.rank - b.rank).map(m => [m.userId,m.rank,m.score,m.tieBreak,m.gamesPlayed]));
            }
        } else {
            for (const participant of evidence.participants) {
                const standing = first.standings[0].rows.find(r => r.participantId === participant.userId);
                assert.equal(standing.rank, participant.rank);
                assert.equal(standing.pointsHalfUnits, Number(participant.score) * 2);
            }
        }
        await pool.query("update public.caissa_online_tournaments set name = name || ' revised', version=version+1 where id=$1", [row.id]);
        assert.equal((await publish(row.id)).status, 'conflict');
        const correction = { id: 'lab-case', actor: 'lab-operator', reason: 'Lab test', evidence: 'Canonical source', expectedRevision: 1 };
        assert.equal((await publish(row.id, correction)).snapshot.revision, 2);
        assert.equal((await publish(row.id, correction)).status, 'unchanged');
        const history = await pool.query('select snapshot from caissa_online_private.chronicles_revision where tournament_id=$1 order by revision', [row.id]);
        assert.equal(history.rows.length, 2);
        assert.deepEqual(history.rows[0].snapshot, first);
    }
    const { rows: [grants] } = await pool.query(`
        select has_table_privilege('anon','caissa_online_private.chronicles_revision','SELECT') as anonymous,
               has_table_privilege('authenticated','caissa_online_private.chronicles_revision','SELECT') as authenticated,
               has_table_privilege('service_role','caissa_online_private.chronicles_revision','UPDATE') as mutation`);
    assert.deepEqual(grants, { anonymous: false, authenticated: false, mutation: false });
    console.log('Chronicles PostgreSQL rollback, concurrency, corrections, permissions and SQL/JS parity passed.');
} finally {
    await pool.end();
}

