import { test, expect } from '@playwright/test';

import { librarySession } from './library-session-fixture.js';

test.beforeEach(librarySession);

test('bounded batches use real IndexedDB and leave failed or edited items pending', async ({ page }) => {
    const result = await page.evaluate(async () => {
        if (!await CaissaSync.setEnabled(true)) throw new Error('Activation failed');
        const db = CaissaSync._session.db;
        const { POSITIONS, DELETIONS } = db.STORES;
        const put = id => db.put(POSITIONS, { id, fen: 'fixture', syncStatus: 'pending' });
        await Promise.all(Array.from({ length: 205 }, (_, i) => put(i + 1)));
        await Promise.all(Array.from({ length: 201 }, (_, i) => db.put(DELETIONS, {
            id: i + 1, itemId: 300 + i, itemType: 'position', syncStatus: 'pending'
        })));
        const requests = [];
        window.fetch = async (url, request) => {
            if (url.includes('/pull')) return Response.json({ complete: true, collections: [],
                positions: Array.from({ length: 205 }, (_, i) => ({
                    local_id: String(i + 1), fen: i === 0 ? 'edited' : 'fixture', synced_at: '2026-01-01T00:00:00Z'
                })), serverTime: '2026-01-01T00:00:00Z' });
            const { positions = [], deletions = [] } = JSON.parse(request.body);
            const items = positions.length ? positions : deletions;
            requests.push([items.length, items[0].localId]);
            if (requests.length === 1) {
                await db.put(POSITIONS, { id: 1, fen: 'edited', syncStatus: 'pending' });
            }
            if (requests.length === 2) return Response.json({ error: 'failed' }, { status: 503 });
            const synced = { positions: positions.length, deletions: deletions.length };
            if (requests.length === 4) synced.deletions--;
            return Response.json({ synced });
        };
        const pending = async key => (await db.getByIndex(key, 'syncStatus', 'pending')).length;
        const attempt = async () => {
            const result = await CaissaSync.syncNow();
            return result.success ? result : result.error;
        };
        const first = [await attempt(), await pending(POSITIONS), await pending(DELETIONS)];
        const second = [await attempt(), await pending(POSITIONS), await pending(DELETIONS)];
        const third = [await attempt(), await pending(POSITIONS), await pending(DELETIONS)];
        return { requests, first, second, third, edited: (await db.get(POSITIONS, 1)).fen };
    });
    expect(result.requests).toEqual([[200, 1], [5, 201], [6, 1], [200, 300], [200, 300], [1, 500]]);
    expect(result.first).toEqual(['failed', 6, 201]);
    expect(result.second).toEqual(['Incomplete library acknowledgement', 0, 201]);
    expect(result.third).toEqual([{ success: true, pushed: 201, pulled: 0 }, 0, 0]);
    expect(result.edited).toBe('edited');
});

test('UTF-8 batch budget holds and oversized entries cannot starve other pushes or pulls', async ({ page }) => {
    const result = await page.evaluate(async () => {
        if (!await CaissaSync.setEnabled(true)) throw new Error('Activation failed');
        const db = CaissaSync._session.db;
        const store = db.STORES.POSITIONS;
        await Promise.all(Array.from({ length: 21 }, (_, id) => db.put(store, {
            id: id + 1, fen: 'fixture', title: '♜'.repeat(id === 0 ? 22000 : 21000), syncStatus: 'pending'
        })));
        const requests = [];
        let pulled = false;
        window.fetch = async (url, request) => {
            if (request.headers.Authorization !== 'Bearer fixture-a') throw new Error('Token not awaited');
            if (url.includes('/pull')) {
                pulled = true;
                return Response.json({ complete: true, collections: [], serverTime: '2026-01-01T00:00:00Z', positions: [{ local_id: 1, fen: 'stale', last_modified: '2026-01-01' }] });
            }
            const { positions } = JSON.parse(request.body);
            requests.push([new TextEncoder().encode(request.body).length, positions.length]);
            return Response.json({ synced: { positions: positions.length } });
        };
        const { error } = await CaissaSync.syncNow();
        const pending = await db.getByIndex(store, 'syncStatus', 'pending');
        return { error, requests, pulled, pending: pending.map(p => [p.id, p.fen]) };
    });
    expect(result.pulled).toBe(true);
    expect(result.error).toContain('64 KiB');
    expect(result.requests.map(row => row[1])).toEqual([16, 4]);
    expect(result.requests.every(row => row[0] <= 1024 * 1024)).toBe(true);
    expect(result.pending).toEqual([[1, 'fixture']]);
});
