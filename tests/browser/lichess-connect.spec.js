import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const liveGame = { gameId: 'AbCd1234', speed: 'rapid', variant: { key: 'standard' }, isMyTurn: true, opponent: { username: 'LiveRival' } };
const dailyGame = { gameId: 'Daily123', speed: 'correspondence', variant: { key: 'standard' }, isMyTurn: false, opponent: { username: 'DailyRival' } };
const completed = { provider: 'lichess', status: 'completed', external_game_id: 'History1', opponent_name: 'HistoryRival',
    player_color: 'white', rated: true, speed: 'rapid', result: '1-0', started_at: '2026-11-12T18:00:00Z',
    pgn: '[Event "Lichess QA"]\n[Result "1-0"]\n\n1. e4 e5 1-0' };
const state = (moves = '', status = 'started') => ({ type: 'gameState', status, moves, wtime: 600000, btime: 600000, winner: status === 'mate' ? 'white' : undefined });
const full = (game = liveGame, moves = '') => ({
    type: 'gameFull', id: game.gameId, initialFen: 'startpos', speed: game.speed,
    white: { id: 'qauser', name: 'QAUser', rating: 1600 }, black: { id: 'rival', name: game.opponent.username, rating: 1700 },
    state: state(moves)
});
const push = (page, stream, value) => page.evaluate(({ stream, value }) => window.qaLichessStreams[stream].send(value), { stream, value });

async function fixture(context, settings = {}) {
    const data = { games: [], enabled: true, connected: true, history: [], mutations: [], ...settings };
    await context.route(/\/js\/caissa-auth\.js(?:\?|$)/, route => route.fulfill({
        contentType: 'text/javascript',
        body: "window.CAISSA_AUTH={isLoaded:true,isSignedIn:true,userId:'qa',fullName:'QA',getToken:async()=> 'test-token',whenReady:async()=>window.CAISSA_AUTH};"
    }));
    await context.route('**/api/online**', route => {
        const action = new URL(route.request().url()).searchParams.get('action');
        return route.fulfill({ json: action === 'config' ? {
            protocolVersion: '1.0.0', rollout: 'preview', enabled: true,
            capabilities: { matchmaking: true, rated: true, tournaments: true, multiboard: true }
        } : { data: { state: { profile: { display_name: 'QA', rating: 1200 }, ticket: null, game: null,
            recentGames: [{ id: 'native-id', opponent_display_name: 'NativeRival' }], players: [], challenges: [] } } } });
    });
    await context.route('**/api/lichess/connect**', route => {
        if (data.upstreamDown) return route.fulfill({ status: 503, json: {} });
        const action = new URL(route.request().url()).searchParams.get('action');
        if (action === 'config') return route.fulfill({ json: { enabled: data.enabled } });
        if (action === 'status') return route.fulfill({ json: data.connected
            ? { connected: true, account: { id: 'qauser', username: 'QAUser' } } : { connected: false } });
        if (action === 'disconnect') {
            data.connected = false;
            return route.fulfill({ status: 204 });
        }
        return route.fulfill({ json: { result: 'cancelled' } });
    });
    await context.route('**/api/lichess/board**', route => {
        const action = new URL(route.request().url()).searchParams.get('action');
        if (action === 'ongoing') return route.fulfill({ json: { nowPlaying: data.games } });
        if (action === 'history') return route.fulfill({ json: { games: data.history } });
        data.mutations.push({ action, payload: route.request().postDataJSON() });
        return route.fulfill({ json: { ok: true, id: 'Seek1234' } });
    });
    await context.addInitScript(() => {
        const fetch = window.fetch.bind(window);
        window.qaLichessStreams = {};
        window.qaLichessConnections = [];
        window.fetch = (input, init) => {
            const url = new URL(input, location.origin);
            const action = url.searchParams.get('action');
            const realtimeSeek = action === 'seek' && !('days' in JSON.parse(init.body));
            if (url.pathname !== '/api/lichess/board' || (!['events', 'game-stream'].includes(action) && !realtimeSeek)) return fetch(input, init);
            const key = action === 'game-stream' ? url.searchParams.get('gameId') : action;
            window.qaLichessConnections.push(key);
            const encoder = new TextEncoder();
            const body = new ReadableStream({
                start(controller) {
                    window.qaLichessStreams[key] = {
                        send(value) { controller.enqueue(encoder.encode(JSON.stringify(value) + '\n')); },
                        end() { controller.close(); delete window.qaLichessStreams[key]; }
                    };
                    init.signal.addEventListener('abort', () => window.qaLichessStreams[key]?.end(), { once: true });
                }
            });
            return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }));
        };
    });
    return data;
}

async function waitStream(page, key) {
    await page.waitForFunction(key => Boolean(window.qaLichessStreams[key]), key);
}

test('native Online ignores the Lichess flag, provider outages and old network parameter', async ({ page, context }) => {
    const data = await fixture(context);
    const seen = [];
    page.on('request', request => {
        if (/\/api\/lichess\/|\/js\/lichess\//u.test(request.url())) seen.push(new URL(request.url()).pathname);
    });
    for (const scenario of [{ enabled: true }, { enabled: false }, { upstreamDown: true }]) {
        Object.assign(data, scenario);
        await page.goto('/online?network=lichess');
        await expect(page.locator('#online-board')).toBeVisible();
        await expect(page.locator('#tab-tournaments')).toBeVisible();
        await expect(page.locator('#connection-label')).toHaveText('Connected');
        await expect(page.locator('#lichess-board, [data-network="lichess"]')).toHaveCount(0);
        await expect(page.getByText('Lichess Connect', { exact: true })).toHaveCount(0);
    }
    expect(seen).toEqual([]);
});

test('OAuth callback posts with the loaded Clerk session, cleans the URL and preserves account status', async ({ page, context }) => {
    const data = await fixture(context);
    const oauthState = 'A'.repeat(43);
    const posted = page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith('action=callback'));
    await page.goto(`/lichess#lichessReturn=1&state=${oauthState}&error=access_denied`);
    const request = await posted;
    expect(request.headers().authorization).toBe('Bearer test-token');
    expect(request.postDataJSON()).toEqual({ state: oauthState, error: 'access_denied', code: null });
    await expect(page).toHaveURL(/\/lichess$/);
    await expect(page.locator('#lichess-message')).toHaveText('Lichess authorization was cancelled.');
    await expect(page.locator('#connection-state')).toHaveText('Connected as QAUser');
    await page.reload();
    await expect(page.getByRole('link', { name: '@QAUser ↗' })).toHaveAttribute('href', 'https://lichess.org/@/QAUser');
    await page.getByRole('button', { name: 'Disconnect' }).click();
    expect(data.connected).toBe(false);
    await expect(page.getByRole('button', { name: 'Connect Lichess Account' })).toBeEnabled();
});

test('OAuth return waits for Clerk restoration and confirms the linked account after reload', async ({ page, context }) => {
    const data = await fixture(context, { connected: false });
    await page.route(/\/js\/caissa-auth\.js(?:\?|$)/u, route => route.fulfill({
        contentType: 'text/javascript',
        body: `
            const auth = { isLoaded: false, isSignedIn: false };
            auth.whenReady = () => auth.isLoaded ? Promise.resolve(auth) : pending;
            const pending = new Promise(resolve => window.qaRestoreClerk = () => {
                Object.assign(auth, { isLoaded: true, isSignedIn: true, userId: 'qa', getToken: async () => 'test-token' });
                sessionStorage.setItem('qaClerkRestored', '1');
                resolve(auth);
            });
            window.CAISSA_AUTH = auth;
            if (sessionStorage.getItem('qaClerkRestored')) window.qaRestoreClerk();
        `
    }));
    let submissions = 0;
    await page.route('**/api/lichess/connect?action=callback', route => {
        expect(route.request().method()).toBe('POST');
        expect(route.request().headers().authorization).toBe('Bearer test-token');
        submissions++;
        data.connected = true;
        return route.fulfill({ json: { result: 'connected' } });
    });
    await page.goto(`/lichess#lichessReturn=1&state=${'P'.repeat(43)}&code=FIXTURE_RETURN_CODE`);
    await expect(page).toHaveURL(/\/lichess$/);
    await expect(page.locator('#lichess-workspace')).toBeVisible();
    expect(submissions).toBe(0);
    await page.evaluate(() => window.qaRestoreClerk());
    await expect(page.locator('#lichess-message')).toHaveText('Your Lichess account is connected.');
    await expect(page.locator('#connection-state')).toHaveText('Connected as QAUser');
    await page.reload();
    await expect(page.locator('#connection-state')).toHaveText('Connected as QAUser');
    expect(submissions).toBe(1);
});

test('OAuth return without a restored Clerk session offers a recovery message and avoids exchange', async ({ page, context }) => {
    await fixture(context);
    await page.route(/\/js\/caissa-auth\.js(?:\?|$)/u, route => route.fulfill({
        contentType: 'text/javascript',
        body: 'window.CAISSA_AUTH={isLoaded:true,isSignedIn:false,whenReady:async()=>window.CAISSA_AUTH};'
    }));
    let submitted = false;
    await page.route('**/api/lichess/connect?action=callback', route => {
        submitted = true;
        return route.abort();
    });
    await page.goto(`/lichess#lichessReturn=1&state=${'P'.repeat(43)}&code=FIXTURE_RETURN_CODE`);
    await expect(page).toHaveURL(/\/lichess$/);
    await expect(page.locator('#lichess-message')).toHaveText('Sign in to CAISSA with the same account, then start a new Lichess connection.');
    await expect(page.getByRole('link', { name: 'Sign in to CAISSA' })).toBeVisible();
    expect(submitted).toBe(false);
});

test('the flag controls desktop and mobile Lichess entry points', async ({ page, context }) => {
    const data = await fixture(context, { enabled: false });
    await page.goto('/lichess');
    await expect(page.locator('#connection-state')).toHaveText('Lichess Connect is unavailable');
    await expect(page.locator('#lichess-board')).toBeHidden();
    await page.goto('/play-hub');
    await expect(page.getByRole('link', { name: /FICS/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Lichess Connect/ })).toHaveCount(0);
    data.enabled = true;
    await page.reload();
    await expect(page.getByRole('link', { name: /Lichess Connect/ })).toHaveAttribute('href', '/lichess');
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.goto('/');
    await expect(page.getByRole('link', { name: /Lichess Connect/ }).first()).toHaveAttribute('href', '/lichess');
});

test('matches, challenges, correspondence and cancellation use the dedicated Board API', async ({ page, context }) => {
    const data = await fixture(context);
    await page.goto('/lichess');
    await waitStream(page, 'events');
    await page.getByRole('button', { name: 'Find Opponent' }).click();
    await expect(page.locator('#lichess-message')).toContainText('Confirm the Fair Play agreement');
    await page.locator('#fair-play').check();
    await page.getByRole('button', { name: 'Find Opponent' }).click();
    await waitStream(page, 'seek');
    await page.getByRole('button', { name: 'Cancel Search' }).click();
    await expect(page.locator('#lichess-message')).toHaveText('Search cancelled.');
    await page.locator('#time-control').selectOption('5+0');
    await expect(page.getByRole('button', { name: 'Find Opponent' })).toBeDisabled();
    await page.locator('#opponent').fill('Rival');
    await page.getByRole('button', { name: 'Send Challenge' }).click();
    await expect(page.locator('#lichess-message')).toContainText('Challenge sent');
    await push(page, 'events', { type: 'challenge', compat: { board: true }, challenge: {
        id: 'Direct12', challenger: { id: 'rival', name: 'Rival' }, speed: 'blitz', rated: false, variant: { key: 'standard' }
    } });
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect(page.locator('#lichess-message')).toHaveText('Challenge accepted.');
    await page.getByRole('tab', { name: 'New Game' }).click();
    await page.locator('#time-control').selectOption('3d');
    await page.getByRole('button', { name: 'Find Opponent' }).click();
    await expect(page.locator('#lichess-message')).toContainText('Correspondence seek posted');
    expect(data.mutations).toEqual([
        { action: 'challenge', payload: { username: 'Rival', limit: 300, increment: 0, rated: false } },
        { action: 'challenge', payload: { operation: 'accept', challengeId: 'Direct12' } },
        { action: 'seek', payload: { days: 3, rated: false } }
    ]);
});

test('two tabs share one stream, play on a dedicated board and release Fair Play only after all games finish', async ({ page, context }) => {
    const data = await fixture(context, { games: [liveGame, dailyGame], history: [completed, { ...completed, provider: 'caissa', opponent_name: 'NativeRival' }] });
    await page.goto('/lichess');
    await waitStream(page, 'events');
    await page.getByRole('tab', { name: 'Games', exact: true }).click();
    await expect(page.locator('#correspondence-games')).toContainText('DailyRival');
    await page.locator('#live-games').getByRole('button', { name: 'Resume Game' }).click();
    await waitStream(page, liveGame.gameId);
    await push(page, liveGame.gameId, full());
    const follower = await context.newPage();
    await follower.goto('/lichess?game=AbCd1234');
    await expect(follower.locator('#top-player')).toContainText('LiveRival');
    expect(await follower.evaluate(() => window.qaLichessConnections)).toEqual([]);
    const pawn = page.locator('#lichess-board [role="gridcell"][data-square="e2"]');
    await expect(pawn).toBeVisible();
    await pawn.click();
    await page.locator('#lichess-board [role="gridcell"][data-square="e4"]').click();
    await expect.poll(() => data.mutations).toContainEqual({ action: 'move', payload: { gameId: liveGame.gameId, move: 'e2e4' } });
    await push(page, liveGame.gameId, state('e2e4'));
    await expect(follower.locator('#move-list')).toContainText('e4');
    await page.getByRole('tab', { name: 'Game History' }).click();
    await expect(page.locator('#history-list')).toContainText('HistoryRival');
    await expect(page.locator('#history-list')).not.toContainText('NativeRival');
    const historyAnalyze = page.locator('#history-list').getByRole('button', { name: 'Analyze Game' });
    await expect(historyAnalyze).toBeDisabled();

    const native = await context.newPage();
    await native.goto('/online');
    await expect(native.locator('#online-board')).toBeVisible();
    await expect(native.locator('#lichess-board')).toHaveCount(0);
    await expect(page.locator('#move-list')).toContainText('e4');

    const analyze = await context.newPage();
    await analyze.goto('/analyze');
    await expect(analyze.locator('html')).toHaveAttribute('data-external-fair-play-blocked', 'true');
    await expect.poll(() => analyze.evaluate(async () => {
        if (!window.EngineAdapter) return null;
        try { await new window.EngineAdapter({ autoStart: false }).start(); } catch (error) { return error.code; }
        return null;
    })).toBe('EXTERNAL_ACTIVE_GAME_FAIR_PLAY');

    data.games = [dailyGame];
    await push(page, liveGame.gameId, state('e2e4 e7e5', 'mate'));
    await expect(follower.locator('#game-status')).toContainText('Game ended');
    await expect(page.locator('#analyze-current-game')).toBeDisabled();
    await expect(analyze.locator('html')).toHaveAttribute('data-external-fair-play-blocked', 'true');
    data.games = [];
    await push(page, 'events', { type: 'gameFinish', game: { id: dailyGame.gameId, speed: 'correspondence' } });
    await expect(analyze.locator('html')).not.toHaveAttribute('data-external-fair-play-blocked', 'true');
    await expect(historyAnalyze).toBeEnabled();
    await expect(page.locator('#analyze-current-game')).toBeEnabled();

    const handoff = page.waitForURL(/\/analyze\?handoff=[A-Za-z0-9_-]+$/);
    await historyAnalyze.click();
    await handoff;
    const stored = await page.evaluate(() => {
        const token = new URL(location.href).searchParams.get('handoff');
        return JSON.parse(sessionStorage.getItem('caissa:analyze:handoff:v1:' + token) || '{}');
    });
    expect(stored.payload).toMatchObject({ pgn: completed.pgn, mode: 'human-online', recordStatus: 'completed' });
    expect(stored.source).toBe('lichess');
});

for (const [device, viewport] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
    test(`Moves and PGN stay with the workspace through game states on ${device}`, async ({ page, context }, testInfo) => {
        const data = await fixture(context, { games: [liveGame] });
        await page.setViewportSize(viewport);
        const capture = async phase => {
            const target = process.env.CAISSA_LICHESS_UI_EVIDENCE_DIR;
            if (target && testInfo.project.name === 'chromium') {
                if (device === 'mobile' && phase === 'completed') {
                    await page.locator('#game-review-actions').scrollIntoViewIfNeeded();
                }
                await page.screenshot({ path: join(target, `${device}-${phase}.png`), animations: 'disabled' });
            }
        };
        const section = page.locator('#game-workspace #moves');
        await page.goto('/lichess');
        await expect(page.locator('#connection-state')).toHaveText('Connected as QAUser');
        await waitStream(page, 'events');
        await expect(section.getByText('Moves will appear here during the game.')).toBeVisible();
        await expect(page.locator('.lc-play #moves')).toHaveCount(0);
        await expect(section.getByRole('button', { name: 'Download PGN' })).toBeHidden();
        await capture('ready');

        await page.getByRole('tab', { name: 'Games', exact: true }).click();
        await page.locator('#live-games').getByRole('button', { name: 'Resume Game' }).click();
        await waitStream(page, liveGame.gameId);
        const opening = 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6';
        await push(page, liveGame.gameId, full(liveGame, opening));
        await expect(page.getByRole('heading', { name: 'Live game', exact: true })).toBeVisible();
        const moveRows = section.locator('#move-list tr');
        await expect(moveRows).toHaveCount(3);
        await expect(moveRows.last().locator('td')).toHaveText(['Qh5', 'Nf6']);
        await expect(section.getByRole('button', { name: 'Offer draw' })).toBeVisible();
        await expect(section.getByText('PGN available after the game.')).toBeVisible();
        await expect(section.getByRole('button', { name: 'Download PGN' })).toBeHidden();
        if (device === 'mobile') {
            const status = await page.locator('#game-status').boundingBox();
            const actions = await section.locator('#game-actions').boundingBox();
            const moves = await section.locator('#moves-scroll').boundingBox();
            expect(status.y + status.height).toBeLessThan(actions.y);
            expect(actions.y + actions.height).toBeLessThan(moves.y);
        }
        await capture('playing');

        const extended = opening + ' b1c3 a7a6' + ' c3b1 f6g8 b1c3 g8f6'.repeat(8);
        await push(page, liveGame.gameId, state(extended));
        await expect(moveRows).toHaveCount(20);
        const scroll = section.locator('#moves-scroll');
        expect(await scroll.evaluate(element => element.scrollHeight > element.clientHeight && element.scrollTop > 0)).toBe(true);
        await scroll.evaluate(element => { element.scrollTop = 0; });
        await push(page, liveGame.gameId, state(extended + ' c3b1 f6g8'));
        await expect(moveRows).toHaveCount(21);
        expect(await scroll.evaluate(element => element.scrollTop)).toBe(0);

        data.games = [];
        await push(page, liveGame.gameId, state(opening + ' h5f7', 'mate'));
        await expect(page.getByRole('heading', { name: 'Game completed', exact: true })).toBeVisible();
        await expect(moveRows.last().locator('td')).toHaveText(['Qxf7#', '—']);
        await expect(section.getByRole('button', { name: 'Offer draw' })).toBeHidden();
        await expect(section.getByRole('link', { name: 'View on Lichess' })).toHaveAttribute('href', 'https://lichess.org/AbCd1234');
        const download = await Promise.all([
            page.waitForEvent('download'), section.getByRole('button', { name: 'Download PGN' }).click()
        ]).then(([entry]) => entry);
        expect(download.suggestedFilename()).toBe('lichess-AbCd1234.pgn');
        const pgn = await readFile(await download.path(), 'utf8');
        expect(pgn).toContain('[Result "1-0"]');
        expect(pgn).toContain('4. Qxf7# 1-0');
        await capture('completed');

        await Promise.all([
            page.waitForURL(/\/analyze\?handoff=[A-Za-z0-9_-]+$/),
            section.getByRole('button', { name: 'Analyze Game' }).click()
        ]);
    });
}

for (const viewport of [
    { label: 'desktop', width: 1440, height: 900 },
    { label: 'laptop', width: 1024, height: 768 },
    { label: 'tablet', width: 768, height: 1024 },
    { label: 'phone', width: 390, height: 844 }
]) {
    test(`board-first layout stays square on ${viewport.label}`, async ({ page, context }) => {
        await fixture(context);
        await page.setViewportSize(viewport);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('/lichess');
        await expect(page.locator('#connection-state')).toHaveText('Connected as QAUser');
        const board = await page.locator('#lichess-board').boundingBox();
        const workspace = await page.locator('.lc-workspace').boundingBox();
        expect(Math.abs(board.width - board.height)).toBeLessThan(2);
        const grid = page.locator('#lichess-board [role="gridcell"]');
        expect(await grid.nth(0).evaluate(square => getComputedStyle(square).backgroundColor))
            .not.toBe(await grid.nth(1).evaluate(square => getComputedStyle(square).backgroundColor));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        if (viewport.width <= 760) expect(board.y + board.height).toBeLessThan(workspace.y);
        else {
            expect(board.x + board.width).toBeLessThan(workspace.x);
            const play = await page.locator('.lc-play').boundingBox();
            expect(play.width / (play.width + workspace.width)).toBeCloseTo(.6, 2);
            if (viewport.label === 'desktop' || viewport.label === 'laptop') {
                const bottomClock = await page.locator('#bottom-clock').boundingBox();
                expect(bottomClock.y + bottomClock.height).toBeLessThanOrEqual(viewport.height);
            }
            if (viewport.label === 'desktop') expect(board.width).toBeGreaterThan(620);
        }
        if (viewport.label === 'desktop' || viewport.label === 'phone') {
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        }
        expect(errors).toEqual([]);
    });
}
