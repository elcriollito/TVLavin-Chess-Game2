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
            return Response.json({ complete: true, collections: [], positions: [{ local_id: 1, fen: 'remote-b' }],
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
                return Response.json({ complete: true, collections: [], synced: { positions: 1 }, positions: [{ local_id: 2, fen: 'private-a' }],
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

test('a delayed commit is replayed and partial pages never advance the indicator', async ({ page }) => {
    const result = await page.evaluate(async () => {
        await CaissaSync.setEnabled(true);
        const db = CaissaSync._session.db;
        const requests = [];
        window.fetch = async url => {
            requests.push(url);
            const call = requests.length;
            const data = {
                complete: call !== 3, positions: [{ local_id: 'item', fen: call === 1 ? 'old' : 'updated',
                    synced_at: call === 1 ? '2026-01-01T00:00:00Z' : '2026-01-01T00:00:01Z' }],
                collections: [], serverTime: '2026-01-01T00:00:0' + (call + 1) + 'Z'
            };
            if (url.includes('since=')) data.positions = [];
            if (call === 4) data.collections = Array(201).fill({});
            if (call === 5) data.positions = Array(501).fill({});
            return Response.json(data);
        };
        const outcomes = [];
        for (let i = 0; i < 5; i++) outcomes.push((await CaissaSync.syncNow()).success);
        return { outcomes, requests, fen: (await db.get(db.STORES.POSITIONS, 'item')).fen,
            marker: (await db.get(db.STORES.SYNC_METADATA, 'lastSyncTime')).value };
    });
    expect(result).toEqual({ outcomes: [true, true, false, false, false], requests: Array(5).fill('/api/library/pull'),
        fen: 'updated', marker: Date.parse('2026-01-01T00:00:03Z') });
});

test('bounded replay respects edits and deletions queued during a pull', async ({ page }) => {
    const result = await page.evaluate(async () => {
        await CaissaSync.setEnabled(true);
        const db = CaissaSync._session.db;
        const { POSITIONS, DELETIONS } = db.STORES;
        window.fetch = async () => {
            await db.put(POSITIONS, { id: 'editing', fen: 'local', syncStatus: 'pending' });
            await db.put(DELETIONS, { id: 1, itemId: 'deleted', itemType: 'position', syncStatus: 'pending' });
            return Response.json({ complete: true, collections: [], serverTime: '2026-01-01T00:00:01Z',
                positions: ['editing', 'deleted'].map(local_id => ({ local_id, fen: 'remote',
                    synced_at: '2026-01-01T00:00:00Z' })) });
        };
        const outcome = await CaissaSync.syncNow();
        return { outcome, edited: await db.get(POSITIONS, 'editing'), restored: !!(await db.get(POSITIONS, 'deleted')),
            deletion: (await db.get(DELETIONS, 1)).syncStatus };
    });
    expect(result).toEqual({ outcome: { success: false, error: 'Library reconciliation required' },
        edited: { id: 'editing', fen: 'local', syncStatus: 'pending' }, restored: false, deletion: 'pending' });
});

test('unreconciled remote changes block the entire library batch and keep the last good marker', async ({ page }) => {
    const result = await page.evaluate(async () => {
        await CaissaSync.setEnabled(true);
        const db = CaissaSync._session.db;
        const { POSITIONS, SYNC_METADATA } = db.STORES;
        const base = { local_id: 'known', fen: 'old', notes: 'trusted', synced_at: '2026-01-01T00:00:02Z' };
        const other = { local_id: 'other', fen: 'new', synced_at: '2026-01-01T00:00:03Z' };
        const rounds = [
            [[base]], [[{ ...base, synced_at: '2026-01-01T00:00:04Z' }]],
            [[other, { ...base, fen: 'changed', synced_at: '2026-01-01T00:00:01Z' }]],
            [[other, { ...base, notes: 'changed', synced_at: '2026-01-01T00:00:04Z' }]],
            [[other, { ...base, fen: 'late', synced_at: '2026-01-01T00:00:03Z' }]],
            [[other, { ...base, tags: ['changed'], synced_at: undefined }]],
            [[other]], [[other, base], [{ local_id: 'unsupported' }]],
            [[other, { ...base, collection_local_id: 'unsupported' }]],
            [[other, base, base]]
        ];
        const outcomes = [];
        for (const [positions, collections = []] of rounds) {
            window.fetch = async () => Response.json({ complete: true, positions, collections,
                serverTime: '2026-01-01T00:00:1' + outcomes.length + 'Z' });
            const outcome = await CaissaSync.syncNow();
            outcomes.push(outcome.success ? outcome.pulled : outcome.error);
        }
        return { outcomes, known: (await db.get(POSITIONS, 'known')).fen, inserted: !!await db.get(POSITIONS, 'other'),
            marker: (await db.get(SYNC_METADATA, 'lastSyncTime')).value, reported: CaissaSync.getLastSyncTime() };
    });
    expect(result).toEqual({ outcomes: [1, 0, ...Array(8).fill('Library reconciliation required')], known: 'old',
        inserted: false, marker: Date.parse('2026-01-01T00:00:11Z'), reported: Date.parse('2026-01-01T00:00:11Z') });
});

test('unsupported local collections and ambiguous deletions stay queued without any push', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const outcomes = [], requests = [];
        window.fetch = async url => {
            requests.push(url);
            return Response.json({ synced: { deletions: 1, positions: 1 }, complete: true,
                positions: [], collections: [], serverTime: '2026-01-01T00:00:00Z' });
        };
        for (const item of ['collection', 'deletion', 'reference', 'collision']) {
            changeSession(item, item + '-1');
            await CaissaSync.setEnabled(true);
            const db = CaissaSync._session.db;
            const { POSITIONS, COLLECTIONS, DELETIONS } = db.STORES;
            if (item === 'collection') await db.put(COLLECTIONS, { id: 'c', name: 'local' });
            if (item === 'deletion' || item === 'collision') {
                await db.put(DELETIONS, { id: 'd', itemId: 'key', syncStatus: 'pending',
                    itemType: item === 'collision' ? 'position' : 'collection' });
            }
            if (item !== 'deletion') await db.put(POSITIONS, { id: 'key', fen: 'local', syncStatus: 'pending',
                collectionId: item === 'reference' ? 'c' : null });
            const outcome = await CaissaSync.syncNow();
            outcomes.push([outcome.success, (await db.getByIndex(POSITIONS, 'syncStatus', 'pending')).length,
                (await db.getByIndex(DELETIONS, 'syncStatus', 'pending')).length]);
        }
        return { outcomes, requests };
    });
    expect(result).toEqual({ outcomes: [[false, 1, 0], [false, 0, 1], [false, 1, 0], [false, 1, 1]], requests: [] });
});
