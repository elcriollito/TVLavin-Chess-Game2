import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const setup = source.slice(source.indexOf('function setupInsightModal() {'), source.indexOf('// ===== PERFORMANCE MONITORING ====='));
const clearSetup = source.slice(source.indexOf('function setupClearInsightHandlers() {'), source.indexOf('// Start Fresh only clears'));
const gameSource = source.slice(source.indexOf('function getLichessProxyUrl()'), source.indexOf('// ===== COACH REPORT MODULE ====='));
function harness() {
    const nodes = new Map();
    const node = id => {
        if (!nodes.has(id)) nodes.set(id, { id, dataset: {}, value: '', style: {}, disabled: false, listeners: {},
            classList: { add() {}, remove() {} }, querySelectorAll: () => [],
            addEventListener(name, handler) { (this.listeners[name] ||= []).push(handler); },
            async fire(name, event = {}) { for (const handler of this.listeners[name] || []) await handler({target:this, preventDefault(){},stopPropagation(){},...event}); }
        });
        return nodes.get(id);
    };
    const tabs = ['online', 'local'].map(name => { const tab = node(name); tab.dataset.tab = name; return tab; });
    node('insightModal').querySelectorAll = () => [node('close')];
    let fetches = 0; const errors = [], dismissed = [];
    const context = vm.createContext({crypto: webcrypto, TextEncoder, insightEpoch: 0, insightProfile: null,
        document: {getElementById: node, querySelectorAll: () => tabs}, console: {log(){},warn(){},error(){}},
        showErrorNotification: message => errors.push(message), hideModal: id => dismissed.push(id),
        GameSourceService: {async fetchFromLichess() {fetches++;return [];}}});
    vm.runInContext(setup, context);
    return {nodes,node,tabs,context,errors,dismissed,fetches:()=>fetches};
}
test('standalone Insight initializes before deferred Play bootstrap', () => {
    assert.ok(source.indexOf('    setupInsightModal();') < source.indexOf("    ensurePlayInitialized('bootstrap');"));
    assert.ok(source.indexOf('    setupClearInsightHandlers();') < source.indexOf("    ensurePlayInitialized('bootstrap');"));
});
test('direct-route controls attach once and fetch responds without any Play initialization', async () => {
    const h = harness();
    for (let i=0;i<3;i++) h.context.setupInsightModal();
    h.node('importProvider').value = 'lichess'; h.node('importUsername').value = 'example';
    h.node('importGameCount').value = '10'; h.node('importTimeControl').value = 'all';
    await h.node('importFetchBtn').fire('click');
    assert.equal(h.fetches(), 1);
    assert.deepEqual(h.errors, ['No games found with the specified filters']);
    assert.equal(h.node('importFetchBtn').disabled, false);
    assert.equal(h.tabs[1].listeners.click.length, 1);
    await h.tabs[1].fire('click');
    assert.equal(h.node('importLocalPanel').style.display, 'block');
    assert.equal(h.node('importOnlinePanel').style.display, 'none');
    assert.equal(h.node('importCorsMessage').style.display, 'none');
    assert.equal(h.node('insightPgnFile').listeners.change.length, 1);
    assert.equal(h.node('insightAnalyzeBtn').listeners.click.length, 1);
});
test('Insight closes without entering Play using button, backdrop or Escape', async () => {
    const h = harness();h.context.setupInsightModal();h.context.setupInsightModal();
    await h.node('close').fire('click');await h.node('insightModal').fire('click');
    await h.node('insightModal').fire('keydown', {key:'Escape'});
    assert.deepEqual(h.dismissed, ['insightModal','insightModal','insightModal']);
});
test('Clear Insight controls initialize once without Play and cancellation does not delete data', async () => {
    const h = harness();
    h.node('clearInsightModal').querySelectorAll = () => [h.node('clearClose')];
    vm.runInContext(clearSetup, h.context);
    for (let i = 0; i < 3; i++) h.context.setupClearInsightHandlers();
    assert.equal(h.node('clearCancelBtn').listeners.click.length, 1);
    await h.node('clearCancelBtn').fire('click');
    await h.node('clearClose').fire('click');
    await h.node('clearInsightModal').fire('click');
    await h.node('clearInsightModal').fire('keydown', {key:'Escape'});
    assert.deepEqual(h.dismissed, [
        'clearInsightModal', 'clearInsightModal', 'clearInsightModal', 'clearInsightModal'
    ]);
});
test('local PGN validation happens before any Insight credit is consumed', () => {
    const analyzeHandler = setup.slice(
        setup.indexOf("analyzeBtn.addEventListener('click'"),
        setup.indexOf('// Refresh button handler')
    );
    assert.ok(analyzeHandler.indexOf('parseMultiGamePGN(pgnText)') < analyzeHandler.indexOf("await CAISSA_ACCESS.consumeInsightOperation(owner, submitted.id)"));
    assert.ok(analyzeHandler.indexOf('parsedData.stats.total === 0') < analyzeHandler.indexOf("await CAISSA_ACCESS.consumeInsightOperation(owner, submitted.id)"));
});
test('rapid local import charges once and a different signed-in owner can import independently', async () => {
    const h = harness();
    let deductions = 0;
    h.context.setupInsightModal();
    Object.assign(h.context, {
        CAISSA_ACCESS: { requireSignIn: () => true, canUse: () => true, consumeInsightOperation: async () => ++deductions },
        window: { CAISSA_AUTH: { userId: 'fixture_a' } },
        parseMultiGamePGN: () => ({ games: [{}], stats: { total: 1, identified: true } }),
        setTimeout() {}, saveInsightProfile() {}, displayInsightResults() {}, showNotification() {}
    });
    h.node('insightPgnInput').value = '1. e4 *';
    const button = h.node('insightAnalyzeBtn');
    await button.fire('click');
    await button.fire('click');
    assert.equal(deductions, 1);
    h.context.window.CAISSA_AUTH.userId = 'fixture_b';
    await button.fire('click');
    assert.equal(deductions, 2);
    assert.deepEqual(h.errors, []);
});
test('Insight copy does not attribute PGN-only summaries to Stockfish or AI', () => {
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    assert.match(html, /PGN-based performance summary/);
    assert.doesNotMatch(html, /Stockfish-powered position evaluation|<h3>AI Coach Report<\/h3>/);
    assert.match(setup, /game\.source = provider/);
    assert.match(setup, /game\.source = 'local'/);
});
test('Chess.com import selects the genuinely most recent completed games', async () => {
    const archiveGames = [
        { url: 'oldest', end_time: 100, pgn: '[Event "Oldest"]', time_class: 'blitz' },
        { url: 'newest', end_time: 300, pgn: '[Event "Newest"]', time_class: 'blitz' },
        { url: 'middle', end_time: 200, pgn: '[Event "Middle"]', time_class: 'blitz' }
    ];
    let request = 0;
    const context = vm.createContext({
        window: { location: { origin: 'https://caissa.test' } },
        console: { log() {}, error() {} },
        fetch: async () => request++ === 0
            ? { ok: true, async json() { return { archives: ['https://api.chess.com/archive'] }; } }
            : { ok: true, async json() { return { games: archiveGames }; } }
    });
    vm.runInContext(`${gameSource}; this.GameSourceService = GameSourceService;`, context);
    const games = await context.GameSourceService.fetchFromChessCom('player', 2, { timeControl: 'all' });
    assert.deepEqual(Array.from(games, game => game.id), ['newest', 'middle']);
});

test('Insight retries reuse the unresolved operation and never render across reset or identity changes', async () => {
    const h = harness();
    h.context.setupInsightModal();
    const received = [], saved = [], resolvers = [];
    Object.assign(h.context, {
        CAISSA_ACCESS: {
            requireSignIn: () => true,
            consumeInsightOperation(owner, id) {
                received.push({owner, id});
                return new Promise((resolve, reject) => resolvers.push({resolve,reject}));
            }
        },
        window: { CAISSA_AUTH: { userId: 'fixture_a' } },
        parseMultiGamePGN: () => ({ games: [{}], stats: { total: 1, identified: true } }),
        saveInsightProfile: () => saved.push('saved'), displayInsightResults() {}, showNotification() {}
    });
    const input = h.node('insightPgnInput');
    input.value = '1. d4 *';
    const run = () => h.node('insightAnalyzeBtn').fire('click');
    async function waitForRequest(count) {
        for (let i = 0; i < 1000 && received.length < count; i++) await nextTurn();
        assert.equal(received.length, count);
    }
    const first = run();
    await run();
    await waitForRequest(1);
    assert.equal(received.length, 1);
    resolvers[0].reject(new Error('lost response'));
    await first;
    assert.equal(saved.length, 0);
    const second = run();
    await waitForRequest(2);
    assert.equal(received[1].id, received[0].id);
    assert.match(received[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab]/);
    resolvers[1].resolve(true);
    await second;
    await run();
    assert.equal(received.length, 2);
    assert.equal(saved.length, 1);

    input.value = '1. e4 *';
    const third = run();
    await waitForRequest(3);
    assert.notEqual(received[2].id, received[0].id);
    await h.node('insightModal').fire('insight-workspace-reset');
    resolvers[2].resolve(true);
    await third;
    assert.equal(saved.length, 1);
    const fourth = run();
    await waitForRequest(4);
    h.context.window.CAISSA_AUTH.userId = 'fixture_b';
    resolvers[3].resolve(true);
    await fourth;
    assert.equal(saved.length, 1);
    assert.equal(h.errors.length, 1);
});

test('a later workspace wins, then the same PGN reopens under either player without extra charges', async () => {
    const h = harness(), requests = [], saved = [];
    let notify, confirm;
    const started = new Promise(resolve => { notify = resolve; });
    h.context.setupInsightModal();
    const input = h.node('insightPgnInput'), player = h.node('insightTargetPlayer');
    Object.assign(h.context, {
        window: { CAISSA_AUTH: { userId: 'fixture_a' } },
        CAISSA_ACCESS: { requireSignIn: () => true, consumeInsightOperation: async (_, id) => {
            requests.push(id);
            if (requests.length === 1) {
                notify();
                await new Promise(resolve => { confirm = resolve; });
            }
            return true;
        } },
        parseMultiGamePGN: () => ({ games: [{}], subject: { username: player.value }, stats: { total: 1, identified: true } }),
        saveInsightProfile(data) { saved.push(data.subject.username); h.context.insightEpoch++; },
        displayInsightResults() {}, showNotification() {}
    });
    const run = () => h.node('insightAnalyzeBtn').fire('click');
    input.value = '1. e4 *'; player.value = 'White';
    const local = run();
    await started;
    const savedReport = { report: 'newer' };
    h.context.insightProfile = savedReport;
    h.context.insightEpoch++;
    confirm();
    await local;
    assert.equal(h.context.insightProfile, savedReport);
    assert.deepEqual(saved, []);
    await run();
    assert.equal(requests[0], requests[1]);
    player.value = 'Black';
    await run();
    h.context.insightProfile = { source: 'lichess' };
    h.context.insightEpoch++;
    await run();
    await run();
    assert.deepEqual(saved, ['White', 'Black', 'Black']);
    assert.equal(requests.length, 2);
    input.value = '1. d4 *';
    await run();
    assert.notEqual(requests[2], requests[0]);
    input.value = '1. e4 *';
    await run();
    assert.equal(requests.length, 3);
    assert.equal(saved.length, 5);
    assert.deepEqual(h.errors, []);
});

test('a confirmed receipt notifies the badge and supersedes older wallet reads', async () => {
    const events = [], storage = new Map();
    const auth = { isSignedIn: true, userId: 'A', getToken: async () => 'unit' };
    let resolveRead, resolveReceipt, notify;
    const reading = new Promise(resolve => { notify = resolve; });
    const window = { CAISSA_AUTH: auth, addEventListener() {}, dispatchEvent: e => events.push(e) };
    const context = vm.createContext({
        window, console, CustomEvent,
        localStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
        async fetch(path, init) {
            if (path === '/api/wallet') {
                notify();
                return new Promise(resolve => { resolveRead = resolve; });
            }
            const { feature, operationId } = JSON.parse(init.body);
            assert.equal(path, '/api/credits/consume');
            assert.equal(feature, 'insight_v3');
            if (operationId === 'unverified') return { ok: false, status: 409 };
            if (operationId === 'unfunded') return { ok: false, status: 402, json: async () => ({ credits: 1 }) };
            return { ok: true, status: 200, json: async () => {
                if (operationId === 'late') await new Promise(resolve => { resolveReceipt = resolve; });
                return { success: true, credits: 0, operationId };
            } };
        }
    });
    vm.runInContext(fs.readFileSync(new URL('../js/caissa-access.js', import.meta.url), 'utf8'), context);
    const access = window.CAISSA_ACCESS;
    await assert.rejects(access.consumeInsightOperation('A', 'unverified'), /INSIGHT_RECEIPT_REQUIRED/);
    assert.equal(events.length, 0);
    const stale = access.refreshWallet();
    await reading;
    assert.equal(await access.consumeInsightOperation('A', 'first'), true);
    resolveRead({ ok: true, json: async () => ({ credits: 2 }) });
    await stale;
    assert.equal(access.getCredits(), 0);
    assert.deepEqual(events.map(e => [e.type,e.detail.credits]), [['caissa-credits-changed',0]]);
    const late = access.consumeInsightOperation('A', 'late');
    await nextTurn();
    auth.userId = 'B';
    resolveReceipt();
    assert.equal(await late, false);
    assert.equal(events.length, 1);
    assert.equal(storage.has('caissa_wallet_B'), false);
    storage.set('caissa_wallet_B', JSON.stringify({ credits: 5, isPremium: false }));
    assert.equal(access.getCredits(), 5);
    assert.equal(await access.consumeInsightOperation('B', 'unfunded'), false);
    assert.equal(access.getCredits(), 1);
    assert.equal(events[1].type, 'caissa-credits-changed');
    assert.equal(events[1].detail.credits, 1);
    assert.equal(events[2].type, 'caissa-feature-locked');
    assert.equal(events[2].detail.action, 'buy_credits');
    assert.match(events[2].detail.message, /You have 1/);
});
