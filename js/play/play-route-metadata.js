export const PLAY_ROUTE_METADATA = Object.freeze({
  '/play': Object.freeze({
    mode: 'play',
    heading: 'Play Chess Online Against the Computer',
    intro: 'Play chess against the computer at your level, challenge CAISSA bots, or practice with coach guidance. Choose your time control and review your game when you finish.',
    title: 'Play Chess Online Against the Computer | CAISSA Chess',
    description: 'Play chess against computer opponents at your level. Challenge CAISSA bots, practice with coach guidance, and review your moves after each game.'
  }),
  '/play/games': Object.freeze({
    mode: 'games',
    heading: 'Play Chess Games',
    intro: 'Choose your game settings and start a chess game.',
    title: 'Play Chess Online | CAISSA Chess',
    description: 'Start a chess game in CAISSA Games, choose your settings, play on the board, and continue to a post-game review.'
  }),
  '/play/bots': Object.freeze({
    mode: 'bots',
    heading: 'Play Chess Against the Computer Without Registration',
    intro: 'No registration required. Pick a bot at a comfortable strength, then review your game move by move.',
    title: 'Play Chess Against the Computer Without Registration | CAISSA',
    description: 'Play chess against CAISSA bots with selectable strength and game settings, then review the completed game move by move.'
  }),
  '/play/coach': Object.freeze({
    mode: 'coach',
    heading: 'Play Chess with Coach',
    intro: 'Play a guided game and review key positions in Analyzer.',
    title: 'Play Chess with Coach Guidance | CAISSA Chess',
    description: 'Play a guided chess game with CAISSA Coach prompts, then review key moments and continue the position in Analyzer.'
  })
});

export function playRouteCanonical(pathname) {
  return `https://www.caissa-chess.org${pathname === '/play/games' ? '/play' : pathname}`;
}
