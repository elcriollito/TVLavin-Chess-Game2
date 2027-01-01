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
    initialSection: 'analyzeSection',
    title: 'Analyze Chess Games with Stockfish | CAISSA Chess',
    description: 'Import a PGN, set up a position, explore variations, and analyze chess games with Stockfish on the CAISSA analysis board.',
    robots: 'index, follow'
  }),
  '/spectator-tv': Object.freeze({
    initialSection: 'spectatorSection',
    title: 'Watch Live Chess on FICS | CAISSA Chess TV',
    description: 'Browse live FICS games and channels, choose a broadcast, and follow the moves on the CAISSA Chess TV board.',
    robots: 'index, follow'
  }),
  '/arena': Object.freeze({
    initialSection: 'arenaSection',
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
    initialSection: 'academySection',
    title: 'CAISSA Academy Preview | Chess Learning Paths',
    description: 'Preview the planned CAISSA Academy learning paths, course structure, mentor roles, and certification framework before lessons become active.',
    robots: 'noindex, follow'
  }),
  '/history': Object.freeze({
    initialSection: 'historySection',
    title: 'Game History Preview | CAISSA Chess',
    description: 'Preview the CAISSA game history workspace. The full browser is still under construction; saved games remain available through Game Library.',
    robots: 'noindex, follow'
  }),
  '/cheater-insight': Object.freeze({
    initialSection: 'cheater-insightSection',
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

const practiceGuides = {
  "analyzeSection": [
    "How do I review a game with Stockfish?",
    "Import the PGN if you want to replay an entire game. For a single diagram, set up the board and check whose turn it is. A position can look identical with either player to move, yet a hanging queen may be safe in only one version. Check castling rights when a line depends on the king reaching safety.",
    "Choose one decision you remember struggling with. Stop before your move and write down two candidates. For each, predict the strongest reply. Include a quiet defensive move if your opponent is threatening something. Only then turn to the engine for a comparison.",
    "For example, after 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4, compare taking the knight on d4 with taking the pawn on e5. Follow the queen to g5 after 4.Nxe5 and look at the threats against e5 and g2. Go back to the original position before trying the safer exchange.",
    "Read each engine line until you can explain the difference in words. A score may change while Stockfish searches deeper. Compare lines at similar depths and check the board orientation before drawing conclusions. If a variation is hard to understand, play the natural defensive reply you expected and inspect the answer.",
    "Finish by recording one question to ask during your next game. For this example, try asking what your opponent can attack with tempo after a pawn grab. Revisit the position tomorrow with the evaluation hidden."
  ],
  "arenaSection": [
    "How do I run a fair chess engine match?",
    "Start with two engines and one opening. Keep the time control and available resources the same for both sides. A short trial can reveal whether the engines start correctly, make legal moves and finish games before you commit to a longer tournament.",
    "Choose an opening position from the ECO catalog. Record the exact move sequence as well as the code. A broad opening family can contain positions with very different practical chances. In the Ruy Lopez, for example, stopping after 1.e4 e5 2.Nf3 Nc6 3.Bb5 leaves Black several quite different replies.",
    "Play a second game from the same position with colors reversed. If White wins both games, the result gives little evidence that one engine is stronger. Repeat the pair with another opening. Include open positions, quieter pawn structures and positions where the engines must decide whether to trade pieces.",
    "After the match, export the PGN. Check the result tags and the final position of each game. Separate losses on time from checkmates before comparing playing strength. Replay the first point where the engines chose different plans. Ask whether the difference came from an opening choice, a tactical oversight or a difficult ending.",
    "Record the engine versions, time control, opening positions and any changes in settings alongside the scores. When testing a new configuration, change one setting at a time. A handful of games can illustrate a style difference, but a reliable rating estimate requires a much larger sample."
  ],
  "spectatorSection": [
    "How can I learn from live FICS games?",
    "Choose a live broadcast and follow the moves on the board. If you are learning a new opening, watch one game from the beginning. If you join during the middlegame, start by counting material and locating the kings before trying to explain the last move.",
    "Pick one side to follow for the next five turns. Before the player moves, name a check, a capture and a quiet improvement if each is available. Predict the reply to your preferred move. When the actual move appears, look for the idea it addresses. The player may be preventing a threat several moves away.",
    "For example, imagine a rook moving to an open file instead of taking an undefended pawn. Trace the file toward the seventh rank. Could the rook attack two pawns there, pin a defender or cut off the enemy king? Compare that plan with the time spent collecting the pawn.",
    "When the clock runs low, pay attention to decisions that simplify the position. A queen exchange may reduce the number of threats that have to be calculated on every move. Note the position and return to it after the game to test your prediction.",
    "Broadcast availability depends on current FICS activity. If a game ends, choose another channel or game. Use completed positions for independent review and keep engine suggestions away from players in ongoing games. The exercise works best when you make a prediction before seeing the answer."
  ],
  "ficsSection": [
    "How do I start a game on FICS?",
    "Connect as a guest to explore the Free Internet Chess Server or use your registered FICS identity if you already have one. A CAISSA account and a FICS identity belong to different services. Check which name appears on the server before accepting a game.",
    "Look at the clock settings when choosing an opponent. The first number of a time control normally describes the starting minutes per player. The second gives the seconds added after each move. In a five plus three game, each player starts with five minutes and receives three more seconds for every completed move.",
    "Choose a slower game if you want to practice calculating. Before committing to a move, look for checks against your king and pieces that your opponent can capture. Use the extra seconds after each move to check the position again instead of relying on a plan made several turns earlier.",
    "To get familiar with the board before playing, observe a game. Watch which clock is running and how the last move appears. If no suitable opponent is available, try a different time control or return when more players are connected.",
    "During a game, make your own decisions without assistance from an engine or another person. Once the result is final, reconstruct one difficult position for review. Write down what you expected your opponent to play, compare it with the actual reply and identify one threat you missed."
  ]
};

// The legacy document also ships inactive workspaces used by client navigation.
function scopeWorkspace(html, section) {
  const start = html.indexOf('<section id="' + section + '"');
  if (start < 0) return html;
  const heading = html.indexOf('<h1', start);
  if (heading < 0) return html;
  const boundary = html.slice(start).search(/\n            <\/section>\s*(?:<!-- SECTION:|<\/main>)/);
  if (boundary > 0 && practiceGuides[section] && !html.includes('data-workspace-guide')) {
    const [question, ...steps] = practiceGuides[section];
    const guide = '<details data-workspace-guide><summary>' + question + '</summary>'
      + steps.map(step => '<p>' + step + '</p>').join('') + '</details>';
    html = html.slice(0, start + boundary) + '\n                ' + guide + html.slice(start + boundary);
  }
  const stack = [];
  return html.replace(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/gi, (tag, attrs, body, offset) =>
    offset === heading ? tag : '<h2' + attrs + '>' + body + '</h2>'
  ).replace(/<\/?main\b[^>]*>/gi, tag => {
    if (tag.startsWith('</')) return stack.pop() ? tag : '</div>';
    const primary = tag.includes('id="mainContent"');
    stack.push(primary);
    return primary ? tag : tag.replace('<main', '<div');
  });
}

function robotsFor(metadata, environment) {
  return environment === 'preview' ? 'noindex, nofollow' : metadata.robots;
}

export function applyLegacyRouteMetadata(html, pathname, environment = process.env.VERCEL_ENV) {
  const metadata = LEGACY_ROUTE_METADATA[pathname];
  if (!metadata) return html;
  const canonical = `${origin}${pathname}`;
  let output = String(html).replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeAttribute(metadata.title)}</title>`);
  output = replaceMeta(output, ['name', 'description'], metadata.description);
  output = replaceMeta(output, ['name', 'robots'], robotsFor(metadata, environment));
  output = replaceMeta(output, ['property', 'og:title'], metadata.title);
  output = replaceMeta(output, ['property', 'og:description'], metadata.description);
  output = replaceMeta(output, ['property', 'og:url'], canonical);
  output = replaceMeta(output, ['name', 'twitter:title'], metadata.title);
  output = replaceMeta(output, ['name', 'twitter:description'], metadata.description);
  output = replaceMeta(output, ['name', 'twitter:url'], canonical);
  if (metadata.initialSection) {
    // Match only workspace opening tags so route-specific classes and labels survive.
    output = output.replace(/<section id="([^"]+)" class="content-section\b([^"]*)"/g, (tag, id, suffix) => {
      const classes = suffix.split(/\s+/).filter(name => name && name !== 'active');
      if (id === metadata.initialSection) classes.push('active');
      return '<section id="' + id + '" class="' + ['content-section', ...classes].join(' ') + '"';
    });
    output = scopeWorkspace(output, metadata.initialSection);
  }
  return replaceCanonical(output, canonical);
}

export function legacyRouteHeaders(pathname, environment = process.env.VERCEL_ENV) {
  const metadata = LEGACY_ROUTE_METADATA[pathname];
  return metadata ? Object.freeze({
    'Content-Type': 'text/html; charset=utf-8',
    'X-Robots-Tag': robotsFor(metadata, environment),
    'Cache-Control': 'public, max-age=0, must-revalidate'
  }) : null;
}
