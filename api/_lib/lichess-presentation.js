import { lichessConnectConfig } from './lichess-connect-config.js';
import {
    homeGuide, homeMarkdown, lichessDocument, enabledHomeDocument, enabledPlayHubDocument, sitemapDocument, shippingHeaders
} from './lichess-presentation-documents.js';

const canonicalOrigin = 'https://www.caissa-chess.org';
const sitemapEntry = /  <url>\s*<loc>https:\/\/www\.caissa-chess\.org\/lichess<\/loc>\s*<\/url>\n?/u;

export function lichessPresentationResponse(method, url, env = process.env) {
    if (method !== 'GET' && method !== 'HEAD') return undefined;

    const path = url.pathname;
    if (!['/', '/play-hub', '/lichess', '/sitemap.xml', '/public/sitemap.xml'].includes(path)) return undefined;

    const { enabled } = lichessConnectConfig(env);
    const publicRelease = enabled && env.VERCEL_ENV === 'production' && url.origin === canonicalOrigin;
    const headers = {
        ...shippingHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, must-revalidate'
    };
    let html;
    if (path === '/lichess') {
        const indexable = publicRelease && !url.search;
        const robots = indexable ? 'index, follow' : 'noindex, follow';
        headers['Cache-Control'] = 'private, no-store, max-age=0';
        headers['X-Robots-Tag'] = robots;
        html = lichessDocument.replace('<meta name="robots" content="noindex, follow">', `<meta name="robots" content="${robots}">`);
    } else if (path.endsWith('/sitemap.xml')) {
        headers['Content-Type'] = 'application/xml; charset=utf-8';
        html = publicRelease ? sitemapDocument : sitemapDocument.replace(sitemapEntry, '');
    } else if (enabled) {
        html = path === '/' ? enabledHomeDocument : enabledPlayHubDocument;
    } else {
        return undefined;
    }

    return new Response(method === 'HEAD' ? null : html, { headers });
}

// Only an explicit Markdown preference can replace normal browser navigation.
function wantsMarkdown(accept) {
    const weights = new Map();
    for (const range of accept.toLowerCase().split(',')) {
        const [type, ...params] = range.trim().split(/\s*;\s*/);
        const q = params.find(param => /^q\s*=/.test(param));
        const weight = q ? Number(q.split('=')[1]) : 1;
        weights.set(type, weight >= 0 && weight <= 1 ? weight : 0);
    }
    const html = weights.get('text/html') ?? weights.get('text/*') ?? weights.get('*/*') ?? 0;
    return (weights.get('text/markdown') ?? 0) > html;
}

export function homeTextResponse(method, url, accept = '') {
    if (method !== 'GET' && method !== 'HEAD') return;
    const guide = url.pathname === '/llms.txt';
    const root = url.pathname === '/';
    if (!guide && url.pathname !== '/index.md' && !(root && wantsMarkdown(accept))) return;
    const headers = {
        'Content-Type': (guide ? 'text/plain' : 'text/markdown') + '; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
    };
    if (root) headers.Vary = 'Accept';
    else headers['X-Robots-Tag'] = 'noindex, follow';
    if (!guide) headers.Link = '<' + canonicalOrigin + '/>; rel="canonical"';
    return new Response(method === 'HEAD' ? null : (guide ? homeGuide : homeMarkdown), { headers });
}
