import { test, expect } from '@playwright/test';
import { librarySession } from './library-session-fixture.js';

test.beforeEach(librarySession);

test('real auth adapter never enrolls legacy data and keeps queues, cursors and UI private', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const { POSITIONS, DELETIONS, SYNC_METADATA } = LibraryDB.STORES;
        await LibraryDB.put(POSITIONS, { id: 1, fen: 'legacy', syncStatus: 'pending' });
        await LibraryDB.put(DELETIONS, { id: 2, itemId: 8, itemType: 'position', syncStatus: 'pending' });
        await LibraryDB.put(SYNC_METADATA, { key: 'lastSyncTime', value: 123 });
        await LibraryDB.put(SYNC_METADATA, { key: 'syncEnabled', value: true });
        const calls = [];
        window.fetch = async (url, options) => {
            calls.push([url, options.headers.Authorization, options.body || null]);
            return Response.json({ positions: [{ local_id: 1, fen: 'remote-b' }],
                serverTime: '2026-01-01T00:00:00Z' });
        };
        const sync = window.CaissaSync;
        await sync.init();
        const legacy = await sync.syncNow();
        await sync.setEnabled(true);
        const a = sync._session.db;
        await a.put(POSITIONS, { id: 1, fen: 'private-a', syncStatus: 'pending' });
        await a.put(DELETIONS, { id: 2, itemId: 8, itemType: 'position', syncStatus: 'pending' });
        await a.put(SYNC_METADATA, { key: 'lastSyncTime', value: 456 });
        changeSession('b', 'b1');
        const blocked = await sync.syncNow();
        await sync.setEnabled(true);
        const b = sync._session.db;
        const messages = [];
        LibraryUI.showNotification = value => messages.push(value);
        const el = LibraryUI.elements.syncIndicator = document.createElement('div');
        LibraryUI.elements.syncNowBtn = document.createElement('button');
        await LibraryUI.handleSyncNow();
        const shown = el.style.display;
        const bPosition = (await b.get(POSITIONS, 1)).fen;
        const bTime = sync.getLastSyncTime();
        changeSession('a', 'a2');
        const hidden = el.style.display;
        const reset = sync.getLastSyncTime();
        await sync.setEnabled(true);
        const restored = sync._session.db;
        const own = [(await restored.get(POSITIONS, 1)).fen, (await restored.get(DELETIONS, 2)).syncStatus,
            sync.getLastSyncTime()];
        changeSession(null);
        const anonymous = await sync.setEnabled(true);
        return { alias: typeof window.CaissaAuth, calls, legacy: legacy.success, blocked: blocked.success,
            own, shown, hidden, messages: messages.length, bPosition, bTime, reset,
            anonymous, legacyPosition: (await LibraryDB.get(POSITIONS, 1)).fen,
            legacyDelete: (await LibraryDB.get(DELETIONS, 2)).syncStatus,
            legacyCursor: (await LibraryDB.get(SYNC_METADATA, 'lastSyncTime')).value };
    });
    expect(result).toEqual({ alias: 'undefined', calls: [['/api/library/pull', 'Bearer fixture-b', null]],
        legacy: false, blocked: false, own: ['private-a', 'pending', 456], shown: 'flex', hidden: 'none',
        messages: 1, bPosition: 'remote-b', bTime: Date.parse('2026-01-01T00:00:00Z'), reset: 0,
        anonymous: false, legacyPosition: 'legacy', legacyDelete: 'pending', legacyCursor: 123 });
});

for (const stage of ['push', 'pull', 'ack', 'position', 'cursor', 'token']) {
    test('session change cancels library work at ' + stage, async ({ page }) => {
        const result = await page.evaluate(async stage => {
            const { POSITIONS, SYNC_METADATA } = LibraryDB.STORES;
            const sync = window.CaissaSync;
            await sync.setEnabled(true);
            const db = sync._session.db;
            if (['push', 'ack'].includes(stage)) await db.put(POSITIONS, { id: 1, fen: 'local', syncStatus: 'pending' });
            let interrupted = false;
            let signal;
            const calls = [];
            const interrupt = () => {
                interrupted = true;
                if (stage === 'cursor' || stage === 'token') changeSession('a', 'a2');
                else if (stage === 'ack') changeSession(null);
                else changeSession('b', 'b1');
            };
            if (stage === 'token') Clerk.session.getToken = async () => { interrupt(); return 'stale'; };
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (row) {
                const request = put.apply(this, arguments);
                if ((stage === 'cursor' && row.key === 'lastSyncTime') ||
                    (stage === 'position' && row.id === 2) || (stage === 'ack' && row.id === 1)) {
                    request.addEventListener('success', interrupt, { once: true });
                }
                return request;
            };
            window.fetch = async (url, options) => {
                calls.push(url.split('/').at(-1));
                signal = options.signal;
                if (['push', 'pull'].includes(stage)) interrupt();
                return Response.json({ synced: { positions: 1 }, positions: [{ local_id: 2, fen: 'private-a' }],
                    serverTime: '2026-01-01T00:00:00Z' });
            };
            const outcome = await sync.syncNow();
            IDBObjectStore.prototype.put = put;
            changeSession('a', 'a3');
            await sync.setEnabled(true);
            const restored = sync._session.db;
            return { interrupted, aborted: signal?.aborted ?? null, calls, outcome,
                cursor: !!(await restored.get(SYNC_METADATA, 'lastSyncTime')), inserted: !!(await restored.get(POSITIONS, 2)),
                pending: (await restored.getByIndex(POSITIONS, 'syncStatus', 'pending')).length };
        }, stage);
        const push = ['push', 'ack'].includes(stage);
        expect(result).toEqual({ interrupted: true, aborted: stage === 'token' ? null : true,
            calls: stage === 'token' ? [] : [push ? 'push' : 'pull'],
            outcome: { success: false, error: 'Sync cancelled' }, cursor: false, inserted: false, pending: push ? 1 : 0 });
    });
}
