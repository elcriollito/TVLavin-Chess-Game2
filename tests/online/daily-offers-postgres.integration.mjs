import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { applyAuthoritativeDailyMove } from '../../api/_lib/online-game-engine.js';

const url = new URL(process.env.CAISSA_DAILY_OFFERS_LAB_URL || 'postgresql://127.0.0.1/invalid');
assert.equal(url.hostname, '127.0.0.1');
assert.match(url.pathname, /^\/caissa_daily1v1_[a-z0-9_]+$/u);
assert.equal(process.env.CAISSA_DAILY_OFFERS_LAB_EXECUTE, '1');

const pool = new pg.Pool({ connectionString: url.href });
const subjects = ['a', 'b', 'c'].map(label => 'daily_offer_test_' + label + '_' + randomUUID());
const [a, b, c] = subjects;
const clients = [];
try {
    for (const subject of subjects) {
        await pool.query('insert into public.users(clerk_id,email) values($1,$2)', [subject, subject + '@example.test']);
    }
    const { rows: [acl] } = await pool.query(`
        select has_function_privilege('anon','public.caissa_online_daily_offer(text,text,text,uuid,integer)','execute') anon,
               has_function_privilege('authenticated','public.caissa_online_daily_offer(text,text,text,uuid,integer)','execute') authenticated,
               has_function_privilege('service_role','public.caissa_online_daily_offer(text,text,text,uuid,integer)','execute') server`);
    assert.deepEqual(acl, { anon: false, authenticated: false, server: true });
    for (const subject of subjects) {
        const connection = await pool.connect();
        clients.push(connection);
        await connection.query('set role service_role');
    }
    const [owner, joiner, outsider] = clients;
    const offer = async (connection, actor, action, id = null, days = null, eventId = randomUUID()) =>
        (await connection.query('select public.caissa_online_daily_offer($1,$2,$3,$4,$5) as id',
            [actor, eventId, action, id, days])).rows[0].id;
    const read = async (connection, actor, id = null) =>
        (await connection.query('select public.caissa_online_daily_sync($1,null,$2) as state',
            [actor, id])).rows[0].state;

    const cancelEvent = randomUUID();
    await offer(owner, a, 'create', null, 1, cancelEvent);
    const cancelled = (await read(owner, a)).offers.find(row => row.mine);
    assert.ok(cancelled);
    await assert.rejects(offer(outsider, c, 'cancel', cancelled.id), /DAILY_OFFER_UNAVAILABLE/u);
    await offer(owner, a, 'cancel', cancelled.id);
    await offer(owner, a, 'create', null, 1, cancelEvent);
    assert.equal((await read(joiner, b)).offers.some(row => row.id === cancelled.id), false);
    await assert.rejects(offer(joiner, b, 'accept', cancelled.id), /DAILY_OFFER_UNAVAILABLE/u);

    for (const days of [7, 1]) {
        const createEvent = randomUUID();
        await offer(owner, a, 'create', null, days, createEvent);
        const posted = (await read(joiner, b)).offers.find(row => row.ownerClerkId === a);
        assert.equal(posted.daysPerMove, days);
        assert.equal(posted.mine, false);
        await assert.rejects(offer(owner, a, 'accept', posted.id), /DAILY_OFFER_UNAVAILABLE/u);
        const [first, duplicate] = await Promise.all([
            offer(owner, b, 'accept', posted.id),
            offer(joiner, b, 'accept', posted.id)
        ]);
        assert.equal(first, duplicate);
        await assert.rejects(offer(outsider, c, 'accept', posted.id), /DAILY_OFFER_UNAVAILABLE/u);
        await offer(owner, a, 'create', null, days, createEvent);
        const { rows: [count] } = await pool.query(`
            select count(*)::int n from public.caissa_online_games
            where play_category='daily' and tournament_id is null and days_per_move=$3
              and (white_clerk_id,black_clerk_id) in (($1,$2),($2,$1))`, [a,b,days]);
        assert.equal(count.n, 1);
        let state = await read(joiner, b, first);
        assert.equal(state.game.id, first);
        assert.equal(state.game.rated, false);
        assert.equal(state.game.days_per_move, days);
        assert.equal(state.offers.some(row => row.id === posted.id), false);
        assert.equal((await read(outsider, c, first)).game, null);

        for (const [from, to] of [['e2', 'e4'], ['e7', 'e5']]) {
            const game = state.game;
            const actor = game.turn === 'white' ? game.white_clerk_id : game.black_clerk_id;
            const side = actor === a ? owner : joiner;
            const start = (await pool.query('select clock_timestamp() as now')).rows[0].now.getTime();
            const move = applyAuthoritativeDailyMove(game, actor, { from, to, expectedVersion: game.version }, start);
            assert.equal(move.ok, true);
            const p = move.value;
            await side.query(`
                select public.caissa_online_daily_commit_move($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
            [actor,game.id,randomUUID(),game.version,from,to,p.move.promotion,p.move.san,p.move.uci,
                p.fen,p.turn,p.result,p.termination,p.pgn,p.whiteCanMate,p.blackCanMate,p.nextDeadlineAt]);
            const end = (await pool.query('select clock_timestamp() as now')).rows[0].now.getTime();
            state = await read(owner, a, game.id);
            const reopened = (await read(joiner, b, game.id)).game;
            const deadline = Date.parse(state.game.move_deadline_at);
            assert.ok(deadline >= start + days * 86_400_000 && deadline <= end + days * 86_400_000);
            assert.equal(state.game.version, game.version + 1);
            assert.equal(state.game.fen, p.fen);
            assert.equal(state.game.turn, p.turn);
            assert.equal(reopened.fen, state.game.fen);
            assert.equal(reopened.turn, state.game.turn);
            assert.equal(reopened.move_deadline_at, state.game.move_deadline_at);
        }
        console.log('Daily offer ' + days + ' day(s): persistent, single acceptance, both turns and deadlines verified.');
    }
} finally {
    for (const connection of clients) connection.release();
    await pool.end();
}
