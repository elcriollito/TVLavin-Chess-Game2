const ENABLED_VALUES = new Set(['1', 'true']);
const SCOPES = Object.freeze(['board:play']);
// HFX-003C remains off until isolated recovery and Fair Play checks are certified.
const unlinkSafetyVerified = false;

export function lichessConnectConfig(env = process.env) {
    const enabled = ENABLED_VALUES.has(String(env.CAISSA_LICHESS_CONNECT_ENABLED || '').toLowerCase());
    const clientId = String(env.CAISSA_LICHESS_CLIENT_ID || 'caissa-chess.org').trim();
    const baseUrl = allowedBaseUrl(env);
    return Object.freeze({
        enabled,
        unlinkEnabled: enabled && unlinkSafetyVerified
            && ENABLED_VALUES.has(String(env.CAISSA_LICHESS_UNLINK_ENABLED || '').toLowerCase()),
        clientId,
        redirectUri: baseUrl ? `${baseUrl}/api/lichess/callback` : '',
        scopes: [...SCOPES],
        userAgent: String(env.CAISSA_LICHESS_USER_AGENT || 'CAISSA Chess/Season-001 https://www.caissa-chess.org/').trim(),
        streamMaxMs: boundedInteger(env.CAISSA_LICHESS_STREAM_MAX_MS, 240_000, 30_000, 280_000)
    });
}

export function publicLichessCapabilities(env = process.env) {
    const config = lichessConnectConfig(env);
    return {
        enabled: config.enabled,
        unlinkEnabled: config.unlinkEnabled,
        provider: 'lichess',
        oauth: config.enabled && Boolean(config.redirectUri),
        matchmaking: ['rapid', 'classical', 'correspondence'],
        directChallenge: ['blitz', 'rapid', 'classical', 'correspondence'],
        variants: ['standard'],
        rated: true,
        fairPlayNoticeRequired: true
    };
}

function allowedBaseUrl(env) {
    const configured = String(env.CAISSA_LICHESS_BASE_URL || '').replace(/\/+$/u, '');
    const production = 'https://www.caissa-chess.org';
    if (env.VERCEL_ENV === 'preview') {
        if (!/^[a-z0-9-]+\.vercel\.app$/u.test(String(env.VERCEL_URL || ''))) return '';
        const preview = `https://${env.VERCEL_URL}`;
        return !configured || configured === preview ? preview : '';
    }
    if (env.VERCEL_ENV === 'production') return !configured || configured === production ? production : '';
    if (!configured) return production;
    try {
        const url = new URL(configured);
        const loopback = ['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol === 'http:';
        return url.origin === configured && (url.protocol === 'https:' || loopback) ? configured : '';
    } catch { return ''; }
}

function boundedInteger(value, fallback, min, max) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}
