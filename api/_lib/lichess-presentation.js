import { lichessConnectConfig } from './lichess-connect-config.js';
import routingConfig from '../../vercel.json' with { type: 'json' };
import {
    lichessDocument, enabledHomeDocument, enabledPlayHubDocument, sitemapDocument
} from './lichess-presentation-documents.js';

const canonicalOrigin = 'https://www.caissa-chess.org';
const shippingHeaders = Object.fromEntries(
    routingConfig.headers.find(rule => rule.source === '/(.*)').headers.map(({ key, value }) => [key, value])
);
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
