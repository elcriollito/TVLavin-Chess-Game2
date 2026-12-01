import { lichessConnectConfig } from '../_lib/lichess-connect-config.js';

export const OAUTH_STATE = /^[A-Za-z0-9_-]{40,128}$/u;
export const OAUTH_CODE = /^[A-Za-z0-9_-]{8,512}$/u;
const OAUTH_ERROR = /^[a-z][a-z0-9_]{0,63}$/u;

export default function handler(req, res, dependencies = {}) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).end();
    }

    const config = lichessConnectConfig(dependencies.env || process.env);
    const { state, code, error } = req.query || {};
    if (!config.enabled || !config.redirectUri || typeof state !== 'string' || !OAUTH_STATE.test(state)) {
        return res.redirect(303, '/lichess?connection=invalid_state');
    }

    const fragment = new URLSearchParams({ lichessReturn: '1', state });
    if (typeof error === 'string' && OAUTH_ERROR.test(error) && code === undefined) {
        fragment.set('error', error === 'access_denied' ? 'access_denied' : 'oauth_error');
    } else if (typeof code === 'string' && OAUTH_CODE.test(code) && error === undefined) {
        fragment.set('code', code);
    } else {
        return res.redirect(303, '/lichess?connection=invalid_code');
    }
    return res.redirect(303, `/lichess#${fragment}`);
}
