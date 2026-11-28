const origin = 'https://www.caissa-chess.org';

export const PLAY_ROUTE_METADATA = Object.freeze({
  '/play': Object.freeze({
    title: 'Play Chess Online | CAISSA Chess',
    description: 'Play chess online with CAISSA Games, Bots and Coach modes, then review your game and continue training.'
  }),
  '/play/games': Object.freeze({
    title: 'Play Chess Online | CAISSA Chess',
    description: 'Start a chess game in CAISSA Games, choose your settings, play on the board, and continue to a post-game review.'
  }),
  '/play/bots': Object.freeze({
    title: 'Play Chess Bots Online | CAISSA Chess',
    description: 'Play chess against CAISSA bots with selectable strength and game settings, then review the completed game move by move.'
  }),
  '/play/coach': Object.freeze({
    title: 'Play Chess with Coach Guidance | CAISSA Chess',
    description: 'Play a guided chess game with CAISSA Coach prompts, then review key moments and continue the position in Analyzer.'
  })
});

function replace(html, pattern, replacement) {
  return pattern.test(html) ? html.replace(pattern, replacement) : html;
}

export function applyPlayRouteMetadata(html, pathname) {
  const metadata = PLAY_ROUTE_METADATA[pathname] || PLAY_ROUTE_METADATA['/play'];
  const canonical = `${origin}${pathname === '/play/games' ? '/play' : pathname}`;
  let output = replace(String(html), /<title>[\s\S]*?<\/title>/i, `<title>${metadata.title}</title>`);
  const values = [
    [/meta name="description" content="[^"]*"/i, `meta name="description" content="${metadata.description}"`],
    [/meta property="og:title" content="[^"]*"/i, `meta property="og:title" content="${metadata.title}"`],
    [/meta property="og:description" content="[^"]*"/i, `meta property="og:description" content="${metadata.description}"`],
    [/meta property="og:url" content="[^"]*"/i, `meta property="og:url" content="${canonical}"`],
    [/meta name="twitter:title" content="[^"]*"/i, `meta name="twitter:title" content="${metadata.title}"`],
    [/meta name="twitter:description" content="[^"]*"/i, `meta name="twitter:description" content="${metadata.description}"`],
    [/meta name="twitter:url" content="[^"]*"/i, `meta name="twitter:url" content="${canonical}"`],
    [/<link rel="canonical" href="[^"]*">/i, `<link rel="canonical" href="${canonical}">`]
  ];
  for (const [pattern, replacement] of values) output = replace(output, pattern, replacement);
  return output;
}
