const API_ORIGIN = 'https://lichess.org';

export function createLichessClient({ token = '', userAgent, fetchImpl = fetch, requestTimeoutMs } = {}) {
    if (!userAgent) throw new Error('LICHESS_USER_AGENT_REQUIRED');
    async function request(path, options = {}) {
        if (!String(path).startsWith('/')) throw new Error('LICHESS_PATH_INVALID');
        const headers = new Headers(options.headers || {});
        headers.set('User-Agent', userAgent);
        headers.set('Accept', options.accept || 'application/json');
        if (token) headers.set('Authorization', `Bearer ${token}`);
        const signal = options.signal || (requestTimeoutMs && AbortSignal.timeout(requestTimeoutMs)) || undefined;
        const response = await fetchImpl(`${API_ORIGIN}${path}`, { ...options, signal, headers, redirect: 'error' });
        return response;
    }
    return { request };
}

export async function readLichessJson(response) {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error('LICHESS_UPSTREAM_REJECTED');
        error.code = response.status === 401 ? 'LICHESS_AUTH_EXPIRED'
            : response.status === 429 ? 'LICHESS_RATE_LIMITED' : 'LICHESS_UPSTREAM_REJECTED';
        error.status = response.status;
        error.retryAfter = response.headers.get('retry-after');
        throw error;
    }
    return body;
}

export function formBody(values) {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) {
        if (value !== undefined && value !== null && value !== '') body.set(key, String(value));
    }
    return body;
}
