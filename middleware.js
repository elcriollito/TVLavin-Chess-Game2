import { createPrivateRunOperationalConfig } from './js/endgame-trainer/v2/private-run-operational-config.js';
import { rewrite } from '@vercel/functions';
import { homeTextResponse, lichessPresentationResponse } from './api/_lib/lichess-presentation.js';
import {
    PLAY_V2_BETA_ENTRY,
    PLAY_V2_BETA_STAGE_ENV,
    resolvePlayV2BetaEntry
} from './js/play/play-v2-beta-entry-gate.js';
import {
    PLAY_V2_PUBLIC_BETA_DOCUMENT,
    PLAY_V2_UNAVAILABLE_DOCUMENT
} from './api/_lib/play-v2-public-beta-document.js';
import {
    injectPlayGameplayPreviewMarker,
    resolvePlayGameplayDeploymentConfig
} from './api/_lib/play-gameplay-preview-config.js';
import { applyPlayRouteMetadata } from './api/_lib/play-route-metadata.js';

export const config = {
    matcher: [
        '/',
        '/lichess',
        '/play-hub',
        '/llms.txt',
        '/analyze',
        '/gif-maker',
        '/about',
        '/tools/polyglot',
        '/tools/polyglot-reader',
        '/scanner',
        '/pgn-replayer',
        '/endgame-tablebase',
        '/llms-full.txt',
        '/.well-known/agent.json',
        '/index.md',
        '/sitemap.xml',
        '/public/sitemap.xml',
        '/api/endgame/private-run-availability',
        '/play',
        '/play/:path*',
        '/play/beta/:path*',
        '/api/play-beta/:path*',
        '/play-v2(.*)',
        '/beta/:path*',
        '/scanner/beta/:path*',
        '/api/_private/:path*'
    ]
};

const directPlayV2Documents = Object.freeze(new Set([
    '/play-v2.html',
    '/play-v2-public-beta.html',
    '/play-v2-invite.html',
    '/play-v2-promotion-qa.html',
    '/play-v2-ipad-analyze-diagnostic.html'
]));

const playHeaders = Object.freeze({
    'Content-Security-Policy': "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; script-src-elem 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' https://img.clerk.com data:; font-src 'self'; worker-src 'self' blob:; connect-src 'self' https://api.chess.com https://lichess.org https://caissa-game-fetcher.elcriollito.workers.dev https://*.clerk.accounts.dev https://api.clerk.com https://clerk-telemetry.com; frame-src 'self' https://*.clerk.accounts.dev; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'private, no-store, max-age=0',
    'Pragma': 'no-cache',
    'X-Robots-Tag': 'index, follow',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()'
});
const unavailableHeaders = Object.freeze({ ...playHeaders, 'X-Robots-Tag': 'noindex, nofollow, noarchive' });

const retiredBetaRedirects = Object.freeze(new Map([
    ['/play/beta', '/play'],
    ['/play/beta/games', '/play/games'],
    ['/play/beta/bots', '/play/bots'],
    ['/play/beta/coach', '/play/coach']
]));

function resolveVercelPlayEnvironment(environment) {
    if (environment.VERCEL_ENV !== 'preview' || environment[PLAY_V2_BETA_STAGE_ENV] !== undefined) {
        return environment;
    }
    return { [PLAY_V2_BETA_STAGE_ENV]: PLAY_V2_BETA_ENTRY.currentStage };
}

export default function middleware(request) {
    const url = new URL(request.url);
    if ((url.pathname === '/index.html' || url.pathname === '/home.html')
        && (request.method === 'GET' || request.method === 'HEAD')) {
        return Response.redirect(new URL('/', url), 308);
    }
    if (url.pathname !== '/') {
        const alternate = homeTextResponse(request.method, url, request.headers?.get('accept') || '');
        if (alternate) return alternate;
    }
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
        if (url.searchParams.get('section') === 'yahooClassic') {
            return Response.redirect(new URL('/yahoo-classic', url), 308);
        }
        if (url.searchParams.get('action') === 'help') {
            return Response.redirect(new URL('/help', url), 308);
        }
        const textView = homeTextResponse(request.method, url, request.headers?.get('accept') || '');
        if (textView) return textView;
        const presentation = lichessPresentationResponse(request.method, url);
        if (presentation) return presentation;
        // A physical index.html wins over vercel.json rewrites on this static
        // deployment. Rewrite at the middleware layer so the public URL stays
        // at / and query parameters remain available to the Home.
        url.pathname = '/home.html';
        return rewrite(url);
    }
    const presentation = lichessPresentationResponse(request.method, url);
    if (presentation) return presentation;
    let decodedPath = url.pathname;
    try { decodedPath = decodeURIComponent(decodedPath); } catch (_) { /* malformed paths remain fail-closed */ }
    const normalizedPath = decodedPath.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
    if (normalizedPath.startsWith('/api/_private/')) {
        return new Response('Not Found', {
            status: 404,
            headers: {
                'Cache-Control': 'private, no-store, max-age=0',
                'X-Robots-Tag': 'noindex, nofollow, noarchive',
                'X-Content-Type-Options': 'nosniff',
                'Referrer-Policy': 'no-referrer'
            }
        });
    }
    if (normalizedPath === '/scanner/beta/index.html') {
        return Response.redirect(new URL('/scanner/beta', url), 307);
    }
    const directDocument = [...directPlayV2Documents].some(path =>
        normalizedPath === path || normalizedPath.startsWith(`${path}/`)
    );
    if (directDocument) {
        return new Response(PLAY_V2_UNAVAILABLE_DOCUMENT, { status: 404, headers: unavailableHeaders });
    }
    if (url.pathname === '/api/play-beta' || url.pathname.startsWith('/api/play-beta/')) {
        return Response.json({ error: 'PLAY_BETA_ENDPOINT_UNAVAILABLE' }, {
            status: 404,
            headers: { 'Cache-Control': 'private, no-store, max-age=0', 'Referrer-Policy': 'no-referrer' }
        });
    }
    if (url.pathname === '/play/beta' || url.pathname.startsWith('/play/beta/')) {
        const destination = retiredBetaRedirects.get(url.pathname);
        if (request.method === 'GET' && destination) return Response.redirect(new URL(destination, url), 308);
        return new Response(PLAY_V2_UNAVAILABLE_DOCUMENT, { status: 404, headers: unavailableHeaders });
    }
    if (url.pathname === '/play' || url.pathname.startsWith('/play/')) {
        const entry = resolvePlayV2BetaEntry(url.pathname, resolveVercelPlayEnvironment(process.env));
        const readOnlyRequest = request.method === 'GET' || request.method === 'HEAD';
        if (!readOnlyRequest || !entry.authorized) {
            return new Response(PLAY_V2_UNAVAILABLE_DOCUMENT, { status: 404, headers: unavailableHeaders });
        }
        const build = /^[a-f0-9]{7,40}$/i.test(process.env.VERCEL_GIT_COMMIT_SHA || '')
            ? process.env.VERCEL_GIT_COMMIT_SHA.toLowerCase() : 'unknown';
        const gameplayPreview = resolvePlayGameplayDeploymentConfig(process.env);
        const isPreview = process.env.VERCEL_ENV === 'preview';
        const page = applyPlayRouteMetadata(PLAY_V2_PUBLIC_BETA_DOCUMENT, url.pathname);
        const routeDocument = isPreview
            ? page.replace('<meta name="robots" content="index, follow">', '<meta name="robots" content="noindex, nofollow">')
            : page;
        const document = injectPlayGameplayPreviewMarker(routeDocument.replace(
            '</head>', `    <meta name="caissa-build" content="${build}">\n</head>`
        ), gameplayPreview);
        const headers = { ...playHeaders, 'X-Caissa-Gameplay-Provider': gameplayPreview.providerKey };
        if (isPreview) headers['X-Robots-Tag'] = 'noindex, nofollow';
        return new Response(request.method === 'HEAD' ? null : document, { status: 200, headers });
    }
    if (url.pathname === '/api/endgame/private-run-availability') {
        if (request.method !== 'GET') {
            return Response.json({ error: 'Method not allowed' }, {
                status: 405,
                headers: { 'Cache-Control': 'no-store, max-age=0', 'Referrer-Policy': 'no-referrer' }
            });
        }
        return Response.json(createPrivateRunOperationalConfig(process.env), {
            status: 200,
            headers: {
                'Cache-Control': 'no-store, max-age=0',
                'Pragma': 'no-cache',
                'Referrer-Policy': 'no-referrer',
                'X-Content-Type-Options': 'nosniff'
            }
        });
    }
    if (url.searchParams.get('action') === 'help') {
        return Response.redirect(new URL('/help', url), 308);
    }
    return undefined;
}
