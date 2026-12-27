/**
 * CAISSA Cloud Sync Engine
 *
 * Handles bidirectional sync between local IndexedDB and Supabase cloud storage.
 * Requires: LibraryDB, CaissaAuth, CaissaLog
 */

const CaissaSync = {
    // Sync state
    _status: 'idle', // 'idle' | 'syncing' | 'error'
    _lastSyncTime: 0,
    _enabled: false,
    _deviceId: null,
    _syncInProgress: false,

    // API endpoints
    API_BASE: '/api/library',

    /**
     * Initialize sync engine
     * Loads sync metadata from IndexedDB
     * @returns {Promise<void>}
     */
    async init() {
        try {
            await LibraryDB.ensureDB();

            // Load sync metadata
            const enabled = await LibraryDB.get(LibraryDB.STORES.SYNC_METADATA, 'syncEnabled');
            const lastSync = await LibraryDB.get(LibraryDB.STORES.SYNC_METADATA, 'lastSyncTime');
            const deviceId = await LibraryDB.get(LibraryDB.STORES.SYNC_METADATA, 'deviceId');

            this._enabled = enabled?.value ?? true; // Default enabled
            this._lastSyncTime = lastSync?.value ?? 0;
            this._deviceId = deviceId?.value ?? this._generateDeviceId();

            // Store deviceId if newly generated
            if (!deviceId) {
                await LibraryDB.put(LibraryDB.STORES.SYNC_METADATA, {
                    key: 'deviceId',
                    value: this._deviceId
                });
            }

            if (window.CaissaLog) {
                CaissaLog.info('Sync', 'Initialized', {
                    enabled: this._enabled,
                    lastSync: this._lastSyncTime ? new Date(this._lastSyncTime).toISOString() : 'never'
                });
            }

            // Auto-sync if enabled and authenticated
            if (this._enabled && window.CaissaAuth?.isAuthenticated()) {
                setTimeout(() => this.syncNow(), 2000); // Delay 2s after page load
            }
        } catch (error) {
            console.error('CaissaSync: Initialization failed', error);
            if (window.CaissaLog) {
                CaissaLog.error('Sync', 'Init failed', error);
            }
        }
    },

    /**
     * Trigger immediate sync
     * Push local changes, then pull remote changes
     * @returns {Promise<{success: boolean, pushed: number, pulled: number, error?: string}>}
     */
    async syncNow() {
        // Prevent concurrent syncs
        if (this._syncInProgress) {
            if (window.CaissaLog) {
                CaissaLog.warn('Sync', 'Sync already in progress, skipping');
            }
            return { success: false, error: 'Sync already in progress' };
        }

        // Check auth
        if (!window.CaissaAuth?.isAuthenticated()) {
            if (window.CaissaLog) {
                CaissaLog.warn('Sync', 'Not authenticated, skipping sync');
            }
            return { success: false, error: 'Not authenticated' };
        }

        // Check if enabled
        if (!this._enabled) {
            if (window.CaissaLog) {
                CaissaLog.info('Sync', 'Sync disabled, skipping');
            }
            return { success: false, error: 'Sync is disabled' };
        }

        const key = () => {
            const auth = window.CAISSA_AUTH || window.CaissaAuth;
            return JSON.stringify([auth?.userId, auth?.clerk?.session?.id ?? auth?.sessionId, auth?.isSignedIn]);
        };
        const initial = key();
        const controller = new AbortController();
        const invalidate = () => {
            if (key() !== initial || !window.CaissaAuth?.isAuthenticated()) controller.abort();
        };
        const onHide = () => controller.abort();
        const check = () => {
            invalidate();
            controller.signal.throwIfAborted();
        };
        window.addEventListener('caissa-auth-change', invalidate);
        window.addEventListener('pagehide', onHide);
        this._syncInProgress = true;
        this._status = 'syncing';

        try {
            const result = await this._performSync({ signal: controller.signal, check });
            check();
            this._status = 'idle';
            this._lastSyncTime = Date.now();

            // Store last sync time
            await LibraryDB.put(LibraryDB.STORES.SYNC_METADATA, {
                key: 'lastSyncTime',
                value: this._lastSyncTime
            });

            if (window.CaissaLog) {
                CaissaLog.info('Sync', 'Sync completed', result);
            }

            return { success: true, ...result };
        } catch (error) {
            this._status = 'error';
            if (controller.signal.aborted) return { success: false, error: 'Sync cancelled' };
            console.error('CaissaSync: Sync failed');
            if (window.CaissaLog) {
                CaissaLog.error('Sync', 'Sync failed');
            }
            return { success: false, error: error.message };
        } finally {
            window.removeEventListener('caissa-auth-change', invalidate);
            window.removeEventListener('pagehide', onHide);
            this._syncInProgress = false;
        }
    },

    /**
     * Internal sync implementation
     * @private
     * @returns {Promise<{pushed: number, pulled: number}>}
     */
    async _performSync(session) {
        const token = await window.CaissaAuth.getToken();
        session?.check();
        if (!token) {
            throw new Error('No auth token available');
        }

        // Step 1: Push local changes
        const pushResult = await this._pushLocalChanges(token, session);
        session?.check();

        // Step 2: Pull remote changes
        const pullResult = await this._pullRemoteChanges(token, session);
        session?.check();
        if (pushResult.oversized) throw new Error('Oversized library items remain pending (64 KiB per item)');

        return {
            pushed: pushResult.count,
            pulled: pullResult.count
        };
    },

    /**
     * Push local pending changes to cloud
     * @private
     * @param {string} token - Auth token
     * @returns {Promise<{count: number}>}
     */
    async _pushLocalChanges(token, session) {
        // Get all positions with syncStatus = 'pending'
        const pendingPositions = await LibraryDB.getByIndex(
            LibraryDB.STORES.POSITIONS,
            'syncStatus',
            'pending'
        );

        // Get all pending deletions
        const pendingDeletions = await LibraryDB.getByIndex(
            LibraryDB.STORES.DELETIONS,
            'syncStatus',
            'pending'
        );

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
                session?.check();
                const response = await fetch(`${this.API_BASE}/push`, {
                    method: 'POST', signal: session?.signal,
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: prefix + items.join(',') + ']}'
                });
                if (!response.ok) {
                    const error = await response.json().catch(() => ({}));
                    throw new Error(error.error || 'Push failed');
                }
                const result = await response.json();
                session?.check();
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
        await pushQueue('positions', LibraryDB.STORES.POSITIONS, pendingPositions, p => ({
            localId: p.id, fen: p.fen, fenHash: p.fenHash, title: p.title || null,
            notes: p.notes || null, tags: p.tags || [], isFavorite: p.isFavorite || false,
            collectionId: p.collectionId || null,
            engineReport: p.engineReport || null, annotations: p.annotations || null,
            dateAdded: p.dateAdded,
            dateModified: p.dateModified || p.lastModified || p.dateAdded
        }));
        await pushQueue('deletions', LibraryDB.STORES.DELETIONS, pendingDeletions, d => ({
            localId: d.itemId, type: d.itemType
        }));
        return { count, oversized };
    },

    // Compare and acknowledge atomically. Edits made during a request stay pending.
    async _acknowledgeBatch(storeName, originals, session) {
        await LibraryDB.ensureDB();
        session?.check();
        return new Promise((resolve, reject) => {
            const tx = LibraryDB.getTransaction(storeName, 'readwrite');
            const abort = () => { try { tx.abort(); } catch { /* Already committed. */ } };
            session?.signal.addEventListener('abort', abort, { once: true });
            const tidy = () => session?.signal.removeEventListener('abort', abort);
            tx.oncomplete = () => { tidy(); resolve(); };
            tx.onabort = () => { tidy(); reject(tx.error || new Error('Local acknowledgement failed')); };
            const store = tx.objectStore(storeName);
            for (const original of originals) {
                const request = store.get(original.id);
                request.onsuccess = () => {
                    if (JSON.stringify(request.result) !== JSON.stringify(original)) return;
                    if (storeName === LibraryDB.STORES.DELETIONS) store.delete(original.id);
                    else store.put({ ...request.result, syncStatus: 'synced' });
                };
            }
        });
    },

    /**
     * Pull remote changes from cloud
     * @private
     * @param {string} token - Auth token
     * @returns {Promise<{count: number}>}
     */
    async _pullRemoteChanges(token, session) {
        // Build query with since parameter for incremental sync
        const sinceParam = this._lastSyncTime > 0
            ? `?since=${new Date(this._lastSyncTime).toISOString()}`
            : '';

        const response = await fetch(`${this.API_BASE}/pull${sinceParam}`, {
            method: 'GET', signal: session?.signal,
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            const error = await response.json().catch(() => ({ error: 'Pull failed' }));
            throw new Error(error.error || 'Pull failed');
        }

        const { positions, collections, serverTime } = await response.json();
        session?.check();

        let updateCount = 0;

        // Merge positions
        for (const remotePos of positions) {
            const localPos = await LibraryDB.get(LibraryDB.STORES.POSITIONS, remotePos.local_id);

            session?.check();
            // Conflict resolution: server wins if newer
            const shouldUpdate = !localPos || (localPos.syncStatus !== 'pending' &&
                new Date(remotePos.last_modified) > new Date(localPos.lastModified || 0));

            if (shouldUpdate) {
                await LibraryDB.put(LibraryDB.STORES.POSITIONS, {
                    id: remotePos.local_id,
                    fen: remotePos.fen,
                    fenHash: remotePos.fen_hash,
                    title: remotePos.title,
                    notes: remotePos.notes,
                    tags: remotePos.tags || [],
                    isFavorite: remotePos.is_favorite || false,
                    collectionId: remotePos.collection_id,
                    engineReport: remotePos.engine_report,
                    annotations: remotePos.annotations,
                    dateAdded: remotePos.date_added,
                    lastModified: remotePos.last_modified,
                    syncStatus: 'synced'
                });
                updateCount++;
            }
        }

        // Note: Collections sync will be added in future iteration
        // For now, focusing on positions only

        return { count: updateCount };
    },

    /**
     * Generate a unique device ID
     * @private
     * @returns {string}
     */
    _generateDeviceId() {
        return `device_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    },

    /**
     * Check if sync is enabled
     * @returns {boolean}
     */
    isEnabled() {
        return this._enabled;
    },

    /**
     * Enable or disable sync
     * @param {boolean} enabled
     * @returns {Promise<void>}
     */
    async setEnabled(enabled) {
        this._enabled = !!enabled;
        await LibraryDB.put(LibraryDB.STORES.SYNC_METADATA, {
            key: 'syncEnabled',
            value: this._enabled
        });

        if (window.CaissaLog) {
            CaissaLog.info('Sync', `Sync ${enabled ? 'enabled' : 'disabled'}`);
        }

        // Trigger sync if enabling and authenticated
        if (enabled && window.CaissaAuth?.isAuthenticated()) {
            setTimeout(() => this.syncNow(), 500);
        }
    },

    /**
     * Get current sync status
     * @returns {string} - 'idle' | 'syncing' | 'error'
     */
    getStatus() {
        return this._status;
    },

    /**
     * Get last sync timestamp
     * @returns {number} - Unix timestamp (ms)
     */
    getLastSyncTime() {
        return this._lastSyncTime;
    },

    /**
     * Get human-readable last sync time
     * @returns {string}
     */
    getLastSyncText() {
        if (this._lastSyncTime === 0) {
            return 'Never';
        }

        const now = Date.now();
        const diff = now - this._lastSyncTime;
        const minutes = Math.floor(diff / 60000);
        const hours = Math.floor(diff / 3600000);
        const days = Math.floor(diff / 86400000);

        if (minutes < 1) return 'Just now';
        if (minutes < 60) return `${minutes}m ago`;
        if (hours < 24) return `${hours}h ago`;
        return `${days}d ago`;
    }
};

// Auto-initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        if (typeof LibraryDB !== 'undefined') {
            CaissaSync.init();
        }
    });
} else {
    if (typeof LibraryDB !== 'undefined') {
        CaissaSync.init();
    }
}
