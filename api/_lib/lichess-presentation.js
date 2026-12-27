import { lichessConnectConfig } from './lichess-connect-config.js';
import {
    homeGuide, homeMarkdown, lichessDocument, enabledHomeDocument, enabledPlayHubDocument, sitemapDocument, shippingHeaders
} from './lichess-presentation-documents.js';

const canonicalOrigin = 'https://www.caissa-chess.org';
const sitemapEntry = /  <url>\s*<loc>https:\/\/www\.caissa-chess\.org\/lichess<\/loc>\s*(?:<lastmod>[\d-]+<\/lastmod>\s*)?<\/url>\n?/u;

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

const toolGuides = new Map(Object.entries({
    "/analyze": [
        "Analyze a chess game with Stockfish",
        "Import a PGN to review a game or set up a position from FEN. Check whose turn it is and confirm castling rights. Try your candidate move before comparing the engine lines.",
        "For example, play 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4. Compare 4.Nxd4 with 4.Nxe5 Qg5 and look for threats against e5 and g2. Use the [PGN Reader](https://www.caissa-chess.org/pgn-replayer) for collections."
    ],
    "/gif-maker": [
        "Convert PGN to an animated chess GIF",
        "Paste one game and select Load PGN. To animate a single position, load its FEN and record the moves. Preview the range and adjust playback speed.",
        "Choose Create GIF, then Download GIF. Check the loop on a small screen. Keep the PGN if you need comments, alternative moves or an editable score."
    ],
    "/about": [
        "About CAISSA Chess",
        "CAISSA Chess is a browser-based chess platform for playing games, solving puzzles and studying openings and endgames. Its tools include Stockfish analysis, Syzygy tablebases and Polyglot book utilities.",
        "[CAISSA Chess Editorial](https://www.caissa-chess.org/blog) publishes chess guides. Send corrections and questions to caissachess@caissa-chess.org. Include a public page URL and a sample position when reporting an issue."
    ],
    "/tools/polyglot": [
        "PGN to Polyglot BIN converter",
        "Choose a PGN collection in CAISSA Book Creator. Select the opening depth, generate the book and save the BIN file. A ply is one move by one side. A depth of 12 plies reaches six full moves when both sides play.",
        "Open the result in the [Polyglot reader](https://www.caissa-chess.org/tools/polyglot-reader) to inspect move weights. Keep the PGN for game scores and comments."
    ],
    "/tools/polyglot-reader": [
        "Polyglot BIN book reader and validator",
        "Open an existing BIN file locally. Check the validation results, inspect moves at the starting position or load a FEN. Follow a variation and compare sibling weights.",
        "Book lines are reconstructed from positions. They cannot identify the original games. Use the [PGN Reader](https://www.caissa-chess.org/pgn-replayer) for game history."
    ],
    "/scanner": [
        "Chess position scanner from a screenshot",
        "Use your phone to select a screenshot or photograph of a flat chess diagram. Include all 64 squares and avoid glare. Check orientation, missing pieces and side to move before opening analysis.",
        "A diagram alone cannot establish castling rights or the last double pawn move. Check the game record if those details matter."
    ],
    "/pgn-replayer": [
        "PGN Reader and chess game replay",
        "Open a PGN collection locally, find a game and step through its notation. Stop before a critical move, predict the reply and compare it with the played line.",
        "Use Stockfish to check a tactical variation. PGN can preserve comments and alternative moves that a position diagram omits."
    ],
    "/endgame-tablebase": [
        "Syzygy chess endgame tablebase",
        "Set up a legal position with up to seven pieces including both kings. Check whose turn it is. Compare moves that preserve a win or draw.",
        "Distance to zeroing measures plies to a capture or pawn move under tablebase conventions. It is different from distance to mate. Check the halfmove clock when the fifty-move rule matters."
    ]
}));

function toolMarkdown(path) {
    const [title, ...paragraphs] = toolGuides.get(path);
    return ['# ' + title, canonicalOrigin + path, ...paragraphs].join('\n\n') + '\n';
}

export function homeTextResponse(method, url, accept = '') {
    if (method !== 'GET' && method !== 'HEAD') return;
    const path = url.pathname;
    if (path === '/.well-known/agent.json') {
        const card = {
            name: 'CAISSA Chess', url: canonicalOrigin + '/',
            description: 'Browser discovery only. Open the homepage in a WebMCP-capable browser.',
            webMCP: { tools: ['search_caissa', 'lookup_caissa_eco'], readOnly: true },
            documentation: canonicalOrigin + '/llms-full.txt'
        };
        return new Response(method === 'HEAD' ? null : JSON.stringify(card), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex, follow' }
        });
    }
    const guide = path === '/llms.txt' || path === '/llms-full.txt';
    const tool = toolGuides.has(path);
    const root = url.pathname === '/';
    if (!guide && url.pathname !== '/index.md' && !((root || tool) && wantsMarkdown(accept))) return;
    const headers = {
        'Content-Type': (guide ? 'text/plain' : 'text/markdown') + '; charset=utf-8',
        'Cache-Control': tool || (root && url.search) ? 'private, no-store' : 'public, max-age=300, stale-while-revalidate=3600',
        'X-Content-Type-Options': 'nosniff'
    };
    if (root || tool) headers.Vary = 'Accept';
    else headers['X-Robots-Tag'] = 'noindex, follow';
    if (!guide) headers.Link = '<' + canonicalOrigin + (tool ? path : '/') + '>; rel="canonical"';
    if (method === 'HEAD') return new Response(null, { headers });
    if (path === '/llms-full.txt') {
        return new Response([homeMarkdown, ...Array.from(toolGuides.keys(), toolMarkdown)].join('\n'), { headers });
    }
    return new Response(tool ? toolMarkdown(path) : guide ? homeGuide : homeMarkdown, { headers });
}
