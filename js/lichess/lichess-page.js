import { Chess } from '../../assets/vendor/chess.js/chess-1.4.0.esm.js';
import { CaissaBoardAdapter } from '../board/caissa-board-adapter.js';
import { formatClock, projectOnlineClock } from '../online/online-clock.js';
import { createRecentReauthenticationFlow } from '../identity/recent-reauthentication.js';
import { createLichessProvider } from './lichess-provider.js';
import { reconcileKnownLichessGames } from './lichess-fair-play.js';

const $ = id => document.getElementById(id);
const validId = id => typeof id === 'string' && /^[A-Za-z0-9]{8,16}$/u.test(id);
const startFen = new Chess().fen();
const tabs = ['new', 'games', 'history', 'moves'];
const pageUrl = new URL(location.href);
const fragment = new URLSearchParams(pageUrl.hash.slice(1));
let oauthReturn = fragment.get('lichessReturn') === '1' ? {
    state: fragment.get('state'), code: fragment.get('code'), error: fragment.get('error')
} : null;
const oauthResult = pageUrl.searchParams.get('connection');
if (oauthReturn || oauthResult) {
    pageUrl.hash = '';
    pageUrl.searchParams.delete('connection');
    history.replaceState(null, '', pageUrl);
}
const model = {
    userId: undefined, sessionId: null, account: null, association: null, generation: 0, tab: 'new', selected: null, game: null, review: null,
    games: [], challenges: [], history: [], eventsReady: false, streamReady: false,
    searching: false, busy: false, gameBusy: false, pending: null, storageReady: true, activityReconciled: false,
    revision: 0, ongoingRequest: null, matchCandidate: null, seekingMatch: false,
    resumeId: pageUrl.searchParams.get('game'), historyRequest: null, finished: new Set()
};
const gate = window.CaissaExternalFairPlayGate;
let board;
let provider;
let clockTimer;
let pendingTimer;
let renderedGameId = null;
let renderedMoves = '';
let unlinkFlow;
let unlinkAccessToken = null;
let unlinkCheck = null;
let unlinkIdempotencyKey = null;
let unlinkStep = null;
let unlinkEnabled = false;

function message(value = '') {
    $('lichess-message').textContent = value;
    $('lichess-recovery').hidden = true;
}

function syncGate(operation, value) {
    try {
        gate[operation](value, model.account?.id);
        return true;
    } catch {
        model.storageReady = false;
        message('Enable browser storage to play with Fair Play protections.');
        renderControls();
        return false;
    }
}

function showError(error) {
    const errors = {
        AUTH_REQUIRED: 'Sign in to CAISSA to continue.',
        LICHESS_AUTH_EXPIRED: 'Lichess authorization expired. Disconnect and connect again.',
        LICHESS_CONNECTION_CHANGED: 'Your connection changed. Reload to check the current Lichess account.',
        LICHESS_NOT_CONNECTED: 'Connect a Lichess account to continue.',
        LICHESS_RATE_LIMITED: 'Lichess is limiting requests. Wait a minute before retrying.',
        RATE_LIMITED: 'Too many requests. Wait a minute before retrying.',
        LICHESS_SEEK_IN_OTHER_TAB: 'A search is already open in another tab.',
        EXTERNAL_ACTIVE_GAME_FAIR_PLAY: 'Analysis is unavailable until your active Lichess games have ended.',
        LICHESS_ACTIVE_GAMES_PREVENT_UNLINK: 'Finish every active Lichess game, including correspondence games, before unlinking.',
        LICHESS_REVOCATION_FAILED: 'Lichess could not confirm authorization revocation. The association remains protected; try again later.',
        LICHESS_ACTIVE_GAMES_CHECK_FAILED: 'CAISSA could not verify your active games. The association remains protected; try again later.',
        LICHESS_UNLINK_IN_PROGRESS: 'An unlink attempt is already in progress. Wait a moment and retry.',
        REVERIFICATION_REQUIRED: 'Verify your identity again before unlinking.'
    };
    message(errors[error?.code] || 'Lichess could not complete this request. Try again in a moment.');
}

function gameLink(id) {
    const link = document.createElement('a');
    link.textContent = 'View on Lichess';
    link.href = `https://lichess.org/${id}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}

function button(label, handler) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click', handler);
    return node;
}

function row(title, detail, controls) {
    const node = document.createElement('article');
    node.className = 'lc-row';
    const name = document.createElement('strong');
    name.textContent = title;
    const description = document.createElement('p');
    description.className = 'lc-muted';
    description.textContent = detail;
    const actions = document.createElement('div');
    actions.className = 'lc-actions';
    actions.append(...controls);
    node.append(name, description, actions);
    return node;
}

function rows(id, contents, empty) {
    if (contents.length) {
        $(id).replaceChildren(...contents);
        return;
    }
    const paragraph = document.createElement('p');
    paragraph.className = 'lc-muted';
    paragraph.textContent = empty;
    $(id).replaceChildren(paragraph);
}

function setTab(tab, focus = false) {
    const changed = model.tab !== tab;
    const previousPanel = $(`${model.tab}-panel`);
    const focused = document.activeElement;
    const moveFocus = focus || (changed && (previousPanel.contains(focused) || focused === $(`${model.tab}-tab`)));
    model.tab = tab;
    for (const name of tabs) {
        const selected = name === tab;
        const control = $(`${name}-tab`);
        control.setAttribute('aria-selected', String(selected));
        control.tabIndex = selected ? 0 : -1;
        $(`${name}-panel`).hidden = !selected;
        if (selected && moveFocus) control.focus({ preventScroll: true });
    }
    if (changed) previousPanel.parentElement.scrollTop = 0;
    if (tab === 'games') void refreshOngoing();
    if (tab === 'history') void refreshHistory();
    renderGameStatus();
}

function renderAccount() {
    const connected = Boolean(model.account);
    const associated = Boolean(model.association);
    $('connection-state').textContent = connected ? 'Connected'
        : model.association?.expired ? 'Authorization expired · account link reserved'
        : model.association?.unlinkPending ? 'Unlink pending'
            : associated ? 'Disconnected · account link reserved' : 'Lichess disconnected';
    $('sign-in').hidden = Boolean(model.userId);
    $('connect').hidden = !model.userId || connected || model.association?.unlinkPending || model.association?.expired;
    $('profile').hidden = !associated;
    // The database still reserves a connected row until Disconnect confirms
    // revocation. Only then can a fresh OAuth request replace its version.
    $('disconnect').hidden = !connected && !model.association?.expired;
    $('unlink-account').hidden = !associated || !unlinkEnabled;
    $('match-form').hidden = !connected;
    if (associated) {
        $('profile').textContent = `@${model.association.username} ↗`;
        $('profile').href = `https://lichess.org/@/${encodeURIComponent(model.association.username)}`;
    } else {
        $('profile').textContent = '';
        $('profile').removeAttribute('href');
    }
    renderControls();
    renderGames();
    renderHistory();
}

function renderControls() {
    const unavailable = !model.account || model.busy || model.searching || !model.storageReady
        || (unlinkEnabled && !model.activityReconciled);
    const active = model.game?.status === 'active' && Boolean(model.game.playerColor);
    const busyGame = !model.streamReady || model.gameBusy || Boolean(model.pending) || !model.storageReady;
    $('connect').disabled = $('disconnect').disabled = $('unlink-account').disabled = model.busy;
    $('find').disabled = unavailable || $('time-control').value === '5+0'
        || (!$('time-control').value.endsWith('d') && !model.eventsReady);
    $('challenge').disabled = unavailable;
    $('cancel-search').hidden = !model.searching;
    $('game-actions').hidden = !active;
    $('resign').disabled = $('offer-draw').disabled = $('decline-draw').disabled = busyGame;
    board?.setInteractive(active);
    board?.setReadOnly(!active || busyGame || model.game.turn !== model.game.playerColor);
}

function renderGames() {
    const empty = model.account ? model.ongoingRequest ? 'Loading games…' : 'No active games.'
        : 'Connect your Lichess account to see your games.';
    for (const [id, correspondence] of [['live-games', false], ['correspondence-games', true]]) {
        const games = model.games.filter(game => (game.speed === 'correspondence') === correspondence);
        rows(id, games.map(game => {
            const active = model.selected === game.gameId;
            const resume = button(active ? 'On board' : 'Resume Game', () => selectGame(game.gameId));
            resume.disabled = active || !model.storageReady;
            return row(game.opponent?.username || 'Lichess opponent',
                [game.speed, game.isMyTurn ? 'Your turn' : 'Opponent’s turn'].filter(Boolean).join(' · '),
                [game.variant?.key === 'standard' ? resume : gameLink(game.gameId)]);
        }), empty);
    }
    rows('challenges', model.challenges.filter(challenge => validId(challenge.id)).map(challenge => {
        const controls = [gameLink(challenge.id)];
        if (challenge.incoming) {
            if (challenge.playable) controls.unshift(button('Accept', () => respond(challenge, 'accept')));
            controls.push(button('Decline', () => respond(challenge, 'decline')));
        } else controls.unshift(button('Cancel Challenge', () => respond(challenge, 'cancel')));
        return row(challenge.opponent || 'Lichess player',
            [challenge.incoming ? 'Incoming' : 'Outgoing', challenge.speed, challenge.rated ? 'Rated' : 'Casual'].filter(Boolean).join(' · '), controls);
    }), model.account ? model.eventsReady ? 'No challenges.' : 'Connecting to live challenge updates…'
        : 'Connect your Lichess account to see your challenges.');
}

function renderHistory() {
    const empty = model.account ? model.historyRequest ? 'Loading history…' : 'No completed games.'
        : 'Connect your Lichess account to see your history.';
    rows('history-list', model.history.map(game => {
        const actions = [gameLink(game.external_game_id)];
        if (game.pgn) {
            const analyze = button('Analyze Game', () => analyzeGame(game));
            analyze.disabled = Boolean(gate?.isBlocked());
            actions.unshift(button('View Moves', () => openHistoryGame(game)), button('Download PGN', () => downloadPgn(game)), analyze);
        }
        const timestamp = game.finished_at || game.started_at;
        const date = timestamp ? new Date(timestamp).toLocaleDateString() : null;
        return row(game.opponent_name || 'Lichess opponent',
            [game.result, date, historyTimeControl(game), game.rated ? 'Rated' : 'Casual'].filter(Boolean).join(' · '), actions);
    }), empty);
}

function historyTimeControl(game) {
    const reported = game.time_control;
    if (Number.isInteger(reported?.days)) return `${reported.days} d/move`;
    if (Number.isFinite(reported?.limit) && Number.isInteger(reported?.increment)) {
        return `${reported.limit / 60}+${reported.increment}`;
    }
    const tag = /^\[TimeControl "(\d+)\+(\d+)"\]$/mu.exec(game.pgn || '');
    return tag ? `${Number(tag[1]) / 60}+${tag[2]}` : game.speed;
}

function openHistoryGame(record) {
    try {
        const chess = new Chess();
        chess.loadPgn(record.pgn);
        const headers = chess.getHeaders();
        const history = chess.history({ verbose: true });
        model.review = { record, game: {
            id: record.external_game_id, status: 'completed', result: record.result,
            initial_fen: history[0]?.before || chess.fen(), fen: chess.fen(),
            playerColor: record.player_color, white_display_name: headers.White, black_display_name: headers.Black,
            moves: history.map(move => ({ from: move.from, to: move.to, san: move.san, uci: move.lan }))
        } };
    } catch {
        message('Moves are unavailable for this game. You can still view the game on Lichess.');
        return;
    }
    message();
    setTab('moves', true);
    renderBoard();
}

function boardGame() {
    return model.selected && (!model.game || model.game.status === 'active') ? model.game : model.review?.game || model.game;
}

function renderClock() {
    const game = boardGame();
    const clock = projectOnlineClock(game);
    const blackAtBottom = game?.playerColor === 'black';
    for (const [id, color] of [['top-clock', blackAtBottom ? 'white' : 'black'], ['bottom-clock', blackAtBottom ? 'black' : 'white']]) {
        const element = $(id);
        const turn = game?.status === 'active' && game.turn === color;
        const value = !game || game === model.review?.game ? '—' : game.pool === 'correspondence' ? (turn ? 'To move' : '—')
            : formatClock(color === 'white' ? clock.whiteMs : clock.blackMs);
        if (element.textContent !== value) element.textContent = value;
        element.classList.toggle('is-running', model.streamReady && (game?.pool === 'correspondence' ? turn : clock.running === color));
    }
}

function renderGameStatus() {
    const game = boardGame();
    const status = $('game-status');
    status.textContent = !game
        ? model.selected ? 'Connecting to the game…' : ''
        : game.status === 'active'
            ? !model.streamReady ? 'Reconnecting to the game…' : model.pending ? 'Waiting for Lichess to confirm your move…'
                : game.turn === game.playerColor ? 'Your turn' : 'Opponent’s turn'
            : game.status === 'aborted' ? 'Game aborted' : `Game ended · ${game.result}`;
    status.hidden = !status.textContent;
    const phase = game?.status || (model.selected ? 'loading' : 'idle');
    $('game-workspace').dataset.gamePhase = phase;
    $('workspace-title').textContent = model.tab === 'moves' ? 'Game moves' : {
        idle: 'Find a game', loading: 'Opening game…',
        active: game?.pool === 'correspondence' ? 'Correspondence game' : 'Live game',
        completed: 'Game completed', aborted: 'Game aborted'
    }[phase];
    if (model.tab === 'moves') renderMovesPanel(status.textContent);
    renderReviewActions();
    renderControls();
    renderClock();
}

function renderMovesPanel(status) {
    const game = model.review?.game || model.game;
    const details = model.review?.record || game;
    const active = game?.status === 'active';
    const speed = details?.speed || game?.pool;
    const pool = speed && speed !== 'lichess' ? speed[0].toUpperCase() + speed.slice(1) : '';
    const time = details && historyTimeControl(details);
    $('moves-summary').hidden = !game;
    $('moves-details').textContent = [[pool, time !== speed ? time : ''].filter(Boolean).join(' '),
        details && (details.rated ? 'Rated' : 'Casual'), 'Lichess'].filter(Boolean).join(' · ');
    $('moves-result').textContent = game?.status === 'completed' ? game.result : '';
    const liveReview = Boolean(model.review && model.game?.status === 'active');
    const notice = liveReview ? 'Reviewing a completed game. Your live game continues on the board.'
        : active || game?.status === 'aborted' || (!game && model.selected) ? status : '';
    $('moves-status').textContent = notice;
    $('moves-status').hidden = !notice;
    $('return-to-live').hidden = !liveReview;
    $('pgn-pending').hidden = !active;
    $('moves-fair-play').hidden = !active;
    $('moves-empty').textContent = game ? (active ? 'Moves will appear here during the game.' : 'No moves played.')
        : model.selected ? '' : 'No game selected.';
    $('moves-empty').hidden = Boolean(game?.moves.length || (!game && model.selected));
    renderMoves(game);
}

function renderReviewActions() {
    const game = model.review?.game || model.game;
    const completed = game?.status === 'completed' && validId(game.id);
    const blocked = completed && gate?.isBlocked();
    $('game-review-actions').hidden = !completed;
    $('analyze-current-game').disabled = Boolean(blocked);
    $('review-blocked').hidden = !blocked;
    if (completed) $('view-current-lichess').href = `https://lichess.org/${game.id}`;
    else $('view-current-lichess').removeAttribute('href');
}

function renderMoves(game) {
    const moves = game?.moves || [];
    const id = game?.id ?? null;
    const notation = moves.map(move => move.uci).join(' ');
    if (id === renderedGameId && notation === renderedMoves) return;

    const scroll = $('moves-scroll');
    const atEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 12;
    const followMoves = id !== renderedGameId || atEnd;
    renderedGameId = id;
    renderedMoves = notation;
    scroll.hidden = moves.length === 0;

    const initial = game?.initial_fen?.split(' ') || [];
    const offset = initial[1] === 'b' ? 1 : 0;
    const startNumber = Number(initial[5]) || 1;
    const rows = [];
    for (let ply = moves.length ? -offset : 0; ply < moves.length; ply += 2) {
        const row = document.createElement('tr');
        const number = document.createElement('th');
        number.scope = 'row';
        number.textContent = `${startNumber + rows.length}.`;
        row.append(number);
        row.insertCell().textContent = moves[ply]?.san || '—';
        row.insertCell().textContent = moves[ply + 1]?.san || '—';
        rows.push(row);
    }
    $('move-list').replaceChildren(...rows);
    if (followMoves) scroll.scrollTop = scroll.scrollHeight;
}

function renderBoard(animate = false) {
    const game = boardGame();
    const blackAtBottom = game?.playerColor === 'black';
    const ownDraw = game?.draw_offer_by && game.draw_offer_by === game.playerColor;
    const replyDraw = game?.draw_offer_by && !ownDraw;
    const player = color => [game?.[`${color}_display_name`], game?.[`${color}_rating_before`]].filter(Boolean).join(' · ');
    $('top-player').textContent = player(blackAtBottom ? 'white' : 'black') || 'Black';
    $('bottom-player').textContent = player(blackAtBottom ? 'black' : 'white') || 'White';
    $('offer-draw').textContent = replyDraw ? 'Accept Draw' : ownDraw ? 'Withdraw Draw Offer' : 'Offer Draw';
    $('decline-draw').hidden = !replyDraw;
    board.setOrientation(blackAtBottom ? 'black' : 'white');
    board.setPosition(game?.fen || startFen, { animate });
    const moves = game?.moves || [];
    const latest = moves.at(-1);
    board.highlightSquares(latest ? [{ square: latest.from, type: 'last' }, { square: latest.to, type: 'last' }] : []);
    renderGameStatus();
}

function selectGame(id) {
    if (!validId(id) || !model.storageReady || model.gameBusy
        || (unlinkEnabled && !model.activityReconciled)) return;
    if (model.selected !== id) {
        model.selected = id;
        model.game = null;
        model.review = null;
        model.streamReady = false;
        clearPending();
        if ($('promotion').open) $('promotion').close();
        const url = new URL(location.href);
        url.searchParams.set('game', id);
        history.replaceState(null, '', url);
        setTab('moves');
        renderBoard();
        renderGames();
    }
    void provider.openGame(id);
}

function receiveGame(game, { initial = false } = {}) {
    if (model.selected !== game.id) return;
    const previous = model.game;
    model.game = game;
    model.streamReady = true;
    if (model.pending && (initial || game.status !== 'active' || game.moves.length > model.pending.ply)) clearPending();
    if (game.status === 'active') syncGate('mark', game.id);
    else if (previous?.status !== game.status) finishGame(game.id);
    if (!previous || (previous.status === 'active' && game.status !== 'active')) {
        model.review = null;
        setTab('moves');
    }
    renderBoard(previous?.moves.length !== game.moves.length);
}

function finishGame(id) {
    model.finished.add(id);
    model.games = model.games.filter(game => game.gameId !== id);
    model.revision++;
    syncGate('clear', id);
    renderGames();
    if (model.tab === 'history') void refreshHistory();
    void refreshOngoing();
}

function onEvent({ type, game }) {
    if (!validId(game.id)) return;
    if (type === 'gameFinish') {
        finishGame(game.id);
        return;
    }
    if (model.finished.has(game.id)) return;
    model.revision++;
    syncGate('mark', game.id);
    if (model.seekingMatch && game.speed !== 'correspondence' && !model.games.some(item => item.gameId === game.id)) {
        model.seekingMatch = false;
        model.matchCandidate = game.id;
        provider.cancelSeek();
    }
    void refreshOngoing();
}

function refreshOngoing() {
    if (!model.account || model.ongoingRequest) return model.ongoingRequest;
    const generation = model.generation;
    const work = async () => {
        let revision;
        do {
            revision = model.revision;
            try {
                const result = await provider.ongoing();
                if (generation !== model.generation) return;
                if (revision !== model.revision) continue;
                if (!Array.isArray(result.nowPlaying)) throw new Error('INVALID_ONGOING');
                if (unlinkEnabled && result.nowPlaying.some(game => !validId(game?.gameId))) {
                    throw new Error('INVALID_ONGOING');
                }
                model.games = result.nowPlaying.filter(game => validId(game?.gameId) && !model.finished.has(game.gameId));
                // A full response page can leave additional active games upstream.
                if (result.nowPlaying.length < 50 && !unlinkEnabled) {
                    syncGate('replace', model.games.map(game => game.gameId));
                }
                else for (const game of model.games) syncGate('mark', game.gameId);
                model.activityReconciled = model.storageReady;
                const id = model.matchCandidate || model.resumeId;
                if (id && model.games.some(game => game.gameId === id && game.variant?.key === 'standard')) {
                    model.matchCandidate = model.resumeId = null;
                    selectGame(id);
                }
            } catch (error) {
                if (generation !== model.generation) return;
                showError(error);
            }
        } while (revision !== model.revision);
    };
    model.ongoingRequest = work().finally(() => {
        if (generation !== model.generation) return;
        model.ongoingRequest = null;
        renderGames();
        renderControls();
    });
    return model.ongoingRequest;
}

function refreshHistory() {
    if (!model.account || model.historyRequest) return model.historyRequest;
    const generation = model.generation;
    model.historyRequest = provider.history().then(result => {
        if (generation !== model.generation) return;
        model.history = result.games.filter(game => game.provider === 'lichess' && game.status === 'completed' && validId(game.external_game_id));
    }).catch(error => {
        if (generation === model.generation) showError(error);
    }).finally(() => {
        if (generation !== model.generation) return;
        model.historyRequest = null;
        renderHistory();
    });
    renderHistory();
    return model.historyRequest;
}

async function accountAction(operation) {
    if (model.busy) return;
    const generation = model.generation;
    const current = () => generation === model.generation;
    model.busy = true;
    message();
    renderControls();
    try { await operation(current); }
    catch (error) { if (current()) showError(error); }
    finally {
        if (current()) {
            model.busy = false;
            renderControls();
        }
    }
}

function enforceFairPlay() {
    if (unlinkEnabled && !model.activityReconciled) {
        message('Check your current Lichess games before starting play.');
        return false;
    }
    if (!$('fair-play').checked) {
        message('Confirm the Fair Play agreement in New Game to start playing.');
        return false;
    }
    return model.storageReady;
}

function matchOptions(direct) {
    const control = $('time-control').value;
    const rated = $('rated').checked;
    if (control.endsWith('d')) return { days: Number(control.slice(0, -1)), rated };
    const [time, increment] = control.split('+').map(Number);
    return { ...(direct ? { limit: time * 60 } : { time }), increment, rated };
}

function findOpponent(event) {
    event.preventDefault();
    if ($('find').disabled || !enforceFairPlay()) return;
    const request = matchOptions(false);
    void accountAction(async current => {
        model.seekingMatch = request.days === undefined;
        try {
            await provider.seek(request);
            if (!current()) return;
            if (request.days) message('Correspondence seek posted on Lichess. Your new game will appear in Games.');
            else if (model.seekingMatch) message('Search ended. Check Games or start a new search.');
        } finally {
            if (current()) model.seekingMatch = false;
        }
    });
}

function challengeOpponent() {
    const username = $('opponent').value.trim();
    if (!enforceFairPlay()) return;
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(username)) return showError({ code: 'LICHESS_USERNAME_INVALID' });
    void accountAction(async current => {
        await provider.challenge({ ...matchOptions(true), username });
        if (!current()) return;
        $('opponent').value = '';
        message(`Challenge sent to @${username}.`);
        setTab('games');
    });
}

function respond(challenge, operation) {
    if (operation === 'accept' && !enforceFairPlay()) return;
    void accountAction(async current => {
        await provider.respondToChallenge(challenge.id, operation);
        if (!current()) return;
        model.challenges = model.challenges.filter(item => item.id !== challenge.id);
        renderGames();
        if (operation === 'accept') {
            model.matchCandidate = challenge.id;
            void refreshOngoing();
        }
        message(operation === 'accept' ? 'Challenge accepted.' : 'Challenge updated.');
    });
}

function clearPending() {
    clearTimeout(pendingTimer);
    model.pending = null;
}

async function submitMove({ from, to }) {
    const game = model.game;
    if (!game || game.status !== 'active' || game.turn !== game.playerColor || !model.streamReady
        || !model.storageReady || model.pending || model.gameBusy) return;
    const legal = new Chess(game.fen).moves({ square: from, verbose: true }).filter(move => move.to === to);
    if (!legal.length) return message('That move is illegal.');
    let promotion = '';
    if (legal.some(move => move.promotion)) {
        const dialog = $('promotion');
        if (dialog.open) return;
        dialog.returnValue = '';
        dialog.showModal();
        promotion = await new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
        if (!legal.some(move => move.promotion === promotion) || model.game !== game || !model.streamReady) return;
    }
    if (!syncGate('mark', game.id)) return;
    const pending = { ply: game.moves.length };
    model.pending = pending;
    message();
    renderGameStatus();
    try {
        await provider.move(game.id, `${from}${to}${promotion}`);
        if (model.pending !== pending) return;
        pendingTimer = setTimeout(() => {
            message('Waiting for Lichess to confirm your move. Reconnecting to verify the position.');
            provider.reopenGame(game.id);
        }, 5000);
    } catch (error) {
        if (model.pending !== pending) return;
        if ([400, 401, 409, 429].includes(error.status)) {
            clearPending();
            renderGameStatus();
        } else provider.reopenGame(game.id);
        showError(error);
    }
}

async function gameCommand(action, extra) {
    const game = model.game;
    if (!game || game.status !== 'active' || !model.streamReady || model.gameBusy || model.pending) return;
    const generation = model.generation;
    model.gameBusy = true;
    renderControls();
    try { await provider.command(action, game.id, extra); }
    catch (error) { if (generation === model.generation) showError(error); }
    finally {
        if (generation === model.generation) {
            model.gameBusy = false;
            renderControls();
        }
    }
}

function downloadPgn(game) {
    const url = URL.createObjectURL(new Blob([game.pgn], { type: 'application/x-chess-pgn;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `lichess-${game.external_game_id}.pgn`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function reviewCurrentGame(action) {
    if (model.review) return action(model.review.record);
    const game = model.game;
    if (game?.status !== 'completed' || !validId(game.id)) return;
    const saved = model.history.find(record => record.external_game_id === game.id && record.pgn);
    if (saved) return action(saved);
    try {
        // The official history export can arrive after the terminal Board API snapshot.
        const chess = new Chess(game.initial_fen);
        for (const move of game.moves) chess.move(move);
        const player = name => name.replace(/["\\\r\n]/gu, ' ');
        chess.setHeader('White', player(game.white_display_name));
        chess.setHeader('Black', player(game.black_display_name));
        chess.setHeader('Site', `https://lichess.org/${game.id}`);
        chess.setHeader('Result', game.result);
        action({ external_game_id: game.id, pgn: chess.pgn(), result: game.result, player_color: game.playerColor });
    } catch {
        message('PGN is unavailable for this game right now.');
    }
}

function analyzeGame(game) {
    try {
        gate.assertAllowed();
        const transport = window.CaissaAnalyzeHandoff.createTransport();
        const handoff = transport.create({
            intent: 'analyze-game', source: 'lichess',
            payload: { recordId: game.external_game_id, pgn: game.pgn, result: game.result,
                playerColor: game.player_color, boardOrientation: game.player_color, recordStatus: 'completed', mode: 'human-online' },
            provenance: { sourceSection: 'lichess' }
        });
        if (!handoff.ok || !transport.store(handoff.value).ok) throw new Error('HANDOFF_UNAVAILABLE');
        location.assign(`/analyze?handoff=${encodeURIComponent(handoff.value.token)}`);
    } catch (error) {
        if (error.code) showError(error);
        else message('Analysis handoff is unavailable in this browser.');
    }
}

async function certifyUnlinkToken(token) {
    const flow = unlinkFlow;
    const generation = model.generation;
    unlinkCheck?.abort();
    unlinkCheck = new AbortController();
    const { signal } = unlinkCheck;
    const response = await fetch('/api/lichess/connect?action=verify-unlink', {
        signal,
        method: 'POST', credentials: 'same-origin',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}'
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(payload.code || 'REVERIFICATION_NOT_CONFIRMED');
        error.code = payload.code || 'REVERIFICATION_NOT_CONFIRMED';
        throw error;
    }
    signal.throwIfAborted();
    if (!flow || flow !== unlinkFlow || generation !== model.generation) throw new DOMException('Session changed', 'AbortError');
    unlinkAccessToken = token;
    return payload;
}

function openUnlinkDialog() {
    unlinkAccessToken = null;
    unlinkStep = null;
    unlinkIdempotencyKey = null;
    unlinkFlow = createRecentReauthenticationFlow({ certifyToken: certifyUnlinkToken });
    $('unlink-verification-field').hidden = true;
    $('unlink-verification-value').value = '';
    $('unlink-acknowledgement').checked = false;
    $('unlink-error').textContent = '';
    $('unlink-confirm').disabled = false;
    $('unlink-confirm').textContent = 'Verify identity & Unlink';
    $('unlink-cancel').disabled = false;
    $('unlink-dialog').showModal();
}

async function submitUnlink() {
    if ($('unlink-confirm').disabled) return;
    if (!$('unlink-acknowledgement').checked) {
        $('unlink-error').textContent = 'Acknowledge that unlinking does not cancel Lichess matchmaking.';
        $('unlink-acknowledgement').focus();
        return;
    }
    $('unlink-confirm').disabled = true;
    $('unlink-cancel').disabled = true;
    $('unlink-error').textContent = '';
    const flow = unlinkFlow;
    try {
        if (unlinkStep?.status === 'complete') return await completeUnlink();
        if (!unlinkStep) {
            const step = await flow.begin();
            if (flow !== unlinkFlow) return;
            if (step.status === 'complete') return showFinalUnlinkConfirmation(step);
            unlinkStep = step;
            const code = step.strategy === 'password' ? 'password' : 'code';
            $('unlink-verification-label').textContent = step.destination
                ? `Enter the ${code} for ${step.destination}` : `Enter your verification ${code}`;
            $('unlink-verification-value').type = step.strategy === 'password' ? 'password' : 'text';
            $('unlink-verification-value').autocomplete = step.strategy === 'password' ? 'current-password' : 'one-time-code';
            $('unlink-verification-field').hidden = false;
            $('unlink-verification-value').focus();
            return;
        }
        const step = await flow.complete($('unlink-verification-value').value);
        if (flow === unlinkFlow) showFinalUnlinkConfirmation(step);
    } catch (error) {
        if (flow !== unlinkFlow) return;
        const messages = {
            REVERIFICATION_REQUIRED: 'Recent identity verification is required.',
            REVERIFICATION_INPUT_INVALID: 'Enter the verification value and try again.',
            REVERIFICATION_FAILED: 'Identity verification failed. Try again.',
            LICHESS_ACTIVE_GAMES_PREVENT_UNLINK: 'Finish every active Lichess game, including correspondence games, before unlinking.',
            LICHESS_REVOCATION_FAILED: 'Lichess could not confirm revocation. Your association remains protected; try again later.',
            LICHESS_ACTIVE_GAMES_CHECK_FAILED: 'CAISSA could not verify active games. Your association remains protected; try again later.',
            LICHESS_UNLINK_IN_PROGRESS: 'An unlink attempt is already in progress. Wait a moment and retry.',
            LICHESS_UNLINK_STATE_CONFLICT: 'The connection changed. Reopen Unlink Account and try again.',
            LICHESS_BOARD_OPERATION_PENDING: 'Wait for the pending Lichess operation to finish before unlinking.',
            AUTH_REQUIRED: 'Your session expired. Sign in and try again.'
        };
        const feedback = messages[error?.code] || 'Unlink could not be completed. Try again.';
        if (unlinkStep?.status === 'complete') {
            cancelUnlinkDialog();
            await syncAuth(true);
            message(feedback);
            return;
        }
        $('unlink-error').textContent = feedback;
        if (error?.restartRequired) {
            unlinkStep = null;
            unlinkAccessToken = null;
            $('unlink-verification-field').hidden = true;
        }
    } finally {
        if ($('unlink-dialog').open) {
            $('unlink-confirm').disabled = false;
            $('unlink-cancel').disabled = false;
        }
    }
}

function showFinalUnlinkConfirmation(step) {
    unlinkStep = step;
    $('unlink-verification-value').value = '';
    $('unlink-verification-field').hidden = true;
    $('unlink-confirm').textContent = 'Confirm Unlink';
}

async function completeUnlink() {
    if (!unlinkAccessToken) throw Object.assign(new Error('Recent identity verification is required.'), { code: 'REVERIFICATION_REQUIRED' });
    unlinkIdempotencyKey ||= crypto.randomUUID();
    const generation = model.generation;
    const result = await provider.unlink(unlinkAccessToken, unlinkIdempotencyKey, model.association?.version);
    if (result.status === 'AUTHORIZATION_REQUIRED') return;
    if (generation !== model.generation) return;
    if (result.status === 'RETRY_AUTHORIZATION') {
        cancelUnlinkDialog();
        await syncAuth(true);
        message('The previous verification grant has ended. Open Unlink Account to authorize a new check.');
        return;
    }
    if (!['UNLINKED', 'ALREADY_UNLINKED'].includes(result?.status)) throw new Error('Unlink could not be completed.');
    unlinkIdempotencyKey = null;
    unlinkAccessToken = null;
    $('unlink-dialog').close();
    await syncAuth(true);
    message(result.status === 'ALREADY_UNLINKED' ? 'This Lichess account is already unlinked.' : 'Lichess account unlinked successfully.');
}

function cancelUnlinkDialog() {
    unlinkCheck?.abort();
    unlinkCheck = null;
    unlinkFlow?.cancel();
    unlinkFlow = null;
    unlinkIdempotencyKey = null;
    unlinkAccessToken = null;
    unlinkStep = null;
    $('unlink-verification-value').value = '';
    $('unlink-dialog').close();
}

async function syncAuth(force = false) {
    const auth = window.CAISSA_AUTH;
    const userId = auth?.isSignedIn ? auth.userId : null;
    const sessionId = auth?.clerk?.session?.id || null;
    const changed = userId !== model.userId || sessionId !== model.sessionId;
    if (!force && !changed) return;
    if (changed && model.userId !== undefined) {
        model.resumeId = null;
        message();
    }
    model.userId = userId;
    model.sessionId = sessionId;
    const generation = ++model.generation;
    provider.stop();
    if ($('unlink-dialog')?.open || unlinkFlow) cancelUnlinkDialog();
    clearPending();
    model.finished.clear();
    if ($('promotion').open) $('promotion').close();
    Object.assign(model, {
        account: null, association: null, selected: null, game: null, review: null, games: [], challenges: [], history: [], eventsReady: false,
        streamReady: false, seekingMatch: false, searching: false, busy: Boolean(userId),
        gameBusy: false, ongoingRequest: null, historyRequest: null, matchCandidate: null, activityReconciled: false
    });
    $('fair-play').checked = false;
    $('opponent').value = '';
    renderBoard();
    renderAccount();
    if (!userId) {
        if (oauthReturn) showOAuthResult('session_required');
        oauthReturn = null;
        return;
    }
    $('connection-state').textContent = 'Checking connection…';
    try {
        if (oauthReturn) {
            const payload = oauthReturn;
            oauthReturn = null;
            const result = await provider.completeConnection(payload).catch(error => {
                if (error.code === 'AUTH_REQUIRED' || error.status === 401) return 'session_required';
                throw error;
            });
            if (generation !== model.generation) return;
            showOAuthResult(result);
        }
        const status = await provider.status();
        if (generation !== model.generation) return;
        model.association = (status.connected || status.associated)
            ? { ...status.account, version: status.version, unlinkPending: status.unlinkPending === true,
                expired: status.expired === true } : null;
        model.account = status.connected ? status.account : null;
        if (status.expired) message('Lichess authorization expired. Disconnect, then reconnect the reserved Lichess account.');
        if (model.account) {
            void refreshOngoing();
            void provider.startEvents();
            if (model.tab === 'history') void refreshHistory();
        }
        if (unlinkEnabled) {
            void reconcileKnownLichessGames(gate, {
                isCurrent: () => generation === model.generation
            }).catch(() => {});
        }
    } catch (error) {
        if (generation === model.generation) showError(error);
    } finally {
        if (generation === model.generation) {
            model.busy = false;
            renderAccount();
            renderGameStatus();
        }
    }
}

function showOAuthResult(result) {
    message({
        connected: 'Your Lichess account is connected.',
        cancelled: 'Lichess authorization was cancelled.',
        invalid_state: 'This Lichess connection request expired. Start a new connection.',
        invalid_code: 'Lichess returned an invalid authorization code. Start a new connection.',
        session_required: 'Sign in to CAISSA with the same account, then start a new Lichess connection.',
        oauth_error: 'Lichess could not authorize the connection.',
        account_already_linked: 'This Lichess account is already linked to another CAISSA account. Sign in to your original CAISSA account and use Unlink Account before connecting it here.',
        different_account_reserved: 'Reconnect the Lichess account already reserved for this CAISSA profile.',
        connection_expired: 'This Lichess connection request expired. Start a new connection.',
        unlinked: 'Lichess account unlinked successfully.',
        unlink_active_game: 'Finish active games on Lichess before unlinking.',
        unlink_pending_challenge: 'Resolve pending incoming and outgoing challenges on Lichess before unlinking.',
        unlink_different_account: 'Authorize the same Lichess account as your current CAISSA association.',
        unlink_retry: 'Unlink is incomplete. Your Lichess association is still reserved. Wait two minutes and try again.',
        connect_failed: 'Lichess could not complete the connection. Try again.'
    }[result] || '');
    $('lichess-recovery').hidden = result !== 'account_already_linked';
}

async function boot() {
    let config;
    try {
        const response = await fetch('/api/lichess/connect?action=config', { cache: 'no-store' });
        if (response.ok) config = await response.json();
    } catch { /* The dedicated product is unavailable. */ }
    if (!config?.enabled) {
        $('lichess-unavailable').hidden = false;
        return;
    }
    unlinkEnabled = config.unlinkEnabled === true;
    board = new CaissaBoardAdapter($('lichess-board'), {
        position: startFen, orientation: 'white', interactive: false, readOnly: true, animation: true,
        coalesce: false, label: 'CAISSA Lichess game board', onMoveAttempt: intent => void submitMove(intent)
    });
    $('lichess-workspace').hidden = false;
    provider = createLichessProvider({
        async tokenProvider() {
            const auth = window.CAISSA_AUTH;
            const generation = model.generation;
            if (!model.userId || auth?.userId !== model.userId) return null;
            const token = await auth.getToken();
            return generation === model.generation && auth.userId === model.userId ? token : null;
        },
        onGame: receiveGame,
        onGameConnection(ready) { model.streamReady = ready; renderGameStatus(); },
        onEvent,
        onChallenges(challenges) { model.challenges = challenges; renderGames(); },
        onEventsReady(ready) { model.eventsReady = ready; renderControls(); renderGames(); },
        onSearching(searching) { model.searching = searching; renderControls(); },
        onDisconnected() { void syncAuth(true); },
        onError: showError
    });
    for (const tab of tabs) {
        $(`${tab}-tab`).addEventListener('click', () => setTab(tab));
        $(`${tab}-tab`).addEventListener('keydown', event => {
            const index = tabs.indexOf(tab);
            const next = { ArrowLeft: tabs.at(index - 1), ArrowRight: tabs[(index + 1) % tabs.length], Home: tabs[0], End: tabs.at(-1) }[event.key];
            if (!next) return;
            event.preventDefault();
            setTab(next, true);
        });
    }
    $('connect').addEventListener('click', () => void accountAction(provider.connect));
    $('disconnect').addEventListener('click', () => void accountAction(async current => {
        await provider.disconnect();
        if (!current()) return;
        await syncAuth(true);
        message('Lichess account disconnected.');
    }));
    $('unlink-account').addEventListener('click', openUnlinkDialog);
    $('unlink-confirm').addEventListener('click', () => void submitUnlink());
    $('unlink-cancel').addEventListener('click', cancelUnlinkDialog);
    $('unlink-dialog').addEventListener('cancel', event => {
        event.preventDefault();
        if (!$('unlink-cancel').disabled) cancelUnlinkDialog();
    });
    $('match-form').addEventListener('submit', findOpponent);
    $('time-control').addEventListener('change', renderControls);
    $('challenge').addEventListener('click', challengeOpponent);
    $('cancel-search').addEventListener('click', () => {
        model.seekingMatch = false;
        provider.cancelSeek();
        message('Search cancelled.');
    });
    $('offer-draw').addEventListener('click', () => void gameCommand('draw', { accept: model.game?.draw_offer_by !== model.game?.playerColor }));
    $('decline-draw').addEventListener('click', () => void gameCommand('draw', { accept: false }));
    $('resign').addEventListener('click', () => {
        if (window.confirm('Resign this Lichess game?')) void gameCommand('resign');
    });
    $('download-current-pgn').addEventListener('click', () => reviewCurrentGame(downloadPgn));
    $('analyze-current-game').addEventListener('click', () => reviewCurrentGame(analyzeGame));
    $('return-to-live').addEventListener('click', () => {
        model.review = null;
        $('moves-tab').focus({ preventScroll: true });
        renderBoard();
    });
    window.addEventListener('caissa:external-fair-play', () => {
        renderReviewActions();
        renderHistory();
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && model.account) {
            void refreshOngoing();
            void provider.startEvents();
        }
    });
    window.addEventListener('pagehide', () => {
        clearInterval(clockTimer);
        provider.stop();
    });
    window.addEventListener('pageshow', event => {
        if (!event.persisted) return;
        model.resumeId = model.selected;
        clockTimer = setInterval(renderClock, 100);
        void syncAuth(true);
    });
    clockTimer = setInterval(renderClock, 100);
    try {
        const testKey = 'caissa:lichess:storage-check';
        localStorage.setItem(testKey, '1');
        localStorage.removeItem(testKey);
    } catch { syncGate('replace', []); }
    if (oauthResult) showOAuthResult(oauthResult);
    await window.CAISSA_AUTH?.whenReady?.();
    window.addEventListener('caissa-auth-change', () => void syncAuth());
    await syncAuth();
}

void boot();
