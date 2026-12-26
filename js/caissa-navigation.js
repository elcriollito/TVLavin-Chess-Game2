/**
 * CAISSA Navigation Module
 * Handles section switching, nav state, and board positioning
 *
 * Part of Phase 1: Vertical Menu Architecture Redesign
 */

const CaissaNavigation = {

    // State
    currentSection: 'yahooClassic',
    isNavCollapsed: false,
    navOpen: false, // Mobile only
    initialized: false,
    shellGeneration: 0,
    drawerController: null,

    // DOM cache
    elements: {},

    // Section registry (maps section ID to handler module)
    sections: {
        play: null,        // Managed by existing app.js
        analyze: null,     // Future: analyze-section.js
        insights: null,    // Future: insights-section.js
        history: null,     // Future: history-section.js
        arena: null,       // Future: arena-section.js
        yahooClassic: null, // CAISSA Classic page foundation
        academy: null,     // CAISSA Academy foundation
        library: null,     // Opens library panel (existing)
        premium: null,     // Redirect to /premium
        settings: null     // Future: settings-section.js
    },

    /**
     * Initialize navigation system
     */
    init() {
        if (this.initialized) return false;
        this.initialized = true;
        // Keep legacy help shortcuts functional under the existing script-src policy.
        const help = document.getElementById('legacyHelpContent');
        help?.addEventListener('click', event => {
            const destination = event.target.closest?.('button[data-help-destination]')?.dataset.helpDestination;
            if (!['play', 'analyze', 'mentor'].includes(destination)) return;
            help.hidden = true;
            if (destination === 'mentor') this.openMentorPanel();
            else this.navigateToSection(destination);
        });
        this.shellGeneration += 1;
        console.log('[CAISSA Nav] Initializing...');
        this.cacheElements();
        window.CaissaPlayRouteController?.init(this);
        this.bindEvents();
        this.restoreState();
        this.updateUI();
        this.openRequestedAction();
        window.dispatchEvent(new CustomEvent('caissa:legacy-shell-ready', { detail: Object.freeze({
            contractId: 'LegacyCanonicalSectionRoutePolicy@1.0.0',
            generation: this.shellGeneration,
            section: this.currentSection
        }) }));
        console.log('[CAISSA Nav] Ready. Current section:', this.currentSection);
        return true;
    },

    /**
     * Cache DOM elements
     */
    cacheElements() {
        this.elements = {
            nav: document.getElementById('mainNav'),
            collapseBtn: document.getElementById('navCollapseBtn'),
            mobileToggle: document.getElementById('mobileNavToggle'),
            newGameBtn: document.getElementById('navNewGameBtn'),
            mobileQuickActions: document.querySelector('.mobile-quick-actions'),
            mobileActionButtons: document.querySelectorAll('[data-mobile-action]'),
            navItems: document.querySelectorAll('.nav-item[data-section], .nav-item[data-nav-key]'),
            navActions: document.querySelectorAll('.nav-item[data-nav-action]'),
            sections: document.querySelectorAll('.content-section'),
            appContainer: document.querySelector('.app-container'),
            sectionNameDisplay: document.getElementById('headerSectionName')
        };

        if (!this.elements.nav) {
            console.error('[CAISSA Nav] Navigation element not found! Check HTML structure.');
        }
    },

    /**
     * Bind event listeners
     */
    bindEvents() {
        // Nav item clicks
        this.elements.navItems.forEach(item => {
            if (!item.dataset.section) return;
            item.addEventListener('click', (e) => {
                const section = e.currentTarget.dataset.section;
                this.navigateToSection(section);
            });
        });

        // Collapse toggle (desktop)
        this.elements.collapseBtn?.addEventListener('click', () => {
            this.toggleNavCollapse();
        });

        const drawerFactory = window.CaissaPrimaryNavigation?.createDrawerController;
        if (drawerFactory && this.elements.appContainer && this.elements.nav && this.elements.mobileToggle) {
            this.drawerController = drawerFactory({
                host: this.elements.appContainer,
                nav: this.elements.nav,
                toggle: this.elements.mobileToggle,
                backdrop: this.elements.appContainer.querySelector('.caissa-application-backdrop'),
                openClass: 'nav-open',
                bodyOpenClass: 'caissa-application-nav-open',
                onStateChange: open => { this.navOpen = open; }
            });
        }

        // New Game button in sidebar
        this.elements.newGameBtn?.addEventListener('click', () => {
            this.openNewGameModal();
        });

        // Keyboard shortcut: Ctrl+B to toggle nav
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey && e.key === 'b') {
                e.preventDefault();
                this.toggleNavCollapse();
            }
        });

        // Mobile Quick Actions
        this.elements.mobileActionButtons?.forEach((button) => {
            button.addEventListener('click', () => {
                this.handleMobileQuickAction(button.dataset.mobileAction);
            });
        });
        this.elements.navActions.forEach(item => {
            item.addEventListener('click', (event) => {
                this.handleNavigationAction(event.currentTarget.dataset.navAction);
            });
        });
        document.querySelectorAll('[data-legacy-help-action]').forEach(button => {
            button.addEventListener('click', event => {
                const action = event.currentTarget.dataset.legacyHelpAction;
                const legacyHelpContent = document.getElementById('legacyHelpContent');
                if (legacyHelpContent) legacyHelpContent.hidden = true;
                if (action === 'mentor') this.openMentorPanel();
                else if (action === 'play' || action === 'analyze') this.navigateToSection(action);
            });
        });
        window.CaissaI18n?.subscribe?.(() => {
            this.updateSectionName(this.currentSection);
        });
        document.getElementById('closeAnalysisSheet')?.addEventListener('click', () => {
            this.closeMobileAnalysis();
        });

        this.closeMobileAnalysis();

        console.log('[CAISSA Nav] Event listeners bound');
    },

    /**
     * Dedicated Play documents must leave their embedded legacy shell when
     * handing a game to the canonical Analyzer document. The main SPA keeps
     * its existing section navigation behavior.
     */
    usesCanonicalAnalyzeDocument() {
        return ['official', 'qa-only'].includes(document.body?.dataset?.caissaPlayV2Entry);
    },

    /**
     * Navigate to a section
     */
    navigateToSection(sectionId, options = {}) {
        if (sectionId === 'analyze' && window.CaissaAnalyzeHandoff) {
            if (options.handoffToken) {
                this.lastAnalyzeHandoffToken = options.handoffToken;
                options.query = Object.assign({}, options.query, { handoff: options.handoffToken });
            } else if (this.currentSection === 'play') {
                const handoff = window.CaissaAnalyzeHandoff.createFromLegacyActivePlay?.();
                if (!handoff?.ok) {
                    console.warn('[CAISSA Nav] Analyze handoff unavailable:', handoff.reasonCode);
                    return false;
                }
                this.lastAnalyzeHandoffToken = handoff.value.token;
                options.query = Object.assign({}, options.query, { handoff: handoff.value.token });
            }

            if (this.usesCanonicalAnalyzeDocument()) {
                const token = options.query?.handoff;
                if (!token) return false;
                window.location.assign(`/analyze?handoff=${encodeURIComponent(token)}`);
                return true;
            }
        }

        if (sectionId === 'analyze' && !window.AnalyzeSection?.onEnter
            && window.CaissaPlayLazyLoader?.load && options.lazyReady !== true) {
            const sourceSection = this.currentSection;
            return window.CaissaPlayLazyLoader.load('analyze-deep', { retry: true }).then(() => {
                if (this.currentSection !== sourceSection) return false;
                return this.navigateToSection(sectionId, { ...options, lazyReady: true });
            }).catch(() => false);
        }
        if (this.currentSection === sectionId) {
            console.log('[CAISSA Nav] Already on section:', sectionId);
            return;
        }

        console.log('[CAISSA Nav] Navigating from', this.currentSection, 'to', sectionId);

        // Special cases: Library, Mentor, and Premium
        if (sectionId === 'library') {
            // Game Library owns a standalone first-party route.
            window.location.href = '/game-library';
            return;
        }

        if (sectionId === 'mentor') {
            // Open Mentor AI panel instead of switching section
            this.openMentorPanel();
            return;
        }

        if (sectionId === 'premium') {
            // Redirect to premium page
            window.location.href = '/premium';
            return;
        }

        // Deactivate current section
        const currentEl = document.getElementById(`${this.currentSection}Section`);
        currentEl?.classList.remove('active');

        // Deactivate current nav item
        this.elements.navItems.forEach(item => {
            if ((item.dataset.section || item.dataset.navKey) === this.currentSection) {
                item.classList.remove('active');
                item.removeAttribute('aria-current');
            }
        });

        // Activate new section
        const newEl = document.getElementById(`${sectionId}Section`);
        if (!newEl) {
            console.error('[CAISSA Nav] Section not found:', sectionId);
            return;
        }
        newEl.classList.add('active');

        if (options.history !== false) {
            window.CaissaPlayRouteController?.navigate(sectionId, {
                source: options.source || 'primary-navigation',
                query: options.query
            });
        }

        // Activate nav item
        this.elements.navItems.forEach(item => {
            if ((item.dataset.section || item.dataset.navKey) === sectionId) {
                item.classList.add('active');
                item.setAttribute('aria-current', 'page');
            }
        });

        // Commit the section before lifecycle callbacks so late module owners
        // observe the canonical route rather than the section being exited.
        const previousSection = this.currentSection;
        this.currentSection = sectionId;
        this.onSectionExit(previousSection);
        this.onSectionEnter(sectionId);

        // Update state
        this.saveState();
        this.updateSectionName(sectionId);
        this.updateMobileGameplayControls(sectionId);

        // Close mobile nav
        if (window.innerWidth <= 768) {
            this.closeNav();
        }

        console.log('[CAISSA Nav] Navigation complete. Active section:', sectionId);
        return true;
    },

    /**
     * Section lifecycle: exit
     */
    onSectionExit(sectionId) {
        const handler = this.sections[sectionId];
        if (handler && typeof handler.onExit === 'function') {
            console.log(`[CAISSA Nav] Calling onExit for ${sectionId}`);
            handler.onExit();
        }

        // Special case: PLAY section - pause timers if needed
        if (sectionId === 'play') {
            if (window.App) {
                // Keep position but stop continuous analysis if not in game
                console.log('[CAISSA Nav] Exiting PLAY section');
            }
        }
    },

    /**
     * Section lifecycle: enter
     */
    onSectionEnter(sectionId) {
        const handler = this.sections[sectionId];
        if (handler && typeof handler.onEnter === 'function') {
            console.log(`[CAISSA Nav] Calling onEnter for ${sectionId}`);
            handler.onEnter();
        }

        // Special case: Sections that need the board
        if (['play', 'arena'].includes(sectionId)) {
            this.syncBoardToSection(sectionId);

            // Resize boards after section becomes visible
            requestAnimationFrame(() => {
                if (sectionId === 'play' && typeof window.ensurePlayInitialized === 'function') {
                    window.ensurePlayInitialized('navigation-enter');
                }
                if (window.App && App.boardProjection) {
                    App.boardProjection.resize();
                    console.log('[CAISSA Nav] Board resized on section enter');
                }
                if (sectionId === 'arena' && window.CaissaArena?.board) {
                    window.CaissaArena.board.resize();
                    console.log('[CAISSA Nav] Arena board resized on section enter');
                }
            });
        }

        console.log(`[CAISSA Nav] Entered ${sectionId} section`);
    },

    /**
     * Sync board element to current section
     * (Board DOM element moves between sections as needed)
     */
    syncBoardToSection(sectionId) {
        const boardEl = document.getElementById('chessboard');
        if (!boardEl) {
            console.warn('[CAISSA Nav] Board element not found');
            return;
        }

        // Find target container in new section
        const targetContainer = document.querySelector(`#${sectionId}Section .board-zone, #${sectionId}Section .board-container, #${sectionId}Section .arena-board-container`);
        const boardWrapper = sectionId === 'play'
            ? targetContainer?.querySelector('.board-wrapper')
            : targetContainer?.querySelector('.board-editor-wrapper');
        const boardDestination = boardWrapper || targetContainer;

        if (boardDestination && !boardDestination.contains(boardEl)) {
            console.log('[CAISSA Nav] Moving board to section:', sectionId);

            // Move board to new section
            boardDestination.insertBefore(boardEl, boardDestination.firstChild);

            // Trigger board resize/redraw
            if (window.App && App.boardProjection) {
                setTimeout(() => {
                    App.boardProjection.resize();
                    console.log('[CAISSA Nav] Board resized');
                }, 100);
            }
        }
    },

    /**
     * Register a section handler module
     * @param {string} sectionId - The section ID (e.g., 'arena', 'analyze')
     * @param {object} handler - The handler module with onEnter/onExit methods
     */
    registerSection(sectionId, handler) {
        this.sections[sectionId] = handler;
        console.log(`[CAISSA Nav] Registered section handler: ${sectionId}`);

        // If this section is currently active, call onEnter
        if (this.currentSection === sectionId && typeof handler.onEnter === 'function') {
            handler.onEnter();
        }
    },

    /**
     * Toggle navigation collapse
     */
    toggleNavCollapse() {
        this.isNavCollapsed = !this.isNavCollapsed;
        this.elements.appContainer?.classList.toggle('nav-collapsed', this.isNavCollapsed);
        this.elements.collapseBtn?.setAttribute('aria-expanded', String(!this.isNavCollapsed));
        const collapseLabelKey = this.isNavCollapsed ? 'shell.expandNavigation' : 'shell.collapseNavigation';
        if (this.elements.collapseBtn) {
            this.elements.collapseBtn.dataset.caissaI18nAriaLabel = collapseLabelKey;
            this.elements.collapseBtn.setAttribute('aria-label', window.CaissaI18n?.t(
                collapseLabelKey,
                this.isNavCollapsed ? 'Expand navigation' : 'Collapse navigation'
            ) || (this.isNavCollapsed ? 'Expand navigation' : 'Collapse navigation'));
        }

        // Rotate collapse button icon
        const icon = this.elements.collapseBtn?.querySelector('i');
        if (icon) {
            icon.classList.toggle('fa-chevron-left', !this.isNavCollapsed);
            icon.classList.toggle('fa-chevron-right', this.isNavCollapsed);
        }

        this.saveState();

        // Resize board after layout change
        setTimeout(() => {
            if (window.App && App.boardProjection) {
                App.boardProjection.resize();
            }
        }, 350); // After transition

        console.log('[CAISSA Nav] Nav collapsed:', this.isNavCollapsed);
    },

    /**
     * Open mobile nav
     */
    openNav() {
        if (window.CaissaMobile2DestinationHeader?.isMobileNavigationIsolated?.()) {
            this.drawerController?.close({ returnFocus: false });
            return false;
        }
        this.drawerController?.open();
        console.log('[CAISSA Nav] Mobile nav opened');
        return true;
    },

    /**
     * Close mobile nav
     */
    closeNav() {
        this.drawerController?.close({ returnFocus: this.navOpen && window.innerWidth <= 768 });
        console.log('[CAISSA Nav] Mobile nav closed');
    },

    /**
     * Toggle mobile nav open/close
     */
    toggleMobileNav() {
        if (window.CaissaMobile2DestinationHeader?.isMobileNavigationIsolated?.()) {
            this.drawerController?.close({ returnFocus: false });
            return false;
        }
        if (this.navOpen) {
            this.closeNav();
        } else {
            this.openNav();
        }
        return true;
    },

    /**
     * Toggle mobile analysis bottom sheet
     */
    toggleMobileAnalysis() {
        const sheet = document.getElementById('mobileAnalysisSheet');
        if (sheet) {
            const willOpen = !sheet.classList.contains('open');
            sheet.classList.toggle('open', willOpen);
            sheet.hidden = !willOpen;
            sheet.setAttribute('aria-hidden', String(!willOpen));
            sheet.inert = !willOpen;
            if (willOpen) {
                this.updateMobileAnalysis();
            }
        }
    },

    /**
     * Close mobile analysis bottom sheet
     */
    closeMobileAnalysis() {
        const sheet = document.getElementById('mobileAnalysisSheet');
        if (sheet) {
            sheet.classList.remove('open');
            sheet.hidden = true;
            sheet.setAttribute('aria-hidden', 'true');
            sheet.inert = true;
        }
    },

    handleNavigationAction(action) {
        if (action === 'settings') this.openSettingsModal();
    },

    openRequestedAction() {
        const action = new URLSearchParams(window.location.search).get('action');
        if (action === 'help') {
            window.location.replace('/help');
            return;
        }
        if (action === 'settings') this.openSettingsModal();
    },

    /**
     * Keep mobile gameplay controls contextual and outside the accessibility
     * tree when the current section does not use them.
     */
    updateMobileGameplayControls(sectionId = this.currentSection) {
        const isGameplaySection = sectionId === 'play' || sectionId === 'analyze' || sectionId === 'arena';
        const quickActions = this.elements.mobileQuickActions || document.querySelector('.mobile-quick-actions');

        document.body?.setAttribute('data-caissa-section', sectionId || '');
        document.body?.classList.toggle('caissa-mobile-gameplay-active', isGameplaySection);

        if (quickActions) {
            quickActions.hidden = !isGameplaySection;
            quickActions.setAttribute('aria-hidden', String(!isGameplaySection));
            quickActions.inert = !isGameplaySection;
        }

        this.configureMobileQuickActions(sectionId);

        if (!isGameplaySection) {
            this.closeMobileAnalysis();
        }
    },

    configureMobileQuickActions(sectionId = this.currentSection) {
        const layouts = {
            play: [
                { action: 'new-game', label: 'New Game', icon: 'fa-plus', style: 'primary' },
                { action: 'undo', label: 'Undo', icon: 'fa-undo' },
                { action: 'hint', label: 'Hint', icon: 'fa-lightbulb' },
                { action: 'pgn', label: 'PGN', icon: 'fa-file-export' },
                { action: 'menu', label: 'Menu', icon: 'fa-bars', style: 'analysis' }
            ],
            analyze: [
                { action: 'analyze-engine', label: 'Engine', icon: 'fa-brain', style: 'primary' }
            ],
            arena: [
                { action: 'arena-start', label: 'New Game', icon: 'fa-play', style: 'primary' },
                { action: 'arena-engine', label: 'Engine', icon: 'fa-microchip' },
                { action: 'menu', label: 'Menu', icon: 'fa-bars', style: 'analysis' }
            ]
        };

        const buttons = Array.from(this.elements.mobileActionButtons || document.querySelectorAll('[data-mobile-action]'));
        const config = layouts[sectionId] || [];
        buttons.forEach((button, index) => {
            const item = config[index];
            button.hidden = !item;
            button.setAttribute('aria-hidden', String(!item));
            if (!item) return;

            button.dataset.mobileAction = item.action;
            button.classList.toggle('mobile-quick-btn-primary', item.style === 'primary');
            button.classList.toggle('mobile-quick-btn-analysis', item.style === 'analysis');
            button.classList.toggle('mobile-quick-btn-secondary', !item.style);
            button.setAttribute('aria-label', item.label);
            const icon = button.querySelector('i');
            if (icon) icon.className = `fas ${item.icon}`;
            const label = button.querySelector('span');
            if (label) label.textContent = item.label;
        });
    },

    handleMobileQuickAction(action) {
        const click = (selector) => {
            const target = document.querySelector(selector);
            if (target) {
                target.click();
                return true;
            }
            return false;
        };

        const actions = {
            'new-game': () => this.openNewGameModal(),
            undo: () => click('#btnUndo'),
            hint: () => click('#btnHint'),
            pgn: () => click('#btnDownload'),
            menu: () => {
                if (this.currentSection === 'play' && click('#btnSettings')) return;
                this.openNav();
            },
            'analyze-engine': () => click('#analyzeEngineToggle'),
            'analyze-undo': () => click('#analyzeUndoMove'),
            'analyze-reset': () => click('#analyzeResetBoard'),
            'analyze-flip': () => click('#analyzeFlipBoard'),
            'arena-start': () => click('#arenaStartMatch'),
            'arena-engine': () => click('#arenaInfiniteAnalysis')
        };

        actions[action]?.();
    },

    /**
     * Update mobile analysis display with current engine data
     */
    updateMobileAnalysis() {
        // Get current evaluation from App if available
        if (window.App && App.currentEval !== undefined) {
            const evalScore = App.currentEval;
            const evalDisplay = document.getElementById('mobileEvalScore');
            const evalBar = document.getElementById('mobileEvalBar');
            const pvMoves = document.getElementById('mobilePVMoves');

            if (evalDisplay) {
                // Format evaluation
                let evalText;
                if (typeof evalScore === 'number') {
                    evalText = evalScore > 0 ? `+${evalScore.toFixed(1)}` : evalScore.toFixed(1);
                    evalDisplay.className = 'mobile-eval-score ' +
                        (evalScore > 0.3 ? 'white-advantage' : evalScore < -0.3 ? 'black-advantage' : 'equal');
                } else {
                    evalText = evalScore;
                    evalDisplay.className = 'mobile-eval-score equal';
                }
                evalDisplay.textContent = evalText;
            }

            if (evalBar && typeof evalScore === 'number') {
                // Convert eval to percentage (clamped between -5 and +5)
                const clampedEval = Math.max(-5, Math.min(5, evalScore));
                const percentage = ((clampedEval + 5) / 10) * 100;
                evalBar.style.width = `${percentage}%`;
            }

            // Get PV if available
            if (pvMoves && App.currentPV) {
                pvMoves.textContent = App.currentPV || 'Analyzing...';
            }
        }
    },

    /**
     * Open New Game modal
     */
    openNewGameModal() {
        console.log('[CAISSA Nav] Opening New Game modal...');

        // Navigate to Play section first
        if (this.currentSection !== 'play') {
            this.navigateToSection('play');
        }
        if (typeof window.ensurePlayInitialized === 'function') {
            window.ensurePlayInitialized('open-new-game');
        }

        // Use existing modal system
        const newGameModal = document.getElementById('newGameModal');
        if (typeof window.showModal === 'function') {
            window.showModal('newGameModal');
        } else if (newGameModal) {
            newGameModal.classList.add('show');
        }

        // Also trigger the hidden button for compatibility with app.js
        const hiddenNewGameBtn = document.getElementById('newGameBtn');
        if (hiddenNewGameBtn && typeof hiddenNewGameBtn.click === 'function') {
            // Don't click if modal is already showing
            if (!newGameModal?.classList.contains('show')) {
                hiddenNewGameBtn.click();
            }
        }
    },

    /**
     * Open Mentor AI panel
     */
    openMentorPanel() {
        console.log('[CAISSA Nav] Opening Mentor panel...');

        // Use existing MentorAI toggle if available
        if (window.MentorAI && typeof window.MentorAI.toggle === 'function') {
            window.MentorAI.toggle();
        } else {
            // Fallback: directly toggle mentor panel class
            const mentorPanel = document.querySelector('.mentor-panel');
            const mentorOverlay = document.querySelector('.mentor-overlay');

            if (mentorPanel) {
                mentorPanel.classList.toggle('open');
                if (mentorOverlay) {
                    mentorOverlay.classList.toggle('show');
                }
            }
        }

        // Close mobile nav if open
        if (window.innerWidth <= 768) {
            this.closeNav();
        }
    },

    openSettingsModal() {
        console.log('[CAISSA Nav] Opening Play game options...');
        if (this.currentSection !== 'play') this.navigateToSection('play');
        const settingsModal = document.getElementById('menuModal');
        if (typeof window.showModal === 'function') window.showModal('menuModal');
        else settingsModal?.classList.add('show');
        settingsModal?.querySelector('button, input, select')?.focus?.();
        if (window.innerWidth <= 768) {
            this.closeNav();
        }
    },

    /**
     * Show premium feature modal for locked features
     */
    showPremiumFeatureModal(featureName, featureDescription) {
        // Check if modal already exists
        let modal = document.getElementById('premiumFeatureModal');

        if (!modal) {
            // Create the modal
            modal = document.createElement('div');
            modal.id = 'premiumFeatureModal';
            modal.className = 'modal';
            modal.innerHTML = `
                <div class="modal-content modal-small">
                    <div class="modal-header">
                        <h2 class="modal-title"><i class="fas fa-crown" style="color: var(--accent-color);"></i> Premium Feature</h2>
                        <button class="modal-close" id="closePremiumFeatureModal">&times;</button>
                    </div>
                    <div class="modal-body" style="text-align: center; padding: var(--spacing-lg);">
                        <div style="font-size: 48px; margin-bottom: var(--spacing-md); color: var(--accent-color);">
                            <i class="fas fa-lock"></i>
                        </div>
                        <h3 id="premiumFeatureName" style="margin-bottom: var(--spacing-sm);"></h3>
                        <p id="premiumFeatureDesc" style="color: var(--text-secondary); margin-bottom: var(--spacing-lg);"></p>
                        <div style="display: flex; gap: var(--spacing-sm); justify-content: center;">
                            <a href="/premium" class="btn btn-premium" style="text-decoration: none;">
                                <i class="fas fa-crown"></i> Upgrade Now
                            </a>
                            <button class="btn btn-secondary" id="premiumFeatureLater">Maybe Later</button>
                        </div>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);

            // Bind close events
            modal.querySelector('#closePremiumFeatureModal').addEventListener('click', () => {
                modal.classList.remove('show');
            });
            modal.querySelector('#premiumFeatureLater').addEventListener('click', () => {
                modal.classList.remove('show');
            });
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.classList.remove('show');
                }
            });
        }

        // Update content and show
        modal.querySelector('#premiumFeatureName').textContent = featureName;
        modal.querySelector('#premiumFeatureDesc').textContent = featureDescription;
        modal.classList.add('show');
    },

    /**
     * Update header section name display (mobile)
     */
    updateSectionName(sectionId) {
        if (this.elements.sectionNameDisplay) {
            const names = {
                play: ['nav.item.play', 'Play'],
                analyze: ['nav.item.analyze', 'Analyze'],
                insights: ['nav.item.insights', 'Insights'],
                history: ['nav.item.history', 'History'],
                arena: ['nav.item.arena', 'Engine Arena'],
                spectator: ['nav.item.spectator', 'Chess TV'],
                'cheater-insight': ['nav.item.cheater-insight', 'Cheater Insight'],
                yahooClassic: ['nav.item.yahooClassic', 'CAISSA Classic'],
                academy: ['nav.item.academy', 'Academy']
            };
            const [key, fallback] = names[sectionId] || ['', 'CAISSA'];
            this.elements.sectionNameDisplay.textContent = window.CaissaI18n?.t(key, fallback) || fallback;
        }
    },

    /**
     * Save nav state to localStorage
     */
    saveState() {
        try {
            localStorage.setItem('caissa_nav_state', JSON.stringify({
                currentSection: this.currentSection,
                isNavCollapsed: this.isNavCollapsed
            }));
        } catch (e) {
            console.error('[CAISSA Nav] Failed to save state:', e);
        }
    },

    /**
     * Restore nav state from localStorage
     */
    restoreState() {
        try {
            const routed = window.CaissaPlayRouteController?.getCurrent();
            if (routed?.section && (routed.section === 'library' || document.getElementById(`${routed.section}Section`))) {
                this.currentSection = routed.section;
                const savedRouteState = localStorage.getItem('caissa_nav_state');
                if (savedRouteState) this.isNavCollapsed = !!JSON.parse(savedRouteState).isNavCollapsed;
                if (this.isNavCollapsed) this.elements.appContainer?.classList.add('nav-collapsed');
                return;
            }
            const saved = localStorage.getItem('caissa_nav_state');
            if (saved) {
                const state = JSON.parse(saved);

                // CRITICAL FIX: Always default to 'play' on initial page load
                // Only restore section if user explicitly navigated (not on first visit)
                // This prevents Arena from auto-opening when user refreshes the page
                const urlParams = new URLSearchParams(window.location.search);
                const hasExplicitSection = urlParams.has('section');

                const pathSections = {
                    '/yahoo-classic': 'yahooClassic',
                    '/academy': 'academy',
                    '/fics': 'fics',
                    '/spectator-tv': 'spectator'
                };
                const pathSection = pathSections[window.location.pathname];

                if (pathSection) {
                    this.currentSection = pathSection;
                } else if (hasExplicitSection) {
                    // URL override (e.g., ?section=arena)
                    this.currentSection = urlParams.get('section') || 'yahooClassic';
                } else {
                    // Always start with CAISSA Classic, ignore localStorage section
                    this.currentSection = 'yahooClassic';
                }

                this.isNavCollapsed = state.isNavCollapsed || false;

                if (this.isNavCollapsed) {
                    this.elements.appContainer?.classList.add('nav-collapsed');
                }

                console.log('[CAISSA Nav] State restored. Default section: yahooClassic (localStorage ignored for section)');
            } else {
                // No saved state - fresh visit
                const pathSections = {
                    '/yahoo-classic': 'yahooClassic',
                    '/academy': 'academy',
                    '/fics': 'fics',
                    '/spectator-tv': 'spectator'
                };
                const urlParams = new URLSearchParams(window.location.search);
                this.currentSection = pathSections[window.location.pathname]
                    || (urlParams.has('section') ? urlParams.get('section') : null)
                    || 'yahooClassic';
                console.log('[CAISSA Nav] No saved state. Starting with:', this.currentSection);
            }
        } catch (e) {
            console.error('[CAISSA Nav] Failed to restore state:', e);
            this.currentSection = 'yahooClassic'; // Fallback to CAISSA Classic on error
        }
    },

    /**
     * Update UI state
     */
    updateUI() {
        // Force activation of current section on initial load
        // (navigateToSection has early return if already on section)
        const targetSection = this.currentSection;

        // CRITICAL FIX: Remove 'active' from ALL sections first
        // This prevents multiple sections being visible simultaneously
        this.elements.sections.forEach(section => {
            section.classList.remove('active');
        });

        // Activate the section directly
        const sectionEl = document.getElementById(`${targetSection}Section`);
        if (sectionEl) {
            if (targetSection !== 'yahooClassic') {
                document.body?.classList.remove('yc-classic-active');
            }
            sectionEl.classList.add('active');

            // Activate nav item
            this.elements.navItems.forEach(item => {
                if ((item.dataset.section || item.dataset.navKey) === targetSection) {
                    item.classList.add('active');
                    item.setAttribute('aria-current', 'page');
                } else {
                    item.classList.remove('active');
                    item.removeAttribute('aria-current');
                }
            });

            // Call section enter hook. Analyze owns its independently loaded route group.
            if (targetSection === 'analyze' && !window.AnalyzeSection?.onEnter
                && window.CaissaPlayLazyLoader?.load) {
                window.CaissaPlayLazyLoader.load('analyze-deep', { retry: true }).then(() => {
                    if (this.currentSection === targetSection) this.onSectionEnter(targetSection);
                }).catch(() => {
                    console.error('[CAISSA Nav] Analyze resources unavailable');
                });
            } else {
                this.onSectionEnter(targetSection);
            }
            this.updateMobileGameplayControls(targetSection);
            const surface = window.LegacyCanonicalSectionRoutePolicy?.surfaceForSection?.(targetSection) || targetSection;
            const title = window.LegacyCanonicalSectionRoutePolicy?.titleForSection?.(targetSection);
            if (title) document.title = title;
            window.CaissaPrimaryNavigationTransitionPolicy?.confirm?.(surface);
        }
    }
};

// Initialize on DOM ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        CaissaNavigation.init();
    });
} else {
    // DOM already loaded
    CaissaNavigation.init();
}

// Expose globally for other modules
window.CaissaNavigation = CaissaNavigation;
