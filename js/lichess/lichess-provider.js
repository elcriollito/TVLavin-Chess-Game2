import { Chess } from '../../assets/vendor/chess.js/chess-1.4.0.esm.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function createLichessProvider(options = {}) {
    const tokenProvider = options.tokenProvider;
    const fetchImpl = options.fetchImpl || fetch;
    let eventAbort = null, gameAbort = null, seekAbort = null, account = null, activeGame = null, disposed = false;
    let eventLeader = false, eventsReady = false, sessionVersion = 0;
    let sessionRequests = new AbortController();
    const challenges = new Map();
    const eventChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('caissa-lichess-events-s001') : null;
    eventChannel?.addEventListener('message', ({ data }) => {
        if (!account?.id || data?.accountId !== account.id) return;
        if (data.type === 'disconnected') options.onDisconnected?.();
        if (data.type === 'event') consumeEvent(data.event, false);
        if (data.type === 'event-state' && !eventLeader) {
            challenges.clear();
            for (const challenge of data.challenges) challenges.set(challenge.id, challenge);
            setEventsReady(data.ready);
            options.onChallenges?.([...challenges.values()]);
        }
        if (data.type === 'event-state-request' && eventLeader) broadcastEventState();
        if (data.type === 'game' && activeGame && data.game?.id === activeGame.id && !activeGame.ownsStream) {
            options.onGame?.(data.game, { initial: data.initial === true });
            if (data.game.status !== 'active') gameAbort?.abort();
        }
        if (data.type === 'game-offline' && activeGame?.id === data.gameId && !activeGame.ownsStream) {
            options.onGameConnection?.(false);
        }
        if (data.type === 'game-request' && activeGame?.id === data.gameId && activeGame?.ready) {
            broadcast({ type: 'game', game: activeGame.latest });
        }
        if (data.type === 'game-refresh' && activeGame?.id === data.gameId && activeGame.ownsStream) reopenGame(data.gameId);
    });

    function broadcast(message) {
        if (account?.id) eventChannel?.postMessage({ ...message, accountId: account.id });
    }

    function setEventsReady(ready) {
        eventsReady = ready;
        options.onEventsReady?.(ready);
    }

    function broadcastEventState() {
        broadcast({ type: 'event-state', ready: eventsReady, challenges: [...challenges.values()] });
    }

    async function request(path, init = {}) {
        const { accessToken, ...requestInit } = init;
        // Streams have their own controller. All short requests share the
        // current session lifetime, including OAuth redirects and Disconnect.
        const session = sessionRequests.signal;
        const signal = init.signal || session;
        const token = accessToken || await tokenProvider();
        session.throwIfAborted();
        signal.throwIfAborted();
        if (!token) throw providerError('AUTH_REQUIRED');
        const response = await fetchImpl(path, { ...requestInit, signal, headers: { 'Content-Type': 'application/json', ...(requestInit.headers || {}), Authorization: `Bearer ${token}` } });
        session.throwIfAborted();
        signal.throwIfAborted();
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            session.throwIfAborted();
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
        const version = sessionVersion;
        const response = await request('/api/lichess/connect?action=status', { method: 'GET' });
        const value = await response.json();
        if (version === sessionVersion) account = value.connected ? value.account : null;
        return value;
    }

    async function connect() {
        const session = sessionRequests.signal;
        const response = await request('/api/lichess/connect?action=start', { method: 'POST' });
        const value = await response.json();
        session.throwIfAborted();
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
        const version = sessionVersion;
        await request('/api/lichess/connect?action=disconnect', { method: 'DELETE' });
        if (version === sessionVersion) {
            broadcast({ type: 'disconnected' });
            stop();
        }
    }

    async function unlink(accessToken, idempotencyKey, version) {
        const session = sessionRequests.signal;
        const response = await request('/api/lichess/connect?action=unlink', {
            method: 'POST', accessToken,
            headers: { 'Idempotency-Key': idempotencyKey },
            body: JSON.stringify({ confirmation: 'UNLINK', version, remoteMatchmakingAcknowledged: true })
        });
        const result = await response.json();
        session.throwIfAborted();
        if (result.status === 'AUTHORIZATION_REQUIRED') {
            const target = new URL(result.authorizationUrl);
            if (target.origin !== 'https://lichess.org' || target.pathname !== '/oauth' || target.username || target.password || target.hash) {
                throw new Error('LICHESS_UNLINK_REDIRECT_INVALID');
            }
            window.location.assign(target.href);
        } else if (['UNLINKED', 'ALREADY_UNLINKED'].includes(result.status)) {
            broadcast({ type: 'disconnected' });
            stop();
        }
        return result;
    }

    async function startEvents() {
        if (eventAbort) return;
        const controller = new AbortController();
        eventAbort = controller;
        broadcast({ type: 'event-state-request' });
        const run = async () => {
            eventLeader = true;
            try {
                await runStream('/api/lichess/board?action=events', controller, event => consumeEvent(event, true), {
                    onOpen() {
                        challenges.clear();
                        options.onChallenges?.([]);
                        setEventsReady(true);
                        broadcastEventState();
                    },
                    onClose() {
                        if (eventAbort !== controller) return;
                        setEventsReady(false);
                        broadcastEventState();
                    }
                });
            } finally {
                if (eventAbort === controller) eventLeader = false;
            }
        };
        try {
            if (globalThis.navigator?.locks?.request && account?.id) {
                await navigator.locks.request(`caissa-lichess-event-stream:${account.id}`, { signal: controller.signal }, run);
            } else await run();
        } catch (error) {
            if (!controller.signal.aborted) options.onError?.(error);
        } finally {
            if (eventAbort === controller) eventAbort = null;
        }
    }

    async function runStream(path, controller, onEvent, { onOpen, onClose } = {}) {
        let retryMs = 1_500;
        while (!disposed && !controller.signal.aborted) {
            let waitMs = retryMs;
            try {
                const response = await request(path, { method: 'GET', signal: controller.signal });
                if (controller.signal.aborted) break;
                onOpen?.();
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
            } finally { onClose?.(); }
            if (!controller.signal.aborted && !disposed) await delay(Math.min(waitMs, 2_147_483_647), controller.signal);
            retryMs = Math.min(retryMs * 2, 30_000);
        }
    }

    function consumeEvent(event, fromLeader) {
        if (!event?.type) return;
        if (['gameStart', 'gameFinish'].includes(event.type) && event.game?.id) {
            const game = { id: event.game.id, speed: event.game.speed };
            if (fromLeader) broadcast({ type: 'event', event: { type: event.type, game } });
            if (challenges.delete(game.id)) publishChallenges(fromLeader);
            options.onEvent?.({ type: event.type, game });
            return;
        }
        const challenge = event.challenge;
        if (!fromLeader || !challenge?.id) return;
        if (event.type === 'challenge') {
            const incoming = challenge.challenger?.id !== account?.id;
            challenges.set(challenge.id, {
                id: challenge.id, incoming, opponent: (incoming ? challenge.challenger : challenge.destUser)?.name,
                speed: challenge.speed, rated: challenge.rated === true,
                playable: challenge.variant?.key === 'standard' && event.compat?.board === true
            });
        } else if (['challengeCanceled', 'challengeDeclined'].includes(event.type)) {
            challenges.delete(challenge.id);
        } else return;
        publishChallenges(true);
    }

    function publishChallenges(fromLeader) {
        options.onChallenges?.([...challenges.values()]);
        if (fromLeader) broadcastEventState();
    }

    async function openGame(gameId) {
        if (activeGame?.id === gameId && gameAbort) return;
        gameAbort?.abort();
        const controller = new AbortController();
        gameAbort = controller;
        const game = { id: gameId, full: null, state: null, ownsStream: false, latest: null, ready: false };
        activeGame = game;
        broadcast({ type: 'game-request', gameId });
        try {
            const path = `/api/lichess/board?action=game-stream&gameId=${encodeURIComponent(gameId)}`;
            const run = async () => {
                game.ownsStream = true;
                await runStream(path, controller, event => {
                    if (controller.signal.aborted) return;
                    const initial = event.type === 'gameFull';
                    if (initial) { game.full = event; game.state = event.state; }
                    else if (event.type === 'gameState') game.state = event;
                    else return;
                    if (!game.full || !game.state) return;
                    game.latest = projectGame(game.full, game.state, account);
                    game.ready = true;
                    broadcast({ type: 'game', game: game.latest, initial });
                    options.onGame?.(game.latest, { initial });
                    if (game.latest.status !== 'active') controller.abort();
                }, {
                    onClose() {
                        if (activeGame !== game || controller.signal.aborted) return;
                        game.ready = false;
                        options.onGameConnection?.(false);
                        broadcast({ type: 'game-offline', gameId });
                    }
                });
            };
            if (globalThis.navigator?.locks?.request && account?.id) {
                await navigator.locks.request(`caissa-lichess-game-stream:${account.id}:${gameId}`, { signal: controller.signal }, run);
            } else await run();
        } catch (error) {
            if (!controller.signal.aborted) options.onError?.(error);
        } finally {
            game.ownsStream = false;
            if (gameAbort === controller) gameAbort = null;
        }
    }

    function reopenGame(gameId) {
        if (activeGame?.id !== gameId) return;
        // A follower requests a fresh snapshot without taking a second upstream connection.
        if (activeGame.ownsStream) {
            options.onGameConnection?.(false);
            gameAbort?.abort();
            gameAbort = null;
            broadcast({ type: 'game-offline', gameId });
            void openGame(gameId);
        } else if (!gameAbort) void openGame(gameId);
        else broadcast({ type: 'game-refresh', gameId });
    }

    async function ongoing() {
        const response = await request('/api/lichess/board?action=ongoing', { method: 'GET' });
        return response.json();
    }

    async function seek(payload) {
        if (payload.days !== undefined) {
            const response = await request('/api/lichess/board?action=seek', {
                method: 'POST', body: JSON.stringify(payload)
            });
            return response.json();
        }
        seekAbort?.abort();
        const controller = new AbortController();
        seekAbort = controller;
        options.onSearching?.(true);
        const stream = async () => {
            const response = await request('/api/lichess/board?action=seek', {
                method: 'POST', body: JSON.stringify(payload), signal: controller.signal
            });
            await consumeNdjson(response, () => {}, controller.signal);
        };
        try {
            if (globalThis.navigator?.locks?.request && account?.id) {
                await navigator.locks.request(`caissa-lichess-seek:${account.id}`, { ifAvailable: true }, lock => {
                    if (!lock) throw providerError('LICHESS_SEEK_IN_OTHER_TAB');
                    if (!controller.signal.aborted) return stream();
                });
            } else await stream();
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

    async function respondToChallenge(challengeId, operation) {
        return challenge({ challengeId, operation });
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
        sessionVersion++;
        sessionRequests.abort();
        if (!disposed) sessionRequests = new AbortController();
        if (eventLeader) {
            setEventsReady(false);
            broadcastEventState();
        }
        eventAbort?.abort(); gameAbort?.abort(); seekAbort?.abort();
        eventAbort = gameAbort = seekAbort = null;
        account = activeGame = null;
        challenges.clear();
        eventLeader = eventsReady = false;
    }
    function dispose() { disposed = true; stop(); eventChannel?.close(); }
    return { status, connect, completeConnection, disconnect, unlink, startEvents, openGame, reopenGame, ongoing, seek, cancelSeek, challenge, respondToChallenge, move, command, history, stop, dispose,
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
    const username = String(account?.id || account?.username || '').toLowerCase();
    const color = String(full.white?.id || '').toLowerCase() === username ? 'white'
        : String(full.black?.id || '').toLowerCase() === username ? 'black' : null;
    const clock = full.clock;
    const timeControl = Number.isInteger(full.daysPerTurn) ? { days: full.daysPerTurn }
        : Number.isInteger(clock?.initial) && Number.isInteger(clock?.increment)
            ? { limit: clock.initial / 1000, increment: clock.increment / 1000 } : null;
    return {
        provider: 'lichess', id: full.id || full.gameId, initial_fen: initialFen, fen: chess.fen(), moves,
        status: state.status === 'started' || state.status === 'created' ? 'active' : state.status === 'aborted' ? 'aborted' : 'completed',
        termination: state.status, result: state.winner === 'white' ? '1-0' : state.winner === 'black' ? '0-1' : '1/2-1/2',
        turn: chess.turn() === 'w' ? 'white' : 'black', playerColor: color,
        white_display_name: full.white?.name || full.white?.id || 'White', black_display_name: full.black?.name || full.black?.id || 'Black',
        white_rating_before: full.white?.rating ?? null, black_rating_before: full.black?.rating ?? null,
        rated: full.rated === true, pool: full.speed || full.perf?.name?.toLowerCase() || 'lichess',
        time_control: timeControl,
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
