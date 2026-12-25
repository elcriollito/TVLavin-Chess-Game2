import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { createOnlineService } from '../../api/_lib/online-service.js';

const url = new URL(process.env.CAISSA_DAILY_ROUND_LAB_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.match(url.pathname, /^\/caissa_chronicles_lab_[a-z0-9_]+$/u);
const pool = new pg.Pool({ connectionString: url.href, max: 20, statement_timeout: 5000 });
const query = (...args) => pool.query(...args);
const one = async (...args) => (await query(...args)).rows[0];
const ms = start => Math.round(performance.now() - start);
const log = data => console.log(JSON.stringify(data));
const clients = [];
async function client() {
    const c = await pool.connect();
    clients.push(c);
    await c.query('set role service_role');
    return c;
}
async function fixture(shared = null, size = 4) {
    const ids = Array.from({ length: size }, () => 'final_' + randomUUID());
    for (const id of ids) {
        await query('insert into public.users(clerk_id,email) values($1,$2)', [id, id + '@example.test']);
        await query('select public.caissa_public_identity_get_or_create($1)', [id]);
        await query("select public.caissa_online_heartbeat($1,'Daily QA')", [id]);
    }
    if (shared) ids[3] = shared;
    const event = randomUUID();
    await query(`select public.caissa_online_daily_create($1,$2,'Round certification','QA',
        clock_timestamp()+interval '2 minutes',7,$3,2,$4,true)`, [ids[0], event, size === 4 ? 3 : 6, size]);
    const { id } = await one('select id from caissa_online_tournaments where creation_event_id=$1', [event]);
    for (const user of ids) await query('select public.caissa_online_daily_join($1,$2,$3)', [user, id, randomUUID()]);
    await query(`update caissa_online_tournaments set starts_at=now()-interval '2 seconds',
        registration_closes_at=now()-interval '1 second' where id=$1`, [id]);
    await query('select caissa_online_private.daily_process(clock_timestamp(),100)');
    const games = await round(id, 1);
    assert.equal(games.length, size === 4 ? 4 : 5 * size);
    return { id, games, ids };
}
async function round(id, number) {
    return (await query(`select g.id,g.white_clerk_id,g.black_clerk_id,l.leg,l.daily_group_id
        from caissa_online_tournament_games l join caissa_online_games g on g.id=l.game_id
        where l.tournament_id=$1 and l.round=$2 order by l.leg,l.daily_group_id`, [id, number])).rows;
}
const finish = (c, game, event = randomUUID(), actor = game.white_clerk_id) => c.query(
    "select public.caissa_online_daily_finish_game($1,$2,$3,'resignation')", [actor, game.id, event]);
const tick = c => c.query('select caissa_online_private.daily_process(clock_timestamp(),100) n');
async function blocked(a, b) {
    for (let i = 0; i < 50; ++i) {
        if ((await one('select $1::int=any(pg_blocking_pids($2)) wait', [a.processID,b.processID])).wait) return;
        await sleep(5);
    }
    assert.fail('expected a real wait');
}
async function parallel(a, b, first, second, baseline) {
    await a.query('begin');
    await finish(a, first);
    const start = performance.now();
    try {
        if (baseline) await assert.rejects(finish(b, second), { code: '57014' });
        else await finish(b, second);
        log({ test: 'independent tournaments, first transaction still open', baseline, ms: ms(start) });
    } finally {
        await a.query('commit');
    }
    if (baseline) await finish(b, second);
}
async function cronRace() {
    const t = await fixture(), c = await client();
    for (const g of t.games.slice(0,2)) await finish(c,g);
    const { jobid } = await one(`select jobid from cron.job where active and jobname='caissa-tournament-scheduler-s001'`);
    await c.query('begin');
    await finish(c,t.games[2]);
    let committed = false;
    const before = await one('select clock_timestamp() stamp');
    await expire(pool,t.games[3]);
    try {
        const limit = Date.now()+80000;
        let pid;
        do {
            const waiter = await one(`select a.pid from pg_stat_activity a
                where $1=any(pg_blocking_pids(a.pid)) and a.query like '%caissa_online_tournament_scheduler_tick%'`,[c.processID]);
            pid = waiter?.pid;
            if (!pid) await sleep(12);
        } while (!pid && Date.now()<limit);
        assert.ok(pid,'the real scheduler must overlap the manual transaction');
        await c.query('commit');
        committed = true;
        for (let attempt=0;attempt<100;attempt++) {
            const run = await one(`select runid,status,round(1000*extract(epoch from end_time-start_time)) elapsed
                from cron.job_run_details where jobid=$1 and job_pid=$2 and start_time>=$3 and end_time is not null`,
                [jobid,pid,before.stamp]);
            if (run) {
                assert.equal(run.status,'succeeded');
                assert.equal((await round(t.id,2)).length,2);
                assert.deepEqual(await result(t.games[3]),{events:1,termination:'timeout'});
                assert.deepEqual(await result(t.games[2]),{events:1,termination:'resignation'});
                log({test:'pg_cron waited on manual transaction, one successor',run});
                return;
            }
            await sleep(25);
        }
        assert.fail('missing pg_cron result');
    } finally {
        if (!committed) await c.query('rollback');
    }
}

async function loadBatch() {
    const a=await client(), b=await client();
    const t=await fixture(null,24);
    assert.equal(t.games.length,120);
    await a.query('begin');
    await expire(a,...t.games.slice(0,100));
    const start = performance.now();
    const pending=tick(a);
    await blockedByTournament(a,t.id);
    const waitStart=performance.now();
    const manual=finish(b,t.games.at(-1));
    await blocked(a,b);
    const tickResult=await pending;
    await a.query('commit');
    await manual;
    assert.equal(tickResult.rows[0].n,100);
    const wait=ms(waitStart);
    const totals=await one(`select count(*)::int scored, sum(l.white_points+l.black_points)::int points
        from caissa_online_tournament_games l join caissa_online_games g on l.game_id=g.id
        where l.tournament_id=$1 and l.scored_at is not null and g.rating_processed_at is not null`,[t.id]);
    assert.deepEqual(totals,{scored:101,points:202});
    log({test:'100 concurrent deadlines + manual in one rated tournament',elapsed:ms(start),manualMs:wait,totals});
}

async function busyBatch() {
    const busy = await fixture(null,24), other = await fixture();
    const a = await client(), b = await client();
    const oldest = busy.games.slice(0,100).map(g => g.id);
    await a.query('begin');
    await b.query('begin');
    try {
        // Hold only the tournament mutex, independently of any player lock.
        await a.query('select pg_advisory_xact_lock(hashtextextended($1::text,701305))',[busy.id]);
        await b.query("update caissa_online_games set move_deadline_at=clock_timestamp()-interval '1 minute' where id=any($1)",[oldest]);
        await expire(b,other.games[0]);
        const processed = async limit => (await b.query(
            'select caissa_online_private.daily_process(clock_timestamp(),$1) n',[limit])).rows[0].n;
        const scored = async ids => (await b.query(`select count(*)::int n from caissa_online_game_events
            where game_id=any($1) and event_type='game.result'`,[ids])).rows[0].n;
        assert.equal(await processed(100),1,'100 earlier busy games must not starve a different tournament');
        assert.equal(await scored(oldest),0);
        assert.equal(await scored([other.games[0].id]),1);
        await expire(b,other.games[1],other.games[2]);
        assert.equal(await processed(1),1,'one slot still advances one eligible game');
        assert.equal(await scored(oldest),0);
        assert.equal(await scored(other.games.map(g => g.id)),2);
        assert.equal((await b.query('show lock_timeout')).rows[0].lock_timeout,'0');
        await a.query('commit');
        assert.equal(await processed(100),100);
        assert.equal(await scored(oldest),100);
        assert.equal(await processed(100),1);
        assert.equal(await processed(100),0);
        assert.equal(await scored(other.games.map(g => g.id)),3);
        await b.query('commit');
        log({test:'100 older deadlines blocked, independent tournament processed with limits 100 and 1',recovered:100,duplicates:0});
    } catch (error) {
        await Promise.all([a.query('rollback'),b.query('rollback')]);
        throw error;
    }
}

async function blockedByTournament(c,id) {
    for (let attempt=0; attempt<100; attempt++) {
        const row = await one(`select 1 from pg_locks where pid=$1 and locktype='advisory' and granted
            and objid=(hashtextextended($2,701305)&4294967295)::oid`,[c.processID,id]);
        if (row) return;
        await sleep(3);
    }
    assert.fail('scheduler did not acquire the tournament lock');
}

async function main() {
    if (process.argv.includes('--busy-batch')) return busyBatch();
    if (process.argv.includes('--cron')) return cronRace();
    if (process.argv.includes('--load')) return loadBatch();
    assert.equal((await one(`select count(*)::int n from pg_trigger where tgname='caissa_account_write_barrier'
        and tgrelid='public.caissa_online_games'::regclass and tgenabled='O'`)).n, 1);
    const a = await client(), b = await client();
    const A = await fixture(), B = await fixture();
    for (const t of [A,B]) for (const g of t.games.slice(0,3)) await finish(a, g);
    const baseline = process.argv.includes('--baseline');
    await parallel(a,b,A.games[3],B.games[3],baseline);
    if (baseline) return;
    for (const t of [A,B]) assert.equal((await round(t.id,2)).length,2);

    // Concurrent finalists, two observers and a network retry with the original event.
    for (const t of [A,B]) {
        const finals = await round(t.id,2);
        if (t === B) finals.reverse();
        const event = randomUUID();
        const start = performance.now();
        await Promise.all([finish(a,finals[0],event),finish(b,finals[1])]);
        const elapsed = ms(start);
        const before = await checked(t);
        const [left,right] = await Promise.all(t.ids.slice(0,2).map((actor,i) =>
            [a,b][i].query("select public.caissa_online_daily_sync($1,$2,null)->'current' s", [actor,t.id])));
        const views = [left,right].map(r => r.rows[0].s);
        for (const view of views) {
            assert.equal(view.status,'completed');
            assert.equal(view.standings.length,2);
        }
        assert.equal(views[0].finalGroupId,views[1].finalGroupId);
        const ranks = view => view.standings.map(({userId,rank,score}) => [userId,rank,score]);
        assert.deepEqual(ranks(views[0]),ranks(views[1]));
        await Promise.all([finish(a,finals[0],event),finish(b,finals[1])]);
        await assert.rejects(finish(a,finals[0],event,null),/NOT_PARTICIPANT/);
        await assert.rejects(finish(a,finals[0],event,'not-a-player'),/NOT_PARTICIPANT/);
        assert.deepEqual(await checked(t),before);
        log({ test:'finals, observers, replay, participant checks', elapsed, before });
    }
    const t = await fixture();
    const [g,h] = t.games;
    await a.query('begin');
    await finish(a,g);
    await b.query("set lock_timeout='80ms'");
    let start = performance.now();
    await assert.rejects(finish(b,h),{code:'55P03'});
    log({test:'lock_timeout',ms:ms(start)});
    await b.query('reset lock_timeout');
    start = performance.now();
    await assert.rejects(finish(b,h),{code:'57014'});
    log({test:'statement_timeout',ms:ms(start)});
    await a.query('commit');
    await finish(b,h);
    assert.equal((await result(h)).events,1);

    // An uncommitted finish must disappear when a client process is lost.
    const doomed = new pg.Client({connectionString:url.href,statement_timeout:5000});
    await doomed.connect();
    await doomed.query('begin; set local role service_role');
    await finish(doomed,t.games[2]);
    await doomed.end();
    assert.equal((await result(t.games[2])).events,0);
    await finish(a,t.games[2]);
    assert.equal((await result(t.games[2])).events,1);
    log({test:'disconnect and retry'});

    // A deadline cannot block an unrelated expiry or commit a partial score.
    const u = await fixture(), v = await fixture();
    await a.query('begin');
    await finish(a,u.games[0]);
    await b.query('begin');
    await expire(b,u.games[1],v.games[0]);
    start = performance.now();
    await tick(b);
    const wait = ms(start);
    assert.equal((await b.query('show lock_timeout')).rows[0].lock_timeout,'0');
    await b.query('commit');
    assert.equal((await result(u.games[1])).events,0);
    assert.equal((await result(v.games[0])).termination,'timeout');
    await a.query('commit');
    await tick(b);
    assert.equal((await result(u.games[1])).termination,'timeout');
    assert.equal((await result(u.games[1])).events,1);
    log({test:'defer busy tournament, process next, retry',wait});

    // Either the deadline worker or the manual transaction owns the game.
    for (const deadlineFirst of [false,true]) {
        const game = deadlineFirst ? t.games[3] : v.games[1];
        await a.query('begin');
        if (deadlineFirst) {
            await expire(a,game);
            await tick(a);
            const pending = finish(b,game);
            await blocked(a,b);
            await a.query('commit');
            await pending;
        } else {
            await finish(a,game);
            await tick(b);
            await a.query('commit');
        }
        await tick(b);
        assert.deepEqual(await result(game), {events:1,termination:deadlineFirst?'timeout':'resignation'});
    }
    await a.query('begin');
    await expire(a,v.games[2]);
    await finish(a,v.games[2],randomUUID(),v.games[2].black_clerk_id);
    await a.query('commit');
    assert.equal((await result(v.games[2])).termination,'timeout');
    log({test:'manual vs deadline in both orders, late resignation'});

    const scheduler = c => c.query('select public.caissa_online_tournament_scheduler_tick() run');
    await a.query('begin');
    assert.ok(!(await scheduler(a)).rows[0].run.failed);
    const overlap = scheduler(b);
    await blocked(a,b);
    await a.query('commit');
    assert.ok(!(await overlap).rows[0].run.failed);
    log({test:'overlapping scheduler transactions'});

    // S001 disallows overlapping enrollment. A concurrent account write
    // (e.g. the opposite leg) can still conflict with a completion.
    await assert.rejects(fixture(v.games[3].white_clerk_id),/ARENA_PARTICIPATION_CONFLICT/);
    const w = await fixture();
    const target = w.games[0];
    await a.query('begin');
    await a.query('update caissa_online_games set updated_at=clock_timestamp() where id=$1',[w.games[2].id]);
    let attempts = 0;
    const service = createOnlineService({ db: { async rpc(name,args) {
        assert.equal(name,'caissa_online_daily_finish_game');
        attempts++;
        try {
            await finish(b,target,args.p_event_id,args.p_clerk_id);
            return { data: {} };
        } catch (error) {
            assert.equal(error.code,'55000');
            assert.equal(error.message,'CAISSA_ACCOUNT_WRITE_BLOCKED');
            await a.query('commit');
            return { error };
        }
    } } });
    await service.finishDailyGame({ clerkId:target.white_clerk_id,gameId:target.id,eventId:randomUUID(),reason:'resignation' });
    assert.equal(attempts,2);
    assert.equal((await result(target)).events,1);
    log({test:'real account collision across games',attempts});

    // A durable account hold must leave the game untouched and still
    // allow unrelated deadlines in the same scheduler batch to commit.
    await b.query('begin');
    await expire(b,w.games[2],w.games[3]);
    await query("insert into caissa_account_states select id,'DELETION_PENDING' from users where clerk_id=$1",[target.white_clerk_id]);
    await tick(b);
    await b.query('commit');
    assert.equal((await result(w.games[2])).events,0);
    assert.equal((await result(w.games[3])).termination,'timeout');
    await query("delete from caissa_account_states where user_id=(select id from users where clerk_id=$1)",[target.white_clerk_id]);
    await tick(b);
    assert.equal((await result(w.games[2])).events,1);
    log({test:'account hold respected, independent deadline committed'});

    // Measure contention across simultaneous batches, no artificial sleeps.
    const times = [];
    const batch = await Promise.all(Array.from({length:8}, () => client()));
    for (let i=0;i<4;i++) {
        const pair = [await fixture(),await fixture()];
        const games = pair.flatMap(row => row.games);
        if (i%2) games.reverse();
        await Promise.all(games.map(async (game,j) => {
            const begin = performance.now();
            await finish(batch[j],game);
            times.push(ms(begin));
        }));
        for (const row of pair) {
            const finals = await round(row.id,2);
            assert.equal(finals.length,2);
            await Promise.all(finals.map((game,j) => finish(batch[j],game)));
            await checked(row);
        }
    }
    times.sort((x,y)=>x-y);
    log({test:'eight simultaneous RPCs per batch',n:times.length,ms:times,p95:times[Math.ceil(.95*times.length)-1],max:times.at(-1)});
}

async function expire(c, ...games) {
    await c.query("update caissa_online_games set move_deadline_at=clock_timestamp()-interval '1 second' where id=any($1)",[games.map(g=>g.id)]);
}
function result(g) {
    return one(`select termination,(select count(*)::int from caissa_online_game_events
        where game_id=g.id and event_type='game.result') events from caissa_online_games g where g.id=$1`,[g.id]);
}
async function checked(t) {
    const data = await one(`with games as (
        select g.*,l.round,l.scored_at from caissa_online_games g join caissa_online_tournament_games l on l.game_id=g.id
        where g.tournament_id=$1
    ), members as (
        select m.* from caissa_online_daily_group_members m join caissa_online_daily_groups d on d.id=m.group_id
        where d.tournament_id=$1
    ) select
        (select count(*)::int from games where rating_processed_at is not null and scored_at is not null) scored,
        (select count(distinct (round,white_user_id,black_user_id))::int from games) pairings,
        (select count(*)::int from caissa_online_game_events e join games g on g.id=e.game_id where event_type='game.result') events,
        (select count(distinct (group_id,rank))::int from members) ranks,
        (select sum(score)::int from members) points,
        (select count(*)::int from caissa_online_tournament_participants where tournament_id=$1) entrants,
        (select sum(r.games)::int from caissa_online_ratings r join users u on u.id=r.user_id
         where r.pool='daily' and u.clerk_id=any($2)) ratingSeats`,[t.id,t.ids]);
    assert.deepEqual(data,{scored:6,pairings:6,events:6,ranks:6,points:6,entrants:4,ratingseats:12});
    return data;
}

try {
    await main();
} finally {
    for (const c of clients) c.release(true);
    await pool.end();
}
