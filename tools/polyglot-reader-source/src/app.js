import { Chess } from 'chess.js';
import { create as createBoard } from './board/caissa-board-adapter.js';
import { polyglotKeyFromFen } from './core/fen-zobrist.js';
import { BookWorkerClient } from './worker-client.js';
import './caissa-board.css';
import './styles.css';
import './utilities.css';
import './navigation-hotfix.css';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const $ = id => document.getElementById(id);
const ids = ['book-file','file-name','file-size','global-status','cancel-scan','progress-wrap','scan-progress','progress-label','fen-form','fen-input','fen-error','position-key','alternative-count','selection-note','empty-state','move-list','structure-status','ordering-status','record-count','sha-status','full-sha','run-validation','download-report','issue-count','issue-list','context-status','tab-explorer','tab-validator','panel-explorer','panel-validator','workspace-title','flip-board','first-move','previous-move','play-pause','play-icon','play-label','next-move','last-move','playback-speed','max-depth','history-label','turn-label','promotion-dialog'];
const els = Object.fromEntries(ids.map(id => [id.replaceAll('-', '_'), $(id)]));

let chess = new Chess();
let rootFen = START_FEN;
let route = [];
let cursor = 0;
let file = null;
let structure = null;
let lastPosition = null;
let lastQueryMetrics = null;
let selectedSquare = null;
let orientation = 'white';
let scanToken = 0;
let queryToken = 0;
let playbackToken = 0;
let playing = false;
let playbackTimer = null;
let playbackResolve = null;
const selectedChoices = new Map();
const worker = new BookWorkerClient();

const board = createBoard($('board-host'), {
  label: 'Polyglot book exploration board', position: START_FEN, orientation, animation: false,
  onMoveAttempt: ({ from, to }) => attemptMove(from, to),
  onSquareTap: square => handleSquareTap(square),
  onPromotionRequest: () => null,
});

const cycleKey = fen => polyglotKeyFromFen(fen).toString(16).padStart(16, '0');
const maxDepth = () => Math.min(512, Math.max(1, Number.parseInt(els.max_depth.value, 10) || 128));
const legalEntries = () => (lastPosition?.entries ?? []).filter(entry => entry.contextual.status === 'legal');

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

function textElement(tagName, className, text) {
  const element = document.createElement(tagName);
  element.className = className;
  element.textContent = text;
  return element;
}

function setStatus(text, kind = 'idle') {
  els.global_status.textContent = text;
  els.global_status.className = `status status--${kind}`;
}

function deterministicDefault(entries = legalEntries()) {
  return [...entries].sort((a, b) => b.weight - a.weight || a.rawMove - b.rawMove || (a.contextual.uci ?? '').localeCompare(b.contextual.uci ?? ''))[0] ?? null;
}

function chosenEntry() {
  const entries = legalEntries();
  const explicit = selectedChoices.get(lastPosition?.keyHex);
  return entries.find(entry => entry.contextual.uci === explicit) ?? deterministicDefault(entries);
}

function updatePlaybackButton() {
  els.play_pause.setAttribute('aria-pressed', String(playing));
  els.play_pause.setAttribute('aria-label', playing ? 'Pause variation' : 'Play variation');
  els.play_pause.title = playing ? 'Pause variation' : 'Play variation';
  els.play_icon.textContent = playing ? '⏸' : '▶';
  els.play_label.textContent = playing ? 'Pause' : 'Play';
}

function updateNavigation() {
  const ready = Boolean(file && structure?.ordering === 'sorted');
  const canAdvance = ready && (cursor < route.length || legalEntries().length > 0);
  els.first_move.disabled = cursor === 0;
  els.previous_move.disabled = cursor === 0;
  els.next_move.disabled = !canAdvance || playing;
  els.last_move.disabled = !canAdvance || playing;
  els.play_pause.disabled = playing ? false : !canAdvance;
  els.history_label.textContent = `Position ${cursor} / ${route.length}`;
  els.turn_label.textContent = chess.turn() === 'w' ? 'White to move' : 'Black to move';
  els.fen_input.value = chess.fen();
  updatePlaybackButton();
}

function stopPlayback(reason = null) {
  playbackToken += 1;
  playing = false;
  if (playbackTimer !== null) clearTimeout(playbackTimer);
  playbackTimer = null;
  playbackResolve?.(false);
  playbackResolve = null;
  updateNavigation();
  if (reason) setStatus(reason, reason.includes('limit') || reason.includes('cycle') ? 'warning' : 'pass');
}

function invalidatePositionWork() {
  queryToken += 1;
  selectedSquare = null;
  board.clearSelection();
  board.clearHighlights();
}

function clearMoves(message = 'This position has no entries in the book.') {
  lastPosition = null;
  els.move_list.replaceChildren();
  els.empty_state.hidden = false;
  els.empty_state.querySelector('h3').textContent = message;
  els.empty_state.querySelector('p').textContent = message === 'Validating the book…'
    ? 'Local validation runs before position queries are enabled.'
    : 'Choose another position, return to the previous move, or load a different FEN.';
  els.alternative_count.textContent = '0 alternatives';
  els.selection_note.textContent = 'There is no playable continuation from this position.';
  updateNavigation();
}

async function queryPosition() {
  if (!file || structure?.ordering !== 'sorted') return false;
  const token = ++queryToken;
  const requestedFen = chess.fen();
  setStatus('Querying position…', 'working');
  try {
    const response = await worker.query(requestedFen);
    if (token !== queryToken || chess.fen() !== requestedFen) return false;
    lastQueryMetrics = { elapsedMs: response.elapsedMs, metrics: response.metrics };
    lastPosition = response.result;
    els.position_key.textContent = `Key ${lastPosition.keyHex}`;
    els.alternative_count.textContent = `${lastPosition.entries.length} ${lastPosition.entries.length === 1 ? 'alternative' : 'alternatives'}`;
    renderMoves(lastPosition.entries);
    const illegal = lastPosition.illegalEntries;
    els.context_status.textContent = illegal
      ? `${illegal} record(s) are not legal in this FEN; they remain visible as evidence.`
      : `Key matched. ${lastPosition.entries.length} move(s) are contextually legal.`;
    els.context_status.dataset.state = illegal ? 'warning' : 'pass';
    setStatus(`Query ready · ${response.elapsedMs.toFixed(2)} ms`, illegal ? 'warning' : 'pass');
    updateNavigation();
    return true;
  } catch (error) {
    if (token !== queryToken) return false;
    clearMoves(error.code === 'UNSORTED_BOOK' ? 'Query blocked: the book is unsorted.' : 'The position could not be queried.');
    setStatus(error.message, 'fail');
    return false;
  }
}

function renderMoves(entries) {
  els.move_list.replaceChildren();
  els.empty_state.hidden = entries.length > 0;
  if (!entries.length) {
    els.empty_state.querySelector('h3').textContent = 'No book moves for this position';
    els.empty_state.querySelector('p').textContent = 'Choose another position, return to the previous move, or load a different FEN.';
  }
  const legal = entries.filter(entry => entry.contextual.status === 'legal');
  const fallback = deterministicDefault(legal);
  const explicitUci = selectedChoices.get(lastPosition?.keyHex);
  const active = legal.find(entry => entry.contextual.uci === explicitUci) ?? fallback;
  if (active) {
    const mode = explicitUci && active.contextual.uci === explicitUci ? 'User-selected variation' : 'Automatic highest-weight alternative';
    els.selection_note.textContent = `${mode}: ${active.contextual.san} · weight ${active.weight}. Weight is not evaluation or win probability.`;
  } else {
    els.selection_note.textContent = 'There are no playable legal moves for this FEN.';
  }

  for (const entry of entries) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const uci = entry.contextual.uci ?? '';
    const isActive = active?.contextual.uci === uci;
    const isExplicit = explicitUci === uci;
    button.type = 'button';
    button.disabled = entry.contextual.status !== 'legal';
    button.dataset.uci = uci;
    button.setAttribute('aria-pressed', String(isActive));
    const badge = isActive ? (isExplicit ? 'Selected for this variation' : 'Default: highest weight') : 'Select alternative';
    const san = entry.contextual.san ?? 'Illegal';
    const visibleUci = uci || entry.move.rawUci;
    const raw = `0x${entry.rawMove.toString(16).padStart(4, '0')} · ${entry.move.rawUci}`;
    const weight = textElement('span', 'move-weight', '');
    weight.append(
      textElement('strong', '', String(entry.weight)),
      textElement('small', '', entry.bookShare == null ? '—' : `${(entry.bookShare * 100).toFixed(1)}% of weight`),
    );
    button.append(
      textElement('span', 'move-san', san),
      textElement('span', 'move-uci', visibleUci),
      weight,
      textElement('span', 'move-raw', raw),
      textElement('span', 'move-choice', badge),
    );
    button.addEventListener('click', () => {
      selectedChoices.set(lastPosition.keyHex, uci);
      renderMoves(lastPosition.entries);
      updateNavigation();
    });
    item.append(button);
    els.move_list.append(item);
  }
}

async function choosePromotion() {
  els.promotion_dialog.showModal();
  return new Promise(resolve => els.promotion_dialog.addEventListener('close', () => resolve(els.promotion_dialog.returnValue), { once: true }));
}

async function attemptMove(from, to) {
  stopPlayback();
  const candidates = chess.moves({ verbose: true }).filter(move => move.from === from && move.to === to);
  if (!candidates.length) {
    board.highlightSquares([{ square: from, type: 'error' }, { square: to, type: 'error' }]);
    return false;
  }
  let promotion;
  if (candidates.some(move => move.promotion)) {
    promotion = await choosePromotion();
    if (!/^[qrbn]$/.test(promotion)) return false;
  }
  return commitNewMove(`${from}${to}${promotion ?? ''}`, 'manual');
}

function seenCycleKeys() {
  const seen = new Set([cycleKey(rootFen)]);
  for (let index = 0; index < cursor; index += 1) seen.add(cycleKey(route[index].afterFen));
  return seen;
}

async function commitNewMove(uci, choiceMode, options = {}) {
  if (!uci) return false;
  const beforeFen = chess.fen();
  let next;
  let move;
  try {
    next = new Chess(beforeFen);
    move = next.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch { return false; }
  if (!move) return false;
  if (options.guard && seenCycleKeys().has(cycleKey(next.fen()))) {
    stopPlayback('Playback stopped: position cycle detected.');
    return false;
  }
  if (options.guard && cursor >= maxDepth()) {
    stopPlayback(`Playback stopped: ${maxDepth()}-move depth limit reached.`);
    return false;
  }

  invalidatePositionWork();
  route.splice(cursor);
  route.push({ beforeFen, afterFen: next.fen(), uci, san: move.san, choiceMode, keyHex: lastPosition?.keyHex ?? cycleKey(beforeFen) });
  cursor += 1;
  chess = next;
  board.setPosition(chess.fen(), { animate: false });
  board.highlightSquares([{ square: move.from, type: 'last' }, { square: move.to, type: 'last' }]);
  updateNavigation();
  await queryPosition();
  return true;
}

async function advanceOne({ automatic = false } = {}) {
  if (!file || structure?.ordering !== 'sorted') return false;
  if (cursor < route.length) {
    invalidatePositionWork();
    cursor += 1;
    chess = new Chess(route[cursor - 1].afterFen);
    board.setPosition(chess.fen(), { animate: false });
    updateNavigation();
    await queryPosition();
    return true;
  }
  const entry = chosenEntry();
  if (!entry) {
    if (automatic) stopPlayback('Playback finished: no more legal book moves.');
    return false;
  }
  const explicit = selectedChoices.get(lastPosition.keyHex) === entry.contextual.uci;
  return commitNewMove(entry.contextual.uci, explicit ? 'selected' : 'highest-weight', { guard: true });
}

function waitForPlayback(ms, token) {
  return new Promise(resolve => {
    playbackResolve = resolve;
    playbackTimer = setTimeout(() => {
      playbackTimer = null;
      playbackResolve = null;
      resolve(token === playbackToken);
    }, ms);
  });
}

async function startPlayback() {
  if (playing) return stopPlayback('Playback paused.');
  playing = true;
  const token = ++playbackToken;
  updateNavigation();
  while (playing && token === playbackToken) {
    const advanced = await advanceOne({ automatic: true });
    if (!advanced || !playing || token !== playbackToken) break;
    const current = Number.parseInt(els.playback_speed.value, 10) || 800;
    if (!await waitForPlayback(current, token)) break;
  }
  if (token === playbackToken && playing) stopPlayback('Playback finished: no more legal book moves.');
}

async function goToEnd() {
  stopPlayback();
  const token = ++playbackToken;
  let advanced = 0;
  while (token === playbackToken && advanced < maxDepth()) {
    const moved = await advanceOne({ automatic: true });
    if (!moved) return;
    advanced += 1;
  }
  if (advanced >= maxDepth()) stopPlayback(`Playback stopped: ${maxDepth()}-move depth limit reached.`);
}

async function goBackOne() {
  stopPlayback();
  if (cursor === 0) return;
  invalidatePositionWork();
  cursor -= 1;
  chess = new Chess(cursor === 0 ? rootFen : route[cursor - 1].afterFen);
  board.setPosition(chess.fen(), { animate: false });
  updateNavigation();
  await queryPosition();
}

async function goToStart() {
  stopPlayback();
  if (cursor === 0) return;
  invalidatePositionWork();
  cursor = 0;
  chess = new Chess(rootFen);
  board.setPosition(chess.fen(), { animate: false });
  updateNavigation();
  await queryPosition();
}

function handleSquareTap(square) {
  if (!selectedSquare) {
    if (!chess.get(square) || chess.get(square).color !== chess.turn()) return;
    stopPlayback();
    selectedSquare = square;
    board.selectSquare(square);
    board.highlightSquares(chess.moves({ square, verbose: true }).map(move => ({ square: move.to, type: 'legal' })));
  } else {
    const from = selectedSquare;
    selectedSquare = null;
    board.clearSelection();
    board.clearHighlights();
    attemptMove(from, square);
  }
}

async function runValidation() {
  if (!file) return;
  const token = ++scanToken;
  els.cancel_scan.hidden = false;
  els.progress_wrap.hidden = false;
  els.run_validation.disabled = true;
  setStatus('Validating structure…', 'working');
  try {
    const response = await worker.validate({ sha256: els.full_sha.checked, chunkBytes: 8 * 1024 * 1024 });
    if (token !== scanToken) return;
    structure = response.structure;
    renderStructure(structure, response.elapsedMs);
    if (structure.ordering === 'sorted') await queryPosition();
    else clearMoves('Query blocked: the book is unsorted.');
  } catch (error) {
    if (token !== scanToken) return;
    if (error.code !== 'ABORTED') setStatus(error.message, 'fail');
    else setStatus('Validation cancelled', 'warning');
  } finally {
    if (token === scanToken) {
      els.cancel_scan.hidden = true;
      els.run_validation.disabled = false;
      els.progress_wrap.hidden = true;
    }
  }
}

function renderStructure(value, elapsedMs) {
  els.structure_status.textContent = value.status.toUpperCase();
  els.structure_status.dataset.state = value.status;
  els.ordering_status.textContent = value.ordering === 'sorted' ? 'Sorted · verified' : 'Unsorted · verified';
  els.ordering_status.dataset.state = value.ordering === 'sorted' ? 'pass' : 'fail';
  els.record_count.textContent = value.recordCount.toLocaleString('en-US');
  els.sha_status.textContent = value.sha256 ? `${value.sha256.slice(0, 12)}…` : 'Not calculated';
  els.issue_count.textContent = Object.values(value.issueCounts).reduce((a, b) => a + b, 0);
  els.issue_list.replaceChildren();
  const entries = Object.entries(value.issueCounts);
  if (!entries.length) els.issue_list.append(Object.assign(document.createElement('li'), { textContent: 'No structural findings.' }));
  for (const [code, count] of entries) {
    const li = document.createElement('li');
    li.append(textElement('strong', '', code), textElement('span', '', String(count)));
    els.issue_list.append(li);
  }
  els.download_report.disabled = false;
  setStatus(`Validation ${value.status.toUpperCase()} · ${elapsedMs.toFixed(0)} ms`, value.status === 'fail' ? 'fail' : value.status);
  updateNavigation();
}

worker.onProgress = ({ bytesRead, fileBytes }) => {
  const percent = fileBytes ? Math.round(bytesRead / fileBytes * 100) : 0;
  els.scan_progress.value = percent;
  els.progress_label.textContent = `${percent}%`;
};

els.book_file.addEventListener('change', async () => {
  const next = els.book_file.files[0];
  if (!next) return;
  stopPlayback();
  scanToken += 1;
  queryToken += 1;
  worker.cancel();
  file = next;
  structure = null;
  route = [];
  cursor = 0;
  selectedChoices.clear();
  chess = new Chess();
  rootFen = START_FEN;
  els.file_name.textContent = file.name;
  els.file_size.textContent = `${formatBytes(file.size)} · ${Math.floor(file.size / 16).toLocaleString('en-US')} potential records`;
  els.ordering_status.textContent = 'Not verified';
  els.structure_status.textContent = 'Not verified';
  els.run_validation.disabled = false;
  board.setPosition(START_FEN, { animate: false });
  clearMoves('Validating the book…');
  updateNavigation();
  await worker.open(file);
  await runValidation();
});

els.cancel_scan.addEventListener('click', () => worker.cancel());
els.run_validation.addEventListener('click', runValidation);
els.fen_form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const next = new Chess(els.fen_input.value.trim());
    stopPlayback();
    invalidatePositionWork();
    chess = next;
    rootFen = chess.fen();
    route = [];
    cursor = 0;
    selectedChoices.clear();
    els.fen_error.textContent = '';
    board.setPosition(chess.fen(), { animate: false });
    updateNavigation();
    await queryPosition();
  } catch (error) {
    els.fen_error.textContent = `Invalid FEN: ${error.message}`;
  }
});
els.flip_board.addEventListener('click', () => {
  orientation = orientation === 'white' ? 'black' : 'white';
  board.setOrientation(orientation);
});
els.previous_move.addEventListener('click', goBackOne);
els.first_move.addEventListener('click', goToStart);
els.next_move.addEventListener('click', () => advanceOne());
els.last_move.addEventListener('click', goToEnd);
els.play_pause.addEventListener('click', startPlayback);

function showTab(name) {
  const explorer = name === 'explorer';
  els.tab_explorer.setAttribute('aria-selected', explorer);
  els.tab_validator.setAttribute('aria-selected', !explorer);
  els.panel_explorer.hidden = !explorer;
  els.panel_validator.hidden = explorer;
  els.workspace_title.textContent = explorer ? 'Explorer' : 'Validator';
}
els.tab_explorer.addEventListener('click', () => showTab('explorer'));
els.tab_validator.addEventListener('click', () => showTab('validator'));
els.download_report.addEventListener('click', async () => {
  const report = await worker.request('report', { positions: lastPosition ? [lastPosition] : [] });
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${file.name}.validation.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
});

updateNavigation();
window.addEventListener('beforeunload', () => { stopPlayback(); board.destroy(); worker.destroy(); });
window.__caissaStage2 = {
  getState: () => ({
    file: file?.name ?? null,
    structure,
    fen: chess.fen(),
    rootFen,
    route: structuredClone(route),
    cursor,
    history: cursor,
    playing,
    orientation,
    selectedChoices: Object.fromEntries(selectedChoices),
    position: lastPosition,
    lastQueryMetrics,
    worker: true,
  }),
  queryPosition,
  runValidation,
  advanceOne,
  goToEnd,
  goToStart,
  goBackOne,
  stopPlayback,
  boardMetrics: () => board.getMetrics(),
};
