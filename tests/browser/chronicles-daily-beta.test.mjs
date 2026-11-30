import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { startChroniclesDailyBeta } from '../../scripts/chronicles-daily-beta.mjs';

const deps = process.env.CAISSA_LOCAL_TEST_DEPS;
const require = deps ? createRequire(resolve(deps, 'package.json')) : createRequire(import.meta.url);
const { chromium, expect } = require('@playwright/test');

test('two isolated Daily profiles play, reopen, resign and adjudicate a separate timeout', { timeout: 100000 }, async t => {
    const { server, pool, tournament, ids } = await startChroniclesDailyBeta({ port: 0, run: 'test_' + randomBytes(6).toString('hex') });
    const origin = 'http://127.0.0.1:' + server.address().port;
    let browser;
    t.after(async () => {
        try { await browser?.close(); } finally {
            server.closeAllConnections();
            await new Promise(done => server.close(done));
            await pool.end();
        }
    });
    browser = await chromium.launch();
    async function profile(slot) {
        const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1366, height: 900 } });
        await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
        const page = await context.newPage();
        page.on('pageerror', error => t.diagnostic(error.message));
        page.on('requestfailed', request => {
            if (request.url().startsWith(origin + '/api/online')) t.diagnostic(request.url() + ' ' + request.failure()?.errorText);
        });
        page.setDefaultTimeout(12000);
        await page.goto(origin + '/__daily/session/' + slot, { waitUntil: 'domcontentloaded' });
        assert.equal(await page.evaluate(async () => (await window.CAISSA_AUTH.whenReady()).userId), ids[slot]);
        return { context, page };
    }
    async function command(page, eventType, action) {
        const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/online'
            && r.request().method() === 'POST' && r.request().postDataJSON()?.eventType === eventType);
        response.catch(() => {});
        let r;
        try {
            await action();
            r = await response;
        } catch (error) {
            t.diagnostic(eventType + ' at ' + page.url() + '\n' + (await page.locator('body').innerText()).slice(-2300));
            throw error;
        }
        const data = await r.json();
        assert.equal(r.ok(), true, JSON.stringify(data));
        return { data, request: r.request() };
    }
    const readGame = async id => (await pool.query('select to_jsonb(g) as game from public.caissa_online_games g where id=$1', [id])).rows[0].game;
    const scoring = async id => (await pool.query(`
        select l.scored_at, l.white_points, l.black_points,
           (select count(*)::int from public.caissa_online_game_events e where e.game_id=l.game_id and e.event_type='game.result') as results
        from public.caissa_online_tournament_games l where l.game_id=$1`, [id])).rows[0];
    const memberTotals = async () => (await pool.query(`
        select sum(m.games_played)::int as plays, sum(m.score)::text as points
        from public.caissa_online_daily_group_members m join public.caissa_online_daily_groups g on g.id=m.group_id
        where g.tournament_id=$1`, [tournament.id])).rows[0];

    const white = await profile('a');
    let black = await profile('b');
    assert.notEqual((await white.context.cookies())[0].value, (await black.context.cookies())[0].value);
    for (const { page } of [white, black]) {
        await command(page, 'daily.join', () => page.getByRole('button', { name: 'Join Daily tournament' }).click());
        await expect(page.getByText('Your participation: Registered')).toBeVisible();
    }
    assert.equal((await pool.query("select count(*)::int as n from public.caissa_online_tournament_participants where tournament_id=$1 and state<>'withdrawn'", [tournament.id])).rows[0].n, tournament.min_players);
    await white.page.getByRole('button', { name: 'Start lab tournament' }).click();
    await expect(white.page.getByText('Your participation: In progress')).toBeVisible();
    await black.page.reload({ waitUntil: 'domcontentloaded' });
    const { rows: [main, reverse] } = await pool.query(`
        select id, white_clerk_id from public.caissa_online_games
        where tournament_id=$1 and ((white_clerk_id=$2 and black_clerk_id=$3)
          or (white_clerk_id=$3 and black_clerk_id=$2))
        order by (white_clerk_id=$2) desc`, [tournament.id, ids.a, ids.b]);
    assert.ok(main && reverse);
    const { rows: [other] } = await pool.query(`
        select id from public.caissa_online_games
        where tournament_id=$1 and white_clerk_id not in ($2,$3) and black_clerk_id not in ($2,$3)
        limit 1`, [tournament.id, ids.a, ids.b]);
    assert.ok(other);

    const anonymous = await browser.newContext({ serviceWorkers: 'block' });
    await anonymous.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const anonymousPage = await anonymous.newPage();
    await anonymousPage.goto(origin + '/online?games=daily');
    await expect(anonymousPage.getByText('Sign in to see your Daily games')).toBeVisible();
    await expect(anonymousPage.locator('.daily-game-row')).toHaveCount(0);
    const anonymousState = await anonymous.request.get(origin + '/api/online?action=state');
    assert.equal(anonymousState.status(), 401);
    assert.equal((await anonymousState.json()).code, 'AUTH_REQUIRED');
    const syncBody = id => ({ protocolVersion: '1.0.0', eventType: 'daily.sync',
        eventId: 'daily-auth-test:' + randomBytes(8).toString('hex'), clientSentAt: Date.now(),
        gameId: null, payload: { tournamentId: tournament.id, gameId: id } });
    const anonymousSync = await anonymous.request.post(origin + '/api/online', {
        headers: { Origin: origin }, data: syncBody(main.id)
    });
    assert.equal(anonymousSync.status(), 401);
    assert.equal((await anonymousSync.json()).code, 'AUTH_REQUIRED');
    await anonymous.close();

    const authHeaders = {
        Origin: origin,
        Authorization: 'Bearer ' + await white.page.evaluate(() => window.CAISSA_AUTH.getToken())
    };
    const sendAsWhite = (eventType, payload, gameId = null) => white.context.request.post(origin + '/api/online', {
        headers: authHeaders,
        data: { protocolVersion: '1.0.0', eventType, eventId: 'daily-auth-test:' + randomBytes(8).toString('hex'),
            clientSentAt: Date.now(), gameId, payload }
    });
    const otherBefore = await readGame(other.id);
    const otherSync = await sendAsWhite('daily.sync', { tournamentId: tournament.id, gameId: other.id });
    assert.equal(otherSync.status(), 200, await otherSync.text());
    const { daily: visibleDaily } = (await otherSync.json()).data.state;
    assert.equal(visibleDaily.game, null);
    assert.ok(![...visibleDaily.games, ...visibleDaily.recentGames].some(game => game.id === other.id));
    const otherMove = await sendAsWhite('game.move', { from: 'e2', to: 'e4', expectedVersion: otherBefore.version }, other.id);
    assert.equal(otherMove.status(), 403, await otherMove.text());
    assert.equal((await otherMove.json()).data.reasonCode, 'NOT_A_PARTICIPANT');
    assert.deepEqual(await readGame(other.id), otherBefore);
    t.diagnostic('Simulated lab sessions: anonymous Online state and game reads require auth. Nonparticipant cannot see or move the other pairing.');

    async function open(page, id = main.id) {
        const hub = page.url().endsWith('/tournaments/daily');
        if (hub) await page.getByRole('link', { name: 'Open My Daily games' }).click();
        else await page.goto(origin + '/online?games=daily', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('#connection-label')).toHaveText('Connected');
        const row = page.locator('.daily-game-row[data-game-id="' + id + '"]');
        await expect(row).toContainText(page === white.page ? 'White ·' : 'Black ·');
        await expect(page.locator('#games-panel-daily').getByText('Not enabled', { exact: true })).toBeHidden();
        const result = await command(page, 'daily.sync', () => row.press('Enter'));
        await expect(page.locator('#game-view')).toBeVisible();
        return result.data.data.state.daily.game;
    }
    async function move(page, from, to) {
        await command(page, 'game.move', async () => {
            const board = page.locator('#online-board');
            for (const square of [from, to]) {
                const box = await board.locator('.caissa-board__square[data-square="' + square + '"]').boundingBox();
                assert.ok(box);
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            }
        });
    }
    await open(white.page);
    await move(white.page, 'e2', 'e4');
    await open(black.page);
    await move(black.page, 'e7', 'e5');
    const stored = await readGame(main.id);
    assert.equal(stored.turn, 'white');
    assert.equal(stored.ply, 2);
    assert.ok(Date.parse(stored.move_deadline_at) > Date.now());

    await black.page.getByRole('link', { name: 'Sign out' }).click();
    await black.page.goto(origin + '/online?games=daily');
    await expect(black.page.getByText('Sign in to see your Daily games')).toBeVisible();
    await expect(black.page.locator('.daily-game-row')).toHaveCount(0);
    await black.context.close();
    black = await profile('b');
    for (const { page } of [white, black]) {
        const reopened = await open(page);
        assert.equal(reopened.fen, stored.fen);
        assert.equal(reopened.turn, stored.turn);
        assert.equal(reopened.move_deadline_at, stored.move_deadline_at);
        await expect(page.locator('#online-board .caissa-board__piece[data-square="e4"]')).toBeVisible();
        await expect(page.locator('#online-board .caissa-board__piece[data-square="e5"]')).toBeVisible();
        await expect(page.locator('#turn-copy')).toHaveText(page === white.page ? 'Your turn' : /to move/u);
        await expect(page.locator('#room-status')).toContainText('Daily game');
    }
    assert.equal((await memberTotals()).plays, 0);
    const resigned = await command(black.page, 'game.resign', async () => {
        await black.page.locator('#resign-game').click();
        await black.page.locator('#confirm-dialog [value="confirm"]').click();
    });
    await expect(black.page.locator('#result-view')).toBeVisible();
    const result = await readGame(main.id);
    assert.deepEqual([result.result, result.termination], ['1-0', 'resignation']);
    const recorded = await scoring(main.id);
    assert.deepEqual([recorded.white_points, recorded.black_points, recorded.results], [2, 0, 1]);
    const duplicate = await black.context.request.post(origin + '/api/online', {
        data: resigned.request.postDataJSON(), headers: {
            Origin: origin, Authorization: (await resigned.request.allHeaders()).authorization
        }
    });
    assert.equal(duplicate.status(), 200, await duplicate.text());
    assert.deepEqual(await scoring(main.id), recorded);
    assert.deepEqual(await memberTotals(), { plays: 2, points: '1.00' });
    t.diagnostic('Normal Hub join, canonical pairing, e4/e5, both reopened boards, resignation and command replay passed.');

    await pool.query("update public.caissa_online_games set move_deadline_at=clock_timestamp()-interval '1 second' where id=$1 and status='active'", [reverse.id]);
    const adjudicate = async () => (await pool.query('select caissa_online_private.daily_process(clock_timestamp(),100) as count')).rows[0].count;
    assert.equal(await adjudicate(), 1);
    const timeout = await readGame(reverse.id);
    assert.deepEqual([timeout.result, timeout.termination, timeout.move_deadline_at], ['0-1', 'timeout', null]);
    const timeoutScoring = await scoring(reverse.id);
    assert.deepEqual([timeoutScoring.white_points, timeoutScoring.black_points, timeoutScoring.results], [0, 2, 1]);
    assert.ok(timeout.deadline_processed_at);
    assert.equal(await adjudicate(), 0);
    assert.deepEqual(await readGame(reverse.id), timeout);
    assert.deepEqual(await scoring(reverse.id), timeoutScoring);
    assert.deepEqual(await memberTotals(), { plays: 4, points: '2.00' });
    const { rows: [cron] } = await pool.query("select exists(select from pg_extension where extname='pg_cron') as installed");
    t.diagnostic('Manual Daily processor and retry passed. pg_cron installed: ' + cron.installed);
});
