(function installExternalFairPlayGate(global) {
    'use strict';
    const KEY = 'caissa:fair-play:active-external-game';
    const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
    const GAME_ID = /^[A-Za-z0-9]{8,16}$/u;
    const PREFIX = KEY + ':';
    const keyFor = account => account ? PREFIX + encodeURIComponent(account) : KEY;
    function read(key) {
        try {
            const value = JSON.parse(global.localStorage.getItem(key) || 'null');
            if (value?.provider !== 'lichess' || !Number.isFinite(value.updatedAt) || Date.now() - value.updatedAt >= MAX_AGE) return null;
            const gameIds = (Array.isArray(value.gameIds) ? value.gameIds : [value.gameId])
                .filter(id => typeof id === 'string' && GAME_ID.test(id));
            return gameIds.length ? { ...value, gameIds } : null;
        } catch { return null; }
    }
    function record() {
        const legacy = read(KEY);
        const ids = new Set(legacy?.gameIds || []);
        try {
            for (let i = 0; i < global.localStorage.length; i++) {
                const key = global.localStorage.key(i);
                if (key?.startsWith(PREFIX)) for (const id of read(key)?.gameIds || []) ids.add(id);
            }
        } catch { /* A blocked browser cannot start a Lichess game. */ }
        return ids.size ? { provider: 'lichess', gameIds: [...ids] } : null;
    }
    function isBlocked() { return Boolean(record()); }
    function assertAllowed() {
        if (!isBlocked()) return true;
        const error = new Error('Analysis assistance is disabled while your external game is active.');
        error.code = 'EXTERNAL_ACTIVE_GAME_FAIR_PLAY'; throw error;
    }
    function notify() {
        const blocked = isBlocked();
        const root = global.document?.documentElement;
        if (blocked) root?.setAttribute('data-external-fair-play-blocked', 'true');
        else root?.removeAttribute('data-external-fair-play-blocked');
        if (typeof global.Event === 'function') global.dispatchEvent?.(new global.Event('caissa:external-fair-play'));
    }
    function save(gameIds, account, reconcileLegacy = false) {
        const ids = [...new Set(gameIds)].filter(id => typeof id === 'string' && GAME_ID.test(id));
        const before = isBlocked();
        const key = keyFor(account);
        if (ids.length) global.localStorage.setItem(key, JSON.stringify({ provider: 'lichess', gameIds: ids, updatedAt: Date.now() }));
        else global.localStorage.removeItem(key);
        if (account && reconcileLegacy) global.localStorage.removeItem(KEY);
        if (before !== isBlocked()) notify();
    }
    function replace(gameIds, account) { save(gameIds, account, true); }
    function mark(gameId, account) { save([...(read(keyFor(account))?.gameIds || []), gameId], account); }
    function clear(gameId, account) {
        save(gameId ? (read(keyFor(account))?.gameIds || []).filter(id => id !== gameId) : [], account);
    }
    // Only scoped markers can be reconciled independently of a Board grant.
    // Legacy markers without an owner must not be cleared by a different account.
    function scopedGames() {
        const games = [];
        for (let i = 0; i < global.localStorage.length; i++) {
            const key = global.localStorage.key(i);
            if (!key?.startsWith(PREFIX)) continue;
            let account;
            try { account = decodeURIComponent(key.slice(PREFIX.length)); }
            catch { continue; }
            if (!/^[a-z0-9_-]{1,64}$/u.test(account)) continue;
            for (const gameId of read(key)?.gameIds || []) games.push({ account, gameId });
        }
        return games;
    }
    function replaceScoped(gameIds, account) {
        if (account) save(gameIds, account);
    }
    global.CaissaExternalFairPlayGate = Object.freeze({
        schemaVersion: '1.0.0', isBlocked, assertAllowed, record, replace, mark, clear, scopedGames, replaceScoped
    });
    global.addEventListener?.('storage', event => { if (!event.key || event.key === KEY || event.key.startsWith(PREFIX)) notify(); });
    notify();
})(window);
