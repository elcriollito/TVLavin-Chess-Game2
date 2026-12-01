import { Chess } from '../../assets/vendor/chess.js/chess-1.4.0.esm.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function createLichessProvider(options = {}) {
    const tokenProvider = options.tokenProvider;
    const fetchImpl = options.fetchImpl || fetch;
    let eventAbort = null, gameAbort = null, seekAbort = null, account = null, activeGame = null, disposed = false;
    const eventChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('caissa-lichess-events-s001') : null;
    eventChannel?.addEventListener('message', ({ data }) => {
        if (account?.id && data?.accountId === account.id) consumeEvent(data.event, false);
    });

    async function request(path, init = {}) {
        const token = await tokenProvider();
        if (!token) throw providerError('AUTH_REQUIRED');
        const response = await fetchImpl(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init.headers || {}), Authorization: `Bearer ${token}` } });
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            const error = providerError(body.code || (response.status === 401 ? 'LICHESS_AUTH_EXPIRED' : 'LICHESS_PROVIDER_UNAVAILABLE'));
            error.status = response.status;
            const retryAfter = response.headers.get('Retry-After');
            const seconds = Number(retryAfter);
            error.retryAfterMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
            throw error;
        }
        return response;
    }

    async function status() {
        const response = await request('/api/lichess/connect?action=status', { method: 'GET' });
        const value = await response.json(); account = value.connected ? value.account : null; return value;
    }

    async function connect() {
        const response = await request('/api/lichess/connect?action=start', { method: 'POST' });
        const value = await response.json();
        if (!/^https:\/\/lichess\.org\/oauth\?/u.test(value.authorizationUrl || '')) throw providerError('LICHESS_OAUTH_URL_INVALID');
        location.assign(value.authorizationUrl);
    }

    async function completeConnection(payload) {
        const response = await request('/api/lichess/connect?action=callback', {
            method: 'POST', body: JSON.stringify(payload), redirect: 'error'
        });
        return (await response.json()).result;
    }

    async function disconnect() {
        await request('/api/lichess/connect?action=disconnect', { method: 'DELETE' });
        account = null; stop();
    }

    async function startEvents() {
        if (eventAbort) return;
        const controller = new AbortController();
        eventAbort = controller;
        const run = () => runStream('/api/lichess/board?action=events', controller, event => consumeEvent(event, true));
        try {
            if (navigator.locks?.request && account?.id) {
                await navigator.locks.request(`caissa-lichess-event-stream:${account.id}`, { signal: controller.signal }, run);
            } else await run();
        } catch (error) {
            if (!controller.signal.aborted) options.onError?.(error);
        } finally {
            if (eventAbort === controller) eventAbort = null;
        }
    }

    async function runStream(path, controller, onEvent) {
        let retryMs = 1_500;
        while (!disposed && !controller.signal.aborted) {
            let waitMs = retryMs;
            try {
                const response = await request(path, { method: 'GET', signal: controller.signal });
                await consumeNdjson(response, event => {
                    retryMs = 1_500;
                    onEvent(event);
                }, controller.signal);
            } catch (error) {
                if (controller.signal.aborted || disposed) break;
                options.onError?.(error);
                if (error.status && error.status < 500 && error.status !== 429) break;
                if (error.code === 'AUTH_REQUIRED') break;
                if (error.status === 429) waitMs = Math.max(60_000, error.retryAfterMs || 0);
            }
            if (!controller.signal.aborted && !disposed) await delay(Math.min(waitMs, 2_147_483_647), controller.signal);
            retryMs = Math.min(retryMs * 2, 30_000);
        }
    }

    function consumeEvent(event, broadcast) {
        if (!event?.type) return;
        if (broadcast && account?.id) eventChannel?.postMessage({ accountId: account.id, event });
        options.onEvent?.(event);
        if (event.type === 'gameStart' && event.game?.id) void openGame(event.game.id);
        if (event.type === 'gameFinish') options.onGameFinish?.(event.game);
    }

    async function openGame(gameId) {
        if (activeGame?.id === gameId && gameAbort) return;
        gameAbort?.abort();
        const controller = new AbortController();
        gameAbort = controller;
        const game = { id: gameId, full: null, state: null };
        activeGame = game;
        try {
            const path = `/api/lichess/board?action=game-stream&gameId=${encodeURIComponent(gameId)}`;
            await runStream(path, controller, event => {
                if (controller.signal.aborted) return;
                if (event.type === 'gameFull') { game.full = event; game.state = event.state; }
                else if (event.type === 'gameState') game.state = event;
                else return;
                if (!game.full || !game.state) return;
                const projected = projectGame(game.full, game.state, account);
                options.onGame?.(projected);
                if (projected.status !== 'active') controller.abort();
            });
        } finally {
            if (gameAbort === controller) gameAbort = null;
        }
    }

    async function ongoing() {
        const response = await request('/api/lichess/board?action=ongoing', { method: 'GET' });
        return response.json();
    }

    async function seek(payload) {
        seekAbort?.abort();
        const controller = new AbortController();
        seekAbort = controller;
        options.onSearching?.(true);
        try {
            const response = await request('/api/lichess/board?action=seek', {
                method: 'POST', body: JSON.stringify(payload), signal: controller.signal
            });
            await consumeNdjson(response, () => {}, controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) throw error;
        } finally {
            if (seekAbort === controller) { seekAbort = null; options.onSearching?.(false); }
        }
    }

    function cancelSeek() { seekAbort?.abort(); seekAbort = null; options.onSearching?.(false); }

    async function challenge(payload) {
        const response = await request('/api/lichess/board?action=challenge', { method: 'POST', body: JSON.stringify(payload) });
        return response.json();
    }

    async function move(gameId, uci) {
        await request('/api/lichess/board?action=move', { method: 'POST', body: JSON.stringify({ gameId, move: uci }) });
    }

    async function command(action, gameId, extra = {}) {
        await request(`/api/lichess/board?action=${encodeURIComponent(action)}`, {
            method: 'POST', body: JSON.stringify({ gameId, ...extra })
        });
    }

    async function history() {
        const response = await request('/api/lichess/board?action=history', { method: 'GET' });
        return response.json();
    }

    function stop() {
        eventAbort?.abort(); gameAbort?.abort(); seekAbort?.abort();
        eventAbort = gameAbort = seekAbort = null;
        account = activeGame = null;
    }
    function dispose() { disposed = true; stop(); eventChannel?.close(); }
    return { status, connect, completeConnection, disconnect, startEvents, openGame, ongoing, seek, cancelSeek, challenge, move, command, history, stop, dispose,
        get account() { return account; } };
}

export function projectGame(full, state, account) {
    const initialFen = full.initialFen && full.initialFen !== 'startpos' ? full.initialFen : START_FEN;
    const chess = new Chess(initialFen);
    const moves = [];
    for (const uci of String(state.moves || '').split(/\s+/u).filter(Boolean)) {
        const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
        if (!move) break;
        moves.push({ from: move.from, to: move.to, promotion: move.promotion || null, san: move.san, uci });
    }
    const username = String(account?.username || '').toLowerCase();
    const color = String(full.white?.id || '').toLowerCase() === username ? 'white'
        : String(full.black?.id || '').toLowerCase() === username ? 'black' : null;
    return {
        provider: 'lichess', id: full.id || full.gameId, initial_fen: initialFen, fen: chess.fen(), moves,
        status: state.status === 'started' || state.status === 'created' ? 'active' : state.status === 'aborted' ? 'aborted' : 'completed',
        termination: state.status, result: state.winner === 'white' ? '1-0' : state.winner === 'black' ? '0-1' : '1/2-1/2',
        turn: chess.turn() === 'w' ? 'white' : 'black', playerColor: color,
        white_display_name: full.white?.name || full.white?.id || 'White', black_display_name: full.black?.name || full.black?.id || 'Black',
        white_rating_before: full.white?.rating ?? null, black_rating_before: full.black?.rating ?? null,
        rated: full.rated === true, pool: full.speed || full.perf?.name?.toLowerCase() || 'lichess',
        white_time_ms: Number(state.wtime) || 0, black_time_ms: Number(state.btime) || 0,
        clock_increment_ms: Number(state.winc || state.binc) || 0,
        clock_updated_at: Date.now(), clock_started_at: state.status === 'started' ? new Date().toISOString() : null,
        draw_offer_by: state.wdraw ? 'white' : state.bdraw ? 'black' : null,
        source_url: `https://lichess.org/${full.id || full.gameId}`
    };
}

async function consumeNdjson(response, onValue, signal) {
    if (!response.body) throw providerError('LICHESS_STREAM_UNAVAILABLE');
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
    try {
        while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/u); buffer = lines.pop() || '';
            for (const line of lines) if (line.trim()) onValue(JSON.parse(line));
        }
    } finally { await reader.cancel().catch(() => {}); }
}

function delay(ms, signal) {
    return new Promise(resolve => {
        const timer = setTimeout(finish, ms);
        signal.addEventListener('abort', finish, { once: true });
        function finish() {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        }
    });
}
function providerError(code) { const error = new Error(code); error.code = code; return error; }
