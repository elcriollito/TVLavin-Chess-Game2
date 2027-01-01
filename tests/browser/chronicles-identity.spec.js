import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const source = readFileSync('js/tournament-chronicles.js', 'utf8');

for (const view of ['daily', 'game', 'detail', 'personal']) {
    test(view + ' cancels pending and clears displayed records on account or session change', async ({ page }) => {
        const path = { daily: '/tournaments/daily', game: '/tournaments/history?game=synthetic',
            detail: '/tournaments/synthetic', personal: '/history?view=tournaments' }[view];
        const body = view === 'personal'
            ? '<section id="chronicles-personal"></section><section id="chronicles-game-history"></section>'
            : '<main id="chronicles-page"></main>';
        await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body }));
        await page.goto('http://127.0.0.1' + path);
        await page.evaluate(() => {
            window.swap = (userId, sessionId) => {
                window.CAISSA_AUTH = { isSignedIn: !!userId, userId, sessionId,
                    whenReady: async () => {}, getToken: async () => userId ? 'synthetic' : null };
                window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: window.CAISSA_AUTH }));
            };
            window.swap('alice', 'one');
            window.pending = [];
            window.fetch = (_url, { signal }) => new Promise(resolve => {
                window.pending.push({ signal, finish(name) {
                    const record = { name, tournamentId: 'synthetic', standings: [], lifecycle: 'active' };
                    resolve(Response.json({ events: [record], ...record, notation: name }));
                } });
            });
        });
        await page.addScriptTag({ content: source });
        await expect.poll(() => page.evaluate(() => window.pending.length)).toBe(1);
        await page.evaluate(() => window.swap('bob', 'two'));
        expect(await page.evaluate(() => window.pending[0].signal?.aborted)).toBe(true);
        await expect.poll(() => page.evaluate(() => window.pending.length)).toBe(2);
        await page.evaluate(() => window.pending[1].finish('second-owner'));
        await expect(page.getByText('second-owner')).toBeVisible();
        // A response that ignores the abort must not replace the current identity.
        await page.evaluate(() => window.pending[0].finish('first-owner'));
        await expect(page.getByText('second-owner')).toBeVisible();
        await expect(page.getByText('first-owner')).toHaveCount(0);
        await page.evaluate(() => window.swap('bob', 'three'));
        await expect(page.getByText('second-owner')).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => window.pending.length)).toBe(3);
        await page.evaluate(() => window.swap(null, null));
        expect(await page.evaluate(() => window.pending[2].signal.aborted)).toBe(true);
        await page.evaluate(() => window.pending[2].finish('before-logout'));
        await expect(page.getByText('before-logout')).toHaveCount(0);
        if (view === 'personal') await expect(page.getByText('Sign in to see My Tournaments.')).toBeVisible();
    });
}
