(function installExternalFairPlayGate(global) {
    'use strict';
    const KEY = 'caissa:fair-play:active-external-game';
    const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
    function record() {
        try {
            const value = JSON.parse(global.localStorage.getItem(KEY) || 'null');
            return value?.provider === 'lichess' && typeof value.gameId === 'string'
                && Date.now() - Number(value.updatedAt) < MAX_AGE ? value : null;
        } catch { return null; }
    }
    function isBlocked() { return Boolean(record()); }
    function assertAllowed() {
        if (!isBlocked()) return true;
        const error = new Error('Analysis assistance is disabled while your external game is active.');
        error.code = 'EXTERNAL_ACTIVE_GAME_FAIR_PLAY'; throw error;
    }
    function clear(gameId) {
        const current = record();
        if (!current || !gameId || current.gameId === gameId) {
            global.localStorage.removeItem(KEY);
            global.document?.documentElement?.removeAttribute('data-external-fair-play-blocked');
        }
    }
    global.CaissaExternalFairPlayGate = Object.freeze({ schemaVersion: '1.0.0', isBlocked, assertAllowed, record, clear });
    if (isBlocked()) global.document?.documentElement?.setAttribute('data-external-fair-play-blocked', 'true');
})(window);
