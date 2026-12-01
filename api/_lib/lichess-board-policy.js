const GAME_ID = /^[A-Za-z0-9]{8,16}$/u;
const USERNAME = /^[A-Za-z0-9_-]{1,64}$/u;
const UCI_MOVE = /^[a-h][1-8][a-h][1-8][qrbn]?$/u;
const SEEK_DAYS = new Set([1, 2, 3, 5, 7, 10, 14]);

export function validateSeek(payload = {}) {
    const rated = payload.rated === true;
    if (payload.days !== undefined) {
        const days = Number(payload.days);
        return SEEK_DAYS.has(days) ? { ok: true, value: { days, rated, variant: 'standard' } }
            : { ok: false, code: 'LICHESS_TIME_CONTROL_UNSUPPORTED' };
    }
    const time = Number(payload.time), increment = Number(payload.increment);
    if (!Number.isFinite(time) || time < 0 || time > 180 || !Number.isInteger(increment) || increment < 0 || increment > 180) {
        return { ok: false, code: 'LICHESS_TIME_CONTROL_INVALID' };
    }
    const estimated = time * 60 + increment * 40;
    if (estimated < 480) return { ok: false, code: 'LICHESS_MATCHMAKING_REQUIRES_RAPID' };
    return { ok: true, value: { time, increment, rated, variant: 'standard' } };
}

export function validateChallenge(payload = {}) {
    if (!USERNAME.test(String(payload.username || ''))) return { ok: false, code: 'LICHESS_USERNAME_INVALID' };
    const base = validateSeek({ ...payload, ...(payload.days === undefined ? { time: Number(payload.limit) / 60 } : {}) });
    if (!base.ok && base.code === 'LICHESS_MATCHMAKING_REQUIRES_RAPID') {
        const limit = Number(payload.limit), increment = Number(payload.increment);
        if (!Number.isInteger(limit) || limit < 0 || limit > 10800 || !Number.isInteger(increment) || increment < 0 || increment > 60) return base;
        return { ok: true, value: { username: payload.username, rated: payload.rated === true, variant: 'standard', color: 'random', limit, increment } };
    }
    if (!base.ok) return base;
    return { ok: true, value: { username: payload.username, rated: base.value.rated, variant: 'standard', color: 'random',
        ...(base.value.days ? { days: base.value.days } : { limit: Math.round(base.value.time * 60), increment: base.value.increment }) } };
}

export function validGameId(value) { return GAME_ID.test(String(value || '')); }
export function validMove(value) { return UCI_MOVE.test(String(value || '')); }
