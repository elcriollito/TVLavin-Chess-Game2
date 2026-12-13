// An export can positively confirm one known game's terminal state.
// Missing, delayed, or ambiguous exports never clear a marker.
const TERMINAL = new Set(['aborted', 'mate', 'resign', 'stalemate', 'timeout',
    'draw', 'outoftime', 'cheat', 'noStart', 'variantEnd', 'unknownFinish']);

export async function reconcileKnownLichessGames(gate, { fetchImpl = fetch, isCurrent = () => true } = {}) {
    if (typeof gate?.scopedGames !== 'function') return;
    for (const { account, gameId } of gate.scopedGames().slice(0, 4)) {
        if (!isCurrent()) return;
        if (!/^[A-Za-z0-9]{8}$/u.test(gameId)) continue;
        let response;
        try {
            response = await fetchImpl(`https://lichess.org/game/export/${gameId}?moves=false&clocks=false&evals=false&opening=false`, {
                credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
                headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5_000)
            });
        } catch { return; }
        if (response.status === 429) return;
        if (response.status !== 200) continue;
        const game = await response.json().catch(() => null);
        if (game?.id !== gameId || !TERMINAL.has(game.status) || !isCurrent()) continue;
        if (['white', 'black'].some(color => game.players?.[color]?.user?.id === account)) {
            gate.clear(gameId, account);
        }
    }
}
