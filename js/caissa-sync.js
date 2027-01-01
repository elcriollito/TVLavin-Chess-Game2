/**
 * Cloud sync is opt-in per authenticated session. The historical LibraryDB
 * belongs to the browser profile. Never adopt its queues, settings or cursors.
 */
const CaissaSync = {
    API_BASE: '/api/library',
    _session: null,

    _identity() {
        const auth = window.CAISSA_AUTH;
        const session = auth?.clerk?.session;
        const app = window.CAISSA_AUTH_CONFIG?.CLERK_PUBLISHABLE_KEY;
        if (!auth?.isLoaded || !auth.isSignedIn || !session?.id || !auth.userId || !app ||
            session.user?.id !== auth.userId || auth.clerk.user?.id !== auth.userId) return null;
        return JSON.stringify([app, auth.userId, session.id]);
    },

    _reset() {
        const previous = this._session;
        this._session = null;
        previous?.controller.abort();
        previous?.db?.db?.close();
        window.LibraryUI?.renderSyncIndicator?.();
    },

    init() {
        if (this._initialized) return;
        this._initialized = true;
        window.addEventListener('caissa-auth-change', () => {
            if (this._session && this._session.identity !== this._identity()) this._reset();
        });
        window.addEventListener('pagehide', () => this._reset());
    },

    // Explicit activation only. Do not register the historical UI's unowned
    // records for transfer, even if its old syncEnabled flag is true.
    async setEnabled(enabled) {
        this.init();
        this._reset();
        const identity = this._identity();
        if (enabled !== true || !identity) return false;
        const controller = new AbortController();
        const session = {
            identity, controller, signal: controller.signal, ready: false, status: 'idle', cursor: 0,
            check: () => {
                if (this._session !== session || this._identity() !== identity) controller.abort();
                controller.signal.throwIfAborted();
            }
        };
        this._session = session;
        try {
            const [app, owner] = JSON.parse(identity);
            const hash = await crypto.subtle.digest('SHA-256',
                new TextEncoder().encode(JSON.stringify([app, owner])));
            session.check();
            const suffix = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
            const db = session.db = Object.assign(Object.create(LibraryDB), {
                db: null, DB_NAME: 'caissa_library_sync_v1_' + suffix
            });
            await db.ensureDB();
            session.check();
            const cursor = await db.get(db.STORES.SYNC_METADATA, 'lastSyncTime');
            session.check();
            session.cursor = Number.isSafeInteger(cursor?.value) ? cursor.value : 0;
            session.ready = true;
            return true;
        } catch {
            session.db?.db?.close();
            if (this._session === session) this._reset();
            return false;
        }
    },

    async syncNow() {
        const session = this._session;
        if (!this.isEnabled()) return { success: false, error: 'Sync is disabled' };
        if (session.status === 'syncing') return { success: false, error: 'Sync already in progress' };
        session.status = 'syncing';
        try {
            session.check();
            const token = await window.CAISSA_AUTH.getToken();
            session.check();
            if (!token) throw new Error('No auth token available');
            const push = await this._pushLocalChanges(token, session);
            session.check();
            const pull = await this._pullRemoteChanges(token, session, !push.oversized);
            session.check();
            if (push.oversized) throw new Error('Oversized library items remain pending (64 KiB per item)');
            session.cursor = pull.cursor;
            session.status = 'idle';
            return { success: true, pushed: push.count, pulled: pull.count };
        } catch (error) {
            session.status = 'error';
            return { success: false, error: session.signal.aborted ? 'Sync cancelled' : error.message };
        }
    },

    async _pushLocalChanges(token, session) {
        session.check();
        const { POSITIONS, COLLECTIONS, DELETIONS } = session.db.STORES;
        const unsupported = () => new Error('Library reconciliation required');
        if (await session.db.count(COLLECTIONS) || await session.db.count(POSITIONS) > 500) throw unsupported();
        const local = await session.db.getAll(POSITIONS);
        const pendingDeletions = await session.db.getByIndex(DELETIONS, 'syncStatus', 'pending');
        const ids = new Set(local.map(row => String(row.id)));
        if (local.length > 500 || ids.size !== local.length || local.some(row => row.collectionId != null) ||
            pendingDeletions.some(item => item.itemType !== 'position' || ids.has(String(item.itemId)))) {
            throw unsupported();
        }
        const pendingPositions = local.filter(row => row.syncStatus === 'pending');
        session.check();

        // Nothing to push
        if (pendingPositions.length === 0 && pendingDeletions.length === 0) {
            return { count: 0 };
        }

        // Keep each batch homogeneous so a partial acknowledgement cannot
        // accidentally clear another queue. Count UTF-8 bytes on the wire.
        const encoder = new TextEncoder();
        let count = 0;
        let oversized = false;
        const pushQueue = async (key, storeName, rows, serialize) => {
            const prefix = '{"' + key + '":[';
            const overhead = encoder.encode(prefix + ']}').length;
            let bytes = overhead;
            let items = [];
            let originals = [];
            const flush = async () => {
                if (!items.length) return;
                session.check();
                const response = await fetch(`${this.API_BASE}/push`, {
                    method: 'POST', signal: session.signal,
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: prefix + items.join(',') + ']}'
                });
                if (!response.ok) {
                    const error = await response.json().catch(() => ({}));
                    throw new Error(error.error || 'Push failed');
                }
                const result = await response.json();
                session.check();
                if (result?.synced?.[key] !== items.length) throw new Error('Incomplete library acknowledgement');
                await this._acknowledgeBatch(storeName, originals, session);
                count += items.length;
                bytes = overhead;
                items = [];
                originals = [];
            };
            for (const row of rows) {
                const json = JSON.stringify(serialize(row));
                const size = encoder.encode(json).length;
                if (size > 64 * 1024) {
                    oversized = true;
                    continue;
                }
                if (items.length === 200 || bytes + size + (items.length ? 1 : 0) > 1024 * 1024) await flush();
                bytes += size + (items.length ? 1 : 0);
                items.push(json);
                originals.push(row);
            }
            await flush();
        };
        await pushQueue('positions', session.db.STORES.POSITIONS, pendingPositions, p => ({
            localId: p.id, fen: p.fen, fenHash: p.fenHash, title: p.title || null,
            notes: p.notes || null, tags: p.tags || [], isFavorite: p.isFavorite || false,
            collectionId: p.collectionId || null,
            engineReport: p.engineReport || null, annotations: p.annotations || null,
            dateAdded: p.dateAdded,
            dateModified: p.dateModified || p.lastModified || p.dateAdded
        }));
        await pushQueue('deletions', session.db.STORES.DELETIONS, pendingDeletions, d => ({
            localId: d.itemId, type: d.itemType
        }));
        return { count, oversized };
    },

    // Request success is not a commit. Abort pending writes on session change
    // and recheck on completion, including when IndexedDB has begun committing.
    _write(session, stores, operation) {
        session.check();
        return new Promise((resolve, reject) => {
            const tx = session.db.getTransaction(stores, 'readwrite');
            const abort = () => { try { tx.abort(); } catch { /* Commit already in progress. */ } };
            session.signal.addEventListener('abort', abort, { once: true });
            const tidy = () => session.signal.removeEventListener('abort', abort);
            tx.oncomplete = () => {
                tidy();
                try { session.check(); resolve(); } catch (error) { reject(error); }
            };
            tx.onabort = () => { tidy(); reject(tx.error || new Error('Local sync cancelled')); };
            try { operation(tx); } catch (error) { abort(); reject(error); }
        });
    },

    // Compare and acknowledge atomically. Edits during a request stay pending.
    _acknowledgeBatch(storeName, originals, session) {
        return this._write(session, storeName, tx => {
            const store = tx.objectStore(storeName);
            for (const original of originals) {
                const request = store.get(original.id);
                request.onsuccess = () => {
                    session.check();
                    if (JSON.stringify(request.result) !== JSON.stringify(original)) return;
                    if (storeName === session.db.STORES.DELETIONS) store.delete(original.id);
                    else store.put({ ...request.result, syncStatus: 'synced' });
                };
            }
        });
    },

    async _pullRemoteChanges(token, session, advanceCursor) {
        session.check();
        // synced_at is assigned before commit. A delayed commit can predate
        // the last read. Replay the bounded set until a DB revision exists.
        // lastSyncTime is display-only and must never exclude remote rows.
        const response = await fetch(this.API_BASE + '/pull', {
            method: 'GET', signal: session.signal, headers: { Authorization: 'Bearer ' + token }
        });
        if (!response.ok) throw new Error('Pull failed');
        const { positions, collections, serverTime, complete } = await response.json();
        session.check();
        const cursor = Date.parse(serverTime);
        if (complete !== true || !Array.isArray(positions) || positions.length > 500 ||
            !Array.isArray(collections) || collections.length > 200 || !Number.isFinite(cursor)) {
            throw new Error('Incomplete library response');
        }
        if (!advanceCursor) return { count: 0, cursor: session.cursor };
        const remote = new Map();
        for (const row of positions) {
            const key = String(row?.local_id);
            if (row?.local_id == null || remote.has(key) || row.collection_local_id != null ||
                row.collection_id != null || typeof row.fen !== 'string' || !row.fen) {
                throw new Error('Library reconciliation required');
            }
            remote.set(key, {
                id: row.local_id, fen: row.fen, fenHash: row.fen_hash, title: row.title,
                notes: row.notes, tags: row.tags || [], isFavorite: row.is_favorite || false,
                collectionId: null, engineReport: row.engine_report, annotations: row.annotations,
                dateAdded: row.local_created_at ?? row.date_added,
                lastModified: row.synced_at ?? row.last_modified, syncStatus: 'synced'
            });
        }
        if (collections.length) throw new Error('Library reconciliation required');

        // Validate the full bounded snapshot before queuing any write. An absent
        // row is not a deletion instruction. Equal or reversed clocks cannot
        // select between different contents without durable server revisions.
        const content = row => JSON.stringify([row.fen, row.fenHash ?? null, row.title ?? null,
            row.notes ?? null, row.tags ?? [], row.isFavorite ?? false, row.engineReport ?? null,
            row.annotations ?? [], row.dateAdded ?? null]);
        const { POSITIONS, DELETIONS, COLLECTIONS, SYNC_METADATA } = session.db.STORES;
        let count = null;
        await this._write(session, [POSITIONS, DELETIONS, COLLECTIONS, SYNC_METADATA], tx => {
            const store = tx.objectStore(POSITIONS);
            const collectionsCount = tx.objectStore(COLLECTIONS).count();
            const deletionsCount = tx.objectStore(DELETIONS).count();
            const existing = store.getAll(undefined, 501);
            existing.onsuccess = () => {
                session.check();
                if (collectionsCount.result || deletionsCount.result || existing.result.length > remote.size) return;
                const incoming = new Map(remote);
                const refreshed = [];
                const seen = new Set();
                for (const local of existing.result) {
                    const key = String(local.id);
                    const row = incoming.get(key);
                    if (!row || seen.has(key) || local.syncStatus !== 'synced' || local.collectionId != null) return;
                    seen.add(key);
                    if (content(local) === content(row)) {
                        // Remember a newer observation even if the content did
                        // not change, so a later stale replay cannot win.
                        if (row.lastModified != null && new Date(row.lastModified) > new Date(local.lastModified ?? 0)) {
                            refreshed.push({ ...local, lastModified: row.lastModified });
                        }
                        incoming.delete(key);
                        continue;
                    }
                    if (row.lastModified == null || local.lastModified == null ||
                        !(new Date(row.lastModified) > new Date(local.lastModified))) return;
                    row.id = local.id;
                }
                for (const row of refreshed) store.put(row);
                for (const row of incoming.values()) store.put(row);
                tx.objectStore(SYNC_METADATA).put({ key: 'lastSyncTime', value: cursor });
                count = incoming.size;
            };
        });
        if (count === null) throw new Error('Library reconciliation required');
        return { count, cursor };
    },

    isEnabled() {
        return Boolean(this._session?.ready && !this._session.signal.aborted &&
            this._identity() === this._session.identity);
    },

    getStatus() {
        return this.isEnabled() ? this._session.status : 'idle';
    },

    getLastSyncTime() {
        return this.isEnabled() ? this._session.cursor : 0;
    },

    getLastSyncText() {
        if (this.getLastSyncTime() === 0) {
            return 'Never';
        }

        const now = Date.now();
        const diff = now - this.getLastSyncTime();
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return 'Just now';
        if (minutes < 60) return `${minutes}m ago`;
        if (hours < 24) return `${hours}h ago`;
        return `${days}d ago`;
    }
};

window.CaissaSync = CaissaSync;
CaissaSync.init();
