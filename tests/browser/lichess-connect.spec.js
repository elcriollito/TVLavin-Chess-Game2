import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
    await page.route('**/js/caissa-auth.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: `window.CAISSA_AUTH={isLoaded:true,isSignedIn:true,userId:'lichess_test_user',fullName:'Alex',getToken:async()=> 'test-token',whenReady:async()=>window.CAISSA_AUTH};`
    }));
    await page.route('**/api/online**', route => {
        const action = new URL(route.request().url()).searchParams.get('action');
        const json = action === 'config' ? {
            protocolVersion: '1.0.0', rollout: 'preview', enabled: true,
            capabilities: { matchmaking: true, rated: true, tournaments: true, multiboard: true }
        } : { data: { state: {
            profile: { display_name: 'Alex' }, ticket: null, game: null, recentGames: [], players: [], challenges: []
        } } };
        return route.fulfill({ json });
    });
    await page.route('**/api/lichess/connect**', route => {
        const url = new URL(route.request().url());
        if (url.searchParams.get('action') === 'config') return route.fulfill({ json: { enabled: true } });
        if (url.searchParams.get('action') === 'status') return route.fulfill({ json: {
            connected: true, account: { username: 'CaissaTester', title: null }, profileUrl: 'https://lichess.org/@/CaissaTester'
        } });
        return route.fulfill({ json: { games: [] } });
    });
    await page.route('**/api/lichess/board**', route => route.fulfill({ json: { nowPlaying: [] } }));
});

test('OAuth return clears the fragment and completes with the loaded Clerk session', async ({ page }) => {
    await page.route('**/api/lichess/connect?action=callback', route =>
        route.fulfill({ json: { result: 'cancelled' } }));
    const state = 'A'.repeat(43);
    const completed = page.waitForRequest(req => req.method() === 'POST'
        && new URL(req.url()).searchParams.get('action') === 'callback');
    await page.goto(`/online?network=lichess#lichessReturn=1&state=${state}&error=access_denied`);
    const request = await completed;
    expect(request.headers()['authorization']).toBe('Bearer test-token');
    expect(request.postDataJSON()).toEqual({ state, error: 'access_denied', code: null });
    await expect(page).toHaveURL(/\/online\?network=lichess$/);
    await expect(page.locator('#online-toast')).toHaveText('Lichess authorization cancelled.');
    await expect(page.locator('#lichess-fair-play-notice')).toBeVisible();
});

test('a native refresh leaves the active Lichess board in place', async ({ page }) => {
    await page.route('**/api/lichess/board**', route => {
        const action = new URL(route.request().url()).searchParams.get('action');
        if (action === 'ongoing') return route.fulfill({ json: { nowPlaying: [{ gameId: 'AbCd1234' }] } });
        if (action === 'game-stream') return route.fulfill({
            contentType: 'application/x-ndjson',
            body: JSON.stringify({
                type: 'gameFull', id: 'AbCd1234', initialFen: 'startpos',
                white: { id: 'caissatester', name: 'CaissaTester' },
                black: { id: 'rival', name: 'Rival' },
                state: { status: 'started', moves: 'e2e4', wtime: 600000, btime: 600000 }
            }) + '\n'
        });
        if (action === 'events') return route.fulfill({ contentType: 'application/x-ndjson', body: '\n' });
        return route.fulfill({ json: { games: [] } });
    });
    await page.goto('/online?network=lichess');
    await expect(page.locator('#move-list')).toContainText('e4');
    const nativeRefresh = page.waitForResponse(res => res.url().includes('/api/online?action=state'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await nativeRefresh;
    await expect(page.locator('#connection-label')).toHaveText('Connected');
    await expect(page.locator('#game-view')).toBeVisible();
    await expect(page.locator('#move-list')).toContainText('e4');
});

for (const viewport of [
    { label: 'desktop', width: 1440, height: 900 },
    { label: 'mobile', width: 390, height: 844 }
]) {
    test(`Lichess network is accessible and responsive on ${viewport.label}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('/online');
        const lichessNetwork = page.locator('[data-network="lichess"]');
        await expect(lichessNetwork).toBeVisible();
        await lichessNetwork.click();
        await expect(lichessNetwork).toHaveAttribute('aria-checked', 'true');
        await expect(page.locator('#lichess-account-title')).toHaveText('CaissaTester');
        await expect(page.locator('#lichess-fair-play-notice')).toBeVisible();
        await expect(page.locator('#find-game')).toBeDisabled();
        await page.locator('#lichess-fair-play-accepted').check();
        await expect(page.locator('#find-game')).toBeEnabled();
        await expect(page.locator('[data-control="bullet-1-0"]')).toBeDisabled();
        await expect(page.locator('[data-control="rapid-10-0"]')).toBeEnabled();
        await expect(page.locator('body')).not.toHaveCSS('overflow-x', 'scroll');
        // The shell has one pre-existing best-practice `region` finding for its
        // screen-reader-only H1. Keep this integration gate focused on WCAG rules.
        const accessibility = await new AxeBuilder({ page }).disableRules(['region']).analyze();
        expect(accessibility.violations).toEqual([]);
        expect(errors).toEqual([]);
    });
}
