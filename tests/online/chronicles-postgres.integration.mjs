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

async function raceInitialCapture(id) {
    const first = await pool.connect();
    let second;
    let unlock;
    let enter;
    const entered = new Promise(resolve => { enter = resolve; });
    const locked = new Promise(resolve => { unlock = resolve; });
    const tasks = [];
    try {
        second = await pool.connect();
        assert.notEqual(first.processID, second.processID);
        const onClient = (client, readCanonical) => createChroniclesPublisher({
            transaction: createPostgresChroniclesTransaction({
                connect: async () => ({ query: client.query.bind(client), release() {} })
            }),
            readCanonical
        });
        tasks.push(onClient(first, async (tx, tournamentId) => {
            enter();
            await locked;
            return readCanonicalTournament(tx, tournamentId);
        })(id));
        await Promise.race([entered, tasks[0].then(() => { throw new Error('Capture never reached the lock barrier'); })]);
        tasks.push(onClient(second, readCanonicalTournament)(id));
        tasks[1].catch(() => {});
        let waiting = false;
        const stop = Date.now() + 1500;
        while (!waiting && Date.now() < stop) {
            const { rows: [row] } = await pool.query(
                "select exists(select from pg_locks where pid=$1 and locktype='advisory' and not granted) as waiting",
                [second.processID]);
            waiting = row.waiting;
            if (!waiting) await new Promise(resolve => setTimeout(resolve, 15));
        }
        assert.equal(waiting, true, 'second connection must contend on the first transaction’s lock');
        unlock();
        return await Promise.all(tasks);
    } finally {
        unlock();
        await Promise.allSettled(tasks);
        second?.release();
        first.release();
    }
}

async function activeRevision(id) {
    const { rows } = await pool.query(`
        select r.snapshot from caissa_online_private.chronicles_current c
        join caissa_online_private.chronicles_revision r using (tournament_id,revision)
        where c.tournament_id=$1`, [id]);
    return rows[0]?.snapshot;
}

try {
    const strict = process.argv.includes('--strict');
    const eventIds = strict ? ['arena-create:chronicles-lab-strict']
        : ['daily-create:chronicles-lab', 'arena-create:chronicles-lab'];
    const { rows } = await pool.query(`
        select id, play_category from public.caissa_online_tournaments
        where creation_event_id=any($1::text[]) order by creation_event_id`, [eventIds]);
    assert.equal(rows.length, eventIds.length, 'bootstrap the selected canonical tournaments first');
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
        assert.equal(await activeRevision(row.id), undefined);
        const results = await raceInitialCapture(row.id);
        assert.deepEqual(results.map(r => r.status).sort(), ['published', 'unchanged']);
        const [first, second] = results.map(r => r.snapshot);
        assert.equal(first.inputDigest, second.inputDigest);
        assert.equal(first.revision, 1);
        assert.equal(first.podium, null);
        assert.deepEqual(await activeRevision(row.id), first);
        const evidence = await transaction(row.id, tx => readCanonicalTournament(tx, row.id));
        if (row.play_category === 'daily') {
            assert.deepEqual([...new Set(evidence.groups.map(group => group.roundNumber))].sort(), [1, 2]);
            for (const group of evidence.groups) {
                const js = calculateDailyStandings(group.members.map(m => ({ id: m.userId, seed: m.seed })),
                    evidence.games.filter(g => g.groupId === group.id));
                assert.deepEqual(js.map(r => [r.id, r.rank, r.points, r.sonnebornBerger, r.played]),
                    [...group.members].sort((a,b) => a.rank - b.rank).map(m => [m.userId,m.rank,m.score,m.tieBreak,m.gamesPlayed]));
            }
        } else {
            assert.ok(first.games.some(game => game.counted));
            for (const participant of evidence.participants) {
                const standing = first.standings[0].rows.find(r => r.participantId === participant.userId);
                assert.equal(standing.rank, participant.rank);
                assert.equal(standing.pointsHalfUnits, Number(participant.score) * 2);
            }
            if (strict) {
                const aborted = first.games.filter(game => !game.counted);
                assert.equal(aborted.length, 1);
                assert.equal(aborted[0].termination, 'tournament_deadline');
                assert.equal(aborted[0].result, null);
                assert.equal(aborted[0].scoredAt, null);
                assert.equal(aborted[0].whitePointsHalfUnits, null);
                assert.equal(aborted[0].blackPointsHalfUnits, null);
                assert.equal(aborted[0].completedAt, first.rules.endsAt);
                assert.equal(first.games.filter(game => game.counted).length, 1);
                const { rows: [retry] } = await pool.query(
                    'select caissa_online_private.arena_apply_deadline($1,clock_timestamp()) as processed', [row.id]);
                assert.equal(retry.processed, 0);
                await pool.query('select caissa_online_private.arena_reconcile($1)', [row.id]);
                assert.deepEqual(await publish(row.id), { status: 'unchanged', snapshot: first });
            }
        }
        await pool.query("update public.caissa_online_tournaments set name = name || ' revised', version=version+1 where id=$1", [row.id]);
        assert.equal((await publish(row.id)).status, 'conflict');
        assert.deepEqual(await activeRevision(row.id), first);
        const correction = { id: 'lab-case', actor: 'lab-operator', reason: 'Lab test', evidence: 'Canonical source', expectedRevision: 1 };
        const revised = (await publish(row.id, correction)).snapshot;
        assert.equal(revised.revision, 2);
        assert.equal(revised.podium, null);
        assert.deepEqual(await activeRevision(row.id), revised);
        assert.deepEqual(await publish(row.id, correction), { status: 'unchanged', snapshot: revised });
        const history = await pool.query('select snapshot from caissa_online_private.chronicles_revision where tournament_id=$1 order by revision', [row.id]);
        assert.equal(history.rows.length, 2);
        assert.deepEqual(history.rows[0].snapshot, first);
        console.log((strict ? 'Arena strict' : row.play_category === 'daily' ? 'Daily' : 'Arena classic')
            + ': rollback, two contending backends, idempotence, SQL/JS parity, authorized correction, pointer and null podium passed.');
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
