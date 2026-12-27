import { readFileSync } from 'node:fs';

// Run the shipped auth module, including its listener and event deduplication.
// Only the Clerk provider and network boundary are synthetic.
export async function librarySession({ page }) {
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('http://127.0.0.1/library-fixture');
    await page.evaluate(() => {
        window.CAISSA_AUTH_CONFIG_UTILS = { isValidClerkPublishableKey: () => true };
        window.CAISSA_AUTH_CONFIG = { CLERK_PUBLISHABLE_KEY: 'synthetic',
            STORAGE_KEYS: { USER_PROFILE: 'profiles', AUTH_STATE: 'state' } };
        window.Clerk = { load: async () => {}, addListener(fn) { this.notify = fn; } };
        window.changeSession = (id, sessionId) => {
            Clerk.user = id ? { id } : null;
            Clerk.session = id ? { id: sessionId, user: Clerk.user, getToken: async () => 'fixture-' + id } : null;
            Clerk.notify?.();
        };
        changeSession('a', 'a1');
    });
    for (const name of ['js/caissa-auth.js', 'caissa-library-db.js', 'js/caissa-sync.js', 'caissa-library-ui.js']) {
        await page.addScriptTag({ content: readFileSync(name, 'utf8') });
    }
    await page.evaluate(() => CAISSA_AUTH.whenReady().then(() => true));
}
