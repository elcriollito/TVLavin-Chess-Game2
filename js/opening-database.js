(function () {
  const openingDbI18n = window.CaissaOpeningDatabaseI18n || null;
  const localizedTextBindings = new Map();

  function tr(key, fallback = '', variables = {}) {
    return openingDbI18n?.t?.(key, fallback, variables) || fallback;
  }

  function setLocalizedText(element, key, fallback = '', variables = {}) {
    if (!element) return;
    localizedTextBindings.set(element, { key, fallback, variables });
    element.textContent = tr(key, fallback, variables);
  }

  function setUntranslatedText(element, text) {
    if (!element) return;
    localizedTextBindings.delete(element);
    element.textContent = String(text ?? '');
  }

  function refreshLocalizedTextBindings() {
    localizedTextBindings.forEach((binding, element) => {
      if (!element?.isConnected) {
        localizedTextBindings.delete(element);
        return;
      }
      element.textContent = tr(binding.key, binding.fallback, binding.variables);
    });
  }

  const state = {
    game: null,
    board: null,
    boardCleanup: null,
    quietDragAdapter: null,
    boardDestroying: false,
    boardFlipped: false,
    ecoCodeDefs: [],
    openingDbShardCache: new Map(),
    openingDbShardInflight: new Map(),
    openingDbShardMeta: new Map(),
    openingDbShardErrors: new Set(),
    useNodeApi: false,
    strictNodeApi: false,
    nodeApiBase: '',
    nodeApiVersion: '',
    nodeApiController: null,
    shardBaseUrl: '',
    activeDbVersion: 'v3',
    dbVersionFallback: true,
    datasetsLoaded: false,
    datasetsError: '',
    positionRequestId: 0,
    openingDbBasePly: 0,
    lastDebugFenKey: '',
    lastResolvedFenKey: '',
    lastRenderedRowsFingerprint: { mode: '', fp: '' },
    currentRows: [],
    latestAllLegalRows: [],
    latestPopularRows: [],
    rowDiagnostics: {
      sourcePopularCount: 0,
      sourceAllLegalCount: 0,
      renderedCount: 0,
      mode: 'explorer',
      matchLevel: 'none'
    },
    explorerSortMode: 'popularity',
    explorerDataStatus: 'loading',
    activeTab: 'explorer',
    tabInteractionsBound: false,
    tapSelection: {
      source: '',
      legalTargets: new Map()
    },
    positionViewFrame: null,
    positionViewGeneration: 0,
    gamesVersion: 'v1',
    gamesBaseRoot: '/openingdb/games',
    gameSearchManifest: null,
    gameSearchLineKey: '',
    gamesManifestLoaded: false,
    gamesManifestLoadAttempted: false,
    gamesManifestFallback: true,
    gamesShardCache: new Map(),
    gamesCatalogCache: new Map(),
    gamesResults: [],
    gamesTotal: 0,
    gamesStatusPresentation: null,
    moveReview: {
      source: 'exploration',
      gameRow: null,
      pgnText: '',
      initialFen: '',
      moves: [],
      ply: 0,
      notationAvailable: true,
      status: ''
    },
    openingDbInitialFen: '',
    manifestGeneratedAt: '',
    engine: {
      client: null,
      evalClient: null,
      loading: false,
      available: false,
      running: false,
      paused: false,
      evalNextMoves: false,
      evalMode: 'fast',
      status: 'Idle',
      requestId: 0,
      activeRequestId: 0,
      evalRequestId: 0,
      activeEvalRequestId: 0,
      lastFen: '',
      depth: 18,
      multiPV: 1,
      debounceTimer: null,
      lastInfo: null,
      lastInfoFen: '',
      lastBestMove: '',
      lastPvSan: '',
      lastPvUci: [],
      pvLines: {},
      copyFeedbackTimer: null,
      nextMoveEvalCache: new Map(),
      nextMoveEvalSessionId: 0,
      nextMoveEvalRunning: false,
      debug: {
        workerUrl: '',
        wasmUrl: '',
        engineId: '',
        engineAuthor: '',
        identityAccepted: false,
        owner: '',
        attribution: null,
        workerLifecycle: null,
        handshakeState: 'idle',
        lastStopReason: '',
        lastLine: '',
        lastInfoAt: 0,
        errors: [],
        sanity: null
      }
    },
    interactionMetrics: {
      boardMoveAttempts: 0,
      boardMovesApplied: 0,
      boardPositionWrites: 0,
      moveListWrites: 0,
      positionViewRequests: 0,
      tapSelections: 0,
      tapMovesApplied: 0
    }
  };

  const manifestUrl = '/openingdb/manifest.json';
  const shardBaseUrl = '/openingdb/shards/v3';
  const DEFAULT_SHARD_ROOT = '/openingdb/shards';
  const DEFAULT_ACTIVE_VERSION = 'v3';
  const MANIFEST_URL = manifestUrl;
  const REMOTE_MANIFEST_URL = 'https://downloads.caissa-chess.org/openingdb/manifest.json';
  const LOCAL_MANIFEST_URL = '/openingdb/manifest.json';
  const MANIFEST_CACHE_SCHEMA = 'v2';
  const MANIFEST_TTL_MS = 5 * 60 * 1000;
  const SHARD_PREFETCH_DELAY_MS = 200;
  const SHARD_BASE = (() => {
    const configured = String(window.CAISSA_OPENINGDB_BASE || '').trim();
    if (configured) return configured;
    return `${DEFAULT_SHARD_ROOT}/${DEFAULT_ACTIVE_VERSION}`;
  })();
  const MANIFEST_OVERRIDE_URL = String(window.CAISSA_OPENINGDB_MANIFEST_URL || '').trim();
  const URL_PARAMS = new URLSearchParams(window.location.search);
  const readFlagParam = (name, fallback = false) => {
    const raw = String(URL_PARAMS.get(name) || '').trim().toLowerCase();
    if (!raw) return !!fallback;
    return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
  };
  const USE_NODE_API = readFlagParam('useNodeApi', false);
  const STRICT_NODE_API = readFlagParam('strictNodeApi', false);
  const NODE_API_BASE_PARAM = String(URL_PARAMS.get('nodeApiBase') || window.CAISSA_OPENINGDB_NODE_API_BASE || '').trim();
  const NODE_API_VERSION_PARAM = String(URL_PARAMS.get('openingdbVersion') || window.CAISSA_OPENINGDB_NODE_API_VERSION || 'v4_sub').trim() || 'v4_sub';
  const NODE_API_TIMEOUT_MS = 4000;
  const DEV_MODE = (() => {
    const forceDev = URL_PARAMS.get('dev') === '1';
    const host = String(window.location.hostname || '').toLowerCase();
    const localHost = host === 'localhost' || host === '127.0.0.1';
    return forceDev || localHost;
  })();
  const SHARD_FETCH_TIMEOUT_MS = 15000;
  const OPENINGDB_MAX_SHARDS_IN_MEMORY = 2;
  const ENABLE_SHARD_SESSION_CACHE = false;
  const PREFETCH_NEXT_SHARDS_LIMIT = readFlagParam('prefetch', false) ? 2 : 0;
  const MANIFEST_FETCH_TIMEOUT_MS = 2000;
  const GAMES_MANIFEST_URL = '/openingdb/games/manifest.json';
  const REMOTE_GAMES_MANIFEST_URL = 'https://downloads.caissa-chess.org/openingdb/games/manifest.json';
  const LOCAL_GAMES_MANIFEST_URL = '/openingdb/games/manifest.json';
  const GAMES_MANIFEST_TTL_MS = 5 * 60 * 1000;
  const GAMES_FETCH_TIMEOUT_MS = 4000;
  const SEARCH_GAMES_ENABLED = true;
  const GAMESEARCH_MANIFEST_URL = '/gamesearch/manifest.json';
  const GAMESEARCH_LINE_URL = '/gamesearch/line';
  const GAMESEARCH_DEFAULT_MAX_PLIES = 10;
  const GAMESEARCH_RENDER_LIMIT = 50;
  const EARLY_MIDDLEGAME_PLY = 10;
  const EARLY_MIDDLEGAME_MIN_MOVES = 3;
  const EARLY_MIDDLEGAME_MIN_GAMES = 20;
  const ENGINE_RESTART_DEBOUNCE_MS = 700;
  const ENGINE_DEFAULT_DEPTH = 18;
  const ENGINE_DEFAULT_MOVETIME_MS = 1500;
  const ENGINE_MOVE_EVAL_DEPTH = 10;
  const ENGINE_MOVE_EVAL_FAST_LIMIT = 10;
  const ENGINE_MOVE_EVAL_PRO_LIMIT = 20;
  const ENGINE_MOVE_EVAL_GAP_MS = 100;
  const ENGINE_MOVE_EVAL_TIMEOUT_MS = 3500;
  const ENGINE_EVAL_CACHE_MAX_ENTRIES = 1200;
  const ENGINE_PV_MAX_PLIES = 80;
  const DISPLAY_PV_PLIES = 40;
  const OPENINGDB_COMPACT_ROW_LIMIT = 20;
  const OPENINGDB_WIDE_ROW_LIMIT = 20;
  const OPENINGDB_MOBILE_ROW_LIMIT = 5;
  const OPENINGDB_MAX_FULLMOVES = 15;
  const OPENINGDB_MAX_PLIES = OPENINGDB_MAX_FULLMOVES * 2;
  const OPENINGDB_DEPTH_LIMIT_MESSAGE = `Opening database depth limit reached. Analysis is capped at move ${OPENINGDB_MAX_FULLMOVES} for performance.`;
  const OPENINGDB_QUIET_DRAG_URL = '/js/board/caissa-legacy-quiet-drag-adapter.js';
  const OPENINGDB_QUIET_DRAG_QUERY = 'quiet-drag-lab';
  const QUICK_EVAL_STORAGE_KEY = 'odb_eval_next_moves_fast';
  const QUICK_EVAL_MODE_STORAGE_KEY = 'odb_eval_next_moves_mode';

  const ENGINE_STATUS_KEYS = Object.freeze({
    Idle: 'openingdb.engine.status.idle',
    Infinite: 'openingdb.engine.status.infinite',
    Running: 'openingdb.engine.status.running',
    Analyzing: 'openingdb.engine.status.analyzing',
    'Loading engine...': 'openingdb.engine.status.loading',
    'Engine unavailable': 'openingdb.engine.status.unavailable',
    'Engine unavailable. Try again.': 'openingdb.engine.status.unavailableRetry',
    'Engine could not start analysis.': 'openingdb.engine.status.startFailed',
    'Worker file is HTML (rewrite/route). Check hosting/public path.': 'openingdb.engine.status.workerHtml',
    'Stockfish 19 Lite WASM asset is unavailable.': 'openingdb.engine.status.wasmUnavailable',
    'Unexpected engine identity. Analysis was blocked.': 'openingdb.engine.status.identityRejected',
    'Engine debug copied': 'openingdb.engine.status.debugCopied'
  });

  const GAME_STATUS_KEYS = Object.freeze({
    'Individual-game PGN data is not available in the current dataset.': 'openingdb.games.individualUnavailable',
    'Line search is unavailable for this dataset.': 'openingdb.games.lineUnavailable',
    'Play moves, then click Search Games From This Position.': 'openingdb.games.playThenSearch',
    'Ready. Click Search Games From This Position.': 'openingdb.games.readySearch',
    'PGN and ZIP exports are not available in the current dataset.': 'openingdb.games.exportsUnavailable',
    'Game search data is not available yet.': 'openingdb.games.searchUnavailable',
    'No moves played yet. Play moves to search games.': 'openingdb.games.noMoves',
    'Searching indexed games...': 'openingdb.games.searching',
    'Could not load matching games. Try again.': 'openingdb.games.loadError',
    'No indexed games for this line (yet).': 'openingdb.games.noneIndexed',
    'PGN is not available for this game; metadata is shown in Moves.': 'openingdb.games.pgnMetadata',
    'The game PGN could not be parsed.': 'openingdb.games.pgnParseError',
    'PGN loaded in Moves.': 'openingdb.games.pgnLoaded',
    'Ready to search.': 'openingdb.games.ready',
    'No lineKey yet. Play moves first.': 'openingdb.games.noLineKey',
    'lineKey copied.': 'openingdb.games.lineKeyCopied'
  });

  const REVIEW_STATUS_KEYS = Object.freeze({
    'Reviewing your current explored line.': 'openingdb.moves.reviewing',
    'Play a move in Explorer to build a line for review.': 'openingdb.moves.playToBuild',
    'Checking for genuine PGN notation...': 'openingdb.moves.checkingPgn',
    'This indexed game contains metadata only. Move notation is unavailable.': 'openingdb.moves.metadataStatus',
    'A PGN file was found but could not be parsed safely. No notation was shown.': 'openingdb.moves.parseStatus',
    'Genuine PGN loaded. Use the controls or select any SAN move.': 'openingdb.moves.genuineLoaded',
    'The PGN contains no moves.': 'openingdb.moves.pgnNoMoves'
  });

  function engineStatusPresentation(status) {
    const fallback = String(status || 'Idle');
    if (ENGINE_STATUS_KEYS[fallback]) return { key: ENGINE_STATUS_KEYS[fallback], fallback, variables: {} };
    if (fallback.startsWith('Worker content-type warning: ')) {
      return { key: 'openingdb.engine.status.contentType', fallback, variables: { contentType: fallback.slice(29) } };
    }
    if (fallback.startsWith('Engine error: ')) {
      return { key: 'openingdb.engine.status.error', fallback, variables: { message: fallback.slice(14) } };
    }
    if (fallback.startsWith('Engine debug: ')) {
      return { key: 'openingdb.engine.status.debugPayload', fallback, variables: { payload: fallback.slice(14) } };
    }
    return { key: '', fallback, variables: {} };
  }

  function gameStatusPresentation(message) {
    const fallback = String(message || '');
    if (GAME_STATUS_KEYS[fallback]) return { key: GAME_STATUS_KEYS[fallback], fallback, variables: {} };
    const found = fallback.match(/^Found (\d+) indexed games for this line\.$/);
    if (found) return { key: 'openingdb.games.found', fallback, variables: { count: found[1] } };
    const lineKey = fallback.match(/^lineKey: (.*)$/);
    if (lineKey) return { key: 'openingdb.games.lineKeyValue', fallback, variables: { lineKey: lineKey[1] } };
    if (fallback === OPENINGDB_DEPTH_LIMIT_MESSAGE) {
      return { key: 'openingdb.depthLimit', fallback, variables: { move: OPENINGDB_MAX_FULLMOVES } };
    }
    return { key: '', fallback, variables: {} };
  }

  function localizedReviewStatus(status) {
    const fallback = String(status || '');
    const key = REVIEW_STATUS_KEYS[fallback] || '';
    return key ? tr(key, fallback) : fallback;
  }

  const els = {
    board: document.getElementById('openingDbBoard'),
    moveArrows: document.querySelector('#odbMoveArrows [data-odb-arrow-lines]'),
    moveList: document.getElementById('odbMoveList'),
    turnPly: document.getElementById('odbTurnPly'),
    openingLabel: document.getElementById('odbOpeningLabel'),
    ecoCode: document.getElementById('odbEcoCode'),
    ecoLink: document.getElementById('odbEcoLink'),
    currentLine: document.getElementById('odbCurrentLine'),
    datasetFreshness: document.getElementById('odbDatasetFreshness'),
    lookupStatus: document.getElementById('odbLookupStatus'),
    matchBadge: document.getElementById('odbMatchBadge'),
    datasetBanner: document.getElementById('odbDatasetBanner'),
    statsBody: document.getElementById('odbStatsBody'),
    mobileDataRegion: document.getElementById('odbMobileDataRegion'),
    sortSelector: document.querySelector('.openingdb-sort-selector'),
    explorerLegend: document.querySelector('.openingdb-explorer-legend'),
    statsTableWrap: document.querySelector('#odbExplorerPanel .openingdb-table-wrap'),
    tabExplorer: document.getElementById('odbTabExplorer'),
    tabAnalysis: document.getElementById('odbTabAnalysis'),
    tabMoves: document.getElementById('odbTabMoves'),
    tabGames: document.getElementById('odbTabGames'),
    analysisPanel: document.getElementById('odbAnalysisPanel'),
    explorerPanel: document.getElementById('odbExplorerPanel'),
    coverageBadge: document.getElementById('odbCoverageBadge'),
    rowsDiag: document.getElementById('odbRowsDiag'),
    movesPanel: document.getElementById('odbMovesPanel'),
    gamesPanel: document.getElementById('odbGamesPanel'),
    transitionPanel: document.getElementById('odbTransitionPanel'),
    transitionMessage: document.getElementById('odbTransitionMessage'),
    transitionStats: document.getElementById('odbTransitionStats'),
    transitionSearchGamesBtn: document.getElementById('odbTransitionSearchGamesBtn'),
    analyzePositionBtn: document.getElementById('odbAnalyzePositionBtn'),
    openSearchDockBtn: document.getElementById('odbOpenSearchDockBtn'),
    searchGamesBtn: document.getElementById('odbSearchGamesBtn'),
    copyLineKeyBtn: document.getElementById('odbCopyLineKeyBtn'),
    downloadGamesBtn: document.getElementById('odbDownloadGamesBtn'),
    gamesYearMin: document.getElementById('odbGamesYearMin'),
    gamesYearMax: document.getElementById('odbGamesYearMax'),
    gamesEloMin: document.getElementById('odbGamesEloMin'),
    gamesResult: document.getElementById('odbGamesResult'),
    gamesStatus: document.getElementById('odbGamesStatus'),
    gamesSummary: document.getElementById('odbGamesSummary'),
    gamesBody: document.getElementById('odbGamesBody'),
    gamesDownloads: document.getElementById('odbGamesDownloads'),
    movesTitle: document.getElementById('odbMovesTitle'),
    movesStatus: document.getElementById('odbMovesStatus'),
    movesGameDetails: document.getElementById('odbMovesGameDetails'),
    movesNotation: document.getElementById('odbMovesNotation'),
    movesPlyLabel: document.getElementById('odbMovesPlyLabel'),
    movesFirstBtn: document.getElementById('odbMovesFirstBtn'),
    movesPrevBtn: document.getElementById('odbMovesPrevBtn'),
    movesNextBtn: document.getElementById('odbMovesNextBtn'),
    movesLastBtn: document.getElementById('odbMovesLastBtn'),
    movesReturnGamesBtn: document.getElementById('odbMovesReturnGamesBtn'),
    stopEngineBtn: document.getElementById('odbStopEngineBtn'),
    engineDepth: document.getElementById('odbEngineDepth'),
    engineMultiPV: document.getElementById('odbEngineMultiPV'),
    engineStatusValue: document.getElementById('odbEngineStatusValue'),
    engineIdentityValue: document.getElementById('odbEngineIdentityValue'),
    engineEvalValue: document.getElementById('odbEngineEvalValue'),
    engineDepthValue: document.getElementById('odbEngineDepthValue'),
    enginePvValue: document.getElementById('odbEnginePvValue'),
    enginePvLines: document.getElementById('odbEnginePvLines'),
    engineBestMoveValue: document.getElementById('odbEngineBestMoveValue'),
    engineNpsValue: document.getElementById('odbEngineNpsValue'),
    engineNodesValue: document.getElementById('odbEngineNodesValue'),
    quickEvalToggle: document.getElementById('odbQuickEvalToggle') || document.getElementById('odbEngineEvalMovesToggle'),
    quickEvalMode: document.getElementById('odbQuickEvalMode'),
    sortPopularityBtn: document.getElementById('odbSortPopularityBtn'),
    sortEngineBtn: document.getElementById('odbSortEngineBtn'),
    explorerSortStatus: document.getElementById('odbExplorerSortStatus'),
    engineCopyPvBtn: document.getElementById('odbEngineCopyPvBtn'),
    engineCopyFenBtn: document.getElementById('odbEngineCopyFenBtn'),
    engineCopyFeedback: document.getElementById('odbEngineCopyFeedback'),
    engineCopyDebugBtn: document.getElementById('odbEngineCopyDebugBtn'),
    engineDebugWorkerUrl: document.getElementById('odbEngineDebugWorkerUrl'),
    engineDebugHandshake: document.getElementById('odbEngineDebugHandshake'),
    engineDebugLastInfoAt: document.getElementById('odbEngineDebugLastInfoAt'),
    engineDebugLastLine: document.getElementById('odbEngineDebugLastLine'),
    engineDiagnostics: document.getElementById('odbEngineDiagnostics'),
    startEngineBtn: document.getElementById('odbStartEngineBtn'),
    startBtn: document.getElementById('odbStartBtn'),
    takebackBtn: document.getElementById('odbTakebackBtn'),
    flipBtn: document.getElementById('odbFlipBtn'),
    fenToggleBtn: document.getElementById('odbFenToggleBtn'),
    fenPanel: document.getElementById('odbFenPanel'),
    fenInput: document.getElementById('odbFenInput'),
    applyFenBtn: document.getElementById('odbApplyFenBtn'),
    cancelFenBtn: document.getElementById('odbCancelFenBtn'),
    fenError: document.getElementById('odbFenError'),
    analyzeInCaissaBtn: document.getElementById('odbAnalyzeInCaissaBtn'),
    practiceTrainerBtn: document.getElementById('odbPracticeTrainerBtn'),
    actionStatus: document.getElementById('odbActionStatus'),
    gamesScope: document.getElementById('odbGamesScope')
  };

  const DEBUG = (() => {
    const qs = URL_PARAMS.get('debug') === '1';
    let ls = false;
    try {
      ls = window.localStorage && localStorage.getItem('caissa.openingdb.debug') === '1';
    } catch (_err) {
      ls = false;
    }
    return qs || ls;
  })();
  const BENCH_DEBUG = (() => {
    return DEBUG && URL_PARAMS.get('bench') === '1';
  })();
  const TRACE_MEMORY = (() => {
    return DEBUG && URL_PARAMS.get('traceMemory') === '1';
  })();
  const BENCH_BATCH_SIZE = 10;
  const openingDbPerfBench = {
    positions: 0,
    lookupMsTotal: 0,
    renderMsTotal: 0,
    renderedRowsAppliedCount: 0,
    inMemoryShardsMax: 0,
    shardLoads: 0,
    shardFetchMsTotal: 0,
    shardParseMsTotal: 0,
    shardBytesTotal: 0
  };

  let lastMemoryTracePly = -1;

  function debugLog(...args) {
    if (!DEBUG) return;
    console.debug('[OpeningDB]', ...args);
  }

  function recordBenchShardSample(sample) {
    if (!BENCH_DEBUG || !sample) return;
    openingDbPerfBench.shardLoads += 1;
    openingDbPerfBench.shardFetchMsTotal += Number(sample.fetchMs) || 0;
    openingDbPerfBench.shardParseMsTotal += Number(sample.parseMs) || 0;
    openingDbPerfBench.shardBytesTotal += Number(sample.bytes) || 0;
  }

  function recordBenchPositionSample(sample) {
    if (!BENCH_DEBUG || !sample) return;
    openingDbPerfBench.positions += 1;
    openingDbPerfBench.lookupMsTotal += Number(sample.lookupMs) || 0;
    openingDbPerfBench.renderMsTotal += Number(sample.renderMs) || 0;
    if (sample.renderedRowsApplied) openingDbPerfBench.renderedRowsAppliedCount += 1;
    openingDbPerfBench.inMemoryShardsMax = Math.max(
      openingDbPerfBench.inMemoryShardsMax,
      Number(sample.inMemoryShards) || 0
    );

    if (openingDbPerfBench.positions % BENCH_BATCH_SIZE === 0) {
      const p = openingDbPerfBench.positions;
      const shardLoads = openingDbPerfBench.shardLoads || 0;
      console.info('[OpeningDB][bench]', {
        positions: p,
        avgLookupMs: Number((openingDbPerfBench.lookupMsTotal / p).toFixed(2)),
        avgRenderMs: Number((openingDbPerfBench.renderMsTotal / p).toFixed(2)),
        renderAppliedRate: Number((openingDbPerfBench.renderedRowsAppliedCount / p).toFixed(2)),
        maxInMemoryShards: openingDbPerfBench.inMemoryShardsMax,
        shardLoads,
        avgShardFetchMs: shardLoads ? Number((openingDbPerfBench.shardFetchMsTotal / shardLoads).toFixed(2)) : 0,
        avgShardParseMs: shardLoads ? Number((openingDbPerfBench.shardParseMsTotal / shardLoads).toFixed(2)) : 0,
        avgShardBytes: shardLoads ? Math.round(openingDbPerfBench.shardBytesTotal / shardLoads) : 0
      });
    }
  }

  function traceMemoryCheckpoint(payload = {}) {
    if (!TRACE_MEMORY) return;
    const ply = Number(payload.ply) || 0;
    if (ply <= 0) return;
    if (ply % 5 !== 0) return;
    if (lastMemoryTracePly === ply) return;
    lastMemoryTracePly = ply;
    const heapBytes = window.performance && window.performance.memory
      ? Number(window.performance.memory.usedJSHeapSize) || 0
      : 0;
    const heapMB = heapBytes > 0 ? (heapBytes / (1024 * 1024)).toFixed(1) : 'n/a';
    const fallbackUsed = !!payload.nodeApiFallback;
    const nodeError = !!payload.nodeApiError;
    const line = [
      '[OpeningDB][mem]',
      `ply=${ply}`,
      `heapMB=${heapMB}`,
      `evalCache=${Number(payload.engineEvalCacheSize) || 0}`,
      `nodeApi=${payload.nodeApiEnabled ? 1 : 0}`,
      `strict=${payload.strictNodeApi ? 1 : 0}`,
      `match=${String(payload.matchLevel || 'none')}`,
      `rows=${Number(payload.rowsRendered) || 0}`,
      `fallback=${fallbackUsed ? 1 : 0}`,
      `nodeErr=${nodeError ? 1 : 0}`
    ].join(' ');
    console.info(line);
  }

  const openingDbDebugState = {
    counters: {
      lookupCount: 0,
      lookupMsTotal: 0,
      shardCacheMemoryHits: 0,
      shardCacheSessionHits: 0,
      shardFetchMisses: 0,
      shardFetchCount: 0,
      shardFetchMsTotal: 0,
      shardParseMsTotal: 0,
      shardBytesTotal: 0,
      nodeApiRequestCount: 0,
      nodeApiRequestMsTotal: 0,
      nodeApiResponseBytesTotal: 0,
      nodeApiCacheHitCount: 0,
      nodeApiCacheMissCount: 0,
      matchLevel: {
        exact: 0,
        no_ep: 0,
        no_castling: 0,
        board_only: 0,
        none: 0
      }
    },
    last: {}
  };

  function resetOpeningDbDebug() {
    openingDbDebugState.counters.lookupCount = 0;
    openingDbDebugState.counters.lookupMsTotal = 0;
    openingDbDebugState.counters.shardCacheMemoryHits = 0;
    openingDbDebugState.counters.shardCacheSessionHits = 0;
    openingDbDebugState.counters.shardFetchMisses = 0;
    openingDbDebugState.counters.shardFetchCount = 0;
    openingDbDebugState.counters.shardFetchMsTotal = 0;
    openingDbDebugState.counters.shardParseMsTotal = 0;
    openingDbDebugState.counters.shardBytesTotal = 0;
    openingDbDebugState.counters.nodeApiRequestCount = 0;
    openingDbDebugState.counters.nodeApiRequestMsTotal = 0;
    openingDbDebugState.counters.nodeApiResponseBytesTotal = 0;
    openingDbDebugState.counters.nodeApiCacheHitCount = 0;
    openingDbDebugState.counters.nodeApiCacheMissCount = 0;
    openingDbDebugState.counters.matchLevel = {
      exact: 0,
      no_ep: 0,
      no_castling: 0,
      board_only: 0,
      none: 0
    };
    openingDbDebugState.last = {};
  }

  function bumpMatchLevelCounter(level) {
    const key = String(level || 'none');
    if (!Object.prototype.hasOwnProperty.call(openingDbDebugState.counters.matchLevel, key)) {
      openingDbDebugState.counters.matchLevel[key] = 0;
    }
    openingDbDebugState.counters.matchLevel[key] += 1;
  }

  function setOpeningDbDebugLast(payload) {
    openingDbDebugState.last = {
      ...payload,
      at: new Date().toISOString()
    };
    if (window.__openingdbDebug) {
      window.__openingdbDebug.last = openingDbDebugState.last;
    }
  }

  window.__openingdbDebug = {
    counters: openingDbDebugState.counters,
    last: openingDbDebugState.last,
    reset: () => {
      resetOpeningDbDebug();
      window.__openingdbDebug.last = openingDbDebugState.last;
    }
  };

  function renderBoardFatal(message, key = 'openingdb.board.error', variables = {}) {
    if (!els.board) return;
    els.board.innerHTML = `<div class="openingdb-board-error" role="alert" data-caissa-i18n="${escapeHtml(key)}">${escapeHtml(tr(key, message, variables))}</div>`;
  }

  function showDatasetBanner(message, key = '', variables = {}) {
    if (!els.datasetBanner) return;
    if (!message) {
      els.datasetBanner.hidden = true;
      setUntranslatedText(els.datasetBanner, '');
      return;
    }
    els.datasetBanner.hidden = false;
    if (key) setLocalizedText(els.datasetBanner, key, message, variables);
    else setUntranslatedText(els.datasetBanner, message);
  }

  function setMatchBadge(label) {
    if (!els.matchBadge) return;
    const text = String(label || '').trim();
    if (!text) {
      els.matchBadge.hidden = true;
      setUntranslatedText(els.matchBadge, '');
      return;
    }
    els.matchBadge.hidden = false;
    setLocalizedText(els.matchBadge, 'openingdb.match', `match: ${text}`, { level: text });
  }

  function normalizeNodeApiBase(rawBase) {
    const input = String(rawBase || '').trim();
    if (!input) return `${window.location.origin}`;
    try {
      const u = new URL(input, window.location.origin);
      const path = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
      return `${u.origin}${path}`;
    } catch (_err) {
      return `${window.location.origin}`;
    }
  }

  function configureNodeApiMode() {
    state.useNodeApi = !!USE_NODE_API;
    state.strictNodeApi = !!STRICT_NODE_API && state.useNodeApi;
    state.nodeApiVersion = NODE_API_VERSION_PARAM;
    state.nodeApiBase = normalizeNodeApiBase(NODE_API_BASE_PARAM);
    if (state.useNodeApi) {
      state.activeDbVersion = state.nodeApiVersion;
      state.dbVersionFallback = false;
    }
    debugLog('[OpeningDB] nodeApiConfig', {
      enabled: state.useNodeApi,
      strict: state.strictNodeApi,
      base: state.nodeApiBase,
      version: state.nodeApiVersion,
      params: {
        useNodeApi: URL_PARAMS.get('useNodeApi'),
        strictNodeApi: URL_PARAMS.get('strictNodeApi'),
        nodeApiBase: URL_PARAMS.get('nodeApiBase'),
        openingdbVersion: URL_PARAMS.get('openingdbVersion')
      }
    });
  }

  function normalizeFenForHash(fen) {
    const parts = String(fen || '').trim().split(/\s+/);
    if (parts.length < 4) return String(fen || '').trim();
    return `${parts[0]} ${parts[1] || 'w'} ${parts[2] || '-'} ${parts[3] || '-'}`;
  }

  function splitFenParts(fen) {
    const parts = String(fen || '').trim().split(/\s+/);
    return {
      board: parts[0] || '',
      turn: parts[1] || 'w',
      castling: parts[2] || '-',
      ep: parts[3] || '-'
    };
  }

  function sha1Hex(input) {
    function rotl(n, s) {
      return (n << s) | (n >>> (32 - s));
    }
    function toHex(i) {
      return (`00000000${(i >>> 0).toString(16)}`).slice(-8);
    }

    const msg = unescape(encodeURIComponent(String(input || '')));
    const words = [];
    for (let i = 0; i < msg.length; i += 1) {
      words[i >> 2] |= msg.charCodeAt(i) << (24 - (i % 4) * 8);
    }
    words[msg.length >> 2] |= 0x80 << (24 - (msg.length % 4) * 8);
    words[(((msg.length + 8) >> 6) + 1) * 16 - 1] = msg.length * 8;

    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;

    for (let i = 0; i < words.length; i += 16) {
      const w = [];
      for (let j = 0; j < 16; j += 1) w[j] = words[i + j] | 0;
      for (let j = 16; j < 80; j += 1) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);

      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;

      for (let j = 0; j < 80; j += 1) {
        let f = 0;
        let k = 0;
        if (j < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
        else if (j < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
        else if (j < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
        else { f = b ^ c ^ d; k = 0xca62c1d6; }
        const temp = (rotl(a, 5) + f + e + k + (w[j] | 0)) | 0;
        e = d;
        d = c;
        c = rotl(b, 30) | 0;
        b = a;
        a = temp;
      }

      h0 = (h0 + a) | 0;
      h1 = (h1 + b) | 0;
      h2 = (h2 + c) | 0;
      h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0;
    }

    return (toHex(h0) + toHex(h1) + toHex(h2) + toHex(h3) + toHex(h4)).toLowerCase();
  }

  function hashFen(fen) {
    return sha1Hex(normalizeFenForHash(fen)).slice(0, 16);
  }

  function buildFenLookupVariants(fen) {
    const p = splitFenParts(fen);
    if (!p.board) return [];
    const variants = [
      { level: 'exact', key: `${p.board} ${p.turn} ${p.castling} ${p.ep}` },
      { level: 'no_ep', key: `${p.board} ${p.turn} ${p.castling} -` },
      { level: 'no_castling', key: `${p.board} ${p.turn} - -` },
      { level: 'board_only', key: `${p.board}` }
    ];
    const seen = new Set();
    return variants.filter((v) => {
      const k = String(v.key || '').trim();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function sanitizeNextMoveText(txt) {
    if (!txt) return '';
    const compact = String(txt).replace(/\s+/g, ' ').trim();
    if (!compact) return '';
    let sanitized = compact
      .replace(/^\d+\.(\.\.)?\s*/g, '')
      .replace(/^\.\.\.\s*/g, '')
      .trim();
    if (!sanitized) return '';
    if (sanitized.includes(' ')) {
      sanitized = sanitized.split(' ')[0];
    }
    return sanitized;
  }

  function sanitizeMoveCellToken(rawToken) {
    return sanitizeNextMoveText(rawToken);
  }

  function normalizeSanToken(token) {
    return sanitizeNextMoveText(String(token || '')
      .replace(/^\d+\.(\.\.)?/, '')
      .replace(/^\.\.\./, '')
      .replace(/[!?+#]+$/g, '')
      .trim());
  }

  function parseDefiningMoves(moveText) {
    const txt = String(moveText || '')
      .replace(/\r/g, '\n')
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/;[^\n]*/g, ' ')
      .replace(/\$\d+/g, ' ')
      .replace(/\([^)]*\)/g, ' ');

    return txt
      .split(/\s+/)
      .filter(Boolean)
      .filter((t) => !(t === '1-0' || t === '0-1' || t === '1/2-1/2' || t === '*' || /^\d+\.(\.\.)?$/.test(t) || t === '...'))
      .map(normalizeSanToken)
      .filter(Boolean);
  }

  function splitMoveSequence(raw) {
    if (Array.isArray(raw)) {
      return raw.map((token) => normalizeSanToken(token)).filter(Boolean);
    }
    return parseDefiningMoves(raw);
  }

  function isPrefix(prefix, full) {
    if (!Array.isArray(prefix) || !Array.isArray(full)) return false;
    if (prefix.length === 0 || prefix.length > full.length) return false;
    for (let i = 0; i < prefix.length; i += 1) {
      if (prefix[i] !== full[i]) return false;
    }
    return true;
  }

  function formatMoveList(game) {
    const moves = game.history({ verbose: false });
    const chunks = [];
    for (let i = 0; i < moves.length; i += 2) {
      const turn = Math.floor(i / 2) + 1;
      const white = moves[i] || '';
      const black = moves[i + 1] || '';
      chunks.push(`${turn}.${white}${black ? ` ${black}` : ''}`);
    }
    return chunks.join(' ');
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeGamePgnUrl(value) {
    try {
      const url = new URL(String(value || ''), window.location.origin);
      const allowedOrigin = url.origin === 'https://downloads.caissa-chess.org';
      const allowedPath = /^\/openingdb\/games\/[a-zA-Z0-9._-]+\/pgn\/g_[0-9a-f]+\.pgn$/i.test(url.pathname);
      return allowedOrigin && allowedPath ? url.href : '';
    } catch (_error) {
      return '';
    }
  }

  function formatPrefixedSAN({ ply, sanForCandidateMove }) {
    const san = sanitizeMoveCellToken(sanForCandidateMove || '');
    if (!san) return { prefix: '', san: 'TBD' };
    const currentPly = Number.isInteger(ply) ? ply : 0;
    const fullmove = Math.floor(currentPly / 2) + 1;
    const isWhiteToMove = currentPly % 2 === 0;
    const prefix = isWhiteToMove ? `${fullmove}.` : `${fullmove}...`;
    return { prefix, san };
  }

  function uciToMoveObject(uci) {
    const m = String(uci || '').trim().toLowerCase();
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)) return null;
    return {
      from: m.slice(0, 2),
      to: m.slice(2, 4),
      promotion: m.length > 4 ? m.slice(4, 5) : undefined
    };
  }


  function uciLineToSanSafe(fen, uciMoves, maxPlies = ENGINE_PV_MAX_PLIES) {
    const capped = Array.isArray(uciMoves) ? uciMoves.slice(0, maxPlies).map((m) => String(m || '').toLowerCase()) : [];
    if (capped.length === 0) return { text: '-', sanCount: 0 };
    if (!window.Chess) return { text: capped.join(' '), sanCount: 0 };
    try {
      const game = new Chess(fen);
      const sanOut = [];
      let i = 0;
      for (; i < capped.length; i += 1) {
        const mvObj = uciToMoveObject(capped[i]);
        if (!mvObj) break;
        const mv = game.move(mvObj);
        if (!mv) break;
        sanOut.push(mv.san || capped[i]);
      }
      if (i < capped.length) {
        const remaining = capped.slice(i).join(' ');
        return {
          text: `${sanOut.join(' ')} | UCI: ${remaining}`.trim(),
          sanCount: sanOut.length
        };
      }
      return { text: sanOut.join(' '), sanCount: sanOut.length };
    } catch (_err) {
      return { text: capped.join(' '), sanCount: 0 };
    }
  }

  function pvUciToSan(fen, pvMoves, maxMoves = ENGINE_PV_MAX_PLIES, displayPlies = DISPLAY_PV_PLIES) {
    const capped = Array.isArray(pvMoves) ? pvMoves.slice(0, maxMoves) : [];
    const converted = uciLineToSanSafe(fen, capped, maxMoves);
    if (converted.sanCount >= displayPlies || capped.length <= converted.sanCount) {
      return converted.text || '-';
    }
    const remainStart = Math.max(0, converted.sanCount);
    const remain = capped.slice(remainStart, Math.min(capped.length, displayPlies)).join(' ');
    if (!remain) return converted.text || '-';
    const prefix = converted.text && converted.text !== '-' ? `${converted.text} | UCI: ` : 'UCI: ';
    return `${prefix}${remain}`;
  }

  function uciToSanFromFen(fen, uci) {
    try {
      if (!window.Chess) return String(uci || '');
      const mvObj = uciToMoveObject(uci);
      if (!mvObj) return String(uci || '');
      const game = new Chess(fen);
      const mv = game.move(mvObj);
      return mv?.san || String(uci || '');
    } catch (_err) {
      return String(uci || '');
    }
  }

  function scoreToWhitePerspective(info, fen) {
    if (!info || !info.scoreType) return null;
    if (info.scorePerspective === 'white') {
      if (info.scoreType === 'mate') {
        return { scoreType: 'mate', score: Number.isFinite(info.whiteMate) ? Number(info.whiteMate) : (Number(info.score) || 0) };
      }
      return {
        scoreType: 'cp',
        score: Number.isFinite(info.whiteScorePawns) ? Math.round(Number(info.whiteScorePawns) * 100) : (Number(info.score) || 0)
      };
    }
    const fenTurn = String(fen || '').split(/\s+/)[1] || 'w';
    const whitePerspectiveSign = fenTurn === 'b' ? -1 : 1;
    if (info.scoreType === 'mate') {
      return { scoreType: 'mate', score: (Number(info.score) || 0) * whitePerspectiveSign };
    }
    return { scoreType: 'cp', score: (Number(info.score) || 0) * whitePerspectiveSign };
  }

  function formatEngineScore(info, fen) {
    const normalized = scoreToWhitePerspective(info, fen || state.engine.lastInfoFen || state.engine.lastFen);
    if (!normalized) return '-';
    if (normalized.scoreType === 'mate') {
      const mate = Number(normalized.score) || 0;
      const side = mate >= 0
        ? tr('openingdb.side.white', 'White')
        : tr('openingdb.side.black', 'Black');
      return tr('openingdb.engine.mate', `Mate in ${Math.abs(mate)} (${side})`, { count: Math.abs(mate), side });
    }
    const cp = Number(normalized.score) || 0;
    const value = cp / 100;
    const side = cp >= 0
      ? tr('openingdb.side.white', 'White')
      : tr('openingdb.side.black', 'Black');
    const sign = value >= 0 ? '+' : '';
    const formatted = `${sign}${value.toFixed(2)}`;
    return tr('openingdb.engine.score', `${formatted} (${side})`, { value: formatted, side });
  }

  function formatEngineScoreCompact(info, fen) {
    const normalized = scoreToWhitePerspective(info, fen);
    if (!normalized) return '-';
    if (normalized.scoreType === 'mate') {
      const mate = Number(normalized.score) || 0;
      return mate >= 0 ? `M${Math.abs(mate)}` : `-M${Math.abs(mate)}`;
    }
    const cp = Number(normalized.score) || 0;
    const value = cp / 100;
    const sign = value >= 0 ? '+' : '';
    return `${sign}${value.toFixed(2)}`;
  }

  function getEngineEvalText(row) {
    const direct = row && (row.engineEval ?? row.eval ?? row.ceval ?? row.stockfish);
    if (direct !== undefined && direct !== null && String(direct).trim()) {
      return String(direct).trim();
    }
    return '-';
  }

  function getEngineCacheKey(fen, moveUci, profile = state.engine.evalMode) {
    const mode = String(profile || 'fast').toLowerCase() === 'pro' ? 'pro' : 'fast';
    return `${mode}|${String(fen || '').trim()}|${String(moveUci || '').trim().toLowerCase()}`;
  }

  function getEngineEvalCacheValue(cacheKey) {
    if (!cacheKey || !state.engine.nextMoveEvalCache.has(cacheKey)) return null;
    const val = state.engine.nextMoveEvalCache.get(cacheKey);
    // LRU touch.
    state.engine.nextMoveEvalCache.delete(cacheKey);
    state.engine.nextMoveEvalCache.set(cacheKey, val);
    return val;
  }

  function setEngineEvalCacheValue(cacheKey, value) {
    if (!cacheKey) return;
    if (state.engine.nextMoveEvalCache.has(cacheKey)) {
      state.engine.nextMoveEvalCache.delete(cacheKey);
    }
    state.engine.nextMoveEvalCache.set(cacheKey, String(value || '-'));
    while (state.engine.nextMoveEvalCache.size > ENGINE_EVAL_CACHE_MAX_ENTRIES) {
      const oldest = state.engine.nextMoveEvalCache.keys().next().value;
      if (!oldest) break;
      state.engine.nextMoveEvalCache.delete(oldest);
    }
  }

  function clearEngineEvalCache() {
    state.engine.nextMoveEvalCache.clear();
  }

  function setEngineCopyFeedback(message) {
    if (!els.engineCopyFeedback) return;
    const fallback = String(message || '');
    if (fallback === 'Copied!') setLocalizedText(els.engineCopyFeedback, 'openingdb.copy.copied', fallback);
    else if (fallback === 'Copy did not work. Try again.') setLocalizedText(els.engineCopyFeedback, 'openingdb.copy.failed', fallback);
    else setUntranslatedText(els.engineCopyFeedback, fallback);
    if (state.engine.copyFeedbackTimer) {
      clearTimeout(state.engine.copyFeedbackTimer);
      state.engine.copyFeedbackTimer = null;
    }
    if (message) {
      state.engine.copyFeedbackTimer = setTimeout(() => {
        state.engine.copyFeedbackTimer = null;
        if (els.engineCopyFeedback) setUntranslatedText(els.engineCopyFeedback, '');
      }, 1400);
    }
  }

  function loadQuickEvalPreference() {
    try {
      if (!window.localStorage) return false;
      return localStorage.getItem(QUICK_EVAL_STORAGE_KEY) === '1';
    } catch (_err) {
      return false;
    }
  }

  function persistQuickEvalPreference(enabled) {
    try {
      if (!window.localStorage) return;
      localStorage.setItem(QUICK_EVAL_STORAGE_KEY, enabled ? '1' : '0');
    } catch (_err) {
      // ignore
    }
  }

  function loadQuickEvalModePreference() {
    try {
      if (!window.localStorage) return 'fast';
      const raw = String(localStorage.getItem(QUICK_EVAL_MODE_STORAGE_KEY) || '').toLowerCase();
      return raw === 'pro' ? 'pro' : 'fast';
    } catch (_err) {
      return 'fast';
    }
  }

  function persistQuickEvalModePreference(mode) {
    try {
      if (!window.localStorage) return;
      const safe = String(mode || '').toLowerCase() === 'pro' ? 'pro' : 'fast';
      localStorage.setItem(QUICK_EVAL_MODE_STORAGE_KEY, safe);
    } catch (_err) {
      // ignore
    }
  }

  function renderMultiPvLines() {
    if (!els.enginePvLines) {
      if (els.enginePvValue) {
        els.enginePvValue.textContent = state.engine.lastPvSan || '-';
      }
      return;
    }
    const multiPv = Number(state.engine.multiPV) || 1;
    const linesToShow = multiPv > 1 ? [1, 2, 3] : [1];
    const lineHtml = linesToShow.map((idx) => {
      const entry = state.engine.pvLines[idx] || null;
      if (!entry) {
        return `<div class="engine-pv-line"><div class="engine-pv-line-header">${escapeHtml(tr('openingdb.engine.pvPending', `PV${idx}: pending`, { index: idx }))}</div><strong>-</strong></div>`;
      }
      const evalText = formatEngineScore(entry.info, state.engine.lastInfoFen || state.engine.lastFen || (state.game ? state.game.fen() : ''));
      const depthText = Number(entry.info?.depth) || '-';
      const pvText = entry.pvSan || entry.pvUci || '-';
      return `<div class="engine-pv-line">
        <div class="engine-pv-line-header">PV${idx}: ${escapeHtml(evalText)} | d${escapeHtml(String(depthText))}</div>
        <strong>${escapeHtml(pvText)}</strong>
      </div>`;
    }).join('');
    els.enginePvLines.innerHTML = lineHtml;
  }

  function setRowEngineEvalByUci(uci, evalText) {
    const moveUci = String(uci || '').trim().toLowerCase();
    if (!moveUci) return;
    const text = String(evalText || '-');
    const applyTo = (rows) => {
      if (!Array.isArray(rows)) return;
      rows.forEach((row) => {
        if (!row) return;
        const rowUci = String(row.moveUCI || row.uci || '').trim().toLowerCase();
        if (rowUci && rowUci === moveUci) row.engineEval = text;
      });
    };
    applyTo(state.latestAllLegalRows);
    applyTo(state.latestPopularRows);
    applyTo(state.currentRows);
  }

  function applyEngineEvalCacheToRows(rows, fen) {
    if (!Array.isArray(rows)) return;
    const currentFen = String(fen || '').trim();
    rows.forEach((row) => {
      if (!row || typeof row !== 'object') return;
      const uci = String(row.moveUCI || row.uci || '').trim().toLowerCase();
      if (!uci) {
        row.engineEval = '-';
        return;
      }
      const cached = getEngineEvalCacheValue(getEngineCacheKey(currentFen, uci));
      row.engineEval = cached || '-';
    });
  }

  function refreshRenderedEngineEvalCells() {
    if (!els.statsBody) return;
    const fen = state.game ? state.game.fen() : '';
    const moveButtons = els.statsBody.querySelectorAll('[data-move-index]');
    moveButtons.forEach((moveButton) => {
      const idx = Number(moveButton.getAttribute('data-move-index'));
      const buttonUci = String(moveButton.getAttribute('data-move-uci') || '').trim().toLowerCase();
      const row = (buttonUci
        ? state.currentRows.find((candidate) => String(candidate?.moveUCI || candidate?.uci || '').trim().toLowerCase() === buttonUci)
        : null) || (Number.isInteger(idx) && idx >= 0 ? state.currentRows[idx] : null);
      if (!row) return;
      const uci = String(row?.moveUCI || row?.uci || '').trim().toLowerCase();
      const cell = moveButton.closest('tr')?.querySelector('td.col-engine');
      if (!cell) return;
      const text = state.engine.evalNextMoves && uci
        ? (getEngineEvalCacheValue(getEngineCacheKey(fen, uci)) || row.engineEval || '-')
        : '-';
      cell.textContent = text;
      cell.setAttribute('data-engine-eval', text);
      cell.classList.toggle('is-pending', text === '...');
      const evaluationLabel = text === '...'
        ? tr('openingdb.engine.evalPending', 'Engine evaluation pending')
        : (text === '-'
          ? tr('openingdb.engine.notEvaluated', 'Not evaluated')
          : tr('openingdb.engine.evalValue', `Engine evaluation ${text}`, { value: text }));
      cell.setAttribute('aria-label', evaluationLabel);
      cell.title = evaluationLabel;
    });
    updateExplorerSortStatus();
    renderMobileEngineArrows();
  }

  function clearEngineDebounce() {
    if (state.engine.debounceTimer) {
      clearTimeout(state.engine.debounceTimer);
      state.engine.debounceTimer = null;
    }
  }

  function sanitizeDebugLine(line) {
    return String(line || '').replace(/\s+/g, ' ').trim();
  }

  function updateEngineDebugWindow() {
    window.__engineDebug = {
      workerUrl: state.engine.debug.workerUrl || '',
      wasmUrl: state.engine.debug.wasmUrl || '',
      engineId: state.engine.debug.engineId || '',
      engineAuthor: state.engine.debug.engineAuthor || '',
      identityAccepted: state.engine.debug.identityAccepted === true,
      owner: state.engine.debug.owner || '',
      attribution: state.engine.debug.attribution || null,
      workerLifecycle: state.engine.debug.workerLifecycle || null,
      state: state.engine.status || '',
      handshakeState: state.engine.debug.handshakeState || '',
      lastStopReason: state.engine.debug.lastStopReason || '',
      evalNextMoves: !!state.engine.evalNextMoves,
      explorerSortMode: state.explorerSortMode,
      nextMoveEvalRunning: !!state.engine.nextMoveEvalRunning,
      lastLine: state.engine.debug.lastLine || '',
      lastInfoAt: state.engine.debug.lastInfoAt || 0,
      errors: (state.engine.debug.errors || []).slice(),
      sanity: state.engine.debug.sanity || null
    };
  }

  function renderEnginePanel() {
    const engine = state.engine;
    if (els.engineStatusValue) {
      const presentation = engineStatusPresentation(engine.status);
      if (presentation.key) setLocalizedText(els.engineStatusValue, presentation.key, presentation.fallback, presentation.variables);
      else setUntranslatedText(els.engineStatusValue, presentation.fallback);
    }
    if (els.engineIdentityValue) {
      els.engineIdentityValue.textContent = engine.debug.identityAccepted
        ? (engine.debug.engineId || 'Stockfish 19 Lite')
        : 'Stockfish 19 Lite';
    }
    if (els.engineEvalValue) els.engineEvalValue.textContent = engine.lastInfo ? formatEngineScore(engine.lastInfo, engine.lastInfoFen || engine.lastFen) : '-';
    if (els.engineDepthValue) els.engineDepthValue.textContent = engine.lastInfo ? String(engine.lastInfo.depth || engine.depth || '-') : String(engine.depth || '-');
    renderMultiPvLines();
    if (els.enginePvValue) els.enginePvValue.textContent = engine.lastPvSan || '-';
    if (els.engineBestMoveValue) els.engineBestMoveValue.textContent = engine.lastBestMove || '-';
    if (els.engineNpsValue) els.engineNpsValue.textContent = engine.lastInfo?.nps ? String(engine.lastInfo.nps) : '-';
    if (els.engineNodesValue) els.engineNodesValue.textContent = engine.lastInfo?.nodes ? String(engine.lastInfo.nodes) : '-';
    if (els.startEngineBtn) {
      els.startEngineBtn.disabled = engine.loading;
      const button = engine.running
        ? { key: 'openingdb.engine.button.restart', fallback: 'RESTART ANALYSIS' }
        : (engine.paused
          ? { key: 'openingdb.engine.button.resume', fallback: 'RESUME ANALYSIS' }
          : { key: 'openingdb.engine.button.start', fallback: 'START ENGINE ANALYSIS' });
      setLocalizedText(els.startEngineBtn, button.key, button.fallback);
    }
    if (els.stopEngineBtn) {
      els.stopEngineBtn.disabled = !engine.running;
    }
    if (els.quickEvalToggle) {
      els.quickEvalToggle.checked = !!engine.evalNextMoves;
    }
    if (els.quickEvalMode) {
      els.quickEvalMode.value = engine.evalMode === 'pro' ? 'pro' : 'fast';
    }
    if (els.engineDebugWorkerUrl) els.engineDebugWorkerUrl.textContent = engine.debug.workerUrl || '-';
    if (els.engineDebugHandshake) els.engineDebugHandshake.textContent = engine.debug.handshakeState || '-';
    if (els.engineDebugLastInfoAt) {
      const milliseconds = Math.max(0, Date.now() - engine.debug.lastInfoAt);
      const ago = engine.debug.lastInfoAt
        ? tr('openingdb.engine.lastInfoAgo', `${milliseconds}ms ago`, { milliseconds })
        : '-';
      setUntranslatedText(els.engineDebugLastInfoAt, ago);
    }
    if (els.engineDebugLastLine) {
      els.engineDebugLastLine.textContent = sanitizeDebugLine(engine.debug.lastLine) || '-';
    }
    updateEngineDebugWindow();
  }

  function setEngineStatus(status) {
    state.engine.status = String(status || 'Idle');
    renderEnginePanel();
  }

  async function runEngineAssetSanityCheck() {
    const workerPath = '/assets/vendor/stockfish/19.0.0/stockfish-19-lite-single.js';
    const wasmPath = '/assets/vendor/stockfish/19.0.0/stockfish-19-lite-single.wasm';
    const result = {
      url: workerPath,
      wasmUrl: wasmPath,
      ok: false,
      status: 0,
      contentType: '',
      startsWithHtml: false,
      checkedAt: Date.now(),
      error: '',
      wasmStatus: 0,
      wasmContentType: ''
    };
    try {
      const response = await fetch(workerPath, { cache: 'no-store' });
      result.status = response.status;
      result.contentType = String(response.headers.get('content-type') || '');
      const text = await response.text();
      result.startsWithHtml = /^\s*<!doctype html|^\s*<html/i.test(text);
      const wasmResponse = await fetch(wasmPath, { cache: 'no-store' });
      result.wasmStatus = wasmResponse.status;
      result.wasmContentType = String(wasmResponse.headers.get('content-type') || '');
      result.ok = response.ok && !result.startsWithHtml && wasmResponse.ok;
      if (result.startsWithHtml) {
        setEngineStatus('Worker file is HTML (rewrite/route). Check hosting/public path.');
      } else if (!/javascript|ecmascript/i.test(result.contentType)) {
        setEngineStatus(`Worker content-type warning: ${result.contentType || 'unknown'}`);
      } else if (!wasmResponse.ok) {
        setEngineStatus('Stockfish 19 Lite WASM asset is unavailable.');
      }
    } catch (err) {
      result.error = err?.message || String(err);
    }
    state.engine.debug.sanity = result;
    renderEnginePanel();
    return result;
  }

  async function ensureEngineClient() {
    const engine = state.engine;
    if (engine.client && engine.available) return true;
    if (engine.loading) return false;
    if (!window.CaissaStockfish19LiteClient) {
      setEngineStatus('Engine unavailable');
      renderEnginePanel();
      return false;
    }
    engine.loading = true;
    setEngineStatus('Loading engine...');
    try {
      const workerUrl = new URL('/assets/vendor/stockfish/19.0.0/stockfish-19-lite-single.js', window.location.origin).toString();
      engine.debug.workerUrl = workerUrl;
      engine.client = new window.CaissaStockfish19LiteClient({
        owner: 'opening-database',
        clientId: 'opening-database-stockfish-19',
        requestedEngineId: 'opening-database-stockfish-19'
      });
      engine.client.onState((snapshot) => {
        engine.debug.workerUrl = snapshot.workerUrl || engine.debug.workerUrl;
        engine.debug.wasmUrl = snapshot.wasmUrl || engine.debug.wasmUrl;
        engine.debug.handshakeState = snapshot.handshakeState || '';
        engine.debug.engineId = snapshot.engineId || engine.debug.engineId;
        engine.debug.engineAuthor = snapshot.engineAuthor || engine.debug.engineAuthor;
        engine.debug.owner = snapshot.owner || engine.debug.owner;
        engine.debug.attribution = snapshot.attribution || engine.debug.attribution;
        engine.debug.workerLifecycle = snapshot.workerLifecycle || engine.debug.workerLifecycle;
        engine.debug.lastStopReason = snapshot.lastStopReason || '';
        engine.debug.lastLine = snapshot.lastLine || '';
        engine.debug.lastInfoAt = Number(snapshot.lastInfoAt) || 0;
        engine.debug.errors = Array.isArray(snapshot.errors) ? snapshot.errors.slice(-20) : [];
        if (snapshot.handshakeState === 'uciok') console.log('[Engine] uciok');
        if (snapshot.handshakeState === 'readyok') console.log('[Engine] readyok');
        if (snapshot.state === 'analyzing' && engine.running) {
          engine.status = 'Infinite';
        }
        renderEnginePanel();
      });
      engine.client.onLine((line) => {
        engine.debug.lastLine = line || '';
        if (typeof line === 'string' && line.startsWith('info depth')) {
          console.log('[Engine]', line);
        }
        renderEnginePanel();
      });
      engine.client.onError((err) => {
        const msg = err?.message || String(err);
        engine.requestId += 1;
        engine.activeRequestId = engine.requestId;
        engine.running = false;
        engine.paused = false;
        setEngineStatus(msg.startsWith('Worker') ? msg : `Engine error: ${msg}`);
      });
      engine.client.onInfo((info) => {
        if (!engine.running) return;
        if (engine.activeRequestId !== engine.requestId) return;
        engine.debug.lastInfoAt = Date.now();
        const multipv = Number(info.multipv || 1);
        const prevForLine = engine.pvLines[multipv];
        const prevDepthForLine = Number(prevForLine?.info?.depth) || 0;
        const nextDepth = Number(info.depth) || 0;
        if (nextDepth >= prevDepthForLine) {
          const baseFen = engine.lastFen || (state.game ? state.game.fen() : '');
          const pvUci = Array.isArray(info.pv) ? info.pv.slice(0, ENGINE_PV_MAX_PLIES) : [];
          const pvSan = pvUciToSan(baseFen, pvUci, ENGINE_PV_MAX_PLIES);
          engine.pvLines[multipv] = {
            info,
            pvUci: pvUci.join(' '),
            pvSan
          };
          if (multipv === 1) {
            const prevDepth = Number(engine.lastInfo?.depth) || 0;
            if (nextDepth >= prevDepth) {
              engine.lastInfo = info;
              engine.lastInfoFen = baseFen;
              engine.lastPvUci = pvUci;
              engine.lastPvSan = pvSan;
              engine.lastBestMove = uciToSanFromFen(baseFen, pvUci[0] || '');
            }
          }
          renderEnginePanel();
        }
      });
      engine.debug.handshakeState = 'uci';
      renderEnginePanel();
      await engine.client.init();
      const identity = engine.client.getIdentity();
      if (!identity.ready || !/^Stockfish\s+19(?:\.\d+){0,2}\s+Lite\s+WASM(?:\s.*)?$/.test(identity.uciName || '') || identity.author !== 'the Stockfish developers (see AUTHORS file)') {
        const error = new Error('Unexpected engine identity. Analysis was blocked.');
        error.code = 'ENGINE_IDENTITY_REJECTED';
        engine.client.terminate();
        engine.client = null;
        throw error;
      }
      engine.debug.engineId = identity.uciName;
      engine.debug.engineAuthor = identity.author;
      engine.debug.wasmUrl = identity.wasmPath;
      engine.debug.identityAccepted = true;
      engine.available = true;
      setEngineStatus('Idle');
      return true;
    } catch (err) {
      console.warn('[OpeningDB] engine init failed', err);
      engine.available = false;
      engine.debug.identityAccepted = false;
      setEngineStatus(err?.code === 'ENGINE_IDENTITY_REJECTED' ? err.message : 'Engine unavailable. Try again.');
      return false;
    } finally {
      engine.loading = false;
      renderEnginePanel();
    }
  }

  async function startEngineAnalysis(opts = {}) {
    const engine = state.engine;
    await runEngineAssetSanityCheck();
    const ok = await ensureEngineClient();
    if (!ok || !engine.client || !state.game) return;

    clearEngineDebounce();
    const depth = Number(opts.depth || els.engineDepth?.value || engine.depth || ENGINE_DEFAULT_DEPTH);
    const multiPV = Number(opts.multiPV || els.engineMultiPV?.value || engine.multiPV || 1);
    engine.depth = depth;
    engine.multiPV = multiPV;
    engine.running = false;
    engine.client.stop('restart');
    engine.requestId += 1;
    engine.activeRequestId = engine.requestId;
    engine.paused = false;
    engine.lastFen = state.game.fen();
    engine.pvLines = {};
    engine.lastInfo = null;
    engine.lastPvSan = '';
    engine.lastPvUci = [];
    engine.lastBestMove = '';
    engine.running = true;
    setEngineStatus('Running');

    engine.client.setOptions({ multiPV });
    engine.client.setPositionFEN(engine.lastFen);
    const requestId = engine.client.startInfiniteAnalysis({
      targetDepth: depth || ENGINE_DEFAULT_DEPTH,
      stopAtTarget: false,
      maxActivityMs: 0,
      stallTimeoutMs: 30000
    });
    if (!requestId) {
      engine.running = false;
      setEngineStatus('Engine could not start analysis.');
      return;
    }
    if (engine.evalNextMoves) {
      maybeRunNextMoveEvalQueue();
    }
  }

  function clearCurrentPositionEngineEvalRows() {
    const clearRows = (rows) => {
      if (!Array.isArray(rows)) return;
      rows.forEach((row) => {
        if (row && typeof row === 'object') row.engineEval = '-';
      });
    };
    clearRows(state.latestAllLegalRows);
    clearRows(state.latestPopularRows);
    clearRows(state.currentRows);
  }

  function stopEngineAnalysis() {
    const engine = state.engine;
    clearEngineDebounce();
    cancelNextMoveEvalQueue();
    engine.requestId += 1;
    engine.activeRequestId = engine.requestId;
    engine.running = false;
    engine.paused = false;
    if (engine.client) engine.client.stop('user-stop');
    setEngineStatus('Idle');
  }

  function cancelNextMoveEvalQueue() {
    state.engine.nextMoveEvalSessionId += 1;
    state.engine.nextMoveEvalRunning = false;
    state.engine.evalRequestId += 1;
    state.engine.activeEvalRequestId = state.engine.evalRequestId;
    if (state.engine.evalClient) {
      // Stop only the quick-eval worker; never touch main engine worker here.
      state.engine.evalClient.stop('quick-eval-cancel');
    }
    updateEngineDebugWindow();
  }

  async function ensureEvalClient() {
    const engine = state.engine;
    if (engine.evalClient) return true;
    if (!window.CaissaStockfish19LiteClient) return false;
    try {
      // Dedicated quick-eval client (isolated from main engine analysis client).
      engine.evalClient = new window.CaissaStockfish19LiteClient({
        owner: 'opening-database-quick-eval',
        clientId: 'opening-database-stockfish-19-quick-eval',
        requestedEngineId: 'opening-database-stockfish-19-quick-eval'
      });
      await engine.evalClient.init();
      const identity = engine.evalClient.getIdentity();
      if (!identity.ready || !/^Stockfish\s+19(?:\.\d+){0,2}\s+Lite\s+WASM(?:\s.*)?$/.test(identity.uciName || '') || identity.author !== 'the Stockfish developers (see AUTHORS file)') {
        engine.evalClient.terminate();
        engine.evalClient = null;
        throw new Error('Quick evaluation rejected an unexpected engine identity.');
      }
      return true;
    } catch (err) {
      console.warn('[OpeningDB] eval engine init failed', err);
      engine.evalClient = null;
      return false;
    }
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function evaluateMoveUciQuick(positionFen, moveUci, options = {}) {
    const engine = state.engine;
    const ok = await ensureEvalClient();
    if (!ok || !engine.evalClient) return '-';
    const depth = Number(options.depth) > 0 ? Number(options.depth) : ENGINE_MOVE_EVAL_DEPTH;
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : ENGINE_MOVE_EVAL_TIMEOUT_MS;

    let childFen = '';
    try {
      const clone = new Chess(positionFen);
      const mv = uciToMoveObject(moveUci);
      if (!mv) return '-';
      const played = clone.move(mv);
      if (!played) return '-';
      childFen = clone.fen();
    } catch (_err) {
      return '-';
    }

    const reqId = ++engine.evalRequestId;
    engine.activeEvalRequestId = reqId;

    return new Promise((resolve) => {
      let bestInfo = null;
      let done = false;
      const finalize = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (engine.activeEvalRequestId === reqId) engine.evalClient?.stop('quick-eval-complete');
        if (engine.activeEvalRequestId === reqId) {
          resolve(value);
        } else {
          resolve('-');
        }
      };
      const timer = setTimeout(() => {
        finalize(bestInfo ? formatEngineScoreCompact(bestInfo, childFen) : '-');
      }, timeoutMs);

      engine.evalClient.onInfo((info) => {
        if (engine.activeEvalRequestId !== reqId) return;
        if (!info || (info.multipv || 1) !== 1) return;
        const prevDepth = Number(bestInfo?.depth) || 0;
        const depth = Number(info.depth) || 0;
        if (depth >= prevDepth) bestInfo = info;
      });
      engine.evalClient.onState((snapshot) => {
        if (done || engine.activeEvalRequestId !== reqId) return;
        if (snapshot?.state === 'ready' && ['target-depth', 'activity-limit'].includes(snapshot.lastStopReason)) {
          finalize(bestInfo ? formatEngineScoreCompact(bestInfo, childFen) : '-');
        }
      });
      engine.evalClient.onError(() => {
        if (engine.activeEvalRequestId !== reqId) return;
        clearTimeout(timer);
        finalize('-');
      });

      engine.evalClient.stop();
      engine.evalClient.setOptions({ multiPV: 1 });
      engine.evalClient.setPositionFEN(childFen);
      const requestId = engine.evalClient.startInfiniteAnalysis({
        targetDepth: depth,
        stopAtTarget: true,
        maxActivityMs: timeoutMs,
        stallTimeoutMs: timeoutMs
      });
      if (!requestId) finalize('-');
    });
  }

  async function runNextMoveEvalQueue(positionFen) {
    const engine = state.engine;
    if (!engine.evalNextMoves || !state.game) return;
    const mode = engine.evalMode === 'pro' ? 'pro' : 'fast';
    const fen = String(positionFen || state.game.fen() || '');
    if (!fen || state.game.fen() !== fen) return;
    const evalLimit = mode === 'pro' ? ENGINE_MOVE_EVAL_PRO_LIMIT : ENGINE_MOVE_EVAL_FAST_LIMIT;
    const evalDepth = mode === 'pro' ? ENGINE_MOVE_EVAL_DEPTH : 8;
    const sourceRows = sortExplorerRows(getExplorerSourceRows());
    const queueRows = sourceRows
      .filter((row) => row && String(row.moveUCI || '').trim())
      .slice(0, evalLimit);
    if (queueRows.length === 0) return;

    const sessionId = ++engine.nextMoveEvalSessionId;
    engine.nextMoveEvalRunning = true;
    updateEngineDebugWindow();
    updateExplorerSortStatus();

    for (let i = 0; i < queueRows.length; i += 1) {
      if (sessionId !== engine.nextMoveEvalSessionId ||
          !engine.evalNextMoves ||
          engine.evalMode !== mode ||
          !state.game ||
          state.game.fen() !== fen) break;
      const row = queueRows[i];
      const uci = String(row.moveUCI || '').toLowerCase();
      if (!uci) continue;
      const cacheKey = getEngineCacheKey(fen, uci, mode);
      const cached = getEngineEvalCacheValue(cacheKey);
      if (cached) {
        applyCompletedExplorerEvaluation(uci, cached);
        continue;
      }
      setRowEngineEvalByUci(uci, '...');
      refreshRenderedEngineEvalCells();
      const evalText = await evaluateMoveUciQuick(fen, uci, {
        depth: evalDepth,
        timeoutMs: mode === 'pro' ? ENGINE_MOVE_EVAL_TIMEOUT_MS : 2200
      });
      if (sessionId !== engine.nextMoveEvalSessionId ||
          !engine.evalNextMoves ||
          engine.evalMode !== mode ||
          !state.game ||
          state.game.fen() !== fen) break;
      setEngineEvalCacheValue(cacheKey, evalText || '-');
      applyCompletedExplorerEvaluation(uci, evalText || '-');
      if (i < queueRows.length - 1) {
        await delay(ENGINE_MOVE_EVAL_GAP_MS);
      }
    }

    if (sessionId === engine.nextMoveEvalSessionId) {
      engine.nextMoveEvalRunning = false;
      updateEngineDebugWindow();
      updateExplorerSortStatus();
    }
  }

  function maybeRunNextMoveEvalQueue() {
    if (!state.engine.evalNextMoves || !state.game) return;
    if (isOpeningDbDepthLimitReached()) {
      cancelNextMoveEvalQueue();
      return;
    }
    const fen = state.game.fen();
    cancelNextMoveEvalQueue();
    void runNextMoveEvalQueue(fen);
  }

  function scheduleEngineReanalyzeForCurrentPosition() {
    const engine = state.engine;
    if (!engine.running || !state.game) {
      if (!engine.running && !engine.paused) {
        setEngineStatus(engine.available ? 'Idle' : (engine.loading ? 'Loading engine...' : 'Idle'));
      }
      maybeRunNextMoveEvalQueue();
      return;
    }
    const fen = state.game.fen();
    if (fen === engine.lastFen) return;
    cancelNextMoveEvalQueue();
    clearEngineDebounce();
    engine.requestId += 1;
    engine.activeRequestId = engine.requestId;
    engine.client?.stop('position-change');
    engine.lastInfo = null;
    engine.lastInfoFen = '';
    engine.lastPvSan = '';
    engine.lastPvUci = [];
    engine.lastBestMove = '';
    engine.pvLines = {};
    setEngineStatus('Analyzing');
    engine.debounceTimer = setTimeout(() => {
      engine.debounceTimer = null;
      startEngineAnalysis({ depth: engine.depth, multiPV: engine.multiPV });
    }, ENGINE_RESTART_DEBOUNCE_MS);
  }

  function updateMoveListFromGame(game, { trackWrite = true } = {}) {
    const formatted = formatMoveList(game);
    const line = formatted || tr('openingdb.startPosition', 'Start position');
    if (els.moveList) els.moveList.value = line;
    if (els.currentLine) {
      if (formatted) setUntranslatedText(els.currentLine, formatted);
      else setLocalizedText(els.currentLine, 'openingdb.startPosition', 'Start position');
    }
    if (trackWrite) state.interactionMetrics.moveListWrites += 1;
  }

  function toPercent(numerator, denominator) {
    const n = Number(numerator) || 0;
    const d = Number(denominator) || 0;
    if (d <= 0) return 0;
    return (n / d) * 100;
  }

  function dominantClass(wPct, dPct, lPct) {
    if (wPct >= dPct && wPct >= lPct) return 'row-win';
    if (dPct >= wPct && dPct >= lPct) return 'row-draw';
    return 'row-loss';
  }

  function canonicalUci(move) {
    if (!move || typeof move !== 'object') return '';
    return `${move.from || ''}${move.to || ''}${move.promotion || ''}`.toLowerCase();
  }

  function buildLegalMaps(game) {
    const legalMoves = game.moves({ verbose: true }) || [];
    const bySan = new Map();
    const byUci = new Map();

    legalMoves.forEach((mv) => {
      const san = String(mv.san || '').trim();
      const uci = canonicalUci(mv);
      if (san) bySan.set(san, mv);
      if (uci) byUci.set(uci, mv);
    });

    return { bySan, byUci };
  }

  function toNumberOrNull(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function getShardSessionCacheKey(shard) {
    const version = String(state.activeDbVersion || DEFAULT_ACTIVE_VERSION || 'v3').toLowerCase();
    return `caissa.openingdb.shard.${version}.${shard}`;
  }

  function getManifestSessionCacheKey(sourceUrl = MANIFEST_URL) {
    return `openingdb_manifest_cache:${MANIFEST_CACHE_SCHEMA}:${encodeURIComponent(String(sourceUrl || MANIFEST_URL))}`;
  }

  function clearLegacyShardSessionCache() {
    try {
      if (!window.sessionStorage) return;
      const keysToDelete = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith('caissa.openingdb.shard.') && !/^caissa\.openingdb\.shard\.v[0-9a-z._-]+\.[0-9a-f]{2}$/i.test(key)) {
          keysToDelete.push(key);
        }
      }
      keysToDelete.forEach((key) => sessionStorage.removeItem(key));
    } catch (_err) {
      // Ignore cache cleanup failures.
    }
  }

  function getDbVersionLabel() {
    if (state.useNodeApi) {
      const strict = state.strictNodeApi ? tr('openingdb.db.strict', ' strict') : '';
      const suffix = tr('openingdb.db.nodeApi', ` (node-api${strict})`, { strict });
      return tr('openingdb.db.version', `DB: ${state.nodeApiVersion || 'v4_sub'}${suffix}`, { version: state.nodeApiVersion || 'v4_sub', suffix });
    }
    const suffix = state.dbVersionFallback ? tr('openingdb.db.fallback', ' (fallback)') : '';
    return tr('openingdb.db.version', `DB: ${state.activeDbVersion}${suffix}`, { version: state.activeDbVersion, suffix });
  }

  function updateTurnPlyLabel(ply) {
    if (!els.turnPly) return;
    const turnLabel = state.game.turn() === 'w'
      ? tr('openingdb.side.white', 'White')
      : tr('openingdb.side.black', 'Black');
    setLocalizedText(els.turnPly, 'openingdb.board.turnPly', `${turnLabel} to move • Ply ${ply} • ${getDbVersionLabel()}`, {
      side: turnLabel,
      ply,
      version: getDbVersionLabel()
    });
  }

  function readManifestFromSession(sourceUrl) {
    try {
      if (!window.sessionStorage) return null;
      const raw = sessionStorage.getItem(getManifestSessionCacheKey(sourceUrl));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const ts = Number(parsed.ts) || 0;
      if (Date.now() - ts > MANIFEST_TTL_MS) return null;
      return parsed.manifest || null;
    } catch (_err) {
      return null;
    }
  }

  function writeManifestToSession(manifest, sourceUrl) {
    try {
      if (!window.sessionStorage) return;
      sessionStorage.setItem(getManifestSessionCacheKey(sourceUrl), JSON.stringify({
        ts: Date.now(),
        manifest
      }));
    } catch (_err) {
      // Ignore cache write errors.
    }
  }

  function getGamesManifestSessionKey() {
    return 'openingdb_games_manifest_cache';
  }

  function getGamesVersionLabel() {
    const version = String(state.gameSearchManifest?.version || state.gameSearchManifest?.activeVersion || state.gamesVersion || 'v1');
    return `Line index: ${version}`;
  }

  function normalizeResultFilterForApi(rawResult) {
    const value = String(rawResult || 'all').toLowerCase();
    if (value === '1-0' || value === 'white') return 'white';
    if (value === '1/2-1/2' || value === 'draw') return 'draw';
    if (value === '0-1' || value === 'black') return 'black';
    return 'all';
  }

  function updateDownloadButtonLabel() {
    if (!els.downloadGamesBtn) return;
    els.downloadGamesBtn.hidden = true;
    els.downloadGamesBtn.disabled = true;
    setLocalizedText(els.downloadGamesBtn, 'openingdb.games.exportUnavailable', 'PGN export unavailable');
  }

  function readGamesManifestFromSession() {
    try {
      if (!window.sessionStorage) return null;
      const raw = sessionStorage.getItem(getGamesManifestSessionKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      const ts = Number(parsed.ts) || 0;
      if (Date.now() - ts > GAMES_MANIFEST_TTL_MS) return null;
      return parsed.manifest || null;
    } catch (_err) {
      return null;
    }
  }

  function writeGamesManifestToSession(manifest) {
    try {
      if (!window.sessionStorage) return;
      sessionStorage.setItem(getGamesManifestSessionKey(), JSON.stringify({
        ts: Date.now(),
        manifest
      }));
    } catch (_err) {
      // Ignore cache write errors.
    }
  }

  function readShardFromSession(shard) {
    try {
      if (!ENABLE_SHARD_SESSION_CACHE) return null;
      if (!window.sessionStorage) return null;
      const raw = sessionStorage.getItem(getShardSessionCacheKey(shard));
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_err) {
      return null;
    }
  }

  function writeShardToSession(shard, payload) {
    try {
      if (!ENABLE_SHARD_SESSION_CACHE) return;
      if (!window.sessionStorage) return;
      sessionStorage.setItem(getShardSessionCacheKey(shard), JSON.stringify(payload));
    } catch (_err) {
      // Ignore cache write errors.
    }
  }

  async function fetchJsonWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { cache: 'force-cache', signal: controller.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch (_err) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchTextWithTimeout(url, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (!res.ok) return null;
      return await res.text();
    } catch (_err) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function renderDatasetFreshness() {
    if (!els.datasetFreshness) return;
    const generated = state.manifestGeneratedAt ? new Date(state.manifestGeneratedAt) : null;
    const locale = openingDbI18n?.getLocale?.() || undefined;
    const dateText = generated && Number.isFinite(generated.getTime())
      ? generated.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' })
      : tr('openingdb.dataset.dateUnavailable', 'date unavailable');
    const fallbackSuffix = state.dbVersionFallback ? tr('openingdb.dataset.fallbackSuffix', ' • fallback') : '';
    setLocalizedText(els.datasetFreshness, 'openingdb.dataset.freshness', `Dataset ${state.activeDbVersion} • ${dateText}${fallbackSuffix}`, {
      version: state.activeDbVersion,
      date: dateText,
      fallback: fallbackSuffix
    });
  }

  function applyManifest(manifest, fallback = false) {
    const m = manifest && typeof manifest === 'object' ? manifest : {};
    const activeVersion = String(m.activeVersion || DEFAULT_ACTIVE_VERSION).trim() || DEFAULT_ACTIVE_VERSION;
    let baseRoot = String(m.baseUrl || DEFAULT_SHARD_ROOT).trim() || DEFAULT_SHARD_ROOT;
    // In production, force same-origin shard path to avoid any cross-origin/CORS path.
    if (!DEV_MODE) {
      baseRoot = `/openingdb/shards/${activeVersion}`;
    }
    const normalizedBase = baseRoot.replace(/\/+$/, '');
    const alreadyVersioned = normalizedBase.toLowerCase().endsWith(`/${activeVersion.toLowerCase()}`);
    const previousBase = String(state.shardBaseUrl || '');
    const previousVersion = String(state.activeDbVersion || '');
    state.activeDbVersion = activeVersion;
    state.dbVersionFallback = !!fallback;
    state.manifestGeneratedAt = String(m.generatedAt || '');
    state.shardBaseUrl = alreadyVersioned ? normalizedBase : `${normalizedBase}/${activeVersion}`;
    renderDatasetFreshness();
    const changed = previousBase !== state.shardBaseUrl || previousVersion !== state.activeDbVersion;
    if (changed) {
      state.openingDbShardCache.clear();
      state.openingDbShardInflight.clear();
      state.openingDbShardMeta.clear();
      state.lastResolvedFenKey = '';
      state.lastRenderedRowsFingerprint = { mode: '', fp: '' };
    }
    debugLog('[OpeningDB] manifest', {
      activeVersion: state.activeDbVersion,
      baseUrl: state.shardBaseUrl,
      shardCount: Number(m.shardCount) || null,
      changed
    });
    clearLegacyShardSessionCache();
  }

  function preferSameOriginManifest(manifest) {
    const m = manifest && typeof manifest === 'object' ? { ...manifest } : {};
    const activeVersion = String(m.activeVersion || DEFAULT_ACTIVE_VERSION).trim() || DEFAULT_ACTIVE_VERSION;
    m.activeVersion = activeVersion;
    m.baseUrl = `/openingdb/shards/${activeVersion}`;
    return m;
  }

  async function loadOpeningDbManifest() {
    // Vercel proxies the canonical manifest at the same-origin path. The local
    // static server does not implement those rewrites, so localhost must read
    // the canonical manifest directly instead of the bundled legacy fixture.
    const siteManifestUrl = MANIFEST_OVERRIDE_URL || (DEV_MODE ? REMOTE_MANIFEST_URL : MANIFEST_URL);
    const cached = readManifestFromSession(siteManifestUrl);
    if (cached) {
      applyManifest(cached, false);
      return { source: 'session-cache', ok: true };
    }

    const siteManifest = await fetchJsonWithTimeout(siteManifestUrl, MANIFEST_FETCH_TIMEOUT_MS);
    if (siteManifest && typeof siteManifest === 'object') {
      const runtimeManifest = DEV_MODE ? siteManifest : preferSameOriginManifest(siteManifest);
      writeManifestToSession(runtimeManifest, siteManifestUrl);
      applyManifest(runtimeManifest, false);
      return {
        source: DEV_MODE && !MANIFEST_OVERRIDE_URL ? 'canonical-remote' : 'site-proxy',
        ok: true
      };
    }

    applyManifest({
      activeVersion: DEFAULT_ACTIVE_VERSION,
      baseUrl: shardBaseUrl
    }, true);
    return { source: 'fallback', ok: false };
  }

  async function loadOpeningDbGamesManifest() {
    state.gamesManifestLoadAttempted = true;
    const cached = readGamesManifestFromSession();
    if (cached && typeof cached === 'object') {
      state.gamesVersion = String(cached.activeVersion || 'v1');
      state.gamesBaseRoot = String(cached.baseUrl || state.gamesBaseRoot).replace(/\/+$/, '');
      state.gamesManifestFallback = false;
      state.gamesManifestLoaded = true;
      return { source: 'session-cache', ok: true };
    }

    const localSiteManifest = await fetchJsonWithTimeout(LOCAL_GAMES_MANIFEST_URL, MANIFEST_FETCH_TIMEOUT_MS);
    if (localSiteManifest && typeof localSiteManifest === 'object') {
      const status = String(localSiteManifest.status || '').toLowerCase();
      if (status === 'pending') {
        state.gamesVersion = String(localSiteManifest.activeVersion || state.gamesVersion || 'v1');
        state.gamesBaseRoot = String(localSiteManifest.baseUrl || state.gamesBaseRoot).replace(/\/+$/, '');
        state.gamesManifestFallback = true;
        state.gamesManifestLoaded = true;
        return { source: 'local-site-pending', ok: true };
      }
      writeGamesManifestToSession(localSiteManifest);
      state.gamesVersion = String(localSiteManifest.activeVersion || 'v1');
      state.gamesBaseRoot = String(localSiteManifest.baseUrl || state.gamesBaseRoot).replace(/\/+$/, '');
      state.gamesManifestFallback = false;
      state.gamesManifestLoaded = true;
      return { source: 'local-site-manifest', ok: true };
    }

    const remote = await fetchJsonWithTimeout(REMOTE_GAMES_MANIFEST_URL, MANIFEST_FETCH_TIMEOUT_MS);
    if (remote && typeof remote === 'object') {
      writeGamesManifestToSession(remote);
      state.gamesVersion = String(remote.activeVersion || 'v1');
      state.gamesBaseRoot = String(remote.baseUrl || state.gamesBaseRoot).replace(/\/+$/, '');
      state.gamesManifestFallback = false;
      state.gamesManifestLoaded = true;
      return { source: 'remote', ok: true };
    }

    const local = await fetchJsonWithTimeout('/data/openingdb_games/manifest.json', MANIFEST_FETCH_TIMEOUT_MS);
    if (local && typeof local === 'object') {
      state.gamesVersion = String(local.activeVersion || 'v1');
      state.gamesBaseRoot = String(local.baseUrl || state.gamesBaseRoot).replace(/\/+$/, '');
      state.gamesManifestFallback = false;
      state.gamesManifestLoaded = true;
      return { source: 'local-manifest', ok: true };
    }

    state.gamesVersion = 'v1';
    state.gamesBaseRoot = '/openingdb/games';
    state.gamesManifestFallback = true;
    state.gamesManifestLoaded = false;
    return { source: 'fallback', ok: false };
  }

  async function ensureGamesManifestLoaded() {
    if (state.gamesManifestLoaded) return { ok: true, source: 'cached' };
    if (state.gamesManifestLoadAttempted && state.gamesManifestFallback) {
      setGamesStatus('Individual-game PGN data is not available in the current dataset.');
      return { ok: false, source: 'fallback-cached' };
    }
    const result = await loadOpeningDbGamesManifest();
    if (!result || !result.ok) {
      setGamesStatus('Individual-game PGN data is not available in the current dataset.');
      return { ok: false, source: result?.source || 'fallback' };
    }
    return { ok: true, source: result.source || 'remote' };
  }

  async function loadGamesShard(shard) {
    if (!/^[0-9a-f]{2}$/.test(String(shard || ''))) return null;
    if (state.gamesShardCache.has(shard)) return state.gamesShardCache.get(shard);

    const remoteUrl = `${state.gamesBaseRoot}/${state.gamesVersion}/shards/${shard}.json`;
    let payload = await fetchJsonWithTimeout(remoteUrl, GAMES_FETCH_TIMEOUT_MS);
    if (!payload || typeof payload !== 'object') {
      payload = await fetchJsonWithTimeout(`/data/openingdb_games/${state.gamesVersion}/shards/${shard}.json`, GAMES_FETCH_TIMEOUT_MS);
    }
    state.gamesShardCache.set(shard, payload || null);
    return payload || null;
  }

  async function loadGamesCatalogPrefix(prefix) {
    if (!/^[0-9a-f]{2}$/.test(String(prefix || ''))) return null;
    if (state.gamesCatalogCache.has(prefix)) return state.gamesCatalogCache.get(prefix);

    const remoteUrl = `${state.gamesBaseRoot}/${state.gamesVersion}/catalog/${prefix}.json`;
    let payload = await fetchJsonWithTimeout(remoteUrl, GAMES_FETCH_TIMEOUT_MS);
    if (!payload || typeof payload !== 'object') {
      payload = await fetchJsonWithTimeout(`/data/openingdb_games/${state.gamesVersion}/catalog/${prefix}.json`, GAMES_FETCH_TIMEOUT_MS);
    }
    state.gamesCatalogCache.set(prefix, payload || null);
    return payload || null;
  }

  function buildPgnUrl(gameId) {
    return `${state.gamesBaseRoot}/${state.gamesVersion}/pgn/${gameId}.pgn`;
  }

  function prefetchShard(shard) {
    if (!/^[0-9a-f]{2}$/.test(String(shard || ''))) return;
    if (state.openingDbShardCache.has(shard)) return;
    setTimeout(() => {
      loadOpeningDbShard(shard).catch(() => {});
    }, SHARD_PREFETCH_DELAY_MS);
  }

  function scheduleOpeningDbPrefetch() {
    try {
      const startFen = normalizeFenForHash(new Chess().fen());
      const startHash = hashFen(startFen);
      const startShard = startHash.slice(0, 2).toLowerCase();
      prefetchShard(startShard);
    } catch (_err) {
      // Prefetch is best effort.
    }
  }

  async function loadOpeningDbShard(shard) {
    if (!/^[0-9a-f]{2}$/.test(shard)) return null;
    if (state.useNodeApi && state.strictNodeApi) {
      if (DEBUG) {
        console.debug('[OpeningDB] shard fallback blocked (strictNodeApi=1)', {
          shardId: shard
        });
      }
      return null;
    }

    if (state.openingDbShardCache.has(shard)) {
      openingDbDebugState.counters.shardCacheMemoryHits += 1;
      const cached = state.openingDbShardCache.get(shard);
      touchOpeningDbShardCache(shard, cached);
      return cached;
    }

    if (state.openingDbShardInflight.has(shard)) {
      return state.openingDbShardInflight.get(shard);
    }

    const fromSession = readShardFromSession(shard);
    if (fromSession && typeof fromSession === 'object') {
      openingDbDebugState.counters.shardCacheSessionHits += 1;
      touchOpeningDbShardCache(shard, fromSession);
      return fromSession;
    }

    const loadPromise = (async () => {
      try {
        const activeBase = state.shardBaseUrl || SHARD_BASE;
        const remoteUrl = `${activeBase}/${shard}.json`;
        const { payload, fetchMs, parseMs, bytes } = await fetchOpeningDbShardPayload(remoteUrl, SHARD_FETCH_TIMEOUT_MS);
        openingDbDebugState.counters.shardFetchCount += 1;
        openingDbDebugState.counters.shardFetchMsTotal += fetchMs;
        openingDbDebugState.counters.shardParseMsTotal += parseMs;
        openingDbDebugState.counters.shardBytesTotal += bytes;
        if (!payload) {
          openingDbDebugState.counters.shardFetchMisses += 1;
          state.openingDbShardErrors.add(shard);
        } else {
          state.openingDbShardErrors.delete(shard);
        }
        if (payload) {
          touchOpeningDbShardCache(shard, payload, { bytes });
          writeShardToSession(shard, payload);
        } else {
          state.openingDbShardCache.delete(shard);
          state.openingDbShardMeta.delete(shard);
        }
        setOpeningDbDebugLast({
          shardId: shard,
          shardFetchMs: Number(fetchMs.toFixed(2)),
          shardParseMs: Number(parseMs.toFixed(2)),
          shardBytes: bytes,
          inMemoryShards: state.openingDbShardCache.size,
          shardSource: 'network',
          shardEntries: null
        });
        debugLog('[OpeningDB][perf] shardLoaded', {
          shardId: shard,
          shardFetchMs: Number(fetchMs.toFixed(2)),
          shardParseMs: Number(parseMs.toFixed(2)),
          shardBytes: bytes,
          inMemoryShards: state.openingDbShardCache.size
        });
        recordBenchShardSample({
          fetchMs,
          parseMs,
          bytes
        });
        return payload;
      } catch (_err) {
        openingDbDebugState.counters.shardFetchMisses += 1;
        state.openingDbShardErrors.add(shard);
        state.openingDbShardCache.delete(shard);
        state.openingDbShardMeta.delete(shard);
        setOpeningDbDebugLast({
          shardId: shard,
          shardSource: 'network_error'
        });
        return null;
      } finally {
        state.openingDbShardInflight.delete(shard);
      }
    })();

    state.openingDbShardInflight.set(shard, loadPromise);
    return loadPromise;
  }

  function prefetchLikelyNextShards(rows) {
    if (!Array.isArray(rows) || rows.length === 0 || !state.game || PREFETCH_NEXT_SHARDS_LIMIT <= 0) return;
    const baseFen = state.game.fen();
    const picked = new Set();
    for (const row of rows.slice(0, PREFETCH_NEXT_SHARDS_LIMIT)) {
      const moveObj = uciToMoveObject(row?.moveUCI || '');
      if (!moveObj) continue;
      try {
        const clone = new Chess(baseFen);
        const legal = clone.move(moveObj);
        if (!legal) continue;
        const nextHash = hashFen(normalizeFenForHash(clone.fen()));
        const nextShard = String(nextHash || '').slice(0, 2).toLowerCase();
        if (!/^[0-9a-f]{2}$/.test(nextShard)) continue;
        if (picked.has(nextShard)) continue;
        picked.add(nextShard);
        if (state.openingDbShardCache.has(nextShard) || state.openingDbShardInflight.has(nextShard)) continue;
        prefetchShard(nextShard);
      } catch (_err) {
        // Best-effort.
      }
    }
  }

  function extractRawCandidates(entry) {
    if (!entry || typeof entry !== 'object') return [];

    if (Array.isArray(entry.moves)) return entry.moves;
    if (Array.isArray(entry.continuations)) return entry.continuations;
    if (Array.isArray(entry.candidates)) return entry.candidates;
    if (Array.isArray(entry.rows)) return entry.rows;

    return [];
  }

  function findNextMoveFromSequence(tokens, ply, legalBySan, legalByUci) {
    if (!Array.isArray(tokens) || tokens.length === 0) return { san: '', uci: '', preview: '' };

    const preview = tokens.join(' ').trim();

    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      const sanToken = normalizeSanToken(token);
      const uciToken = sanitizeMoveCellToken(String(token || '')).toLowerCase();

      if (sanToken && legalBySan.has(sanToken)) {
        const legal = legalBySan.get(sanToken);
        return { san: sanToken, uci: canonicalUci(legal), preview };
      }

      if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uciToken) && legalByUci.has(uciToken)) {
        const legal = legalByUci.get(uciToken);
        return { san: String(legal.san || '').trim(), uci: uciToken, preview };
      }
    }

    const fallback = sanitizeMoveCellToken(tokens[ply] || tokens[0] || '');
    return {
      san: normalizeSanToken(fallback),
      uci: /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(String(fallback).toLowerCase()) ? String(fallback).toLowerCase() : '',
      preview
    };
  }

  function normalizeCandidateRow(candidate, context) {
    const raw = candidate && typeof candidate === 'object' ? candidate : {};

    const lineMoves = splitMoveSequence(raw.lineMoves || raw.movesLine || raw.pgnLine || raw.line || raw.pgn || raw.movesText || '');
    const sequenceHit = findNextMoveFromSequence(lineMoves, context.ply, context.legalBySan, context.legalByUci);

    const directSan = normalizeSanToken(raw.moveSAN || raw.san || raw.move || '');
    const directUci = sanitizeMoveCellToken(raw.moveUCI || raw.uci || '').toLowerCase();

    let moveSAN = '';
    let moveUCI = '';
    const directSanLegal = directSan && context.legalBySan.has(directSan);
    const directUciLegal = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(directUci) && context.legalByUci.has(directUci);

    if (directSanLegal) {
      moveSAN = directSan;
      moveUCI = canonicalUci(context.legalBySan.get(directSan));
    } else if (directUciLegal) {
      moveUCI = directUci;
      moveSAN = String(context.legalByUci.get(directUci).san || '').trim();
    } else if (sequenceHit.san || sequenceHit.uci) {
      moveSAN = sequenceHit.san;
      moveUCI = sequenceHit.uci;
    } else if (directSan) {
      moveSAN = sanitizeMoveCellToken(directSan);
    } else if (directUci) {
      moveUCI = directUci;
    }

    const n = toNumberOrNull(raw.games) ?? toNumberOrNull(raw.count) ?? toNumberOrNull(raw.n) ?? 0;
    const w = toNumberOrNull(raw.whiteWins) ?? toNumberOrNull(raw.w) ?? toNumberOrNull(raw.winsCount) ?? 0;
    const d = toNumberOrNull(raw.drawsCount) ?? toNumberOrNull(raw.d) ?? toNumberOrNull(raw.drawCount) ?? 0;
    const l = toNumberOrNull(raw.blackWins) ?? toNumberOrNull(raw.l) ?? toNumberOrNull(raw.lossesCount) ?? 0;
    const sample = w + d + l;

    const winsPct = sample > 0 ? toPercent(w, sample) : (toNumberOrNull(raw.wins) ?? 0);
    const drawsPct = sample > 0 ? toPercent(d, sample) : (toNumberOrNull(raw.draws) ?? 0);
    const lossesPct = sample > 0 ? toPercent(l, sample) : (toNumberOrNull(raw.losses) ?? 0);
    const value = toNumberOrNull(raw.value) ?? (sample > 0 ? ((w + 0.5 * d) / sample) * 100 : 0);

    return {
      moveSAN: sanitizeMoveCellToken(moveSAN),
      moveUCI: sanitizeMoveCellToken(moveUCI),
      games: n,
      wins: winsPct,
      draws: drawsPct,
      losses: lossesPct,
      value,
      elo: toNumberOrNull(raw.avgElo) ?? toNumberOrNull(raw.elo) ?? null,
      perf: raw.perf || null,
      year: raw.year || raw.lastYear || raw.lastYearSeen || null,
      w,
      d,
      l,
      hasData: n > 0 && sample > 0,
      preview: sequenceHit.preview || ''
    };
  }

  function normalizeContinuations(rawCandidates, context) {
    const normalized = [];
    const seen = new Set();

    (rawCandidates || []).forEach((candidate) => {
      const row = normalizeCandidateRow(candidate, context);
      const moveToken = row.moveSAN || row.moveUCI;
      if (!moveToken) return;

      // Hard rule: Move column must stay 1 ply only.
      const firstOnly = sanitizeMoveCellToken(moveToken);
      if (!firstOnly) return;

      const dedupeKey = (row.moveUCI || row.moveSAN).toLowerCase();
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      row.moveSAN = sanitizeMoveCellToken(row.moveSAN);
      row.moveUCI = sanitizeMoveCellToken(row.moveUCI);
      normalized.push(row);
    });

    normalized.sort((a, b) => {
      if (b.games !== a.games) return b.games - a.games;
      return (b.value || 0) - (a.value || 0);
    });

    return normalized;
  }

  function getExplorerMoveIdentity(row) {
    return String(row?.moveUCI || row?.uci || row?.moveSAN || row?.san || '').trim().toLowerCase();
  }

  function sortExplorerRows(rows, options = {}) {
    const mode = String(options.mode || 'popularity').toLowerCase() === 'engine' ? 'engine' : 'popularity';
    const turn = options.turn === 'b' ? 'b' : 'w';
    const popularityRows = Array.isArray(rows) ? rows.slice() : [];
    popularityRows.sort((a, b) => {
      const gamesA = Number(a?.games) || 0;
      const gamesB = Number(b?.games) || 0;
      if (gamesB !== gamesA) return gamesB - gamesA;
      return String(a?.moveSAN || a?.moveUCI || '').localeCompare(String(b?.moveSAN || b?.moveUCI || ''));
    });
    if (mode !== 'engine') return popularityRows;

    return popularityRows
      .map((row, index) => ({ row, index, score: parseExplorerEngineEval(getEngineEvalText(row)) }))
      .sort((a, b) => {
        const aEvaluated = a.score !== null;
        const bEvaluated = b.score !== null;
        if (aEvaluated && bEvaluated && a.score !== b.score) {
          return turn === 'b' ? a.score - b.score : b.score - a.score;
        }
        if (aEvaluated !== bEvaluated) return aEvaluated ? -1 : 1;
        return a.index - b.index;
      })
      .map((entry) => entry.row);
  }

  function parseExplorerEngineEval(value) {
    const text = String(value || '').trim();
    if (!text || text === '-' || text === '...') return null;
    const mate = text.match(/^(-?)M(\d+)$/i);
    if (mate) {
      const distance = Math.max(0, Number(mate[2]) || 0);
      return mate[1] ? (-1000000 + distance) : (1000000 - distance);
    }
    if (!/^[+-]?\d+(?:\.\d+)?$/.test(text)) return null;
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : null;
  }

  function getExplorerSourceRows() {
    if (isMobileExplorer() && state.explorerSortMode === 'popularity') {
      return state.latestPopularRows.filter((row) => (Number(row?.games) || 0) > 0);
    }
    return state.latestPopularRows.length > 0
      ? state.latestPopularRows
      : state.latestAllLegalRows;
  }

  function getExplorerDisplayRows(rows = getExplorerSourceRows()) {
    return sortExplorerRows(rows, {
      mode: state.explorerSortMode,
      turn: state.game?.turn?.() || 'w'
    });
  }

  function isMobileExplorer() {
    return window.matchMedia?.('(max-width: 640px)').matches ?? window.innerWidth <= 640;
  }

  let mobileDataRelocations = null;

  function initializeMobileDataRegion() {
    if (!els.mobileDataRegion || mobileDataRelocations) return;
    const nodes = [els.statsTableWrap, els.sortSelector, els.explorerSortStatus, els.explorerLegend]
      .filter(Boolean);
    mobileDataRelocations = nodes.map((node, index) => {
      const marker = document.createComment(`openingdb-mobile-data-origin-${index}`);
      node.parentNode?.insertBefore(marker, node);
      return { node, marker };
    });

    const query = window.matchMedia?.('(max-width: 640px)');
    const sync = () => {
      const compact = query?.matches ?? window.innerWidth <= 640;
      els.mobileDataRegion.hidden = !compact;
      mobileDataRelocations.forEach(({ node, marker }) => {
        if (compact) {
          els.mobileDataRegion.append(node);
        } else if (marker.parentNode) {
          marker.parentNode.insertBefore(node, marker.nextSibling);
        }
      });
    };
    query?.addEventListener?.('change', sync);
    sync();
  }

  function arrowSquarePoint(square) {
    const file = String(square || '')[0]?.charCodeAt(0) - 97;
    const rank = Number(String(square || '')[1]);
    if (file < 0 || file > 7 || rank < 1 || rank > 8) return null;
    if (state.boardFlipped) return { x: 7 - file + .5, y: rank - .5 };
    return { x: file + .5, y: 8.5 - rank };
  }

  function renderMobileEngineArrows() {
    if (!els.moveArrows) return;
    els.moveArrows.replaceChildren();
    if (!isMobileExplorer() || state.explorerSortMode !== 'engine') return;
    const evaluated = getExplorerDisplayRows()
      .filter((row) => parseExplorerEngineEval(getEngineEvalText(row)) !== null)
      .slice(0, 3);
    evaluated.forEach((row, index) => {
      const uci = String(row?.moveUCI || row?.uci || '').trim().toLowerCase();
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return;
      const start = arrowSquarePoint(uci.slice(0, 2));
      const end = arrowSquarePoint(uci.slice(2, 4));
      if (!start || !end) return;
      const shorten = .18;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(start.x));
      line.setAttribute('y1', String(start.y));
      line.setAttribute('x2', String(end.x + ((start.x - end.x) * shorten)));
      line.setAttribute('y2', String(end.y + ((start.y - end.y) * shorten)));
      line.setAttribute('class', index === 0 ? 'is-primary' : 'is-secondary');
      line.setAttribute('data-move-uci', uci);
      els.moveArrows.append(line);
    });
  }

  function getExplorerEvaluationCoverage() {
    const sourceRows = sortExplorerRows(getExplorerSourceRows());
    const limit = state.engine.evalMode === 'pro' ? ENGINE_MOVE_EVAL_PRO_LIMIT : ENGINE_MOVE_EVAL_FAST_LIMIT;
    const candidates = sourceRows.slice(0, limit);
    const evaluated = candidates.filter((row) => parseExplorerEngineEval(getEngineEvalText(row)) !== null).length;
    const pending = candidates.filter((row) => getEngineEvalText(row) === '...').length;
    return {
      total: sourceRows.length,
      candidateCount: candidates.length,
      evaluated,
      pending,
      limit,
      profile: state.engine.evalMode === 'pro'
        ? tr('openingdb.explorer.pro', 'Pro')
        : tr('openingdb.explorer.fast', 'Fast')
    };
  }

  function renderExplorerSortControls() {
    const engineSelected = state.explorerSortMode === 'engine';
    if (els.sortPopularityBtn) {
      els.sortPopularityBtn.classList.toggle('active', !engineSelected);
      els.sortPopularityBtn.setAttribute('aria-pressed', String(!engineSelected));
    }
    if (els.sortEngineBtn) {
      els.sortEngineBtn.classList.toggle('active', engineSelected);
      els.sortEngineBtn.setAttribute('aria-pressed', String(engineSelected));
    }
  }

  function updateExplorerSortStatus() {
    renderExplorerSortControls();
    if (!els.explorerSortStatus) return;
    if (state.explorerSortMode !== 'engine') {
      if (state.engine.evalNextMoves) {
        setLocalizedText(els.explorerSortStatus, 'openingdb.sort.popularityWithScores', 'Popularity order. Engine scores are shown without changing database frequency order.');
      } else {
        setLocalizedText(els.explorerSortStatus, 'openingdb.explorer.popularityStatus', 'Popularity order. Moves are sorted by database game frequency.');
      }
      return;
    }

    const coverage = getExplorerEvaluationCoverage();
    const side = state.game?.turn?.() === 'b'
      ? tr('openingdb.side.black', 'Black')
      : tr('openingdb.side.white', 'White');
    const outsideCoverage = Math.max(0, coverage.total - coverage.candidateCount);
    const incomplete = coverage.evaluated < coverage.candidateCount || outsideCoverage > 0;
    if (incomplete) {
      const pendingText = coverage.pending > 0
        ? tr('openingdb.sort.pending', ` ${coverage.pending} pending.`, { count: coverage.pending })
        : '';
      const limitText = outsideCoverage > 0
        ? tr('openingdb.sort.outside', ` ${outsideCoverage} moves are outside the ${coverage.profile} ${coverage.limit}-candidate coverage.`, {
            count: outsideCoverage,
            profile: coverage.profile,
            limit: coverage.limit
          })
        : '';
      setLocalizedText(els.explorerSortStatus, 'openingdb.sort.engineIncomplete', `Engine order is incomplete: ${coverage.evaluated} of ${coverage.candidateCount} candidates evaluated.${pendingText}${limitText} Unevaluated moves remain in popularity order.`, {
        evaluated: coverage.evaluated,
        candidates: coverage.candidateCount,
        pending: pendingText,
        outside: limitText
      });
      return;
    }
    setLocalizedText(els.explorerSortStatus, 'openingdb.sort.engineComplete', `Engine order complete for ${coverage.evaluated} candidates. Best move for ${side} to move is first.`, {
      evaluated: coverage.evaluated,
      side
    });
  }

  function getExplorerOrderSignature() {
    return getExplorerDisplayRows().map(getExplorerMoveIdentity).join('|');
  }

  function applyCompletedExplorerEvaluation(uci, evalText) {
    const before = getExplorerOrderSignature();
    setRowEngineEvalByUci(uci, evalText);
    const after = getExplorerOrderSignature();
    if (state.explorerSortMode === 'engine' && before !== after) {
      renderExplorerRows();
    } else {
      refreshRenderedEngineEvalCells();
    }
  }

  function renderExplorerRows() {
    if (isOpeningDbDepthLimitReached()) {
      renderOpeningDbDepthLimit();
      return;
    }
    const focusedMove = document.activeElement?.closest?.('[data-move-uci]');
    const focusedUci = String(focusedMove?.getAttribute('data-move-uci') || '').trim().toLowerCase();
    renderStatsRows(getExplorerDisplayRows());
    refreshRenderedEngineEvalCells();
    if (focusedUci) {
      const nextFocus = Array.from(els.statsBody?.querySelectorAll('[data-move-uci]') || [])
        .find((button) => String(button.getAttribute('data-move-uci') || '').trim().toLowerCase() === focusedUci);
      nextFocus?.focus({ preventScroll: true });
    }
  }

  function setExplorerSortMode(mode) {
    const nextMode = String(mode || '').toLowerCase() === 'engine' ? 'engine' : 'popularity';
    state.explorerSortMode = nextMode;
    if (nextMode === 'engine' && !state.engine.evalNextMoves) {
      state.engine.evalNextMoves = true;
      persistQuickEvalPreference(true);
      if (els.quickEvalToggle) els.quickEvalToggle.checked = true;
    }
    if (state.engine.evalNextMoves) {
      applyEngineEvalCacheToRows(getExplorerSourceRows(), state.game ? state.game.fen() : '');
    }
    renderExplorerRows();
    if (nextMode === 'engine' && state.engine.evalNextMoves && !state.engine.nextMoveEvalRunning) {
      maybeRunNextMoveEvalQueue();
    }
    renderEnginePanel();
  }

  function buildAllLegalRowsFromGame(game) {
    if (!game || typeof game.moves !== 'function') return [];
    const legalMoves = game.moves({ verbose: true }) || [];
    return sortExplorerRows(legalMoves.map((mv) => {
      const isObj = mv && typeof mv === 'object';
      const san = sanitizeMoveCellToken(isObj ? (mv.san || '') : String(mv || ''));
      const uci = isObj ? canonicalUci(mv) : '';
      return {
        moveSAN: san,
        moveUCI: uci,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        value: null,
        elo: null,
        perf: null,
        year: null,
        w: 0,
        d: 0,
        l: 0,
        preview: '',
        hasData: false
      };
    }));
  }

  function mergeLegalMovesWithStats(game, candidateRows) {
    const legalRows = buildAllLegalRowsFromGame(game);
    const byUci = new Map();
    const bySan = new Map();
    (candidateRows || []).forEach((row) => {
      if (!row || typeof row !== 'object') return;
      const uci = sanitizeMoveCellToken(row.moveUCI || row.uci || '').toLowerCase();
      const san = sanitizeMoveCellToken(row.moveSAN || row.san || '');
      if (uci) byUci.set(uci, row);
      if (san) bySan.set(san, row);
    });

    const merged = legalRows.map((base) => {
      const uci = sanitizeMoveCellToken(base.moveUCI || '').toLowerCase();
      const san = sanitizeMoveCellToken(base.moveSAN || '');
      const found = (uci ? byUci.get(uci) : null) || (san ? bySan.get(san) : null) || null;
      if (!found) return base;
      return {
        ...base,
        ...found,
        moveSAN: sanitizeMoveCellToken(found.moveSAN || san || base.moveSAN),
        moveUCI: sanitizeMoveCellToken(found.moveUCI || uci || base.moveUCI).toLowerCase(),
        hasData: found.hasData !== false && (Number(found.games) || 0) > 0
      };
    });

    const withData = merged.filter((row) => row.hasData);
    return {
      allLegal: sortExplorerRows(merged),
      popular: sortExplorerRows(withData)
    };
  }

  function updateCoverageBadge(hasDataCount, totalLegal) {
    if (!els.coverageBadge) return;
    const withData = Number(hasDataCount) || 0;
    const total = Number(totalLegal) || 0;
    setLocalizedText(els.coverageBadge, 'openingdb.coverage', `${withData}/${total} moves have database statistics`, { withData, total });
  }

  function getPlyFromFen(fen) {
    const parts = String(fen || '').trim().split(/\s+/);
    const fullmove = Math.max(1, Number.parseInt(parts[5] || '1', 10) || 1);
    return ((fullmove - 1) * 2) + (parts[1] === 'b' ? 1 : 0);
  }

  function getOpeningDbPly(game = state.game) {
    if (!game || typeof game.history !== 'function') return Number(state.openingDbBasePly) || 0;
    return (Number(state.openingDbBasePly) || 0) + game.history({ verbose: false }).length;
  }

  function isOpeningDbDepthLimitReached(game = state.game) {
    return getOpeningDbPly(game) >= OPENINGDB_MAX_PLIES;
  }

  function renderOpeningDbDepthLimit() {
    cancelNextMoveEvalQueue();
    if (state.nodeApiController) {
      try {
        state.nodeApiController.abort();
      } catch (_err) {
        // Best-effort cancellation.
      }
      state.nodeApiController = null;
    }
    state.latestAllLegalRows = [];
    state.latestPopularRows = [];
    state.currentRows = [];
    state.lastRenderedRowsFingerprint = { mode: '', fp: '' };
    state.rowDiagnostics.sourceAllLegalCount = 0;
    state.rowDiagnostics.sourcePopularCount = 0;
    state.rowDiagnostics.renderedCount = 0;
    state.rowDiagnostics.mode = 'explorer';
    state.rowDiagnostics.matchLevel = 'depth_limit';
    renderMobileEngineArrows();
    if (els.statsBody) {
      els.statsBody.innerHTML = `<tr><td colspan="4" class="openingdb-empty">${escapeHtml(tr('openingdb.depthLimit', OPENINGDB_DEPTH_LIMIT_MESSAGE, { move: OPENINGDB_MAX_FULLMOVES }))}</td></tr>`;
    }
    setLocalizedText(els.lookupStatus, 'openingdb.depthLimit', OPENINGDB_DEPTH_LIMIT_MESSAGE, { move: OPENINGDB_MAX_FULLMOVES });
    setMatchBadge('depth limit');
    updateCoverageBadge(0, 0);
    renderRowDiagnostics();
  }

  function rowFingerprint(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return '';
    return rows.map((row) => `${row.moveUCI || ''}:${row.games || 0}:${row.wins || 0}:${row.draws || 0}:${row.losses || 0}:${getEngineEvalText(row)}`).join('|');
  }

  function rowsNeedRender(rows) {
    const next = {
      mode: `explorer:${state.explorerSortMode}:${state.explorerDataStatus}:${state.engine.evalNextMoves ? 'scores' : 'no-scores'}`,
      fp: rowFingerprint(rows)
    };
    const prev = state.lastRenderedRowsFingerprint || { mode: '', fp: '' };
    const shouldRender = next.mode !== prev.mode || next.fp !== prev.fp;
    state.lastRenderedRowsFingerprint = next;
    return shouldRender;
  }

  function touchOpeningDbShardCache(shard, payload, meta = null) {
    if (state.openingDbShardCache.has(shard)) state.openingDbShardCache.delete(shard);
    state.openingDbShardCache.set(shard, payload);
    if (meta && typeof meta === 'object') {
      state.openingDbShardMeta.set(shard, {
        bytes: Number(meta.bytes) || 0,
        fetchedAt: Date.now()
      });
    }

    while (state.openingDbShardCache.size > OPENINGDB_MAX_SHARDS_IN_MEMORY) {
      const oldestShard = state.openingDbShardCache.keys().next().value;
      if (!oldestShard) break;
      state.openingDbShardCache.delete(oldestShard);
      state.openingDbShardMeta.delete(oldestShard);
      debugLog('[OpeningDB][perf] shardEvicted', {
        shardId: oldestShard,
        inMemoryShards: state.openingDbShardCache.size
      });
    }
  }

  async function fetchOpeningDbShardPayload(remoteUrl, timeoutMs) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const fetchStartedAt = performance.now();
    try {
      const res = await fetch(remoteUrl, { cache: 'force-cache', signal: controller.signal });
      if (!res.ok) return { payload: null, fetchMs: performance.now() - fetchStartedAt, parseMs: 0, bytes: 0 };
      const rawText = await res.text();
      const fetchMs = performance.now() - fetchStartedAt;
      const parseStartedAt = performance.now();
      const parsed = JSON.parse(rawText);
      const parseMs = performance.now() - parseStartedAt;
      return {
        payload: parsed && typeof parsed === 'object' ? parsed : null,
        fetchMs,
        parseMs,
        bytes: rawText.length
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  function renderRowDiagnostics() {
    if (!els.rowsDiag) return;
    const diag = state.rowDiagnostics || {};
    const modeLabel = 'Explorer';
    const sourceCount = Number(diag.sourcePopularCount) > 0
      ? Number(diag.sourcePopularCount)
      : (Number(diag.sourceAllLegalCount) || 0);
    const renderedCount = Number(diag.renderedCount) || 0;
    const matchLevel = String(diag.matchLevel || 'none');
    setLocalizedText(els.rowsDiag, 'openingdb.rowsDiagnostics', `Rows rendered: ${renderedCount} / Source rows: ${sourceCount} / Mode: ${modeLabel} / matchLevel: ${matchLevel}`, {
      rendered: renderedCount,
      source: sourceCount,
      matchLevel
    });
    debugLog('[OpeningDB] rows', {
      sourceCount,
      renderedCount,
      mode: modeLabel,
      matchLevel
    });
  }

  function renderStatsRows(rows) {
    if (!els.statsBody) return;

    const mobilePopularity = isMobileExplorer() && state.explorerSortMode === 'popularity';
    if (mobilePopularity && Array.isArray(rows)) {
      rows = rows.filter((row) => (Number(row?.games) || 0) > 0);
    }

    const statusOnly = state.explorerDataStatus === 'loading' || state.explorerDataStatus === 'unavailable';
    if ((!Array.isArray(rows) || rows.length === 0) && !mobilePopularity && !statusOnly) {
      if (state.game) {
        const fallbackRows = buildAllLegalRowsFromGame(state.game).slice(0, OPENINGDB_COMPACT_ROW_LIMIT);
        if (fallbackRows.length > 0) {
          state.currentRows = fallbackRows;
          rows = fallbackRows;
        }
      }
    }

    if (!Array.isArray(rows) || rows.length === 0) {
      state.currentRows = [];
      renderMobileEngineArrows();
      const message = state.explorerDataStatus === 'loading'
        ? tr('openingdb.explorer.loading', 'Loading continuation data…')
        : state.explorerDataStatus === 'unavailable'
          ? tr('openingdb.explorer.unavailable', 'Database unavailable. Check your connection and try again.')
          : mobilePopularity
            ? tr('openingdb.noDatabaseMoves', 'No database continuations are available for this position.')
            : tr('openingdb.noLegalMoves', 'No legal continuations are available in this position.');
      els.statsBody.innerHTML = `<tr><td colspan="4" class="openingdb-empty">${message}</td></tr>`;
      state.rowDiagnostics.renderedCount = 0;
      state.rowDiagnostics.mode = 'explorer';
      renderRowDiagnostics();
      return;
    }

    const displayLimit = isMobileExplorer() ? OPENINGDB_MOBILE_ROW_LIMIT : OPENINGDB_WIDE_ROW_LIMIT;
    rows = rows.slice(0, displayLimit);
    const currentPly = state.game && typeof state.game.history === 'function'
      ? state.game.history({ verbose: false }).length
      : 0;
    state.currentRows = rows.slice();
    state.rowDiagnostics.renderedCount = state.currentRows.length;
    state.rowDiagnostics.mode = 'explorer';
    const rowsHtml = rows.map((row, idx) => {
      const n = Number(row.games) || 0;
      const wPct = Number(row.wins) || 0;
      const dPct = Number(row.draws) || 0;
      const lPct = Number(row.losses) || 0;
      const hasData = !!row.hasData;
      const moveText = sanitizeMoveCellToken(row.moveSAN || row.moveUCI || 'TBD') || 'TBD';
      const prefixed = formatPrefixedSAN({ ply: currentPly, sanForCandidateMove: row.moveSAN || row.moveUCI || moveText });
      const moveLabel = `${prefixed.prefix}${prefixed.san}`.trim();
      const moveUci = String(row.moveUCI || row.uci || '').trim().toLowerCase();
      const playLabel = tr('openingdb.moves.play', `Play ${moveLabel}`, { move: moveLabel });
      const moveCellHtml = `<button class="openingdb-move-action" type="button" data-move-index="${idx}" data-move-uci="${escapeHtml(moveUci)}" aria-label="${escapeHtml(playLabel)}"><span class="movePrefix">${escapeHtml(prefixed.prefix)}</span><span class="moveSan">${escapeHtml(prefixed.san)}</span></button>`;
      const title = row.preview && row.preview !== moveText ? ` title="${escapeHtml(row.preview)}"` : '';
      const wdlTitle = `W:${wPct.toFixed(1)} D:${dPct.toFixed(1)} L:${lPct.toFixed(1)}`;
      const rowClass = hasData ? dominantClass(wPct, dPct, lPct) : 'row-nodata';
      const engineEval = state.engine.evalNextMoves ? getEngineEvalText(row) : '-';
      const engineClass = engineEval === '...' ? 'col-engine is-pending' : 'col-engine';
      const engineAriaLabel = engineEval === '...'
        ? tr('openingdb.engine.evalPending', 'Engine evaluation pending')
        : (engineEval === '-'
          ? tr('openingdb.engine.notEvaluated', 'Not evaluated')
          : tr('openingdb.engine.evalValue', `Engine evaluation ${engineEval}`, { value: engineEval }));
      const wdlCell = hasData
        ? `<div class="wdb-bar" title="${wdlTitle}" role="img" aria-label="${escapeHtml(tr('openingdb.wdlAria', `White wins ${wPct.toFixed(1)} percent, draws ${dPct.toFixed(1)} percent, Black wins ${lPct.toFixed(1)} percent`, { white: wPct.toFixed(1), draw: dPct.toFixed(1), black: lPct.toFixed(1) }))}">
              <div class="w" style="width:${wPct.toFixed(1)}%"><span>${wPct.toFixed(1)}%</span></div>
              <div class="d" style="width:${dPct.toFixed(1)}%"><span>${dPct.toFixed(1)}%</span></div>
              <div class="l" style="width:${lPct.toFixed(1)}%"><span>${lPct.toFixed(1)}%</span></div>
            </div>`
        : `<div class="wdb-bar is-empty" role="img" aria-label="${escapeHtml(tr('openingdb.noStatisticsAria', 'No game-result statistics for this move'))}">${escapeHtml(tr('openingdb.noData', 'No data'))}</div>`;

      return `
        <tr class="${rowClass}">
          <td class="col-move" data-label="${escapeHtml(tr('openingdb.explorer.move', 'Move'))}"${title}>${moveCellHtml}</td>
          <td class="${engineClass}" data-label="${escapeHtml(tr('openingdb.analysis.engine', 'Engine'))}" data-engine-eval="${escapeHtml(engineEval)}" data-engine-uci="${escapeHtml(moveUci)}" aria-label="${escapeHtml(engineAriaLabel)}" title="${escapeHtml(engineAriaLabel)}">${escapeHtml(engineEval)}</td>
          <td class="col-games" data-label="${escapeHtml(tr('openingdb.explorer.games', 'Games'))}">${n.toLocaleString()}</td>
          <td class="col-wdl" data-label="${escapeHtml(tr('openingdb.games.result', 'Result'))}">
            ${wdlCell}
          </td>
        </tr>
      `;
    }).join('');
    els.statsBody.innerHTML = rowsHtml;
    renderMobileEngineArrows();
    renderRowDiagnostics();
  }

  function setGamesStatus(message) {
    if (!els.gamesStatus) return;
    const presentation = gameStatusPresentation(message);
    state.gamesStatusPresentation = presentation;
    const localized = presentation.key
      ? tr(presentation.key, presentation.fallback, presentation.variables)
      : presentation.fallback;
    const version = String(state.gameSearchManifest?.version || state.gameSearchManifest?.activeVersion || state.gamesVersion || 'v1');
    setUntranslatedText(els.gamesStatus, `${localized} | ${tr('openingdb.games.lineIndex', getGamesVersionLabel(), { version })}`);
  }

  function renderGamesSummary(rows, totalGames) {
    if (!els.gamesSummary) return;
    state.gamesTotal = Number(totalGames) || 0;
    if (!Array.isArray(rows) || rows.length === 0) {
      setLocalizedText(els.gamesSummary, 'openingdb.games.summaryEmpty', 'Indexed matches: 0 | Shown sample: 0 | Sample results unavailable');
      return;
    }
    const count = Number(totalGames) || rows.length;
    let whiteWins = 0;
    let draws = 0;
    let blackWins = 0;
    let sumElo = 0;
    let eloCount = 0;
    let yearMin = Number.POSITIVE_INFINITY;
    let yearMax = Number.NEGATIVE_INFINITY;

    rows.forEach((row) => {
      const result = String(row.result || '');
      if (result === '1-0') whiteWins += 1;
      else if (result === '1/2-1/2') draws += 1;
      else if (result === '0-1') blackWins += 1;
      const avgElo = Number(row.avgElo);
      if (Number.isFinite(avgElo) && avgElo > 0) {
        sumElo += avgElo;
        eloCount += 1;
      }
      const year = Number(row.year);
      if (Number.isFinite(year) && year > 0) {
        yearMin = Math.min(yearMin, year);
        yearMax = Math.max(yearMax, year);
      }
    });

    const pct = (n) => {
      const value = rows.length > 0 ? (Number(n) / rows.length) * 100 : 0;
      return `${value.toFixed(1)}%`;
    };
    const avgEloText = eloCount > 0 ? String(Math.round(sumElo / eloCount)) : '-';
    const yearsText = Number.isFinite(yearMin) && Number.isFinite(yearMax) ? `${yearMin}-${yearMax}` : '-';
    setLocalizedText(els.gamesSummary, 'openingdb.games.summary', `Indexed matches: ${count.toLocaleString()} | Shown sample: ${rows.length} | Sample White ${pct(whiteWins)} | Draw ${pct(draws)} | Black ${pct(blackWins)} | Avg Elo ${avgEloText} | Years ${yearsText}`, {
      count: count.toLocaleString(),
      shown: rows.length,
      white: pct(whiteWins),
      draw: pct(draws),
      black: pct(blackWins),
      elo: avgEloText,
      years: yearsText
    });
  }

  function toggleTransitionPanel(show, message, statsText) {
    if (!els.transitionPanel) return;
    els.transitionPanel.hidden = !show;
    if (show) {
      if (els.transitionMessage) {
        setUntranslatedText(els.transitionMessage, message || tr('openingdb.transition.narrowing', 'Position branching is narrowing. You are transitioning from Opening Theory into Early Middlegame.'));
      }
      if (els.transitionStats) {
        setUntranslatedText(els.transitionStats, statsText || '');
      }
    }
  }

  function checkTransitionState(rows, plyCount) {
    const moves = Array.isArray(rows) ? rows : [];
    const totalGames = moves.reduce((sum, move) => sum + (Number(move.games) || 0), 0);
    const allowPanel = Number(plyCount) >= EARLY_MIDDLEGAME_PLY;
    const lowCandidates = moves.length < EARLY_MIDDLEGAME_MIN_MOVES;
    const lowGames = totalGames < EARLY_MIDDLEGAME_MIN_GAMES;
    const shouldTransition = allowPanel && (lowCandidates || lowGames);

    if (!shouldTransition) {
      toggleTransitionPanel(false);
      return;
    }

    const message = lowCandidates
      ? tr('openingdb.transition.narrowing', 'Branching is narrowing. You are transitioning from Opening Theory into Early Middlegame.')
      : tr('openingdb.transition.rare', 'This position is rare in the database. You are transitioning from Opening Theory into Early Middlegame.');
    const statsText = tr('openingdb.transition.stats', `Ply: ${Number(plyCount) || 0} • Candidates: ${moves.length} • Games: ${totalGames}`, {
      ply: Number(plyCount) || 0,
      candidates: moves.length,
      games: totalGames
    });
    toggleTransitionPanel(true, message, statsText);
  }

  async function loadGamePgnText(row) {
    if (!row || !row.gameId) return null;
    const remoteUrl = safeGamePgnUrl(row.pgnUrl);
    if (remoteUrl) {
      const remoteText = await fetchTextWithTimeout(remoteUrl, GAMES_FETCH_TIMEOUT_MS);
      if (remoteText) return remoteText;
    }
    const localUrl = `/data/openingdb_games/${state.gamesVersion}/pgn/${row.gameId}.pgn`;
    return fetchTextWithTimeout(localUrl, GAMES_FETCH_TIMEOUT_MS);
  }

  function toReplayMove(move) {
    if (!move || typeof move !== 'object') return null;
    return Object.freeze({
      san: String(move.san || ''),
      from: String(move.from || ''),
      to: String(move.to || ''),
      promotion: String(move.promotion || '')
    });
  }

  function setExplorationMoveReview() {
    const history = state.game?.history?.({ verbose: true }) || [];
    state.moveReview = {
      source: 'exploration',
      gameRow: null,
      pgnText: '',
      initialFen: state.openingDbInitialFen || new Chess().fen(),
      moves: history.map(toReplayMove).filter(Boolean),
      ply: history.length,
      notationAvailable: true,
      status: history.length ? 'Reviewing your current explored line.' : 'Play a move in Explorer to build a line for review.'
    };
  }

  function createReplayAtPly(review, requestedPly) {
    try {
      const replay = new Chess(review.initialFen || undefined);
      const limit = Math.max(0, Math.min(Number(requestedPly) || 0, review.moves.length));
      for (let idx = 0; idx < limit; idx += 1) {
        const source = review.moves[idx];
        const move = replay.move({
          from: source.from,
          to: source.to,
          promotion: source.promotion || undefined
        }) || replay.move(source.san, { sloppy: true });
        if (!move) return null;
      }
      return replay;
    } catch (_err) {
      return null;
    }
  }

  function appendReviewDetail(label, value) {
    if (!els.movesGameDetails) return;
    const item = document.createElement('div');
    item.className = 'openingdb-review-detail';
    const name = document.createElement('span');
    name.textContent = label;
    const content = document.createElement('strong');
    content.textContent = String(value || '-');
    item.append(name, content);
    els.movesGameDetails.append(item);
  }

  function renderMoveReview() {
    const review = state.moveReview;
    const isGame = review.source === 'game';
    if (els.movesTitle) {
      if (isGame) setUntranslatedText(els.movesTitle, `${review.gameRow?.white || '?'} vs ${review.gameRow?.black || '?'}`);
      else setLocalizedText(els.movesTitle, 'openingdb.moves.title', 'Current explored line');
    }
    if (els.movesStatus) {
      setUntranslatedText(els.movesStatus, review.status
        ? localizedReviewStatus(review.status)
        : tr('openingdb.moves.ready', 'Your explored line is ready to review.'));
    }
    if (els.movesReturnGamesBtn) els.movesReturnGamesBtn.hidden = !isGame;

    if (els.movesGameDetails) {
      els.movesGameDetails.replaceChildren();
      els.movesGameDetails.hidden = !isGame;
      if (isGame) {
        const row = review.gameRow || {};
        appendReviewDetail(tr('openingdb.moves.result', 'Result'), row.result || '?');
        appendReviewDetail(tr('openingdb.moves.event', 'Event'), row.event || row.site || '-');
        appendReviewDetail(tr('openingdb.moves.year', 'Year'), row.year || '-');
        appendReviewDetail(
          tr('openingdb.moves.startingFen', 'Starting FEN'),
          review.initialFen || tr('openingdb.moves.standardStart', 'Standard starting position')
        );
      }
    }

    if (els.movesNotation) {
      els.movesNotation.replaceChildren();
      if (!review.notationAvailable) {
        const empty = document.createElement('p');
        empty.className = 'openingdb-review-empty';
        empty.textContent = tr('openingdb.moves.metadataUnavailable', 'Move notation is unavailable because this indexed result contains metadata only.');
        els.movesNotation.append(empty);
      } else if (review.moves.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'openingdb-review-empty';
        empty.textContent = tr('openingdb.moves.noMoves', 'No moves have been played yet.');
        els.movesNotation.append(empty);
      } else {
        review.moves.forEach((move, index) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = `openingdb-review-move${review.ply === index + 1 ? ' is-current' : ''}`;
          button.setAttribute('role', 'listitem');
          button.setAttribute('data-review-ply', String(index + 1));
          const moveNumber = Math.floor(index / 2) + 1;
          button.textContent = `${index % 2 === 0 ? `${moveNumber}.` : `${moveNumber}...`} ${move.san || `${move.from}${move.to}`}`;
          button.setAttribute('aria-label', tr('openingdb.moves.goPly', `Go to ply ${index + 1}: ${move.san || `${move.from}${move.to}`}`, {
            ply: index + 1,
            move: move.san || `${move.from}${move.to}`
          }));
          els.movesNotation.append(button);
        });
      }
    }

    const canNavigate = review.notationAvailable && review.moves.length > 0;
    if (els.movesFirstBtn) els.movesFirstBtn.disabled = !canNavigate || review.ply <= 0;
    if (els.movesPrevBtn) els.movesPrevBtn.disabled = !canNavigate || review.ply <= 0;
    if (els.movesNextBtn) els.movesNextBtn.disabled = !canNavigate || review.ply >= review.moves.length;
    if (els.movesLastBtn) els.movesLastBtn.disabled = !canNavigate || review.ply >= review.moves.length;
    if (els.movesPlyLabel) {
      const move = review.moves[review.ply - 1]?.san || '';
      setUntranslatedText(els.movesPlyLabel, review.ply > 0
        ? tr('openingdb.moves.ply', `Ply ${review.ply} of ${review.moves.length}: ${move}`, { ply: review.ply, total: review.moves.length, move })
        : tr('openingdb.moves.plyStart', `Start position • 0 of ${review.moves.length}`, { total: review.moves.length }));
    }
  }

  function syncBoardToMoveReview() {
    if (state.activeTab !== 'moves' || !state.board || !state.moveReview.notationAvailable) return false;
    const replay = createReplayAtPly(state.moveReview, state.moveReview.ply);
    if (!replay) return false;
    cancelActiveBoardDrag();
    state.board.position(replay.fen(), false);
    return true;
  }

  function setMoveReviewPly(ply) {
    const review = state.moveReview;
    if (!review.notationAvailable) return;
    review.ply = Math.max(0, Math.min(Number(ply) || 0, review.moves.length));
    renderMoveReview();
    syncBoardToMoveReview();
  }

  function restoreExplorationBoard() {
    if (!state.board || !state.game) return;
    cancelActiveBoardDrag();
    state.board.position(state.game.fen(), false);
  }

  function setActiveTab(tabName) {
    const previousTab = state.activeTab;
    state.activeTab = ['explorer', 'analysis', 'games', 'moves'].includes(tabName) ? tabName : 'explorer';
    if (previousTab !== state.activeTab) clearTapSelection();
    const isExplorer = state.activeTab === 'explorer';
    const isAnalysis = state.activeTab === 'analysis';
    const isGames = state.activeTab === 'games';
    const isMoves = state.activeTab === 'moves';
    [
      [els.tabExplorer, isExplorer],
      [els.tabAnalysis, isAnalysis],
      [els.tabGames, isGames],
      [els.tabMoves, isMoves]
    ].forEach(([tab, selected]) => {
      if (!tab) return;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      tab.tabIndex = selected ? 0 : -1;
    });
    if (els.analysisPanel) els.analysisPanel.hidden = !isAnalysis;
    if (els.explorerPanel) els.explorerPanel.hidden = !isExplorer;
    if (els.movesPanel) els.movesPanel.hidden = !isMoves;
    if (els.gamesPanel) els.gamesPanel.hidden = !isGames;
    if (isGames && !SEARCH_GAMES_ENABLED) {
      setGamesStatus('Line search is unavailable for this dataset.');
      renderGamesSummary([], 0);
      return;
    }
    if (isGames) {
      const lineKey = buildCurrentLineKey();
      state.gameSearchLineKey = lineKey;
      if (!lineKey) {
        setGamesStatus('Play moves, then click Search Games From This Position.');
      } else {
        setGamesStatus('Ready. Click Search Games From This Position.');
      }
    }
    if (isMoves) {
      if (state.moveReview.source !== 'game') setExplorationMoveReview();
      renderMoveReview();
      syncBoardToMoveReview();
    } else if (previousTab === 'moves') {
      restoreExplorationBoard();
    }
    if (isExplorer && state.moveReview.source === 'game') setExplorationMoveReview();
  }

  function bindOpeningDbTabInteractions() {
    if (state.tabInteractionsBound) return false;
    const explorerTabs = [els.tabExplorer, els.tabAnalysis, els.tabGames, els.tabMoves].filter(Boolean);
    if (explorerTabs.length === 0) return false;
    state.tabInteractionsBound = true;

    explorerTabs.forEach((tab, index) => {
      tab.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? explorerTabs.length - 1
            : (index + (event.key === 'ArrowRight' ? 1 : explorerTabs.length - 1)) % explorerTabs.length;
        const next = explorerTabs[nextIndex];
        setActiveTab(next === els.tabExplorer ? 'explorer' : next === els.tabAnalysis ? 'analysis' : next === els.tabGames ? 'games' : 'moves');
        next.focus();
      });
    });
    if (els.tabExplorer) {
      els.tabExplorer.addEventListener('click', () => setActiveTab('explorer'));
    }
    if (els.tabAnalysis) {
      els.tabAnalysis.addEventListener('click', () => setActiveTab('analysis'));
    }
    if (els.tabMoves) {
      els.tabMoves.addEventListener('click', () => setActiveTab('moves'));
    }
    if (els.tabGames) {
      els.tabGames.addEventListener('click', () => setActiveTab('games'));
    }
    return true;
  }

  function passesGamesFilters(meta) {
    const yearMin = Number.parseInt(String(els.gamesYearMin?.value || ''), 10);
    const yearMax = Number.parseInt(String(els.gamesYearMax?.value || ''), 10);
    const eloMin = Number.parseInt(String(els.gamesEloMin?.value || ''), 10);
    const resultFilter = String(els.gamesResult?.value || 'all');

    const year = Number(meta.year) || 0;
    const avgElo = ((Number(meta.whiteElo) || 0) + (Number(meta.blackElo) || 0)) / 2;
    const result = String(meta.result || '');

    if (Number.isFinite(yearMin) && yearMin > 0 && year > 0 && year < yearMin) return false;
    if (Number.isFinite(yearMax) && yearMax > 0 && year > 0 && year > yearMax) return false;
    if (Number.isFinite(eloMin) && eloMin > 0 && Number.isFinite(avgElo) && avgElo > 0 && avgElo < eloMin) return false;
    if (resultFilter !== 'all' && result !== resultFilter) return false;
    return true;
  }

  function renderGamesNoResultsRow() {
    const content = window.CaissaUI?.emptyStateHtml
      ? window.CaissaUI.emptyStateHtml({
          icon: 'fa-search',
          title: tr('openingdb.games.noResultsTitle', 'No games found.'),
          message: tr('openingdb.games.noResultsMessage', 'Adjust the position or filters and search again.'),
          className: 'caissa-ui-empty-state--compact'
        })
      : `<div class="openingdb-empty">${escapeHtml(tr('openingdb.games.noResultsFallback', 'No games found for this position/filter.'))}</div>`;
    return `<tr><td colspan="7">${content}</td></tr>`;
  }

  function renderGamesRows(rows) {
    if (!els.gamesBody) return;
    if (!Array.isArray(rows) || rows.length === 0) {
      els.gamesBody.innerHTML = renderGamesNoResultsRow();
      return;
    }

    els.gamesBody.innerHTML = rows.map((row, idx) => {
      const white = escapeHtml(row.white || tr('openingdb.games.unknown', 'Unknown'));
      const black = escapeHtml(row.black || tr('openingdb.games.unknown', 'Unknown'));
      const result = escapeHtml(row.result || '?');
      const event = escapeHtml(row.eco ? `${row.event || row.site || '-'} [${row.eco}]` : (row.event || row.site || '-'));
      const year = escapeHtml(row.year || '-');
      const avgElo = Number(row.avgElo);
      const whiteElo = escapeHtml(row.whiteElo ? String(row.whiteElo) : '?');
      const blackElo = escapeHtml(row.blackElo ? String(row.blackElo) : '?');
      const eloCell = Number.isFinite(avgElo) ? `${Math.round(avgElo)} (${escapeHtml(tr('openingdb.games.average', 'avg'))})` : `${whiteElo}/${blackElo}`;
      const pgnUrl = safeGamePgnUrl(row.pgnUrl);
      const gameId = escapeHtml(row.gameId || 'game');
      const actions = pgnUrl
        ? `<button class="btn btn-secondary odb-game-view-btn" data-action="review" data-game-index="${idx}" type="button">${escapeHtml(tr('openingdb.games.reviewMoves', 'Review moves'))}</button>
            <a class="btn btn-secondary odb-game-download-link" data-action="download" data-game-index="${idx}" href="${escapeHtml(pgnUrl)}" download="${gameId}.pgn">${escapeHtml(tr('openingdb.games.download', 'Download'))}</a>`
        : `<button class="btn btn-secondary odb-game-view-btn" data-action="review" data-game-index="${idx}" type="button">${escapeHtml(tr('openingdb.games.review', 'Review'))}</button>
           <span class="openingdb-muted">${escapeHtml(tr('openingdb.games.metadataOnly', 'Metadata only'))}</span>`;
      return `
        <tr data-game-index="${idx}">
          <td>${white}</td>
          <td>${black}</td>
          <td>${result}</td>
          <td>${event}</td>
          <td>${year}</td>
          <td>${eloCell}</td>
          <td>${actions}</td>
        </tr>
      `;
    }).join('');
  }

  function renderGamesDownloadLinks(rows) {
    if (!els.gamesDownloads) return;
    setUntranslatedText(els.gamesDownloads, Array.isArray(rows) && rows.length
      ? tr('openingdb.games.metadataDisclosure', 'This index currently provides game metadata only; individual PGN files are not available.')
      : '');
  }

  function renderGameSearchMetadata() {
    if (!els.gamesDownloads) return;
    els.gamesDownloads.replaceChildren();
    const lineKey = String(state.gameSearchLineKey || '');
    if (!lineKey || (!state.gamesResults.length && state.gamesTotal === 0)) return;
    const line = document.createElement('div');
    line.className = 'openingdb-games-status';
    const code = document.createElement('code');
    code.textContent = lineKey;
    line.append(tr('openingdb.games.lineKey', 'Line key: '), code);
    const totals = document.createElement('div');
    totals.className = 'openingdb-games-status';
    totals.textContent = tr('openingdb.games.totalMetadata', `Total indexed matches: ${state.gamesTotal.toLocaleString()} | Showing metadata: ${state.gamesResults.length}`, {
      count: state.gamesTotal.toLocaleString(),
      shown: state.gamesResults.length
    });
    els.gamesDownloads.append(line, totals);
  }

  function moveVerboseToUci(move) {
    if (!move || typeof move !== 'object') return '';
    return `${move.from || ''}${move.to || ''}${move.promotion || ''}`.toLowerCase();
  }

  function getGameSearchMaxPlies() {
    const fromManifest = Number(state.gameSearchManifest?.maxPlies);
    if (Number.isFinite(fromManifest) && fromManifest > 0) return fromManifest;
    return GAMESEARCH_DEFAULT_MAX_PLIES;
  }

  function buildCurrentLineKey() {
    if (!state.game) return '';
    const maxPlies = getGameSearchMaxPlies();
    const history = state.game.history({ verbose: true }) || [];
    const ucis = history.map(moveVerboseToUci).filter(Boolean);
    if (ucis.length === 0) return '';
    return ucis.slice(-maxPlies).join(' ');
  }

  async function ensureGameSearchManifest() {
    if (state.gameSearchManifest && typeof state.gameSearchManifest === 'object') {
      return state.gameSearchManifest;
    }
    const manifest = await fetchJsonWithTimeout(GAMESEARCH_MANIFEST_URL, MANIFEST_FETCH_TIMEOUT_MS);
    if (!manifest || typeof manifest !== 'object') return null;
    state.gameSearchManifest = manifest;
    if (els.gamesScope) {
      const maxPlies = getGameSearchMaxPlies();
      setLocalizedText(els.gamesScope, 'openingdb.games.scope', `Results match the played move order for up to ${maxPlies} plies. Transpositions reached through a different line are not included.`, { maxPlies });
    }
    return manifest;
  }

  async function queryGameSearchByLineKey(lineKey) {
    const url = `${GAMESEARCH_LINE_URL}?lineKey=${encodeURIComponent(lineKey)}`;
    const data = await fetchJsonWithTimeout(url, GAMES_FETCH_TIMEOUT_MS);
    if (!data || typeof data !== 'object') return null;
    return data;
  }

  function parseFilenameFromContentDisposition(value, fallback) {
    const raw = String(value || '');
    const matchStar = raw.match(/filename\*=UTF-8''([^;]+)/i);
    if (matchStar && matchStar[1]) {
      try {
        return decodeURIComponent(matchStar[1].replace(/["']/g, ''));
      } catch (_err) {
        // ignore
      }
    }
    const match = raw.match(/filename="?([^";]+)"?/i);
    if (match && match[1]) return match[1];
    return fallback;
  }

  async function triggerGamesZipDownload() {
    setGamesStatus('PGN and ZIP exports are not available in the current dataset.');
  }

  async function runGamesSearch() {
    if (!SEARCH_GAMES_ENABLED) {
      setGamesStatus('Line search is unavailable for this dataset.');
      return;
    }
    if (!state.game) return;
    if (isOpeningDbDepthLimitReached()) {
      setGamesStatus(OPENINGDB_DEPTH_LIMIT_MESSAGE);
      return;
    }
    const loadingButtons = [els.searchGamesBtn, els.transitionSearchGamesBtn].filter(Boolean);
    loadingButtons.forEach((button) => window.CaissaUI?.setButtonLoading(button, true, { label: tr('openingdb.games.searchingShort', 'Searching...') }));
    if (els.gamesPanel) els.gamesPanel.setAttribute('aria-busy', 'true');
    try {
      const manifest = await ensureGameSearchManifest();
      if (!manifest) {
        setGamesStatus('Game search data is not available yet.');
        renderGamesSummary([], 0);
        return;
      }
      const lineKey = buildCurrentLineKey();
      state.gameSearchLineKey = lineKey;
      if (!lineKey) {
        state.gamesResults = [];
        renderGamesRows([]);
        renderGamesSummary([], 0);
        if (els.gamesDownloads) els.gamesDownloads.innerHTML = '';
        setGamesStatus('No moves played yet. Play moves to search games.');
        return;
      }

      setGamesStatus('Searching indexed games...');
      const payload = await queryGameSearchByLineKey(lineKey);
      if (!payload || !payload.ok) {
        state.gamesResults = [];
        renderGamesRows([]);
        renderGamesSummary([], 0);
        if (els.gamesDownloads) els.gamesDownloads.innerHTML = '';
        setGamesStatus('Could not load matching games. Try again.');
        return;
      }

      const topRows = Array.isArray(payload.top) ? payload.top.slice(0, GAMESEARCH_RENDER_LIMIT) : [];
      const rows = topRows.map((meta) => {
        const avgElo = Number(meta.avgElo);
        return {
          gameId: meta.gameId || '',
          white: meta.white || '',
          black: meta.black || '',
          result: meta.result || '?',
          event: meta.event || meta.site || '',
          site: meta.site || '',
          year: meta.year || null,
          whiteElo: meta.whiteElo || null,
          blackElo: meta.blackElo || null,
          eco: meta.eco || '',
          avgElo: Number.isFinite(avgElo) ? avgElo : null,
          pgnUrl: ''
        };
      }).filter(passesGamesFilters);

      state.gamesResults = rows;
      renderGamesRows(rows);
      renderGamesSummary(rows, Number(payload.games) || rows.length);
      renderGameSearchMetadata();

      if ((Number(payload.games) || 0) === 0) {
        setGamesStatus('No indexed games for this line (yet).');
      } else {
        setGamesStatus(`Found ${Number(payload.games) || 0} indexed games for this line.`);
      }
    } finally {
      loadingButtons.forEach((button) => window.CaissaUI?.setButtonLoading(button, false));
      if (els.gamesPanel) els.gamesPanel.setAttribute('aria-busy', 'false');
    }
  }

  async function viewGamePgn(gameIndex) {
    if (!SEARCH_GAMES_ENABLED) {
      setGamesStatus('Line search is unavailable for this dataset.');
      return;
    }
    const idx = Number(gameIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= state.gamesResults.length) return;
    const row = state.gamesResults[idx];
    if (!row) return;

    state.moveReview = {
      source: 'game',
      gameRow: row,
      pgnText: '',
      initialFen: '',
      moves: [],
      ply: 0,
      notationAvailable: false,
      status: 'Checking for genuine PGN notation...'
    };
    setActiveTab('moves');
    renderMoveReview();

    const pgnText = await loadGamePgnText(row);
    if (!pgnText) {
      state.moveReview.status = 'This indexed game contains metadata only. Move notation is unavailable.';
      renderMoveReview();
      setGamesStatus('PGN is not available for this game; metadata is shown in Moves.');
      return;
    }

    let parsed = null;
    try {
      const candidate = new Chess();
      if (candidate.load_pgn(pgnText, { sloppy: true })) parsed = candidate;
    } catch (_err) {
      parsed = null;
    }
    if (!parsed) {
      state.moveReview.status = 'A PGN file was found but could not be parsed safely. No notation was shown.';
      renderMoveReview();
      setGamesStatus('The game PGN could not be parsed.');
      return;
    }

    const headers = parsed.header?.() || {};
    const initialFen = String(headers.FEN || new Chess().fen());
    const moves = (parsed.history({ verbose: true }) || []).map(toReplayMove).filter(Boolean);
    state.moveReview = {
      source: 'game',
      gameRow: {
        ...row,
        white: headers.White || row.white,
        black: headers.Black || row.black,
        result: headers.Result || row.result,
        event: headers.Event || row.event,
        year: String(headers.Date || '').slice(0, 4).replace(/\?/g, '') || row.year
      },
      pgnText,
      initialFen,
      moves,
      ply: 0,
      notationAvailable: true,
      status: moves.length ? 'Genuine PGN loaded. Use the controls or select any SAN move.' : 'The PGN contains no moves.'
    };
    renderMoveReview();
    syncBoardToMoveReview();
    setGamesStatus('PGN loaded in Moves.');
  }

  function applyMoveFromRow(row) {
    if (!row || !state.game) return false;
    if (isOpeningDbDepthLimitReached()) {
      renderOpeningDbDepthLimit();
      return false;
    }

    const uci = sanitizeMoveCellToken(row.moveUCI || row.uci || '').toLowerCase();
    const san = sanitizeMoveCellToken(row.moveSAN || row.san || '');
    let move = null;

    if (/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) {
      const promotion = uci.length > 4 ? uci.slice(4, 5) : undefined;
      move = state.game.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion
      });
    }

    if (!move && san) {
      move = state.game.move(san, { sloppy: true });
    }

    if (!move) return false;

    cancelActiveBoardDrag();
    state.board.position(state.game.fen(), false);
    state.interactionMetrics.boardPositionWrites += 1;
    schedulePositionViewAfterBoardCommit(state.game.fen());
    return true;
  }

  function resolveOpeningByPrefix() {
    const played = state.game.history({ verbose: false }).map(normalizeSanToken);

    let best = null;
    for (const def of state.ecoCodeDefs || []) {
      if (isPrefix(def.moves, played)) {
        if (!best || def.moves.length > best.moves.length) best = def;
      }
    }

    if (best) {
      return {
        eco: best.eco || '',
        name: best.name || 'Opening: (TBD)',
        source: 'eco_codes_prefix'
      };
    }

    return {
      eco: '',
      name: 'Opening: (TBD)',
      source: 'unknown'
    };
  }

  async function getContinuationsForFenFromShards(fen, context = {}) {
    const variants = buildFenLookupVariants(fen);
    let lookupUnavailable = false;
    for (const variant of variants) {
      const fenKeyCandidate = String(variant.key || '');
      const fenHash = hashFen(fenKeyCandidate);
      const shard = String(fenHash || '').slice(0, 2).toLowerCase();
      const shardUrl = `${state.shardBaseUrl || SHARD_BASE}/${shard}.json`;
      debugLog('[OpeningDB] lookup', {
        ply: Number(context.ply) || 0,
        fenKey: context.fenKey || '',
        lookupFenKey: fenKeyCandidate,
        matchLevel: variant.level,
        shardId: shard,
        shardUrl
      });

      const shardData = await loadOpeningDbShard(shard);
      if (!shardData && state.openingDbShardErrors.has(shard)) lookupUnavailable = true;
      const entry = shardData && typeof shardData === 'object' ? shardData[fenHash] : null;
      const candidateCount = Array.isArray(entry?.moves) ? entry.moves.length : 0;
      const totalGames = Array.isArray(entry?.moves)
        ? entry.moves.reduce((sum, move) => sum + (Number(move?.games) || 0), 0)
        : 0;
      debugLog('[OpeningDB] match', {
        found: !!entry,
        matchLevel: variant.level,
        candidates: candidateCount,
        totalGames
      });

      if (entry) {
        return {
          source: 'openingdb_shard_exact',
          matchLevel: variant.level,
          entry,
          rawCandidates: extractRawCandidates(entry)
        };
      }
    }

    return {
      source: lookupUnavailable ? 'openingdb_shard_error' : 'none',
      matchLevel: 'none',
      entry: null,
      rawCandidates: []
    };
  }

  async function getContinuationsForFenViaNodeApi(fen, context = {}) {
    if (!state.useNodeApi) return null;
    const base = normalizeNodeApiBase(state.nodeApiBase);
    const version = String(state.nodeApiVersion || NODE_API_VERSION_PARAM || 'v4_sub').trim() || 'v4_sub';
    const endpoint = `${base}/openingdb/node`;
    const requestUrl = new URL(endpoint);
    requestUrl.searchParams.set('fen', String(fen || ''));
    requestUrl.searchParams.set('version', version);
    if (DEBUG) {
      console.debug('[OpeningDB] nodeAPI lookup', {
        requestUrl: requestUrl.toString(),
        base,
        version,
        ply: Number(context.ply) || 0,
        fenKey: context.fenKey || ''
      });
    }

    if (state.nodeApiController) {
      try {
        state.nodeApiController.abort();
      } catch (_err) {
        // ignore
      }
    }
    const controller = new AbortController();
    state.nodeApiController = controller;
    const timeout = setTimeout(() => controller.abort(), NODE_API_TIMEOUT_MS);
    const startedAt = performance.now();
    try {
      const res = await fetch(requestUrl.toString(), { cache: 'no-store', signal: controller.signal });
      const rawText = await res.text();
      const elapsedMs = performance.now() - startedAt;
      const bytes = rawText.length;
      let payload = {};
      try {
        payload = rawText ? JSON.parse(rawText) : {};
      } catch (_err) {
        payload = {};
      }

      openingDbDebugState.counters.nodeApiRequestCount += 1;
      openingDbDebugState.counters.nodeApiRequestMsTotal += elapsedMs;
      openingDbDebugState.counters.nodeApiResponseBytesTotal += bytes;
      const cacheHeader = String(res.headers.get('x-caissa-node-cache') || '').toLowerCase();
      if (cacheHeader === 'hit') openingDbDebugState.counters.nodeApiCacheHitCount += 1;
      else if (cacheHeader === 'miss') openingDbDebugState.counters.nodeApiCacheMissCount += 1;

      debugLog('[OpeningDB][perf] nodeApi', {
        requestUrl: requestUrl.toString(),
        status: res.status,
        elapsedMs: Number(elapsedMs.toFixed(2)),
        bytes,
        cache: cacheHeader || 'unknown',
        ply: Number(context.ply) || 0,
        fenKey: context.fenKey || ''
      });

      if (res.status === 404) {
        if (DEBUG) {
          console.debug('[OpeningDB] nodeAPI error', {
            status: 404,
            reason: 'node_not_found',
            requestUrl: requestUrl.toString()
          });
        }
        return {
          source: 'openingdb_node_not_found',
          matchLevel: 'none',
          entry: null,
          rawCandidates: []
        };
      }
      if (!res.ok) {
        if (DEBUG) {
          console.debug('[OpeningDB] nodeAPI error', {
            status: res.status,
            requestUrl: requestUrl.toString(),
            bodySample: String(rawText || '').slice(0, 120)
          });
        }
        return null;
      }
      if (!payload || typeof payload !== 'object') return null;

      const rows = Array.isArray(payload.moves) ? payload.moves : [];
      const rawCandidates = rows.map((row) => {
        const games = Number(row?.games) || 0;
        const w = Number(row?.white) || 0;
        const d = Number(row?.draw) || 0;
        const l = Number(row?.black) || 0;
        return {
          moveUCI: String(row?.uci || ''),
          uci: String(row?.uci || ''),
          games,
          whiteWins: w,
          drawsCount: d,
          blackWins: l,
          w,
          d,
          l
        };
      });

      return {
        source: 'openingdb_node_api',
        matchLevel: String(payload.matchLevel || 'none'),
        entry: { moves: rawCandidates },
        rawCandidates
      };
    } catch (err) {
      if (DEBUG) {
        console.debug('[OpeningDB] nodeAPI error', {
          requestUrl: requestUrl.toString(),
          message: err && err.message ? String(err.message) : 'request_failed'
        });
      }
      return null;
    } finally {
      clearTimeout(timeout);
      if (state.nodeApiController === controller) {
        state.nodeApiController = null;
      }
    }
  }

  async function getContinuationsForFen(fen, context = {}) {
    window.CaissaExternalFairPlayGate?.assertAllowed?.();
    if (state.useNodeApi) {
      const viaNode = await getContinuationsForFenViaNodeApi(fen, context);
      if (viaNode) return viaNode;
      if (state.strictNodeApi) {
        if (DEBUG) {
          console.debug('[OpeningDB] nodeAPI error', {
            strictNodeApi: 1,
            action: 'return_node_error',
            ply: Number(context.ply) || 0,
            fenKey: context.fenKey || ''
          });
        }
        return {
          source: 'openingdb_node_error',
          matchLevel: 'none',
          entry: null,
          rawCandidates: []
        };
      }
      if (DEBUG) {
        console.debug('[OpeningDB] shard fallback', {
          reason: 'node_api_unavailable_non_strict',
          ply: Number(context.ply) || 0,
          fenKey: context.fenKey || ''
        });
      }
    }
    return getContinuationsForFenFromShards(fen, context);
  }

  async function updatePositionView(inputFen, options = {}) {
    state.interactionMetrics.positionViewRequests += 1;
    const lookupStartedAt = performance.now();
    const force = !!options.force;
    const presentationAlreadyUpdated = options.presentationAlreadyUpdated === true;
    const requestId = (state.positionRequestId || 0) + 1;
    state.positionRequestId = requestId;
    cancelNextMoveEvalQueue();
    clearCurrentPositionEngineEvalRows();
    refreshRenderedEngineEvalCells();

    const fen = inputFen || state.game.fen();
    const fenKey = normalizeFenForHash(fen);
    const ply = getOpeningDbPly(state.game);

    if (!force && state.lastResolvedFenKey === fenKey) {
      debugLog('[OpeningDB][perf] skipLookupSameFen', { fenKey, ply });
      if (!presentationAlreadyUpdated) {
        updateMoveListFromGame(state.game);
        updateTurnPlyLabel(ply);
      }
      return;
    }

    if (force || state.lastDebugFenKey !== fenKey) {
      state.lastDebugFenKey = fenKey;
      debugLog('[OpeningDB] fenKey', fenKey, 'ply', ply);
    }

    if (!presentationAlreadyUpdated) {
      updateMoveListFromGame(state.game);
      updateTurnPlyLabel(ply);
    }

    const openingFallback = resolveOpeningByPrefix();
    if (ply >= OPENINGDB_MAX_PLIES) {
      renderOpeningDbDepthLimit();
      state.lastResolvedFenKey = fenKey;
      return;
    }

    state.explorerDataStatus = 'loading';
    state.latestAllLegalRows = [];
    state.latestPopularRows = [];
    state.lastRenderedRowsFingerprint = { mode: '', fp: '' };
    renderStatsRows([]);
    setLocalizedText(els.lookupStatus, 'openingdb.explorer.loading', 'Loading continuation data…');

    const exactData = await getContinuationsForFen(fen, { ply, fenKey });
    if (requestId !== state.positionRequestId) return;

    const legal = buildLegalMaps(state.game);
    const candidateRows = normalizeContinuations(exactData.rawCandidates, {
      ply,
      legalBySan: legal.bySan,
      legalByUci: legal.byUci
    });
    const merged = mergeLegalMovesWithStats(state.game, candidateRows);
    const sourceAllLegalRows = merged.allLegal || [];
    const sourcePopularRows = merged.popular || [];
    state.latestAllLegalRows = sourceAllLegalRows.slice(0, OPENINGDB_COMPACT_ROW_LIMIT);
    state.latestPopularRows = sourcePopularRows.slice(0, OPENINGDB_WIDE_ROW_LIMIT);
    state.rowDiagnostics.sourceAllLegalCount = sourceAllLegalRows.length;
    state.rowDiagnostics.sourcePopularCount = sourcePopularRows.length;
    state.rowDiagnostics.matchLevel = exactData.matchLevel || 'none';
    if (state.engine.evalNextMoves) {
      applyEngineEvalCacheToRows(state.latestAllLegalRows, fen);
      applyEngineEvalCacheToRows(state.latestPopularRows, fen);
    } else {
      clearCurrentPositionEngineEvalRows();
    }
    if (!state.useNodeApi) {
      prefetchLikelyNextShards(state.latestPopularRows);
    }
    updateCoverageBadge(state.latestPopularRows.length, state.latestAllLegalRows.length);

    const popularFallbackToLegal = state.latestPopularRows.length === 0 &&
      state.latestAllLegalRows.length > 0;
    const lookupUnavailable = exactData.source === 'openingdb_shard_error' || exactData.source === 'openingdb_node_error';
    state.explorerDataStatus = lookupUnavailable
      ? 'unavailable'
      : state.latestPopularRows.length > 0 ? 'ready' : 'empty';
    const rows = getExplorerDisplayRows();
    state.gameSearchLineKey = buildCurrentLineKey();

    const hasKnownOpening = openingFallback.eco || openingFallback.name !== 'Opening: (TBD)';
    const openingName = hasKnownOpening
      ? String(openingFallback.name || tr('openingdb.opening.notClassified', 'Opening not classified')).replace(/^Opening:\s*/i, '')
      : tr('openingdb.opening.notClassified', 'Opening not classified');
    if (hasKnownOpening) setUntranslatedText(els.openingLabel, openingName);
    else setLocalizedText(els.openingLabel, 'openingdb.opening.notClassified', 'Opening not classified');
    if (els.ecoCode) els.ecoCode.textContent = openingFallback.eco || 'ECO —';
    if (els.ecoLink) {
      els.ecoLink.href = openingFallback.eco ? `/eco/${encodeURIComponent(openingFallback.eco)}` : '/eco';
      els.ecoLink.setAttribute('aria-label', openingFallback.eco
        ? tr('openingdb.eco.browseCode', `Browse ECO ${openingFallback.eco}`, { code: openingFallback.eco })
        : tr('openingdb.aria.ecoBrowse', 'Browse ECO opening codes'));
    }

    const renderStartedAt = performance.now();
    const shouldRenderRows = rowsNeedRender(rows);
    if (shouldRenderRows) {
      renderStatsRows(rows);
    }
    const renderMs = performance.now() - renderStartedAt;
    refreshRenderedEngineEvalCells();
    checkTransitionState(state.latestPopularRows, ply);

    if (!state.datasetsLoaded) {
      if (state.datasetsError) setLocalizedText(els.lookupStatus, 'openingdb.dataset.unavailable', state.datasetsError);
      else setLocalizedText(els.lookupStatus, 'openingdb.dataset.loadingAll', 'Loading datasets...');
      setMatchBadge(state.dbVersionFallback ? 'fallback' : 'none');
    } else if (lookupUnavailable) {
      setLocalizedText(els.lookupStatus, 'openingdb.lookup.unavailable', 'Database unavailable. Check your connection and try again.');
      setMatchBadge('none');
    } else if (exactData.source === 'openingdb_shard_exact' || exactData.source === 'openingdb_node_api') {
      setLocalizedText(els.lookupStatus, 'openingdb.lookup.match', `Position lookup: match (${exactData.matchLevel || 'exact'})`, { level: exactData.matchLevel || 'exact' });
      setMatchBadge(exactData.matchLevel || 'exact');
    } else if (popularFallbackToLegal) {
      setLocalizedText(els.lookupStatus, 'openingdb.lookup.noStats', 'No database statistics for this position yet. Showing legal replies.');
      setMatchBadge('legal');
    } else {
      setLocalizedText(els.lookupStatus, 'openingdb.lookup.noExact', 'Position lookup: no exact match (TBD)');
      setMatchBadge(state.dbVersionFallback ? 'fallback' : 'none');
    }

    const lookupMs = performance.now() - lookupStartedAt;
    openingDbDebugState.counters.lookupCount += 1;
    openingDbDebugState.counters.lookupMsTotal += lookupMs;
    bumpMatchLevelCounter(exactData.matchLevel || 'none');
    setOpeningDbDebugLast({
      fenKey,
      ply,
      matchLevel: exactData.matchLevel || 'none',
      source: exactData.source,
      lookupMs: Number(lookupMs.toFixed(2)),
      renderMs: Number(renderMs.toFixed(2)),
      renderedRowsApplied: shouldRenderRows,
      inMemoryShards: state.openingDbShardCache.size,
      engineEvalCacheSize: state.engine.nextMoveEvalCache.size,
      nodeApiEnabled: state.useNodeApi,
      strictNodeApi: state.strictNodeApi,
      rowsRendered: rows.length,
      rowsPopular: state.latestPopularRows.length,
      rowsLegal: state.latestAllLegalRows.length,
      jsHeapUsedMB: (() => {
        const used = window.performance && window.performance.memory ? Number(window.performance.memory.usedJSHeapSize) : 0;
        return used > 0 ? Number((used / (1024 * 1024)).toFixed(2)) : null;
      })()
    });
    traceMemoryCheckpoint({
      ply,
      engineEvalCacheSize: state.engine.nextMoveEvalCache.size,
      nodeApiEnabled: state.useNodeApi,
      strictNodeApi: state.strictNodeApi,
      matchLevel: exactData.matchLevel || 'none',
      rowsRendered: rows.length,
      nodeApiFallback: state.useNodeApi && !state.strictNodeApi && exactData.source === 'openingdb_shard_exact',
      nodeApiError: exactData.source === 'openingdb_node_error'
    });
    debugLog('[OpeningDB][perf] position', {
      fenKey,
      ply,
      lookupMs: Number(lookupMs.toFixed(2)),
      renderMs: Number(renderMs.toFixed(2)),
      renderedRowsApplied: shouldRenderRows,
      rowsRendered: rows.length,
      inMemoryShards: state.openingDbShardCache.size
    });
    recordBenchPositionSample({
      lookupMs,
      renderMs,
      renderedRowsApplied: shouldRenderRows,
      inMemoryShards: state.openingDbShardCache.size
    });
    state.lastResolvedFenKey = fenKey;

    debugLog('updatePosition complete', {
      fenKey,
      requestId,
      rowsRendered: rows.length,
      rowsPopular: state.latestPopularRows.length,
      rowsLegal: state.latestAllLegalRows.length,
      matchLevel: exactData.matchLevel || 'none',
      source: exactData.source
    });

    scheduleEngineReanalyzeForCurrentPosition();
  }

  async function copyEnginePvToClipboard() {
    if (!state.game) return;
    const fen = state.game.fen();
    const evalText = state.engine.lastInfo ? formatEngineScore(state.engine.lastInfo, state.engine.lastInfoFen || state.engine.lastFen || fen) : '-';
    const depthText = state.engine.lastInfo ? String(state.engine.lastInfo.depth || state.engine.depth || '-') : String(state.engine.depth || '-');
    const pvText = state.engine.lastPvSan || (Array.isArray(state.engine.lastPvUci) ? state.engine.lastPvUci.join(' ') : '-') || '-';
    const payload = [
      `Position FEN: ${fen}`,
      `Eval: ${evalText}`,
      `Depth: ${depthText}`,
      `PV: ${pvText}`
    ].join('\n');
    try {
      await navigator.clipboard.writeText(payload);
      setEngineCopyFeedback('Copied!');
    } catch (_err) {
      setEngineCopyFeedback('Copy did not work. Try again.');
    }
  }

  async function copyEngineFenToClipboard() {
    const fen = state.game ? state.game.fen() : '';
    if (!fen) return;
    try {
      await navigator.clipboard.writeText(fen);
      setEngineCopyFeedback('Copied!');
    } catch (_err) {
      setEngineCopyFeedback('Copy did not work. Try again.');
    }
  }

  function validateFenInput(rawFen) {
    const fen = String(rawFen || '').trim();
    if (!fen) return { ok: false, key: 'openingdb.fen.empty', message: 'FEN is empty.' };
    const parts = fen.split(/\s+/);
    if (parts.length !== 6) {
      return { ok: false, key: 'openingdb.fen.sixFields', message: 'FEN must contain 6 fields.' };
    }
    return { ok: true, fen };
  }

  async function loadDatasets() {
    let ecoCodesLoaded = false;
    let manifestReady = false;
    let manifestSource = 'fallback';
    const gamesManifestReady = false;
    const gamesManifestSource = 'deferred';

    try {
      const [ecoCodesRes, manifestResult] = await Promise.allSettled([
        fetch('/data/eco/eco_codes.json', { cache: 'force-cache' }),
        loadOpeningDbManifest()
      ]);

      if (ecoCodesRes.status === 'fulfilled' && ecoCodesRes.value.ok) {
        const ecoCodes = await ecoCodesRes.value.json();
        if (Array.isArray(ecoCodes)) {
          state.ecoCodeDefs = ecoCodes
            .filter((row) => row && row.code && row.name)
            .map((row) => ({
              eco: String(row.code),
              name: String(row.name),
              moves: parseDefiningMoves(row.moves || '')
            }))
            .filter((row) => row.moves.length > 0);
          ecoCodesLoaded = true;
        }
      }

      if (manifestResult.status === 'fulfilled') {
        manifestReady = !!manifestResult.value?.ok || !state.dbVersionFallback;
        manifestSource = manifestResult.value?.source || manifestSource;
      } else {
        manifestReady = false;
        manifestSource = 'fallback';
      }

      state.datasetsLoaded = true;
      state.datasetsError = '';

      const missing = [];
      if (!ecoCodesLoaded) missing.push('eco_codes.json');
      if (!manifestReady) missing.push('openingdb/manifest.json');
      if (missing.length > 0) {
        showDatasetBanner(`Fallback dataset active — missing ${missing.join(', ')}`, 'openingdb.dataset.fallbackBanner', { files: missing.join(', ') });
      } else {
        showDatasetBanner('');
      }

      debugLog('datasets loaded', {
        ecoCodesLoaded,
        manifestReady,
        manifestSource,
        gamesManifestReady,
        gamesManifestSource,
        shardBase: state.shardBaseUrl || SHARD_BASE,
        activeDbVersion: state.activeDbVersion,
        dbVersionFallback: state.dbVersionFallback,
        gamesBaseRoot: state.gamesBaseRoot,
        gamesVersion: state.gamesVersion
      });
    } catch (error) {
      state.datasetsLoaded = false;
      state.datasetsError = 'Opening data is not available yet.';
      showDatasetBanner('Opening data is not available yet.', 'openingdb.dataset.unavailable');
      console.warn('[OpeningDB] dataset load error', error);
      debugLog('datasets loaded', {
        ecoCodesLoaded,
        manifestReady,
        manifestSource,
        gamesManifestReady,
        gamesManifestSource,
        shardBase: state.shardBaseUrl || SHARD_BASE,
        activeDbVersion: state.activeDbVersion,
        dbVersionFallback: state.dbVersionFallback,
        gamesBaseRoot: state.gamesBaseRoot,
        gamesVersion: state.gamesVersion
      });
    }

    updateTurnPlyLabel(state.game ? state.game.history({ verbose: false }).length : 0);
    updateDownloadButtonLabel();
    setGamesStatus('Ready. Click Search Games From This Position.');
    if (!SEARCH_GAMES_ENABLED) {
      if (els.searchGamesBtn) els.searchGamesBtn.disabled = true;
      if (els.downloadGamesBtn) els.downloadGamesBtn.disabled = true;
      if (els.transitionSearchGamesBtn) els.transitionSearchGamesBtn.disabled = true;
    }
    if (!state.useNodeApi) {
      scheduleOpeningDbPrefetch();
    }
    await updatePositionView(state.game ? state.game.fen() : undefined, { force: true });
  }

  function setIntegrationStatus(message) {
    if (!els.actionStatus) return;
    const fallback = String(message || '');
    const keys = {
      'Analyzer handoff is unavailable. Refresh and try again.': 'openingdb.integration.unavailable',
      'Could not prepare this position for Analyzer.': 'openingdb.integration.prepareFailed',
      'Browser storage blocked the Analyzer handoff.': 'openingdb.integration.storageBlocked',
      'Could not open this position in Analyzer.': 'openingdb.integration.openFailed'
    };
    if (keys[fallback]) setLocalizedText(els.actionStatus, keys[fallback], fallback);
    else setUntranslatedText(els.actionStatus, fallback);
  }

  function openCurrentPositionInAnalyzer() {
    if (!state.game || !window.CaissaAnalyzeHandoff?.createTransport) {
      setIntegrationStatus('Analyzer handoff is unavailable. Refresh and try again.');
      return false;
    }
    try {
      const history = state.game.history({ verbose: false }) || [];
      const standardFen = new Chess().fen();
      const initialFen = state.openingDbInitialFen || standardFen;
      const canReplayGame = initialFen === standardFen && history.length > 0;
      const transport = window.CaissaAnalyzeHandoff.createTransport();
      const created = transport.create({
        source: 'opening-database',
        intent: canReplayGame ? 'analyze-game' : 'analyze-position',
        payload: {
          recordId: null,
          initialFen,
          finalFen: state.game.fen(),
          pgn: canReplayGame && typeof state.game.pgn === 'function' ? state.game.pgn() : null,
          selectedPly: history.length,
          playerColor: null,
          boardOrientation: state.boardFlipped ? 'black' : 'white',
          result: null,
          termination: null,
          whiteLabel: null,
          blackLabel: null,
          recordStatus: 'active',
          mode: 'opening-database'
        },
        provenance: {
          sourceSection: 'opening-database',
          compatibilitySchemaVersion: null,
          lifecycleSessionId: null,
          clockSessionId: null
        }
      });
      if (!created.ok) {
        setIntegrationStatus('Could not prepare this position for Analyzer.');
        return false;
      }
      const stored = transport.store(created.value);
      if (!stored.ok) {
        setIntegrationStatus('Browser storage blocked the Analyzer handoff.');
        return false;
      }
      window.location.assign(`/analyze?handoff=${encodeURIComponent(created.value.token)}`);
      return true;
    } catch (error) {
      console.error('[OpeningDB] Analyzer handoff failed', error);
      setIntegrationStatus('Could not open this position in Analyzer.');
      return false;
    }
  }

  function bindEvents() {
    els.startBtn.addEventListener('click', () => {
      cancelScheduledPositionView();
      cancelActiveBoardDrag();
      state.game.reset();
      state.openingDbBasePly = 0;
      state.openingDbInitialFen = state.game.fen();
      clearEngineEvalCache();
      state.board.position('start', false);
      state.interactionMetrics.boardPositionWrites += 1;
      updatePositionView(state.game.fen());
    });

    els.takebackBtn.addEventListener('click', () => {
      cancelScheduledPositionView();
      cancelActiveBoardDrag();
      const undone = state.game.undo();
      if (!undone) return;
      clearEngineEvalCache();
      state.board.position(state.game.fen(), false);
      state.interactionMetrics.boardPositionWrites += 1;
      updatePositionView(state.game.fen());
    });

    els.flipBtn.addEventListener('click', () => {
      cancelActiveBoardDrag();
      state.boardFlipped = !state.boardFlipped;
      state.board.orientation(state.boardFlipped ? 'black' : 'white');
      if (typeof state.board.resize === 'function') {
        state.board.resize();
      }
      renderMobileEngineArrows();
    });

    els.fenToggleBtn.addEventListener('click', () => {
      const open = !els.fenPanel.hidden;
      els.fenPanel.hidden = open;
      els.fenError.hidden = true;
      if (!open) {
        els.fenInput.value = state.game.fen();
      }
    });

    els.cancelFenBtn.addEventListener('click', () => {
      els.fenPanel.hidden = true;
      els.fenError.hidden = true;
    });

    els.applyFenBtn.addEventListener('click', () => {
      const check = validateFenInput(els.fenInput.value);
      if (!check.ok) {
        els.fenError.hidden = false;
        setLocalizedText(els.fenError, check.key || 'openingdb.controls.invalidFen', check.message);
        return;
      }

      try {
        state.game.load(check.fen);
        state.openingDbBasePly = getPlyFromFen(check.fen);
        state.openingDbInitialFen = state.game.fen();
        clearEngineEvalCache();
      } catch (_err) {
        els.fenError.hidden = false;
        setLocalizedText(els.fenError, 'openingdb.fen.loadFailed', 'FEN could not be loaded. Check the position and try again.');
        return;
      }

      els.fenError.hidden = true;
      els.fenPanel.hidden = true;
      cancelScheduledPositionView();
      cancelActiveBoardDrag();
      state.board.position(state.game.fen(), false);
      state.interactionMetrics.boardPositionWrites += 1;
      updatePositionView(state.game.fen());
    });

    if (els.statsBody) {
      els.statsBody.addEventListener('click', (event) => {
        const moveButton = event.target && event.target.closest ? event.target.closest('[data-move-index]') : null;
        if (!moveButton) return;
        const idx = Number(moveButton.getAttribute('data-move-index'));
        const moveUci = String(moveButton.getAttribute('data-move-uci') || '').trim().toLowerCase();
        const row = (moveUci
          ? state.currentRows.find((candidate) => getExplorerMoveIdentity(candidate) === moveUci)
          : null) || (Number.isInteger(idx) && idx >= 0 ? state.currentRows[idx] : null);
        if (!row) return;
        applyMoveFromRow(row);
      });
    }

    if (els.searchGamesBtn) {
      els.searchGamesBtn.addEventListener('click', () => {
        runGamesSearch();
      });
    }

    if (els.openSearchDockBtn) {
      els.openSearchDockBtn.addEventListener('click', () => {
        setActiveTab('games');
      });
    }

    if (els.copyLineKeyBtn) {
      els.copyLineKeyBtn.addEventListener('click', async () => {
        const lineKey = state.gameSearchLineKey || buildCurrentLineKey();
        if (!lineKey) {
          setGamesStatus('No lineKey yet. Play moves first.');
          return;
        }
        try {
          await navigator.clipboard.writeText(lineKey);
          setGamesStatus('lineKey copied.');
        } catch (_err) {
          setGamesStatus(`lineKey: ${lineKey}`);
        }
      });
    }

    if (els.transitionSearchGamesBtn) {
      els.transitionSearchGamesBtn.addEventListener('click', () => {
        setActiveTab('games');
        runGamesSearch();
      });
    }

    if (els.analyzePositionBtn) {
      els.analyzePositionBtn.addEventListener('click', () => {
        setActiveTab('analysis');
        els.startEngineBtn?.focus();
      });
    }

    if (els.analyzeInCaissaBtn) {
      els.analyzeInCaissaBtn.addEventListener('click', openCurrentPositionInAnalyzer);
    }

    if (els.downloadGamesBtn) {
      els.downloadGamesBtn.addEventListener('click', () => {
        triggerGamesZipDownload();
      });
    }

    if (els.startEngineBtn) {
      els.startEngineBtn.addEventListener('click', async () => {
        const fen = state.game ? state.game.fen() : '';
        const moveList = state.game ? formatMoveList(state.game) : '';
        setOpeningDbDebugLast({
          ...(openingDbDebugState.last || {}),
          engineCta: true,
          engineFen: fen,
          engineMoveList: moveList
        });
        await startEngineAnalysis();
      });
    }

    if (els.stopEngineBtn) {
      els.stopEngineBtn.addEventListener('click', () => {
        stopEngineAnalysis();
      });
    }

    if (els.engineCopyPvBtn) {
      els.engineCopyPvBtn.addEventListener('click', () => {
        copyEnginePvToClipboard();
      });
    }

    if (els.engineCopyFenBtn) {
      els.engineCopyFenBtn.addEventListener('click', () => {
        copyEngineFenToClipboard();
      });
    }

    if (els.engineCopyDebugBtn) {
      els.engineCopyDebugBtn.addEventListener('click', async () => {
        const payload = JSON.stringify(window.__engineDebug || {}, null, 2);
        try {
          await navigator.clipboard.writeText(payload);
          setEngineStatus('Engine debug copied');
        } catch (_err) {
          setEngineStatus(`Engine debug: ${payload}`);
        }
      });
    }

    if (els.engineDepth) {
      els.engineDepth.addEventListener('change', () => {
        const d = Number(els.engineDepth.value) || ENGINE_DEFAULT_DEPTH;
        state.engine.depth = d;
        renderEnginePanel();
        if (state.engine.running) startEngineAnalysis({ depth: d, multiPV: state.engine.multiPV });
      });
    }

    if (els.engineMultiPV) {
      els.engineMultiPV.addEventListener('change', () => {
        const m = Number(els.engineMultiPV.value) || 1;
        state.engine.multiPV = m;
        renderEnginePanel();
        if (state.engine.running) startEngineAnalysis({ depth: state.engine.depth, multiPV: m });
      });
    }

    els.sortPopularityBtn?.addEventListener('click', () => {
      setExplorerSortMode('popularity');
    });

    els.sortEngineBtn?.addEventListener('click', () => {
      setExplorerSortMode('engine');
    });

    if (els.quickEvalToggle) {
      els.quickEvalToggle.addEventListener('change', () => {
        state.engine.evalNextMoves = !!els.quickEvalToggle.checked;
        persistQuickEvalPreference(state.engine.evalNextMoves);
        if (!state.engine.evalNextMoves) {
          state.explorerSortMode = 'popularity';
          cancelNextMoveEvalQueue();
          clearCurrentPositionEngineEvalRows();
          renderExplorerRows();
        } else {
          applyEngineEvalCacheToRows(getExplorerSourceRows(), state.game ? state.game.fen() : '');
          renderExplorerRows();
          maybeRunNextMoveEvalQueue();
        }
        renderEnginePanel();
      });
    }

    if (els.quickEvalMode) {
      els.quickEvalMode.addEventListener('change', () => {
        state.engine.evalMode = String(els.quickEvalMode.value || 'fast').toLowerCase() === 'pro' ? 'pro' : 'fast';
        persistQuickEvalModePreference(state.engine.evalMode);
        if (state.engine.evalNextMoves) {
          cancelNextMoveEvalQueue();
          clearCurrentPositionEngineEvalRows();
          applyEngineEvalCacheToRows(getExplorerSourceRows(), state.game ? state.game.fen() : '');
          renderExplorerRows();
          maybeRunNextMoveEvalQueue();
        }
        renderEnginePanel();
      });
    }

    if (els.gamesBody) {
      els.gamesBody.addEventListener('click', (event) => {
        const target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
        if (!target) return;
        const action = target.getAttribute('data-action');
        const idx = Number(target.getAttribute('data-game-index'));
        if (action === 'review') {
          event.preventDefault();
          viewGamePgn(idx);
        }
      });
    }

    if (els.movesNotation) {
      els.movesNotation.addEventListener('click', (event) => {
        const target = event.target && event.target.closest ? event.target.closest('[data-review-ply]') : null;
        if (!target) return;
        setMoveReviewPly(Number(target.getAttribute('data-review-ply')));
      });
    }

    els.movesFirstBtn?.addEventListener('click', () => setMoveReviewPly(0));
    els.movesPrevBtn?.addEventListener('click', () => setMoveReviewPly(state.moveReview.ply - 1));
    els.movesNextBtn?.addEventListener('click', () => setMoveReviewPly(state.moveReview.ply + 1));
    els.movesLastBtn?.addEventListener('click', () => setMoveReviewPly(state.moveReview.moves.length));
    els.movesReturnGamesBtn?.addEventListener('click', () => setActiveTab('games'));

    window.addEventListener('resize', () => {
      if (state.board && typeof state.board.resize === 'function') {
        state.board.resize();
      }
    });

    window.addEventListener('beforeunload', () => {
      destroyBoard();
      clearEngineDebounce();
      if (state.engine.client) state.engine.client.terminate();
      if (state.engine.evalClient) state.engine.evalClient.terminate();
    });
    window.addEventListener('pagehide', destroyBoard);

  }

  function captureChessboardGlobalHandlers() {
    const jquery = window.jQuery;
    if (typeof jquery?._data !== 'function') return [];
    const eventTypes = new Set(['mousedown', 'mousemove', 'mouseup', 'touchstart', 'touchmove', 'touchend']);
    return [window, document.body].filter(Boolean).flatMap((target) => {
      const events = jquery._data(target, 'events') || {};
      return Object.entries(events).flatMap(([type, handlers]) => {
        if (!eventTypes.has(type)) return [];
        return handlers.map((binding) => ({ target, type, binding }));
      });
    });
  }

  function createLegacyInputController(existingBindings) {
    const jquery = window.jQuery;
    const ownedBindings = typeof jquery === 'function'
      ? captureChessboardGlobalHandlers().filter((item) => !existingBindings.has(item.binding))
      : [];
    let attached = true;
    let destroyed = false;
    const eventNameFor = ({ type, binding }) => binding.namespace ? `${type}.${binding.namespace}` : type;
    const remove = (item) => {
      const target = jquery(item.target);
      const eventName = eventNameFor(item);
      if (item.binding.selector) target.off(eventName, item.binding.selector, item.binding.handler);
      else target.off(eventName, item.binding.handler);
    };
    const add = (item) => {
      const target = jquery(item.target);
      const eventName = eventNameFor(item);
      const { selector, data, handler } = item.binding;
      if (selector && data !== undefined) target.on(eventName, selector, data, handler);
      else if (selector) target.on(eventName, selector, handler);
      else if (data !== undefined) target.on(eventName, data, handler);
      else target.on(eventName, handler);
    };
    return {
      detach() {
        if (!attached || destroyed) return false;
        ownedBindings.forEach(remove);
        attached = false;
        return true;
      },
      attach() {
        if (attached || destroyed) return false;
        ownedBindings.forEach(add);
        attached = true;
        return true;
      },
      destroy() {
        if (destroyed) return false;
        ownedBindings.forEach(remove);
        attached = false;
        destroyed = true;
        return true;
      },
      snapshot() {
        return Object.freeze({ attached, ownedBindingCount: ownedBindings.length, destroyed });
      }
    };
  }

  function cancelActiveBoardDrag() {
    clearTapSelection();
    if (!state.quietDragAdapter) return false;
    state.quietDragAdapter.setEnabled(false);
    state.quietDragAdapter.refreshEnabledState();
    return true;
  }

  function canStartBoardDrag(source, piece) {
    if (!state.game || state.game.game_over()) return false;
    if (state.activeTab === 'moves') return false;
    if (isOpeningDbDepthLimitReached()) {
      renderOpeningDbDepthLimit();
      return false;
    }
    if ((state.game.turn() === 'w' && String(piece || '').startsWith('b')) ||
        (state.game.turn() === 'b' && String(piece || '').startsWith('w'))) {
      return false;
    }
    return /^[a-h][1-8]$/.test(String(source || ''));
  }

  function clearTapSelection() {
    const hadSelection = !!state.tapSelection.source;
    state.tapSelection.source = '';
    state.tapSelection.legalTargets = new Map();
    els.board?.querySelectorAll?.(
      '[data-caissa-tap-selected], [data-caissa-tap-legal], [data-caissa-tap-capture]'
    ).forEach((square) => {
      square.removeAttribute('data-caissa-tap-selected');
      square.removeAttribute('data-caissa-tap-legal');
      square.removeAttribute('data-caissa-tap-capture');
    });
    if (els.actionStatus && hadSelection) setUntranslatedText(els.actionStatus, '');
  }

  function boardPieceId(piece) {
    if (!piece || !/[wb]/.test(String(piece.color || '')) || !/[pnbrqk]/.test(String(piece.type || ''))) return '';
    return `${piece.color}${String(piece.type).toUpperCase()}`;
  }

  function renderTapSelection() {
    const selection = state.tapSelection;
    els.board?.querySelectorAll?.(
      '[data-caissa-tap-selected], [data-caissa-tap-legal], [data-caissa-tap-capture]'
    ).forEach((square) => {
      square.removeAttribute('data-caissa-tap-selected');
      square.removeAttribute('data-caissa-tap-legal');
      square.removeAttribute('data-caissa-tap-capture');
    });
    if (!selection.source) return;
    els.board?.querySelector?.(`.square-${selection.source}`)?.setAttribute('data-caissa-tap-selected', 'true');
    selection.legalTargets.forEach((detail, target) => {
      const square = els.board?.querySelector?.(`.square-${target}`);
      if (!square) return;
      square.setAttribute('data-caissa-tap-legal', 'true');
      if (detail.capture) square.setAttribute('data-caissa-tap-capture', 'true');
    });
    if (els.actionStatus) {
      const destinations = Array.from(selection.legalTargets.keys()).join(', ');
      setLocalizedText(els.actionStatus, 'openingdb.tap.selected', `Selected ${selection.source}. Legal destinations: ${destinations || 'none'}.`, {
        source: selection.source,
        destinations: destinations || tr('openingdb.tap.none', 'none')
      });
    }
  }

  function selectTapSource(square) {
    const piece = state.game?.get?.(square) || null;
    const pieceId = boardPieceId(piece);
    if (!pieceId || !canStartBoardDrag(square, pieceId)) return false;
    const legalMoves = state.game.moves({ square, verbose: true }) || [];
    const legalTargets = new Map();
    legalMoves.forEach((move) => {
      const target = String(move?.to || '');
      if (!/^[a-h][1-8]$/.test(target)) return;
      const capture = !!move.captured || /[ce]/.test(String(move.flags || ''));
      const previous = legalTargets.get(target);
      legalTargets.set(target, { capture: capture || previous?.capture === true });
    });
    state.tapSelection.source = square;
    state.tapSelection.legalTargets = legalTargets;
    state.interactionMetrics.tapSelections += 1;
    renderTapSelection();
    return true;
  }

  function handleBoardTap(square) {
    if (!state.game || !state.board || state.activeTab === 'moves' || state.game.game_over()) {
      clearTapSelection();
      return false;
    }
    if (!/^[a-h][1-8]$/.test(String(square || ''))) return false;
    const selected = state.tapSelection.source;
    const piece = state.game.get(square);
    const friendly = !!piece && piece.color === state.game.turn();

    if (!selected) return friendly ? selectTapSource(square) : false;
    if (square === selected) {
      clearTapSelection();
      return true;
    }
    if (friendly) return selectTapSource(square);
    if (!state.tapSelection.legalTargets.has(square)) return false;

    const selectedPiece = state.game.get(selected);
    const pieceId = boardPieceId(selectedPiece);
    clearTapSelection();
    const outcome = applyBoardDrop(
      selected,
      square,
      pieceId,
      undefined,
      undefined,
      state.board.orientation?.()
    );
    if (outcome !== 'snapback') state.interactionMetrics.tapMovesApplied += 1;
    return outcome !== 'snapback';
  }

  function cancelScheduledPositionView() {
    state.positionViewGeneration += 1;
    if (state.positionViewFrame !== null) {
      window.cancelAnimationFrame(state.positionViewFrame);
      state.positionViewFrame = null;
    }
  }

  function schedulePositionViewAfterBoardCommit(fen) {
    cancelScheduledPositionView();
    updateMoveListFromGame(state.game);
    updateTurnPlyLabel(getOpeningDbPly(state.game));
    const generation = state.positionViewGeneration;
    state.positionViewFrame = window.requestAnimationFrame(() => {
      state.positionViewFrame = window.requestAnimationFrame(() => {
        state.positionViewFrame = null;
        if (generation !== state.positionViewGeneration) return;
        void updatePositionView(fen, { presentationAlreadyUpdated: true });
      });
    });
  }

  function applyBoardDrop(source, target, piece, _newPos, _oldPos, orientation) {
    state.interactionMetrics.boardMoveAttempts += 1;
    debugLog('[OpeningDB] onDrop', { source, target, piece, fenBefore: state.game.fen(), orientation });
    clearTapSelection();

    if (state.activeTab === 'moves') return 'snapback';

    if ((state.game.turn() === 'w' && String(piece || '').startsWith('b')) ||
        (state.game.turn() === 'b' && String(piece || '').startsWith('w'))) {
      console.warn('[OpeningDB] illegal move: wrong turn piece', { source, target, piece });
      return 'snapback';
    }

    // Opening Database's established product contract is automatic queen
    // promotion. Quiet Drag delegates to this exact move path unchanged.
    const move = state.game.move({ from: source, to: target, promotion: 'q' });
    if (move === null) {
      console.warn('[OpeningDB] illegal move', { source, target, piece });
      return 'snapback';
    }

    state.interactionMetrics.boardMovesApplied += 1;
    debugLog('[OpeningDB] legal move', { san: move.san, fenAfter: state.game.fen() });
    state.board.position(state.game.fen(), false);
    state.interactionMetrics.boardPositionWrites += 1;
    schedulePositionViewAfterBoardCommit(state.game.fen());
    return undefined;
  }

  function getQuietDragSnapshot() {
    const verboseHistory = state.game?.history?.({ verbose: true }) || [];
    return Object.freeze({
      fen: state.game?.fen?.() || '',
      history: state.game?.history?.({ verbose: false }) || [],
      uciHistory: verboseHistory.map((move) => `${move.from}${move.to}${move.promotion || ''}`),
      turn: state.game?.turn?.() || null,
      orientation: state.board?.orientation?.() || null,
      boardPosition: state.board?.position?.() || null,
      moveList: els.moveList?.value || '',
      openingLabel: els.openingLabel?.textContent || '',
      lookupStatus: els.lookupStatus?.textContent || '',
      positionRequestId: state.positionRequestId,
      lookupCount: openingDbDebugState.counters.lookupCount,
      interaction: { ...state.interactionMetrics },
      tapSelection: {
        source: state.tapSelection.source,
        legalTargets: Array.from(state.tapSelection.legalTargets.entries())
      },
      adapter: state.quietDragAdapter?.getMetrics?.() || null
    });
  }

  function isLocalQuietDragLab() {
    const localHosts = new Set(['127.0.0.1', 'localhost', '::1']);
    return localHosts.has(window.location.hostname)
      && URL_PARAMS.get(OPENINGDB_QUIET_DRAG_QUERY) === '1';
  }

  function installQuietDragLabApi() {
    if (!isLocalQuietDragLab()) return;
    window.__openingDbQuietDrag = Object.freeze({
      getSnapshot: getQuietDragSnapshot,
      getAdapter: () => state.quietDragAdapter,
      destroyBoard,
      recreateBoard: async () => {
        destroyBoard();
        await initBoard();
        return getQuietDragSnapshot();
      }
    });
  }

  function destroyBoard() {
    if (!state.board && !state.quietDragAdapter && !state.boardCleanup) return false;
    state.boardDestroying = true;
    cancelScheduledPositionView();
    clearTapSelection();
    state.quietDragAdapter?.destroy?.();
    state.quietDragAdapter = null;
    state.boardCleanup?.();
    state.boardCleanup = null;
    state.board = null;
    state.boardDestroying = false;
    return true;
  }

  async function initBoard() {
    if (!state.game) {
      state.game = new Chess();
      state.openingDbInitialFen = state.game.fen();
    }
    destroyBoard();

    let quietDragModule = null;
    try {
      quietDragModule = await import(OPENINGDB_QUIET_DRAG_URL);
    } catch (error) {
      console.error('[OpeningDB] Quiet Drag unavailable; retaining legacy board drag.', error);
    }

    try {
      const existingBindings = new Set(captureChessboardGlobalHandlers().map((item) => item.binding));
      const board = Chessboard('openingDbBoard', {
        draggable: true,
        position: state.game.fen(),
        orientation: state.boardFlipped ? 'black' : 'white',
        showNotation: true,
        pieceTheme: '/img/chesspieces/wikipedia/{piece}.png',
        onDragStart: canStartBoardDrag,
        onDrop: applyBoardDrop,
        onSnapEnd: () => {
          // Legacy comparison only. Quiet Drag commits the canonical board once
          // inside applyBoardDrop and does not invoke this animated vendor phase.
          state.board?.position(state.game.fen(), false);
        }
      });
      const legacyInput = createLegacyInputController(existingBindings);
      const nativeDestroy = board.destroy.bind(board);
      state.board = board;
      state.boardCleanup = () => {
        legacyInput.destroy();
        nativeDestroy();
      };

      if (quietDragModule?.create) {
        legacyInput.detach();
        try {
          state.quietDragAdapter = quietDragModule.create(els.board, {
            board,
            qaQuery: OPENINGDB_QUIET_DRAG_QUERY,
            qaLabel: 'Opening Database drag comparison',
            qaTitle: 'Opening Database',
            isEnabled: () => state.board === board && !state.boardDestroying,
            onDragStart: canStartBoardDrag,
            onTap: handleBoardTap,
            onDrop: (source, target, metadata) => applyBoardDrop(
              source,
              target,
              metadata?.pieceId,
              undefined,
              undefined,
              board.orientation()
            ),
            onEnabledChange: (enabled) => {
              if (state.boardDestroying) return;
              if (enabled) legacyInput.detach();
              else legacyInput.attach();
            },
            getLegacyInputState: () => legacyInput.snapshot()
          });
        } catch (error) {
          legacyInput.attach();
          console.error('[OpeningDB] Quiet Drag adapter failed; retaining legacy board drag.', error);
        }
      }
    } catch (err) {
      console.error('[OpeningDB] Board failed to initialize', err);
      renderBoardFatal('The board could not load. Refresh and try again.');
      throw err;
    }

    installQuietDragLabApi();

    setTimeout(() => {
      if (state.board && typeof state.board.resize === 'function') {
        state.board.resize();
      }
      const childCount = els.board ? els.board.children.length : 0;
      debugLog('[OpeningDB] board child count', childCount);
      if (childCount === 0) {
        const msg = 'Chessboard did not render markup';
        console.error('[OpeningDB] ' + msg);
        renderBoardFatal('The board could not load. Refresh and try again.');
      }
    }, 60);
  }

  function refreshOpeningDatabaseLocale() {
    openingDbI18n?.apply?.();
    refreshLocalizedTextBindings();
    renderDatasetFreshness();
    updateDownloadButtonLabel();

    if (state.game) {
      updateMoveListFromGame(state.game, { trackWrite: false });
      updateTurnPlyLabel(getOpeningDbPly(state.game));
      if (isOpeningDbDepthLimitReached()) {
        renderOpeningDbDepthLimit();
      } else if (state.currentRows.length || state.datasetsLoaded) {
        renderStatsRows(getExplorerDisplayRows());
        refreshRenderedEngineEvalCells();
      }
      updateCoverageBadge(state.latestPopularRows.length, state.latestAllLegalRows.length);
      checkTransitionState(state.latestPopularRows, getOpeningDbPly(state.game));
    }

    renderEnginePanel();
    renderRowDiagnostics();
    renderGamesRows(state.gamesResults);
    renderGamesSummary(state.gamesResults, state.gamesTotal);
    renderGameSearchMetadata();
    if (state.gamesStatusPresentation) setGamesStatus(state.gamesStatusPresentation.fallback);
    if (els.gamesScope) {
      const maxPlies = getGameSearchMaxPlies();
      setLocalizedText(els.gamesScope, 'openingdb.games.scope', `Results match the played move order for up to ${maxPlies} plies. Transpositions reached through a different line are not included.`, { maxPlies });
    }
    renderMoveReview();

    if (els.ecoLink) {
      const code = String(els.ecoCode?.textContent || '').replace(/^ECO\s*/i, '').trim();
      els.ecoLink.setAttribute('aria-label', code && code !== '—'
        ? tr('openingdb.eco.browseCode', `Browse ECO ${code}`, { code })
        : tr('openingdb.aria.ecoBrowse', 'Browse ECO opening codes'));
    }
  }

  async function runInit() {
    openingDbI18n?.subscribe?.(refreshOpeningDatabaseLocale);
    initializeMobileDataRegion();
    bindOpeningDbTabInteractions();
    setActiveTab(state.activeTab);
    debugLog('[OpeningDB] init start');
    debugLog('[OpeningDB] Chessboard typeof:', typeof window.Chessboard);
    debugLog('[OpeningDB] Chess typeof:', typeof window.Chess);
    debugLog('[OpeningDB] jQuery typeof:', typeof window.jQuery);
    debugLog('[OpeningDB] jQuery.fn typeof:', window.jQuery ? typeof window.jQuery.fn : 'undefined');
    debugLog('[OpeningDB] boardEl exists:', !!document.getElementById('openingDbBoard'));

    if (!els.board) {
      console.error('[OpeningDB] Board element missing');
      return;
    }

    if (!window.Chess || !window.Chessboard) {
      const msg = 'Chess dependencies not available';
      console.error('[OpeningDB] ' + msg);
      renderBoardFatal('The board could not load. Refresh and try again.');
      return;
    }

    try {
      configureNodeApiMode();
      if (els.engineDiagnostics) els.engineDiagnostics.hidden = !DEBUG;
      if (els.engineDepth) {
        const d = Number(els.engineDepth.value) || ENGINE_DEFAULT_DEPTH;
        state.engine.depth = d;
      }
      if (els.engineMultiPV) {
        const m = Number(els.engineMultiPV.value) || 1;
        state.engine.multiPV = m;
      }
      state.engine.evalNextMoves = loadQuickEvalPreference();
      if (els.quickEvalToggle) {
        els.quickEvalToggle.checked = state.engine.evalNextMoves;
      }
      state.engine.evalMode = loadQuickEvalModePreference();
      if (els.quickEvalMode) {
        els.quickEvalMode.value = state.engine.evalMode;
      }
      state.explorerSortMode = 'popularity';
      state.engine.debug.workerUrl = new URL('/assets/vendor/stockfish/19.0.0/stockfish-19-lite-single.js', window.location.origin).toString();
      state.engine.debug.wasmUrl = new URL('/assets/vendor/stockfish/19.0.0/stockfish-19-lite-single.wasm', window.location.origin).toString();
      state.engine.debug.handshakeState = 'idle';
      state.engine.debug.lastStopReason = '';
      state.engine.debug.lastLine = '';
      state.engine.debug.lastInfoAt = 0;
      state.engine.debug.errors = [];
      renderEnginePanel();
      renderExplorerSortControls();
      updateExplorerSortStatus();
      await initBoard();
      bindEvents();
      updateDownloadButtonLabel();
      setGamesStatus('Ready to search.');
      renderGamesSummary([], 0);
      if (els.gamesScope) {
        const maxPlies = getGameSearchMaxPlies();
        setLocalizedText(els.gamesScope, 'openingdb.games.scope', `Results match the played move order for up to ${maxPlies} plies. Transpositions reached through a different line are not included.`, { maxPlies });
      }
      loadDatasets();
    } catch (err) {
      console.error('[OpeningDB] init fatal', err);
      renderBoardFatal('The board could not load. Refresh and try again.');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runInit, { once: true });
  } else {
    runInit();
  }
})();
