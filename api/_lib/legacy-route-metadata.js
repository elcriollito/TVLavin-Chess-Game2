const origin = 'https://www.caissa-chess.org';

export const LEGACY_ROUTE_METADATA = Object.freeze({
  '/insights': Object.freeze({
    title: 'Personal Chess Reports & Game Insights | CAISSA Chess',
    description: 'Sign in to import games from Chess.com, Lichess, or a PGN file and generate a personal chess report with results and coaching recommendations.',
    robots: 'index, follow',
    initialSection: 'insightsSection'
  }),
  '/dos-chess': Object.freeze({
    title: 'Classic MS-DOS Chess Games | CAISSA Chess',
    description: 'Browse and filter a catalog of classic MS-DOS chess games, then open individual titles through external archive links to play in your browser.',
    robots: 'index, follow',
    initialSection: 'dosChessSection'
  }),
  '/analyze': Object.freeze({
    title: 'Analyze Chess Games with Stockfish | CAISSA Chess',
    description: 'Import a PGN, set up a position, explore variations, and analyze chess games with Stockfish on the CAISSA analysis board.',
    robots: 'index, follow'
  }),
  '/spectator-tv': Object.freeze({
    title: 'Watch Live Chess on FICS | CAISSA Chess TV',
    description: 'Browse live FICS games and channels, choose a broadcast, and follow the moves on the CAISSA Chess TV board.',
    robots: 'index, follow'
  }),
  '/arena': Object.freeze({
    title: 'Chess Engine Arena & Tournaments | CAISSA Chess',
    description: 'Run chess engine matches and tournaments, choose ECO opening positions, review completed games, and export PGNs in CAISSA Engine Arena.',
    robots: 'index, follow'
  }),
  '/fics': Object.freeze({
    title: 'FICS — Free Internet Chess Server | Play on CAISSA',
    description: 'Experience the Free Internet Chess Server through CAISSA. Play as a guest or registered player, find opponents, and watch games on the CAISSA board.',
    robots: 'index, follow',
    initialSection: 'ficsSection'
  }),
  '/academy': Object.freeze({
    title: 'CAISSA Academy Preview | Chess Learning Paths',
    description: 'Preview the planned CAISSA Academy learning paths, course structure, mentor roles, and certification framework before lessons become active.',
    robots: 'noindex, follow'
  }),
  '/history': Object.freeze({
    title: 'Game History Preview | CAISSA Chess',
    description: 'Preview the CAISSA game history workspace. The full browser is still under construction; saved games remain available through Game Library.',
    robots: 'noindex, follow'
  }),
  '/cheater-insight': Object.freeze({
    title: 'Chess.com Fair Play Account Status | CAISSA Chess',
    description: 'Review opponents whose public Chess.com accounts were later closed for Fair Play violations. Results do not prove cheating in any individual game.',
    robots: 'index, follow'
  })
});

function escapeAttribute(value) {
  return String(value).replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[character]);
}

function replaceMeta(html, selector, value) {
  const [attribute, name] = selector;
  const pattern = new RegExp(`<meta\\b(?=[^>]*\\b${attribute}=["']${name}["'])[^>]*>`, 'i');
  const tag = `<meta ${attribute}="${name}" content="${escapeAttribute(value)}">`;
  return pattern.test(html) ? html.replace(pattern, tag) : html.replace(/<\/title>/i, match => `${match}\n  ${tag}`);
}

function replaceCanonical(html, canonical) {
  const tag = `<link rel="canonical" href="${escapeAttribute(canonical)}">`;
  return /<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/i.test(html)
    ? html.replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/i, tag)
    : html.replace(/<\/title>/i, match => `${match}\n  ${tag}`);
}

export function applyLegacyRouteMetadata(html, pathname) {
  const metadata = LEGACY_ROUTE_METADATA[pathname];
  if (!metadata) return html;
  const canonical = `${origin}${pathname}`;
  let output = String(html).replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeAttribute(metadata.title)}</title>`);
  output = replaceMeta(output, ['name', 'description'], metadata.description);
  output = replaceMeta(output, ['name', 'robots'], metadata.robots);
  output = replaceMeta(output, ['property', 'og:title'], metadata.title);
  output = replaceMeta(output, ['property', 'og:description'], metadata.description);
  output = replaceMeta(output, ['property', 'og:url'], canonical);
  output = replaceMeta(output, ['name', 'twitter:title'], metadata.title);
  output = replaceMeta(output, ['name', 'twitter:description'], metadata.description);
  output = replaceMeta(output, ['name', 'twitter:url'], canonical);
  if (metadata.initialSection) {
    output = output
      .replace('id="yahooClassicSection" class="content-section active"', 'id="yahooClassicSection" class="content-section"')
      .replace(`id="${metadata.initialSection}" class="content-section"`, `id="${metadata.initialSection}" class="content-section active"`);
  }
  return replaceCanonical(output, canonical);
}

export function legacyRouteHeaders(pathname) {
  const metadata = LEGACY_ROUTE_METADATA[pathname];
  return metadata ? Object.freeze({
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': metadata.robots,
    'Cache-Control': 'public, max-age=0, must-revalidate'
  }) : null;
}
