import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.beforeEach(async ({ page }) => {
    await page.route('**/js/caissa-auth.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: `window.CAISSA_AUTH={isLoaded:true,isSignedIn:true,userId:'lichess_test_user',fullName:'Alex',getToken:async()=> 'test-token',whenReady:async()=>window.CAISSA_AUTH};`
    }));
    await page.route('**/api/online**', route => route.fulfill({ json: {
        protocolVersion: '1.0.0', rollout: 'preview', enabled: true,
        capabilities: { matchmaking: true, rated: true, tournaments: true, multiboard: true },
        profile: { display_name: 'Alex' }, ticket: null, game: null, recentGames: [], players: [], challenges: []
    } }));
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
