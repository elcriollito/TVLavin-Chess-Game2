// Keep the agent's index independent of accounts, recent activity and user input.
(async () => {
  try {
    if (typeof document.modelContext?.registerTool !== 'function') return;
    const resources = [
      ['/play', 'Play chess against bots or practice with a coach'],
      ['/online', 'CAISSA Online multiplayer chess'],
      ['/puzzles', 'Chess puzzles and tactics training'],
      ['/analyze', 'Analyze games and positions with engine analysis, PGN and FEN'],
      ['/opening-database', 'Opening Database and opening explorer'],
      ['/eco', 'ECO chess opening codes'],
      ['/endgame-tablebase', 'Syzygy endgame tablebase'],
      ['/scanner', 'CAISSA Scanner for photos and screenshots of chess boards'],
      ['/tools/polyglot', 'Polyglot Book Creator for PGN to BIN conversion'],
      ['/tools/polyglot-reader', 'Polyglot BIN opening book reader and validator'],
      ['/downloads', 'Chess software downloads'],
      ['/blog', 'CAISSA chess blog and articles'],
      ['/about', 'About CAISSA and contact information'],
      ['/help', 'Help with chess tools']
    ];
    await document.modelContext.registerTool({
      name: 'search_caissa',
      description: 'Find public CAISSA chess tools and resources by English keywords such as Polyglot or puzzles.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', minLength: 1, maxLength: 100 } },
        required: ['query'],
        additionalProperties: false
      },
      async execute({ query } = {}) {
        if (typeof query !== 'string' || !query.trim() || query.length > 100) return '[]';
        const words = query.toLowerCase().trim().split(/\s+/);
        const matches = resources.filter(([path, title]) =>
          words.every(word => (title.toLowerCase() + ' ' + path).includes(word)));
        return JSON.stringify(matches.map(([path, title]) => ({
          title, url: 'https://www.caissa-chess.org' + path
        })));
      }
    });
  } catch {
    // Registration may be disabled by browser policy. Home still works normally.
  }
})();
