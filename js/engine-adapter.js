/*
 * EngineAdapter - unified UCI worker adapter for CAISSA engines
 * Supports Stockfish-style WASM workers and a consistent API for Play + Arena.
 */

(function () {
    let runtimeInstanceSequence = 0;
    const APPROVED_WORKER_URLS = new Set([
        '/engine/stockfish-working.js',
        '/assets/vendor/stockfish/18.0.0/stockfish-18-lite-single.js',
        '/assets/vendor/stockfish/19.0.0/stockfish-19-lite-single.js'
    ]);

    class EngineAdapter {
        constructor(config = {}) {
            this.config = config || {};
            this.id = this.config.id || 'stockfish';
            this.name = this.config.name || 'Engine';
            this.workerPath = this.config.workerPath || 'engine/stockfish-working.js';
            this.wasmPath = this.config.wasmPath || '';
            this.defaultOptions = this.config.defaultOptions || {};
            this.expectedUci = this.config.expectedUci || null;
            this.runtimeIdentityExpectation = this.config.runtimeIdentityExpectation || null;
            this.requireRuntimeIdentity = this.config.requireRuntimeIdentity === true;
            this.providerId = this.config.providerId || this.id;
            this.requestedEngineId = this.config.requestedEngineId || this.id;
            this.uciIdentity = { name: null, author: null, validated: false };
            this.supportsChess960 = !!this.config.supportsChess960;
            this.notes = this.config.notes || '';
            this.autoStart = this.config.autoStart !== false;
            this.owner = this.config.owner || 'legacy';
            this.handshakeTimeoutMs = Math.max(250, Math.min(10000,
                Number(this.config.handshakeTimeoutMs) || 4000));

            this.engine = null;
            this.workerGeneration = 0;
            this.startPromise = null;
            this.startResolve = null;
            this.startReject = null;
            this.handshakeTimer = null;
            this.handshakePhase = 'absent';
            this.runtimeIdentityRecord = Object.freeze({
                runtimeInstanceId: null,
                providerId: this.providerId,
                requestedEngineId: this.requestedEngineId,
                reportedUciName: null,
                reportedAuthor: null,
                workerAsset: this.workerPath,
                createdAt: null,
                identityValidated: false,
                status: 'created'
            });
            this.runtimeUnavailableNotified = false;
            this.searchTimeoutMs = Math.max(500, Math.min(30000, Number(this.config.searchTimeoutMs) || 10000));
            this.searchTimer = null;
            this.ready = false;
            this.configured = false;
            this.analyzing = false;
            this.skillLevel = 5;
            this.searchDepth = this.config.defaultDepth || 20;
            this.multipv = 1;
            this.gameplayStrengthOptions = null;
            this.wasmSupported = typeof WebAssembly === 'object';

            this.searchId = 0;
            this.activeSearchId = 0;
            this.currentFen = null;
            this.attributionGeneration = 0;
            this.attributionEnabled = false;
            this.attributionBarrierPending = false;
            this.attributionAwaitingBestmove = false;
            this.attributionRestoreMultiPvAfterStop = false;
            this.attributedActive = null;
            this.attributedPending = null;
            this.attributionDiagnostics = {
                generations: 0,
                superseded: 0,
                rejectedRawMessages: 0,
                completed: 0,
                canceled: 0
            };

            this.onReady = null;
            this.onBestMove = null;
            this.onInfo = null;
            this.onError = null;
            this.onLine = null;

            this.commandQueue = [];
            this.basePath = this.getBasePath();

            if (this.autoStart) this.start().catch(() => {});
        }

        updateRuntimeIdentity(status, fields = {}) {
            this.runtimeIdentityRecord = Object.freeze({
                ...this.runtimeIdentityRecord,
                ...fields,
                status
            });
            return this.runtimeIdentityRecord;
        }

        validateRuntimeIdentity() {
            const identity = this.uciIdentity;
            if (this.expectedUci) {
                return identity.name === this.expectedUci.name
                    && identity.author === this.expectedUci.author;
            }
            if (!this.requireRuntimeIdentity) return true;
            const expectation = this.runtimeIdentityExpectation;
            if (!expectation) return false;
            if (expectation.requireName !== false && !identity.name) return false;
            if (expectation.requireAuthor !== false && !identity.author) return false;
            try {
                if (expectation.namePattern
                    && !(new RegExp(expectation.namePattern, 'i')).test(identity.name || '')) return false;
                if (expectation.authorPattern
                    && !(new RegExp(expectation.authorPattern, 'i')).test(identity.author || '')) return false;
            } catch (_error) {
                return false;
            }
            return true;
        }

        notifyRuntimeUnavailable(error) {
            if (this.runtimeUnavailableNotified) return;
            this.runtimeUnavailableNotified = true;
            this.config.onRuntimeUnavailable?.(Object.freeze({
                providerId: this.providerId,
                requestedEngineId: this.requestedEngineId,
                runtimeInstanceId: this.runtimeIdentityRecord.runtimeInstanceId,
                code: error?.code || 'ENGINE_UNAVAILABLE',
                message: error?.message || 'The chess engine is unavailable.'
            }));
        }

        getBasePath() {
            const path = window.location.pathname;
            if (path.includes('/')) {
                const parts = path.split('/');
                if (parts[parts.length - 1].includes('.')) {
                    parts.pop();
                }
                const basePath = parts.join('/');
                return basePath.endsWith('/') ? basePath : basePath + '/';
            }
            return './';
        }

        resolvePath(path) {
            if (!path) return '';
            if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('/')) {
                return path;
            }
            return this.basePath + path;
        }

        clearHandshakeTimer() {
            if (this.handshakeTimer !== null) {
                clearTimeout(this.handshakeTimer);
                this.handshakeTimer = null;
            }
        }

        armHandshakeDeadline(phase, generation) {
            this.clearHandshakeTimer();
            this.handshakePhase = phase;
            this.handshakeTimer = setTimeout(() => {
                if (generation !== this.workerGeneration || this.ready) return;
                this.failGeneration(generation, 'ENGINE_HANDSHAKE_TIMEOUT',
                    'The chess engine did not become ready in time.');
            }, this.handshakeTimeoutMs);
        }

        failGeneration(generation, code, message) {
            if (generation !== this.workerGeneration) return false;
            const error = new Error(message || 'The chess engine is unavailable.');
            error.code = code;
            const reject = this.startReject;
            this.startReject = null;
            this.terminate(code);
            this.updateRuntimeIdentity('failed', {
                reportedUciName: this.uciIdentity.name,
                reportedAuthor: this.uciIdentity.author,
                identityValidated: false
            });
            reject?.(error);
            if (this.onError) this.onError(error);
            this.notifyRuntimeUnavailable(error);
            window.dispatchEvent?.(new CustomEvent('caissa-engine-failure', { detail: { category: code } }));
            return true;
        }

        clearSearchTimer() {
            if (this.searchTimer !== null) { clearTimeout(this.searchTimer); this.searchTimer = null; }
        }

        armSearchDeadline(generation) {
            this.clearSearchTimer();
            this.searchTimer = setTimeout(() => {
                if (generation !== this.workerGeneration || !this.analyzing) return;
                this.failGeneration(generation, 'ENGINE_SEARCH_TIMEOUT', 'The bot move took too long.');
            }, this.searchTimeoutMs);
        }

        start() {
            try { window.CaissaExternalFairPlayGate?.assertAllowed?.(); }
            catch (error) {
                const denied = Promise.reject(error);
                denied.catch(() => {});
                this.notifyRuntimeUnavailable(error);
                return denied;
            }
            if (this.ready) return Promise.resolve(this);
            if (this.startPromise) return this.startPromise;
            this.startPromise = new Promise((resolve, reject) => {
                this.startResolve = resolve;
                this.startReject = reject;
            });
            const pending = this.startPromise;
            try {
                const workerUrl = this.resolvePath(this.workerPath);
                if (!workerUrl) {
                    throw new Error('Worker path is missing');
                }
                if (!APPROVED_WORKER_URLS.has(workerUrl)) {
                    throw new Error('Worker URL is not approved');
                }
                this.uciIdentity = { name: null, author: null, validated: false };
                const generation = ++this.workerGeneration;
                this.runtimeUnavailableNotified = false;
                const createdAt = new Date().toISOString();
                const runtimeInstanceId = `${this.providerId}:${Date.now().toString(36)}:${generation}:${++runtimeInstanceSequence}`;
                this.runtimeIdentityRecord = Object.freeze({
                    runtimeInstanceId,
                    providerId: this.providerId,
                    requestedEngineId: this.requestedEngineId,
                    reportedUciName: null,
                    reportedAuthor: null,
                    workerAsset: workerUrl,
                    createdAt,
                    identityValidated: false,
                    status: 'starting'
                });
                const worker = new Worker(workerUrl);
                this.engine = worker;
                if (window.CaissaExternalFairPlayGate) {
                    this.externalFairPlayListener = () => {
                        if (!window.CaissaExternalFairPlayGate.isBlocked()) return;
                        this.terminate('external-fair-play');
                        try { window.CaissaExternalFairPlayGate.assertAllowed(); }
                        catch (error) { this.notifyRuntimeUnavailable(error); }
                    };
                    window.addEventListener?.('caissa:external-fair-play', this.externalFairPlayListener);
                }
                worker.onmessage = (event) => {
                    if (generation !== this.workerGeneration || worker !== this.engine) return;
                    const message = typeof event.data === 'string'
                        ? event.data
                        : (event.data?.data ?? String(event.data));
                    this.handleMessage(message, generation);
                };
                worker.onerror = () => {
                    this.failGeneration(generation, 'ENGINE_WORKER_ERROR', 'The chess engine stopped unexpectedly.');
                };
                worker.onmessageerror = () => {
                    this.failGeneration(generation, 'ENGINE_MESSAGE_ERROR', 'The chess engine returned an unreadable response.');
                };
                this.armHandshakeDeadline('awaiting-uciok', generation);
                this.send('uci');
            } catch (error) {
                const generation = this.workerGeneration;
                const wrapped = new Error('Could not load chess engine.');
                wrapped.code = 'ENGINE_CONSTRUCTION_FAILED';
                const reject = this.startReject;
                this.startReject = null;
                this.terminate('constructor-failure');
                this.updateRuntimeIdentity('failed', { identityValidated: false });
                reject?.(wrapped);
                if (this.onError) this.onError(wrapped);
                this.notifyRuntimeUnavailable(wrapped);
            }
            return pending;
        }

        handleMessage(message, generation = this.workerGeneration) {
            if (generation !== this.workerGeneration || !this.engine || typeof message !== 'string') return;
            if (this.onLine) {
                this.onLine(message);
            }

            if (message.startsWith('id name ')) {
                this.uciIdentity.name = message.slice('id name '.length).trim();
            }
            if (message.startsWith('id author ')) {
                this.uciIdentity.author = message.slice('id author '.length).trim();
            }

            if (message.trim() === 'uciok') {
                if (this.handshakePhase !== 'awaiting-uciok') return;
                if (!this.validateRuntimeIdentity()) {
                    this.failGeneration(generation, 'ENGINE_IDENTITY_MISMATCH',
                        'The chess engine identity did not match the configured provider.');
                    return;
                }
                this.uciIdentity.validated = true;
                this.updateRuntimeIdentity('identity-validated', {
                    reportedUciName: this.uciIdentity.name,
                    reportedAuthor: this.uciIdentity.author,
                    identityValidated: true
                });
                this.clearHandshakeTimer();
                // `uciok` confirms protocol identity, not search readiness.
                this.configureEngine();
                this.armHandshakeDeadline('awaiting-readyok', generation);
            }

            if (message.trim() === 'readyok') {
                if (!this.ready && this.handshakePhase !== 'awaiting-readyok') return;
                this.clearHandshakeTimer();
                const firstReady = !this.ready;
                this.ready = true;
                this.handshakePhase = 'ready';
                this.updateRuntimeIdentity('ready', {
                    reportedUciName: this.uciIdentity.name,
                    reportedAuthor: this.uciIdentity.author,
                    identityValidated: this.uciIdentity.validated
                });
                this.processCommandQueue();
                this.completeAttributionBarrier();
                if (firstReady) {
                    const resolve = this.startResolve;
                    this.startResolve = this.startReject = null;
                    resolve?.(this);
                    if (this.onReady) this.onReady();
                }
            }

            if (message.startsWith('bestmove')) {
                this.clearSearchTimer();
                this.analyzing = false;
                const match = message.match(/bestmove ([a-h][1-8][a-h][1-8][qrbnQRBN]?)/);
                if (this.attributionEnabled) {
                    if (this.attributionBarrierPending && this.attributionAwaitingBestmove) {
                        this.attributionDiagnostics.rejectedRawMessages += 1;
                        this.attributionAwaitingBestmove = false;
                        if (this.attributionRestoreMultiPvAfterStop) {
                            this.send(`setoption name MultiPV value ${this.multipv}`);
                            this.attributionRestoreMultiPvAfterStop = false;
                        }
                        this.send('isready');
                        return;
                    }
                    if (this.attributionBarrierPending || !this.attributedActive
                        || !['bestmove', 'candidates'].includes(this.attributedActive.kind)) {
                        this.attributionDiagnostics.rejectedRawMessages += 1;
                        return;
                    }
                    const operation = this.attributedActive;
                    this.attributedActive = null;
                    operation.status = 'completed';
                    this.attributionDiagnostics.completed += 1;
                    if (operation.kind === 'candidates') {
                        this.send(`setoption name MultiPV value ${this.multipv}`);
                        const candidates = [...operation.candidates.values()]
                            .sort((a, b) => a.multipv - b.multipv).slice(0, operation.candidateCount);
                        operation.callback(Object.freeze(candidates.map(Object.freeze)), operation.generationId);
                        return;
                    }
                    const move = match ? match[1] : null;
                    const terminal = /bestmove \((?:none|null)\)/i.test(message);
                    if (move || terminal) {
                        const ponder = message.match(/ponder ([a-h][1-8][a-h][1-8][qrbnQRBN]?)/);
                        operation.callback(move, ponder ? ponder[1] : null, operation.generationId);
                    }
                    return;
                }
                if (match && this.onBestMove) {
                    const move = match[1];
                    const ponder = message.match(/ponder ([a-h][1-8][a-h][1-8][qrbnQRBN]?)/);
                    this.onBestMove(move, ponder ? ponder[1] : null);
                }
            }

            if (message.startsWith('info') && this.attributionEnabled) {
                if (this.attributionBarrierPending || !this.attributedActive
                    || !['analysis', 'bestmove', 'candidates'].includes(this.attributedActive.kind)) {
                    this.attributionDiagnostics.rejectedRawMessages += 1;
                    return;
                }
                if (message.includes(' pv ') || (message.includes('depth') && message.includes('score'))) {
                    if (this.attributedActive.kind === 'candidates') {
                        const info = this.parseInfo(message, null);
                        if (info?.pv?.[0] && info.depth >= (this.attributedActive.candidates.get(info.multipv)?.depth || 0))
                            this.attributedActive.candidates.set(info.multipv, Object.freeze({
                                move: info.pv[0],
                                multipv: info.multipv,
                                depth: info.depth,
                                score: info.score,
                                mate: info.mate,
                                pv: Object.freeze([...info.pv])
                            }));
                    } else {
                        const callback = this.attributedActive.kind === 'bestmove'
                            ? this.attributedActive.options.onInfo
                            : this.attributedActive.callback;
                        this.parseInfo(message, callback);
                    }
                }
                return;
            }

            if (message.startsWith('info') && this.onInfo) {
                if (message.includes(' pv ') || (message.includes('depth') && message.includes('score'))) {
                    this.parseInfo(message);
                }
            }

            if (message.startsWith('error') || message.includes('Error')) {
                if (this.onError) this.onError(new Error(message));
            }
        }

        parseInfo(message, callback = this.onInfo) {
            const info = {
                depth: 0,
                seldepth: 0,
                nodes: 0,
                nps: 0,
                score: null,
                mate: null,
                pv: [],
                time: 0,
                multipv: 1,
                currmove: null,
                hashfull: 0,
                tbhits: 0,
                rawLine: message
            };

            const depthMatch = message.match(/depth (\d+)/);
            if (depthMatch) info.depth = parseInt(depthMatch[1], 10);

            const seldepthMatch = message.match(/seldepth (\d+)/);
            if (seldepthMatch) info.seldepth = parseInt(seldepthMatch[1], 10);

            const nodesMatch = message.match(/nodes (\d+)/);
            if (nodesMatch) info.nodes = parseInt(nodesMatch[1], 10);

            const npsMatch = message.match(/nps (\d+)/);
            if (npsMatch) info.nps = parseInt(npsMatch[1], 10);

            const timeMatch = message.match(/time (\d+)/);
            if (timeMatch) info.time = parseInt(timeMatch[1], 10);

            const multipvMatch = message.match(/multipv (\d+)/);
            if (multipvMatch) info.multipv = parseInt(multipvMatch[1], 10);

            const currmoveMatch = message.match(/currmove ([a-h][1-8][a-h][1-8][qrbnQRBN]?)/);
            if (currmoveMatch) info.currmove = currmoveMatch[1];

            const hashfullMatch = message.match(/hashfull (\d+)/);
            if (hashfullMatch) info.hashfull = parseInt(hashfullMatch[1], 10);

            const tbhitsMatch = message.match(/tbhits (\d+)/);
            if (tbhitsMatch) info.tbhits = parseInt(tbhitsMatch[1], 10);

            const scoreMatch = message.match(/score cp (-?\d+)/);
            if (scoreMatch) {
                const rawCp = parseInt(scoreMatch[1], 10);
                info.score = this.normalizeScore(rawCp);
            }

            const mateMatch = message.match(/score mate (-?\d+)/);
            if (mateMatch) {
                const rawMate = parseInt(mateMatch[1], 10);
                info.mate = this.normalizeMate(rawMate);
            }

            const pvMatch = message.match(/\s+pv\s+(.+)$/);
            if (pvMatch) {
                info.pv = pvMatch[1].trim().split(/\s+/).filter(m => m.length > 0);
            }

            if (callback && (info.pv.length > 0 || Number.isFinite(info.score) || Number.isFinite(info.mate))) {
                callback(info, this.attributedActive?.generationId ?? null);
            }
            return info;
        }

        createAttributedOperation(kind, fen, callback, options) {
            const generated = this.config.generationIdFactory?.();
            const sequence = ++this.attributionGeneration;
            const generationId = typeof generated === 'string' && generated
                ? `${generated}:${sequence}`
                : `engine-generation:${sequence}`;
            this.attributionDiagnostics.generations += 1;
            return {
                generationId,
                kind,
                fen,
                callback,
                options,
                candidateCount: kind === 'candidates' ? options.candidateCount : null,
                candidates: kind === 'candidates' ? new Map() : null,
                status: 'created'
            };
        }

        invalidateAttributedOperation(operation, status) {
            if (!operation || ['completed', 'superseded', 'canceled'].includes(operation.status)) return;
            operation.status = status;
            if (status === 'superseded') this.attributionDiagnostics.superseded += 1;
            if (status === 'canceled') this.attributionDiagnostics.canceled += 1;
        }

        activateAttributedOperation(operation) {
            if (!operation || operation.status !== 'created') return;
            operation.status = 'active';
            this.attributedActive = operation;
            this.currentFen = operation.fen;
            const requestedMultiPv = operation.kind === 'candidates'
                ? operation.candidateCount
                : operation.options.multiPv;
            if (requestedMultiPv) this.send(`setoption name MultiPV value ${requestedMultiPv}`);
            this.applyGameplayStrengthOptions(operation.options.uciOptions);
            this.setPosition(operation.fen);
            this.go(operation.options);
            if (operation.options.infinite) this.clearSearchTimer();
            else this.armSearchDeadline(this.workerGeneration);
        }

        completeAttributionBarrier() {
            if (!this.attributionBarrierPending) return;
            this.attributionBarrierPending = false;
            this.attributionAwaitingBestmove = false;
            const pending = this.attributedPending;
            this.attributedPending = null;
            this.activateAttributedOperation(pending);
        }

        startAttributedOperation(kind, fen, callback, options = {}) {
            if (!this.ready) {
                if (this.onError) this.onError(new Error('Engine not ready'));
                return null;
            }
            if (typeof callback !== 'function') return null;

            this.attributionEnabled = true;
            const operation = this.createAttributedOperation(kind, fen, callback, options);
            const needsBarrier = this.attributionBarrierPending || this.attributionGeneration > 1
                || this.attributedActive || this.analyzing;

            this.invalidateAttributedOperation(this.attributedActive, 'superseded');
            this.attributedActive = null;
            this.invalidateAttributedOperation(this.attributedPending, 'superseded');
            this.attributedPending = null;

            if (!needsBarrier) {
                this.activateAttributedOperation(operation);
                return operation.generationId;
            }

            this.attributedPending = operation;
            if (!this.attributionBarrierPending) {
                const wasAnalyzing = this.analyzing;
                this.attributionBarrierPending = true;
                this.attributionAwaitingBestmove = wasAnalyzing;
                if (wasAnalyzing) this.send('stop');
                this.analyzing = false;
                if (!wasAnalyzing) this.send('isready');
            }
            return operation.generationId;
        }

        cancelAttributedSearch() {
            if (!this.attributionEnabled) return false;
            const hadOperation = Boolean(this.attributedActive || this.attributedPending || this.attributionBarrierPending);
            const wasAnalyzing = this.analyzing;
            const usesTemporaryMultiPv = (operation) => operation?.kind === 'candidates'
                || Number(operation?.options?.multiPv) > 0;
            const restoreMultiPv = usesTemporaryMultiPv(this.attributedActive)
                || usesTemporaryMultiPv(this.attributedPending);
            this.invalidateAttributedOperation(this.attributedActive, 'canceled');
            this.invalidateAttributedOperation(this.attributedPending, 'canceled');
            this.attributedActive = null;
            this.attributedPending = null;
            const stoppedActiveSearch = this.analyzing;
            if (stoppedActiveSearch) this.send('stop');
            if (restoreMultiPv && !stoppedActiveSearch) this.send(`setoption name MultiPV value ${this.multipv}`);
            this.clearSearchTimer();
            this.analyzing = false;
            if (!this.attributionBarrierPending && (hadOperation || wasAnalyzing)) {
                this.attributionBarrierPending = true;
                this.attributionAwaitingBestmove = stoppedActiveSearch;
                this.attributionRestoreMultiPvAfterStop = restoreMultiPv && stoppedActiveSearch;
                if (!stoppedActiveSearch) this.send('isready');
            } else if (this.attributionAwaitingBestmove && restoreMultiPv) {
                this.attributionRestoreMultiPvAfterStop = true;
            }
            return hadOperation;
        }

        inspectAttribution() {
            return Object.freeze({
                enabled: this.attributionEnabled,
                barrierPending: this.attributionBarrierPending,
                activeGenerationId: this.attributedActive?.generationId ?? null,
                pendingGenerationId: this.attributedPending?.generationId ?? null,
                activeOperationCount: Number(Boolean(this.attributedActive))
                    + Number(Boolean(this.attributedPending)),
                diagnostics: Object.freeze({ ...this.attributionDiagnostics })
            });
        }

        normalizeScore(rawCp) {
            if (!this.currentFen) return rawCp / 100;
            const fenParts = this.currentFen.split(' ');
            const sideToMove = fenParts[1];
            const normalizedCp = (sideToMove === 'b') ? -rawCp : rawCp;
            return normalizedCp / 100;
        }

        normalizeMate(rawMate) {
            if (!this.currentFen) return rawMate;
            const fenParts = this.currentFen.split(' ');
            const sideToMove = fenParts[1];
            return (sideToMove === 'b') ? -rawMate : rawMate;
        }

        configureEngine() {
            if (this.configured) return;

            if (this.multipv) {
                this.send(`setoption name MultiPV value ${this.multipv}`);
            }

            if (this.supportsChess960) {
                const chess960Enabled = !!(window.App && App.chess960Enabled);
                this.send(`setoption name UCI_Chess960 value ${chess960Enabled ? 'true' : 'false'}`);
            }

            Object.keys(this.defaultOptions || {}).forEach((key) => {
                const value = this.defaultOptions[key];
                if (value === undefined || value === null) return;
                this.send(`setoption name ${key} value ${value}`);
            });

            this.send('isready');
            this.configured = true;
        }

        applyGameplayStrengthOptions(options) {
            if (!options || typeof options !== 'object') return false;
            const skill = Number(options['Skill Level']);
            const elo = Number(options.UCI_Elo);
            if (!Number.isInteger(skill) || skill < 0 || skill > 20
                || typeof options.UCI_LimitStrength !== 'boolean'
                || !Number.isInteger(elo) || elo < 1320 || elo > 3190) return false;
            const normalized = Object.freeze({ 'Skill Level': skill,
                UCI_LimitStrength: options.UCI_LimitStrength, UCI_Elo: elo });
            this.send(`setoption name Skill Level value ${normalized['Skill Level']}`);
            this.send(`setoption name UCI_LimitStrength value ${normalized.UCI_LimitStrength}`);
            this.send(`setoption name UCI_Elo value ${normalized.UCI_Elo}`);
            this.gameplayStrengthOptions = normalized;
            return true;
        }

        send(command) {
            if (/^go(?:\s|$)/u.test(command)) {
                try { window.CaissaExternalFairPlayGate?.assertAllowed?.(); }
                catch (error) {
                    this.terminate('external-fair-play');
                    this.notifyRuntimeUnavailable(error);
                    return;
                }
            }
            if (this.engine) {
                this.engine.postMessage(command);
            } else if (!this.ready) {
                this.commandQueue.push(command);
            }
        }

        processCommandQueue() {
            while (this.commandQueue.length > 0) {
                const command = this.commandQueue.shift();
                this.send(command);
            }
        }

        setSkillLevel(level) {
            this.searchDepth = 20;
        }

        setMultiPV(lines) {
            this.multipv = Math.max(1, Math.min(5, parseInt(lines, 10)));
            if (this.ready) {
                this.send(`setoption name MultiPV value ${this.multipv}`);
            }
        }

        newGame() {
            if (this.attributionEnabled) this.cancelAttributedSearch();
            else this.stop();
            this.send('ucinewgame');
            this.send('isready');
        }

        ucinewgame() {
            this.newGame();
        }

        setPosition(fen, moves = []) {
            let command = `position fen ${fen}`;
            if (moves.length > 0) {
                command += ` moves ${moves.join(' ')}`;
            }
            this.send(command);
        }

        setPositionFromStartpos(moves = []) {
            let command = 'position startpos';
            if (moves.length > 0) {
                command += ` moves ${moves.join(' ')}`;
            }
            this.send(command);
        }

        go(options = {}) {
            this.analyzing = true;
            let command = 'go';

            const hasClockTimeControl = options.wtime !== undefined || options.btime !== undefined
                || options.winc !== undefined || options.binc !== undefined;
            if (options.movetime) {
                command += ` movetime ${options.movetime}`;
            } else if (options.depth) {
                command += ` depth ${options.depth}`;
            } else if (!options.infinite && !hasClockTimeControl) {
                command += ` depth ${this.searchDepth}`;
            }

            if (options.wtime !== undefined) command += ` wtime ${options.wtime}`;
            if (options.btime !== undefined) command += ` btime ${options.btime}`;
            if (options.winc !== undefined) command += ` winc ${options.winc}`;
            if (options.binc !== undefined) command += ` binc ${options.binc}`;
            if (options.movestogo) command += ` movestogo ${options.movestogo}`;

            if (options.infinite) command = 'go infinite';
            if (options.ponder) command += ' ponder';

            this.send(command);
        }

        stop() {
            if (this.analyzing) {
                this.send('stop');
                this.analyzing = false;
                this.clearSearchTimer();
            }
        }

        ponderhit() {
            if (this.analyzing) {
                this.send('ponderhit');
            }
        }

        analyze(fen, depth = null) {
            this.setPosition(fen);
            const options = depth ? { depth } : { infinite: false };
            this.go(options);
        }

        getBestMove(fen, callback, options = {}) {
            if (!this.ready) {
                if (this.onError) this.onError(new Error('Engine not ready'));
                return;
            }

            this.searchId += 1;
            this.activeSearchId = this.searchId;
            this.currentFen = fen;

            this.onBestMove = callback;
            this.applyGameplayStrengthOptions(options.uciOptions);
            this.setPosition(fen);
            this.go(options);
        }

        getBestMoveAttributed(fen, callback, options = {}) {
            return this.startAttributedOperation('bestmove', fen, callback, options);
        }

        getCandidatesAttributed(fen, callback, options = {}) {
            const candidateCount = Math.max(2, Math.min(5, Number(options.candidateCount) || 3));
            const operationCallback = typeof callback === 'function' ? callback : null;
            if (!operationCallback) return null;
            const generationId = this.startAttributedOperation('candidates', fen, operationCallback,
                { depth: Math.max(1, Math.min(20, Number(options.depth) || 8)), candidateCount });
            return generationId;
        }

        startAnalysis(fen, infoCallback, depth = null) {
            if (!this.ready) {
                if (this.onError) this.onError(new Error('Engine not ready'));
                return;
            }

            this.searchId += 1;
            this.activeSearchId = this.searchId;
            this.currentFen = fen;

            this.stop();
            this.onInfo = infoCallback;
            this.setPosition(fen);
            const options = depth ? { depth } : { depth: 20 };
            this.go(options);
        }

        startAnalysisAttributed(fen, infoCallback, depth = null) {
            const options = depth ? { depth } : { depth: 20 };
            return this.startAttributedOperation('analysis', fen, infoCallback, options);
        }

        startInfiniteAnalysisAttributed(fen, infoCallback, options = {}) {
            const multiPv = Math.max(1, Math.min(5, Number(options.multiPv) || 1));
            return this.startAttributedOperation('analysis', fen, infoCallback, {
                infinite: true,
                multiPv
            });
        }

        stopAnalysis() {
            if (this.attributionEnabled) {
                this.cancelAttributedSearch();
                return;
            }
            this.stop();
            this.onInfo = null;
        }

        eval(fen, callback, depth = 20) {
            if (!this.ready) return;

            let evaluationInfo = null;
            this.onInfo = (info) => {
                if (info.depth >= depth) {
                    evaluationInfo = info;
                }
            };

            this.onBestMove = () => {
                this.onInfo = null;
                if (callback && evaluationInfo) {
                    callback(evaluationInfo);
                }
            };

            this.setPosition(fen);
            this.go({ depth });
        }

        isReady() {
            return this.ready;
        }

        getUciIdentity() {
            return Object.freeze({ ...this.uciIdentity });
        }

        getRuntimeIdentity() {
            return this.runtimeIdentityRecord;
        }

        isAnalyzing() {
            return this.analyzing;
        }

        getSkillLevel() {
            return this.skillLevel;
        }

        getSearchDepth() {
            return this.searchDepth;
        }

        getGameplayStrengthOptions() {
            return this.gameplayStrengthOptions ? Object.freeze({ ...this.gameplayStrengthOptions }) : null;
        }

        supportsWASM() {
            return this.wasmSupported;
        }

        quit() {
            if (this.engine) {
                this.send('quit');
                setTimeout(() => {
                    if (this.engine) {
                        this.engine.terminate();
                        this.engine = null;
                    }
                }, 100);
            }
        }

        terminate(reason = 'owner-exit') {
            if (this.externalFairPlayListener) {
                window.removeEventListener?.('caissa:external-fair-play', this.externalFairPlayListener);
                this.externalFairPlayListener = null;
            }
            const wasAnalyzing = this.analyzing;
            this.workerGeneration += 1;
            this.clearHandshakeTimer();
            this.clearSearchTimer();
            this.invalidateAttributedOperation(this.attributedActive, 'canceled');
            this.invalidateAttributedOperation(this.attributedPending, 'canceled');
            this.attributedActive = null;
            this.attributedPending = null;
            this.attributionBarrierPending = false;
            this.attributionAwaitingBestmove = false;
            this.attributionRestoreMultiPvAfterStop = false;
            this.ready = false;
            this.configured = false;
            this.analyzing = false;
            this.gameplayStrengthOptions = null;
            this.handshakePhase = 'absent';
            this.updateRuntimeIdentity('terminated', {
                reportedUciName: this.uciIdentity.name,
                reportedAuthor: this.uciIdentity.author,
                identityValidated: this.uciIdentity.validated
            });
            const worker = this.engine;
            if (worker) {
                try {
                    if (wasAnalyzing) worker.postMessage('stop');
                    worker.postMessage('quit');
                } catch (_error) {
                    // Native termination below remains the final ownership boundary.
                }
                worker.onmessage = null;
                worker.onerror = null;
                worker.onmessageerror = null;
            }
            if (this.engine) {
                this.engine.terminate();
                this.engine = null;
            }
            this.commandQueue.length = 0;
            const reject = this.startReject;
            this.startResolve = this.startReject = null;
            this.startPromise = null;
            if (reject) {
                const error = new Error('Chess engine ownership ended.');
                error.code = 'ENGINE_OWNERSHIP_ENDED';
                reject(error);
            }
        }
    }

    window.EngineAdapter = EngineAdapter;
})();
