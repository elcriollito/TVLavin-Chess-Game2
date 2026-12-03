import { test, expect } from '@playwright/test';

for (const enabled of [false, true]) {
    test(`Lichess navigation follows the shared flag on Home, tools, and Play Hub (${enabled ? 'ON' : 'OFF'})`, async ({ page }) => {
        await page.route('**/api/lichess/connect?action=config', route => route.fulfill({ json: { enabled } }));

        async function open(path) {
            const gate = page.waitForResponse(response => response.url().includes('/api/lichess/connect?action=config'));
            await page.goto(path, { waitUntil: 'domcontentloaded' });
            await gate;
        }

        await open('/');
        const allTools = page.locator('#all-tools-groups .all-tools-group').first();
        await expect(allTools.locator('a[href="/lichess"]')).toHaveCount(Number(enabled));
        await expect(page.locator('a.watch-card[href="/fics"] span')).toHaveText('Explore FICS');
        const featured = page.locator('a.watch-card[href="/lichess"]');
        await expect(featured).toHaveCount(Number(enabled));
        if (enabled) await expect(featured.locator('span')).toHaveText('Explore Lichess');

        await open('/eco');
        const sidebar = page.locator('[data-caissa-sidebar-body]').first();
        await expect(sidebar.locator('a[data-nav-key="lichess"]')).toHaveCount(Number(enabled));
        await expect(sidebar.locator('a[data-nav-key="fics"]')).toHaveCount(1);
        if (enabled) {
            const order = await sidebar.locator('a[data-nav-key]').evaluateAll(links => links.map(link => link.dataset.navKey));
            expect(order.slice(order.indexOf('fics'), order.indexOf('fics') + 3)).toEqual(['fics', 'lichess', 'playchess']);
            const link = sidebar.getByRole('link', { name: 'Lichess Connect', exact: true });
            await link.focus();
            await expect(link).toBeFocused();
            await link.press('Enter');
            await expect(page).toHaveURL(/\/lichess$/);
        }

        await page.setViewportSize({ width: 390, height: 844 });
        await open('/play-hub');
        const card = page.locator('[data-play-hub-destination="lichess"]');
        await expect(card).toHaveCount(Number(enabled));
        if (enabled) {
            await expect(card).toBeVisible();
            await expect(card).toHaveAttribute('href', '/lichess');
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
}
