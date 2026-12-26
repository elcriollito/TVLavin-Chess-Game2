import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const url = new URL(process.env.CAISSA_DAILY_ROUND_LAB_URL || 'postgresql://127.0.0.1/invalid');
assert.equal(url.hostname, '127.0.0.1');
assert.match(url.pathname, /^\/caissa_chronicles_lab_[a-z0-9_]+$/u);
const pool = new pg.Pool({ connectionString: url.href, statement_timeout: 5000 });
const players = Array.from({ length: 4 }, () => 'round_test_' + randomUUID());
const connections = [];
try {
    for (const player of players) {
        await pool.query('insert into public.users(clerk_id,email) values($1,$2)', [player, player + '@example.test']);
        await pool.query('select public.caissa_public_identity_get_or_create($1)', [player]);
        await pool.query("select public.caissa_online_heartbeat($1, 'Daily Lab Player')", [player]);
    }
    const creation = randomUUID();
    const rated = process.env.CAISSA_DAILY_ROUND_LAB_RATED === '1';
    await pool.query(`select public.caissa_online_daily_create($1,$2,'Concurrent Daily lab','Fixture',
        clock_timestamp()+interval '2 minutes',7,3,2,4,$3)`,
    [players[0], creation, rated]);
    const { rows: [{ id }] } = await pool.query(
        'select id from public.caissa_online_tournaments where creation_event_id=$1', [creation]);
    for (const player of players) {
        await pool.query('select public.caissa_online_daily_join($1,$2,$3)', [player, id, randomUUID()]);
    }
    await pool.query(`update public.caissa_online_tournaments set starts_at=clock_timestamp()-interval '2 seconds',
        registration_closes_at=clock_timestamp()-interval '1 second' where id=$1`, [id]);
    await pool.query('select caissa_online_private.daily_process(clock_timestamp(),100)');
    const { rows: games } = await pool.query(`select g.id,g.white_clerk_id,l.leg
        from public.caissa_online_tournament_games l join public.caissa_online_games g on g.id=l.game_id
        where l.tournament_id=$1 and l.round=1 order by l.leg,g.id`, [id]);
    assert.deepEqual(games.map(game => game.leg), [1, 1, 2, 2]);

    for (let index = 0; index < 2; index++) {
        const connection = await pool.connect();
        connections.push(connection);
        await connection.query('set role service_role');
    }
    const [first, second] = connections;
    const finish = (connection, game, event = randomUUID()) => connection.query(
        "select public.caissa_online_daily_finish_game($1,$2,$3,'resignation')",
        [game.white_clerk_id, game.id, event]);
    const snapshot = async () => (await pool.query(`select g.id,g.status,g.result,
        l.scored_at,l.white_points,l.black_points
        from public.caissa_online_tournament_games l join public.caissa_online_games g on g.id=l.game_id
        where l.tournament_id=$1 and l.round=1 order by g.id`, [id])).rows;
    await finish(first, games[0]);
    await finish(second, games[1]);
    const before = await snapshot();
    const retry = randomUUID();
    await first.query('begin');
    await finish(first, games[2], retry);
    await assert.rejects(first.query("select 1 / 0"), { code: '22012' });
    await first.query('rollback');
    assert.deepEqual(await snapshot(), before);

    // Hold the first transaction open while the second finalizes its group.
    await first.query('begin');
    await finish(first, games[2], retry);
    const scheduler = process.env.CAISSA_DAILY_ROUND_LAB_SCHEDULER === '1';
    if (scheduler) {
        // Only this scheduler transaction can see the synthetic expiry.
        await second.query('begin');
        await second.query("update public.caissa_online_games set move_deadline_at=clock_timestamp()-interval '1 second' where id=$1",
            [games[3].id]);
    }
    const tick = () => second.query('select caissa_online_private.daily_process(clock_timestamp(),100)');
    const concurrent = scheduler ? tick() : finish(second, games[3]);
    const secondBlocked = async () => {
        for (let attempt = 0; attempt < 40; attempt++) {
            const { rows: [{ blocked }] } = await pool.query(
                'select $1::int = any(pg_blocking_pids($2::int)) blocked', [first.processID, second.processID]);
            if (blocked) return true;
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        return false;
    };
    const waited = await secondBlocked();
    await first.query('commit');
    await concurrent;
    if (scheduler) {
        await second.query('commit');
        await tick();
        const { rows: [expired] } = await pool.query(`select termination,deadline_processed_at,
            (select count(*)::int from public.caissa_online_game_events where game_id=g.id and event_type='game.result') results
            from public.caissa_online_games g where id=$1`, [games[3].id]);
        assert.equal(expired.termination, 'timeout');
        assert.ok(expired.deadline_processed_at);
        assert.equal(expired.results, 1);
    }
    assert.equal(waited, true, 'second completion must serialize on the first transaction');
    const completed = await snapshot();
    assert.ok(completed.every(game => game.status === 'completed' && game.result === '0-1' && game.scored_at));
    for (const prior of before.filter(game => game.scored_at)) {
        assert.deepEqual(completed.find(game => game.id === prior.id), prior);
    }
    await Promise.all([finish(first, games[2], retry), finish(second, games[3])]);
    assert.deepEqual(await snapshot(), completed);
    // Reproduce a scored legacy round whose successor is missing, solely in
    // this disposable tournament and transaction. Restore it after each probe.
    for (const method of ['finish', 'move']) {
        const lab = await pool.connect();
        try {
            await lab.query('begin');
            await lab.query('delete from public.caissa_online_tournament_games where tournament_id=$1 and round=2', [id]);
            await lab.query('delete from public.caissa_online_daily_groups where tournament_id=$1 and round_number=2', [id]);
            const successor = async () => (await lab.query(
                'select id from public.caissa_online_daily_groups where tournament_id=$1 and round_number=2', [id])).rowCount;
            assert.equal(await successor(), 0);
            await lab.query('set local role service_role');
            if (method === 'finish') {
                await finish(lab, games[2], retry);
            } else {
                await lab.query(`select public.caissa_online_daily_commit_move(
                    $1,$2,$3,0,null,null,null,null,null,null,null,null,null,null,null,null,null)`,
                [games[2].white_clerk_id, games[2].id, retry]);
            }
            assert.equal(await successor(), 1, method + ' must reconcile a missing round');
        } finally {
            await lab.query('rollback');
            lab.release();
        }
    }
    assert.deepEqual(await snapshot(), completed);
    const { rows: [totals] } = await pool.query(`select
        (select count(*)::int from public.caissa_online_daily_groups
            where tournament_id=$1 and round_number=2) next_groups,
        (select count(*)::int from public.caissa_online_tournament_games
            where tournament_id=$1 and round=2) next_games,
        (select sum(m.games_played)::int from public.caissa_online_daily_group_members m
            join public.caissa_online_daily_groups g on g.id=m.group_id
            where g.tournament_id=$1 and g.round_number=1) scored_seats,
        (select sum(m.score)::int from public.caissa_online_daily_group_members m
            join public.caissa_online_daily_groups g on g.id=m.group_id
            where g.tournament_id=$1 and g.round_number=1) score
        `, [id]);
    assert.deepEqual(totals, { next_groups: 1, next_games: 2, scored_seats: 8, score: 4 });
    console.log('Daily concurrent group completion, rollback, retries and score preservation passed', { rated, scheduler, totals });
} finally {
    for (const connection of connections) connection.release();
    await pool.end();
}
