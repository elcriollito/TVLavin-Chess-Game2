import { test, expect, devices } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const liveGame = { gameId: 'AbCd1234', speed: 'rapid', variant: { key: 'standard' }, isMyTurn: true, opponent: { username: 'LiveRival' } };
const dailyGame = { gameId: 'Daily123', speed: 'correspondence', variant: { key: 'standard' }, isMyTurn: false, opponent: { username: 'DailyRival' } };
const completed = { provider: 'lichess', status: 'completed', external_game_id: 'History1', opponent_name: 'HistoryRival',
    player_color: 'white', rated: true, speed: 'rapid', result: '1-0', started_at: '2026-11-12T18:00:00Z',
    pgn: '[Event "Lichess QA"]\n[White "QAUser"]\n[Black "HistoryRival"]\n[TimeControl "600+0"]\n[Result "1-0"]\n\n1. d4 d5 1-0' };
const state = (moves = '', status = 'started') => ({ type: 'gameState', status, moves, wtime: 600000, btime: 600000, winner: status === 'mate' ? 'white' : undefined });
const full = (game = liveGame, moves = '') => ({
    type: 'gameFull', id: game.gameId, initialFen: 'startpos', speed: game.speed,
    ...(game.speed === 'correspondence' ? { daysPerTurn: 3 } : { clock: { initial: 600000, increment: 0 } }),
    white: { id: 'qauser', name: 'QAUser', rating: 1600 }, black: { id: 'rival', name: game.opponent.username, rating: 1700 },
    state: state(moves)
});
const push = (page, stream, value) => page.evaluate(({ stream, value }) => window.qaLichessStreams[stream].send(value), { stream, value });

async function fixture(context, settings = {}) {
    const data = { games: [], enabled: true, connected: true, associated: true, history: [], mutations: [], ...settings };
    // The loopback fixture serves plain HTTP. WebKit honors the shipping
    // upgrade directive for subresources and otherwise tries TLS on that port.
    await context.route(url => url.protocol === 'http:' && url.hostname === '127.0.0.1'
        && url.pathname === '/lichess', async route => {
        const response = await route.fetch();
        const headers = response.headers();
        if (headers['content-security-policy']) {
            headers['content-security-policy'] = headers['content-security-policy']
                .split(';').filter(directive => directive.trim() !== 'upgrade-insecure-requests').join(';');
        }
        await route.fulfill({ response, headers });
    });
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
        if (action === 'config') return route.fulfill({ json: { enabled: data.enabled, unlinkEnabled: data.unlinkEnabled } });
        if (action === 'status') return route.fulfill({ json: data.associated
            ? { connected: data.connected, associated: true, version: 1, account: { id: 'qauser', username: 'QAUser' } }
            : { connected: false, associated: false } });
        if (action === 'disconnect') {
            data.connected = false;
            return route.fulfill({ status: 204 });
        }
        if (action === 'verify-unlink') return route.fulfill({ json: { backendReady: true, requiresReauthentication: false } });
        if (action === 'unlink') {
            data.unlinkRequest = { headers: route.request().headers(), body: route.request().postDataJSON() };
            data.connected = false;
            data.associated = false;
            return route.fulfill({ json: { status: 'UNLINKED' } });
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

test('a disconnected owner verifies and explicitly confirms unlink on mobile', async ({ page, context }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('console', entry => {
        if (entry.type() === 'error') pageErrors.push(entry.text());
    });
    page.on('requestfailed', request => pageErrors.push(`${new URL(request.url()).pathname}: ${request.failure()?.errorText}`));
    const data = await fixture(context, { connected: false, unlinkEnabled: true });
    await page.route(/\/js\/caissa-auth\.js(?:\?|$)/u, route => route.fulfill({
        contentType: 'text/javascript',
        body: `const session = { id: 'sess_qa', startVerification: async () => ({ status: 'complete' }),
            getToken: async () => 'recent-token' };
            window.CAISSA_AUTH = { clerk: { session }, isSignedIn: true, userId: 'qa',
                getToken: async () => 'test-token', whenReady: async () => {} };`
    }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/lichess');
    await expect(page.getByRole('button', { name: 'Connect Lichess Account' })).toBeVisible().catch(error => {
        throw new Error(`Lichess startup errors: ${JSON.stringify(pageErrors)}`, { cause: error });
    });
    await page.getByRole('button', { name: 'Unlink Account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Unlink your Lichess account?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Verify identity & Unlink' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Acknowledge');
    expect(data.unlinkRequest).toBeUndefined();
    await dialog.getByRole('checkbox', { name: /unlinking does not cancel/i }).check();
    await dialog.getByRole('button', { name: 'Verify identity & Unlink' }).click();
    await expect(dialog.getByRole('button', { name: 'Confirm Unlink' })).toBeEnabled();
    expect(data.unlinkRequest).toBeUndefined();
    await dialog.getByRole('button', { name: 'Confirm Unlink' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#lichess-message')).toHaveText('Lichess account unlinked successfully.');
    expect(data.unlinkRequest.headers.authorization).toBe('Bearer recent-token');
    expect(data.unlinkRequest.body).toEqual({ confirmation: 'UNLINK', version: 1, remoteMatchmakingAcknowledged: true });
});

test('an account snapshot gates play and preserves known markers missing from the snapshot', async ({ page, context }) => {
    await fixture(context, { unlinkEnabled: true });
    let deliver;
    const pending = new Promise(resolve => { deliver = resolve; });
    await context.addInitScript(() => {
        localStorage.setItem('caissa:fair-play:active-external-game:prioruser', JSON.stringify({
            provider: 'lichess', gameIds: ['OldGm123'], updatedAt: Date.now()
        }));
        localStorage.setItem('caissa:fair-play:active-external-game:qauser', JSON.stringify({
            provider: 'lichess', gameIds: ['SameGm12'], updatedAt: Date.now()
        }));
        localStorage.setItem('caissa:fair-play:active-external-game', JSON.stringify({
            provider: 'lichess', gameIds: ['Legacy12'], updatedAt: Date.now()
        }));
    });
    await context.route('https://lichess.org/game/export/**', route => route.fulfill({ status: 404 }));
    await page.route('**/api/lichess/board?action=ongoing', async route => {
        await pending;
        await route.fulfill({ json: { nowPlaying: [dailyGame] } });
    });
    await page.goto('/lichess');
    const challenge = page.getByRole('button', { name: 'Send Challenge' });
    try {
        await expect(challenge).toBeVisible();
        await expect(challenge).toBeDisabled();
    } finally { deliver(); }
    await expect(challenge).toBeEnabled();
    await expect.poll(() => page.evaluate(() => window.CaissaExternalFairPlayGate.record()?.gameIds.sort()))
        .toEqual(['Daily123', 'Legacy12', 'OldGm123', 'SameGm12']);
});

test('shared Fair Play remains active on analysis and assistance entry points', async ({ page, context }) => {
    await context.addInitScript(() => {
        localStorage.setItem('caissa:fair-play:active-external-game:qauser', JSON.stringify({
            provider: 'lichess', gameIds: ['LiveAb12'], updatedAt: Date.now()
        }));
    });
    for (const path of ['/analyze', '/scanner', '/opening-database', '/endgame-tablebase']) {
        await page.goto(path, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('html'), path).toHaveAttribute('data-external-fair-play-blocked', 'true');
        expect(await page.evaluate(() => {
            try { window.CaissaExternalFairPlayGate.assertAllowed(); }
            catch (error) { return error.code; }
            return null;
        }), path).toBe('EXTERNAL_ACTIVE_GAME_FAIR_PLAY');
    }
});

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
    await expect(page.locator('#connection-state')).toHaveText('Connected');
    await page.reload();
    await expect(page.getByRole('link', { name: '@QAUser ↗' })).toHaveAttribute('href', 'https://lichess.org/@/QAUser');
    const revoked = page.waitForResponse(response => response.request().method() === 'DELETE'
        && response.url().endsWith('action=disconnect'));
    await page.getByRole('button', { name: 'Disconnect' }).click();
    expect((await revoked).status()).toBe(204);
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
    await expect(page.locator('#connection-state')).toHaveText('Connected');
    await page.reload();
    await expect(page.locator('#connection-state')).toHaveText('Connected');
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
    await expect(page.locator('#lichess-unavailable')).toContainText('Lichess Connect is unavailable.');
    await expect(page.locator('#lichess-unavailable')).toBeVisible();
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
    await page.locator('#time-control').selectOption('10+0');
    await page.getByRole('button', { name: 'Find Opponent' }).click();
    await waitStream(page, 'seek');
    data.games = [liveGame];
    await push(page, 'events', { type: 'gameStart', game: { id: liveGame.gameId, speed: liveGame.speed } });
    await waitStream(page, liveGame.gameId);
    await push(page, liveGame.gameId, full());
    await expect(page.getByRole('tab', { name: 'Moves' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#moves-status')).toHaveText('Your turn');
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
    await expect(page.locator('#moves-panel')).toBeHidden();
    const historyAnalyze = page.locator('#history-list').getByRole('button', { name: 'Analyze Game' });
    await expect(historyAnalyze).toBeDisabled();
    await page.getByRole('button', { name: 'View Moves' }).click();
    await expect(page.locator('#move-list')).toContainText('d4');
    await expect(page.locator('#moves-status')).toContainText('Your live game continues');
    await expect(page.locator('#top-player')).toContainText('LiveRival');
    await expect(page.locator('#analyze-current-game')).toBeDisabled();
    await page.getByRole('button', { name: 'Return to live moves' }).click();
    await expect(page.locator('#move-list')).toContainText('e4');
    await page.getByRole('tab', { name: 'Game History' }).click();
    await push(page, liveGame.gameId, { ...state('e2e4 e7e5'), bdraw: true });
    await expect(page.getByRole('button', { name: 'Decline draw' })).toBeVisible();
    await expect(page.locator('#moves-panel')).toBeHidden();
    expect(await page.evaluate(() => window.qaLichessConnections.filter(key => key === 'AbCd1234'))).toEqual(['AbCd1234']);
    await page.getByRole('tab', { name: 'Moves' }).click();
    await expect(page.locator('#move-list')).toContainText('e5');
    await page.getByRole('tab', { name: 'Game History' }).click();

    const native = await context.newPage();
    await native.goto('/online');
    await expect(native.locator('#online-board')).toBeVisible();
    await expect(native.locator('#lichess-board')).toHaveCount(0);
    await expect(page.locator('#moves-panel')).toBeHidden();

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
    await expect(page.getByRole('tab', { name: 'Moves' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#analyze-current-game')).toBeDisabled();
    await expect(analyze.locator('html')).toHaveAttribute('data-external-fair-play-blocked', 'true');
    data.games = [];
    await push(page, 'events', { type: 'gameFinish', game: { id: dailyGame.gameId, speed: 'correspondence' } });
    await expect(analyze.locator('html')).not.toHaveAttribute('data-external-fair-play-blocked', 'true');
    await expect(page.locator('#analyze-current-game')).toBeEnabled();
    await page.getByRole('tab', { name: 'Game History' }).click();
    await expect(historyAnalyze).toBeEnabled();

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
        const data = await fixture(context, { games: [liveGame], history: [completed] });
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
        await expect(page.locator('#connection-state')).toHaveText('Connected');
        await waitStream(page, 'events');
        await expect(page.locator('#moves-panel')).toBeHidden();
        await expect(page.locator('#game-status')).toBeHidden();
        await expect(page.locator('.lc-play #moves')).toHaveCount(0);
        await capture('new-game');

        await page.locator('#new-tab').focus();
        await page.keyboard.press('End');
        await expect(page.locator('#moves-tab')).toBeFocused();
        await expect(section.getByText('No game selected.', { exact: true })).toBeVisible();
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#new-tab')).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator('#moves-tab')).toBeFocused();
        await page.keyboard.press('Home');
        await expect(page.locator('#new-tab')).toBeFocused();

        await page.getByRole('tab', { name: 'Game History' }).click();
        await expect(page.locator('#history-list')).toContainText('HistoryRival');
        await expect(page.locator('#moves-panel')).toBeHidden();
        await capture('game-history');
        await page.getByRole('button', { name: 'View Moves' }).click();
        await expect(page.locator('#top-player')).toContainText('HistoryRival');
        await expect(section.locator('#move-list')).toContainText('d4');
        await expect(section.locator('#view-current-lichess')).toHaveAttribute('href', 'https://lichess.org/History1');

        await page.getByRole('tab', { name: 'Games', exact: true }).click();
        await expect(page.locator('#moves-panel')).toBeHidden();
        await expect(page.locator('#live-games')).toContainText('LiveRival');
        await capture('games');
        await page.locator('#live-games').getByRole('button', { name: 'Resume Game' }).click();
        await waitStream(page, liveGame.gameId);
        const opening = 'e2e4 e7e5 f1c4 b8c6 d1h5 g8f6';
        await push(page, liveGame.gameId, full(liveGame, opening));
        await expect(page.getByRole('heading', { name: 'Game moves', exact: true })).toBeVisible();
        await expect(section.locator('#moves-details')).toHaveText('Rapid 10+0 · Casual · Lichess');
        await expect(section.locator('#moves-fair-play')).toBeVisible();
        const moveRows = section.locator('#move-list tr');
        await expect(moveRows).toHaveCount(3);
        await expect(moveRows.last().locator('td')).toHaveText(['Qh5', 'Nf6']);
        await expect(page.getByRole('button', { name: 'Offer Draw' })).toBeVisible();
        await expect(section.getByText('PGN available after the game.')).toBeVisible();
        await expect(section.getByRole('button', { name: 'Download PGN' })).toBeHidden();
        if (device === 'mobile') {
            const status = await page.locator('#game-status').boundingBox();
            const actions = await page.locator('#game-actions').boundingBox();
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
        data.history.push({ ...completed, external_game_id: liveGame.gameId, opponent_name: 'LiveRival',
            pgn: '[Result "1-0"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0' });
        await push(page, liveGame.gameId, state(opening + ' h5f7', 'mate'));
        await expect(page.locator('#moves-tab')).toHaveAttribute('aria-selected', 'true');
        await expect(section.locator('#moves-result')).toHaveText('1-0');
        await expect(moveRows.last().locator('td')).toHaveText(['Qxf7#', '—']);
        await expect(page.getByRole('button', { name: 'Offer Draw' })).toBeHidden();
        await expect(section.getByRole('link', { name: 'View on Lichess' })).toHaveAttribute('href', 'https://lichess.org/AbCd1234');
        const download = await Promise.all([
            page.waitForEvent('download'), section.getByRole('button', { name: 'Download PGN' }).click()
        ]).then(([entry]) => entry);
        expect(download.suggestedFilename()).toBe('lichess-AbCd1234.pgn');
        const pgn = await readFile(await download.path(), 'utf8');
        expect(pgn).toContain('[Result "1-0"]');
        expect(pgn).toContain('4. Qxf7# 1-0');
        await capture('completed');
        await page.getByRole('tab', { name: 'Game History' }).click();
        await expect(page.locator('#history-list')).toContainText('LiveRival');
        await page.getByRole('tab', { name: 'Moves' }).click();

        await Promise.all([
            page.waitForURL(/\/analyze\?handoff=[A-Za-z0-9_-]+$/),
            section.getByRole('button', { name: 'Analyze Game' }).click()
        ]);
    });
}

for (const viewport of [
    { label: '1366×768', width: 1366, height: 768, previousBoard: 511 },
    { label: '1440×900', width: 1440, height: 900, previousBoard: 643 },
    { label: '1536×864', width: 1536, height: 864, previousBoard: 607 },
    { label: '1920×1080', width: 1920, height: 1080, previousBoard: 698 },
    { label: 'laptop', width: 1024, height: 768 },
    { label: 'tablet', width: 768, height: 1024 },
    { label: 'phone', width: 390, height: 844 }
]) {
    test(`compact header and square board on ${viewport.label}`, async ({ page, context }) => {
        await fixture(context, { games: [liveGame] });
        await page.setViewportSize(viewport);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('/lichess');
        const header = page.getByRole('banner');
        const heading = page.getByRole('heading', { level: 1 });
        await expect(heading).toHaveCount(1);
        await expect(header.getByRole('heading', { level: 1 })).toHaveText('CAISSA Lichess Connect');
        await expect(header.getByRole('navigation').getByRole('link')).toHaveText(['CAISSA Online', 'FICS', 'Home']);
        const home = header.getByRole('link', { name: 'Home', exact: true });
        await expect(home).toHaveAttribute('href', '/');
        await home.focus();
        await expect(home).toBeFocused();
        await expect(header.getByRole('status')).toHaveCount(0);
        await expect(page.locator('#new-panel #connection-state')).toHaveText('Connected');
        await expect(page.locator('#new-panel').getByRole('link', { name: /@QAUser/ }))
            .toHaveAttribute('href', 'https://lichess.org/@/QAUser');
        const description = header.getByText('Play on the Lichess network using the CAISSA chess interface.');
        if (viewport.width > 1050) await expect(description).toBeVisible();
        else await expect(description).toBeHidden();
        await waitStream(page, 'events');
        await page.getByRole('tab', { name: 'Games', exact: true }).click();
        await page.locator('#live-games').getByRole('button', { name: 'Resume Game' }).click();
        await waitStream(page, liveGame.gameId);
        await push(page, liveGame.gameId, full(liveGame, 'e2e4 e7e5'));
        await expect(page.locator('#top-player')).toContainText('LiveRival');
        const board = await page.locator('#lichess-board').boundingBox();
        const play = await page.locator('.lc-play').boundingBox();
        const workspace = await page.locator('.lc-workspace').boundingBox();
        const headerBox = await header.boundingBox();
        const topClock = await page.locator('#top-clock').boundingBox();
        const bottomClock = await page.locator('#bottom-clock').boundingBox();
        expect(play.y - (headerBox.y + headerBox.height)).toBeCloseTo(10, 0);
        expect(Math.abs(board.width - board.height)).toBeLessThan(2);
        const grid = page.locator('#lichess-board [role="gridcell"]');
        expect(await grid.nth(0).evaluate(square => getComputedStyle(square).backgroundColor))
            .not.toBe(await grid.nth(1).evaluate(square => getComputedStyle(square).backgroundColor));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        for (const tab of await page.getByRole('tab').all()) {
            await tab.click();
            await expect(tab).toHaveAttribute('aria-selected', 'true');
            await expect(page.getByRole('tabpanel')).toHaveCount(1);
            const bounds = await tab.boundingBox();
            expect(bounds.x).toBeGreaterThanOrEqual(workspace.x);
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(workspace.x + workspace.width);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        }
        if (viewport.width <= 760) expect(bottomClock.y + bottomClock.height).toBeLessThan(workspace.y);
        else {
            expect(board.x + board.width).toBeLessThan(workspace.x);
            expect(play.y).toBeCloseTo(workspace.y, 1);
            expect(play.height).toBeCloseTo(workspace.height, 1);
            expect(play.width / (play.width + workspace.width)).toBeCloseTo(.6, 2);
            if (viewport.previousBoard) {
                expect(board.width).toBeGreaterThan(viewport.previousBoard);
                const bottomGap = viewport.height - play.y - play.height;
                expect(bottomGap).toBeGreaterThanOrEqual(0);
                expect(bottomGap).toBeLessThanOrEqual(16);
            }
        }
        expect(topClock.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
        expect(bottomClock.y + bottomClock.height).toBeLessThanOrEqual(viewport.height);
        if (viewport.label === '1440×900' || viewport.label === 'phone') {
            expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
        }
        expect(errors).toEqual([]);
    });
}

for (const [device, project] of [['iPhone 13', 'webkit'], ['Pixel 7', 'chromium']]) {
    test(`four workspace tabs fit on ${device} emulation`, async ({ browser }, testInfo) => {
        test.skip(testInfo.project.name !== project);
        const { defaultBrowserType, ...profile } = devices[device];
        const context = await browser.newContext({ ...profile, baseURL: testInfo.project.use.baseURL });
        try {
            await fixture(context);
            const page = await context.newPage();
            await page.goto('/lichess');
            await expect(page.locator('#connection-state')).toHaveText('Connected');
            await expect(page.getByRole('banner').getByRole('link', { name: 'Home', exact: true })).toBeVisible();
            for (const tab of await page.getByRole('tab').all()) {
                await tab.tap();
                await expect(tab).toHaveAttribute('aria-selected', 'true');
                await expect(page.getByRole('tabpanel')).toHaveCount(1);
                expect(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth)).toBe(true);
            }
        } finally { await context.close(); }
    });
}

test('a Clerk identity switch clears a reserved account and cancels the pending OAuth redirect', async ({ page, context }) => {
    const data = await fixture(context, { connected: false });
    let release;
    const waiting = new Promise(resolve => { release = resolve; });
    const redirects = [];
    await page.route('https://lichess.org/**', route => { redirects.push('redirect'); return route.abort(); });
    await page.route('**/api/lichess/connect?action=start', async route => {
        await waiting;
        await route.fulfill({ json: { authorizationUrl: 'https://lichess.org/oauth?state=fixture' } });
    });
    await page.goto('/lichess');
    await expect(page.locator('#profile')).toContainText('@QAUser');
    const started = page.waitForRequest('**/api/lichess/connect?action=start');
    const aborted = page.waitForEvent('requestfailed', req => req.url().endsWith('action=start'));
    await page.locator('#connect').click();
    await started;
    data.associated = false;
    await page.evaluate(() => {
        window.CAISSA_AUTH.userId = 'qa-other';
        window.dispatchEvent(new Event('caissa-auth-change'));
    });
    release();
    await aborted;
    await expect(page.locator('#connection-state')).toHaveText('Lichess disconnected');
    await expect(page.locator('#profile')).toHaveText('');
    await expect(page.locator('#profile')).not.toHaveAttribute('href', /.+/);
    await expect(page.locator('#connect')).toBeEnabled();
    expect(redirects).toEqual([]);
});

test('phone reload keeps an expired association reserved and never opens a game stream', async ({ page, context }) => {
    const data = await fixture(context);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.route('**/api/lichess/connect?action=status', route => route.fulfill({
        json: { connected: false, associated: true, expired: data.connected, version: 6,
            account: { id: 'qauser', username: 'QAUser' } }
    }));
    await page.goto('/lichess');
    await expect(page.locator('#lichess-message')).toContainText('authorization expired');
    await page.reload();
    await expect(page.locator('#connection-state')).toContainText('account link reserved');
    await expect(page.locator('#connect')).toBeHidden();
    await expect(page.locator('#disconnect')).toBeEnabled();
    await expect(page.locator('#unlink-account')).toBeHidden();
    await page.locator('#disconnect').click();
    await expect(page.locator('#connect')).toBeVisible();
    await expect(page.locator('#connect')).toBeEnabled();
    await expect(page.locator('#disconnect')).toBeHidden();
    await expect(page.locator('#match-form')).toBeHidden();
    expect(await page.evaluate(() => window.qaLichessConnections)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('real auth bridge resets Lichess on a new Clerk session for the same owner', async ({ page, context }) => {
    const data = await fixture(context, { connected: false });
    // Let caissa-auth.js register its actual SDK listener and emit the event.
    // Only the external SDK and its public configuration are synthetic.
    await page.route(/\/js\/caissa-auth\.js(?:\?|$)/u, route => route.continue());
    await page.route(/\/js\/auth-config\.js(?:\?|$)/u, route => route.fulfill({
        contentType: 'text/javascript',
        body: "window.CAISSA_AUTH_CONFIG={CLERK_PUBLISHABLE_KEY:'fixture',DEFAULT_FREE_CREDITS:0," +
            "STORAGE_KEYS:{USER_PROFILE:'qa-profile',AUTH_STATE:'qa-auth'}};" +
            "window.CAISSA_AUTH_CONFIG_UTILS={isValidClerkPublishableKey:key=>key==='fixture'};"
    }));
    await context.addInitScript(() => {
        window.Clerk = {
            load: async () => {},
            user: { id: 'qa', fullName: 'QA' },
            session: { id: 'session-a', getToken: async () => 'first' },
            addListener(listener) { window.notifyClerk = listener; }
        };
    });
    await page.goto('/lichess');
    await expect(page.locator('#profile')).toContainText('@QAUser');
    data.associated = false;
    const requests = [];
    page.on('request', request => {
        if (request.url().endsWith('action=status')) requests.push(request.headers().authorization);
    });
    const changes = await page.evaluate(() => {
        const owners = [];
        if (window.CAISSA_AUTH.status !== 'authenticated') throw new Error('Fixture authentication did not finish');
        window.addEventListener('caissa-auth-change', event => owners.push(event.detail.userId));
        window.notifyClerk();
        window.Clerk.session = { id: 'session-b', getToken: async () => 'second' };
        window.notifyClerk();
        window.notifyClerk();
        return owners;
    });
    expect(changes).toEqual(['qa']);
    await expect(page.locator('#connection-state')).toHaveText('Lichess disconnected');
    await expect(page.locator('#profile')).toHaveText('');
    await expect(page.locator('#profile')).not.toHaveAttribute('href', /.+/);
    expect(requests).toEqual(['Bearer second']);
});

test('reserved account recovery never recommends the unavailable Unlink action', async ({ page, context }) => {
    await fixture(context, { connected: false, associated: false, unlinkEnabled: false });
    await page.route('**/api/lichess/connect?action=callback', route => route.fulfill({
        json: { result: 'account_already_linked' }
    }));
    await page.goto('/lichess#lichessReturn=1&state=' + 'A'.repeat(43) + '&code=FIXTURE_CODE');
    await expect(page.locator('#lichess-recovery a')).toBeVisible();
    await expect(page.locator('#lichess-recovery a')).toHaveAttribute('href', '/signin?redirect_url=%2Flichess');
    await expect(page.locator('#lichess-message')).toContainText('original CAISSA account');
    expect(await page.locator('#lichess-message').textContent()).not.toMatch(/unlink/iu);
    await expect(page.locator('#unlink-account')).toBeHidden();
});
