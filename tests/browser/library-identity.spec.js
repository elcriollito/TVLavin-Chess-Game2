import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

for (const stage of ['push', 'pull']) {
    test('changing account during a library ' + stage + ' cancels and discards the stale response', async ({ page }) => {
        await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
        await page.goto('http://127.0.0.1/library-fixture');
        await page.addScriptTag({ content: readFileSync('caissa-library-db.js', 'utf8') });
        await page.evaluate(() => LibraryDB.ensureDB().then(() => true));
        await page.addScriptTag({ content: readFileSync('js/caissa-sync.js', 'utf8') });
        const result = await page.evaluate(async stage => {
            window.CaissaAuth = { getToken: async () => 'synthetic', isAuthenticated: () => true };
            window.CAISSA_AUTH = { isSignedIn: true, userId: 'owner-a' };
            const key = LibraryDB.STORES.POSITIONS;
            await CaissaSync.init();
            CaissaSync._enabled = true;
            if (stage === 'push') await LibraryDB.put(key, { id: 1, fen: 'local', syncStatus: 'pending' });
            let aborted = false;
            const calls = [];
            window.fetch = async (url, options) => {
                calls.push(url.split('/').at(-1));
                window.CAISSA_AUTH = { isSignedIn: true, userId: 'owner-b' };
                window.dispatchEvent(new CustomEvent('caissa-auth-change', { detail: window.CAISSA_AUTH }));
                aborted = options.signal?.aborted;
                return Response.json({ synced: { positions: 1 }, positions: [{ local_id: 2, fen: 'foreign' }] });
            };
            const outcome = await CaissaSync.syncNow();
            return { aborted, calls, outcome, inserted: !!(await LibraryDB.get(key, 2)),
                pending: (await LibraryDB.getByIndex(key, 'syncStatus', 'pending')).length };
        }, stage);
        expect(result).toEqual({ aborted: true, calls: [stage], outcome: { success: false, error: 'Sync cancelled' },
            inserted: false, pending: stage === 'push' ? 1 : 0 });
    });
}
