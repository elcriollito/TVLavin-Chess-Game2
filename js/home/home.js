((global) => {
  'use strict';

  const tools = Object.freeze({
    play: Object.freeze(['Play', '/play']),
    online: Object.freeze(['CAISSA Online', '/online']),
    puzzles: Object.freeze(['Puzzles', '/puzzles']),
    analyze: Object.freeze(['Analyze', '/analyze']),
    openings: Object.freeze(['Openings', '/opening-database']),
    endgames: Object.freeze(['Endgames', '/endgame-tablebase']),
    scanner: Object.freeze(['CAISSA Scanner', '/scanner']),
    arena: Object.freeze(['Engine Arena', '/arena']),
    tv: Object.freeze(['Chess TV', '/spectator-tv'])
  });
  const recentKey = 'caissa.home.recent-tools.v1';

  function classifyAuth(auth) {
    if (!auth || auth.isLoaded !== true || auth.status === 'loading') return 'loading';
    if (auth.status === 'unavailable') return 'error';
    return auth.isSignedIn === true && auth.userId ? 'signed-in' : 'guest';
  }

  function normalizePuzzleProgress(payload) {
    const progress = payload?.progress;
    if (!progress || typeof progress !== 'object') return Object.freeze({ state: 'error' });
    const rating = Number(progress.rating);
    const solved = Number(progress.solved);
    const failed = Number(progress.failed);
    if (!Number.isFinite(rating) || !Number.isInteger(solved) || solved < 0
        || !Number.isInteger(failed) || failed < 0) {
      return Object.freeze({ state: 'error' });
    }
    const attempts = solved + failed;
    if (attempts === 0) return Object.freeze({ state: 'empty', solved, failed, attempts });
    return Object.freeze({ state: 'ready', rating: Math.round(rating), solved, failed, attempts });
  }

  // Use the same matching rules for agent requests and the visible FAQ.
  const filler = new Set('a an the do does i my how can where what is to with in on for'.split(' '));
  function searchTerms(query) {
    if (typeof query !== 'string' || query.length > 100) return [];
    const words = query.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) || [];
    return words.filter(word => !filler.has(word));
  }

  function modelContextFor(document) {
    return typeof document.modelContext?.registerTool === 'function'
      ? document.modelContext : document.defaultView?.navigator?.modelContext;
  }

  // Keep the agent's index independent of accounts, recent activity and user input.
  async function registerPublicSearch(document) {
    try {
      const context = modelContextFor(document);
      if (typeof context?.registerTool !== 'function') return 'unavailable';
      const resources = [
        ['/play', 'Play chess'],
        ['/play/bots', 'Play chess against a bot or practice against computer bots'],
        ['/play/coach', 'Practice chess with a coach'],
        ['/online', 'CAISSA Online multiplayer chess'],
        ['/puzzles', 'Chess puzzles and tactics training'],
        ['/analyze', 'Analyze games and positions with Stockfish engine analysis, PGN and FEN'],
        ['/opening-database', 'Opening Database and opening explorer'],
        ['/eco', 'ECO chess opening codes'],
        ['/pgn-replayer', 'Replay PGN games with CAISSA PGN Reader'],
        ['/game-library/champions', 'World chess champions and historic games'],
        ['/opening-trainer', 'Practice chess openings with Opening Trainer'],
        ['/spectator-tv', 'Watch live chess games on FICS with CAISSA Chess TV'],
        ['/watch/lichess-tv', 'Watch live chess games selected by Lichess TV'],
        ['/arena', 'Watch chess engines compete in Engine Arena'],
        ['/endgame-tablebase', 'Syzygy endgame tablebase'],
        ['/scanner', 'CAISSA Scanner for photos and screenshots of chess boards'],
        ['/tools/polyglot', 'Polyglot Book Creator for PGN to BIN conversion'],
        ['/tools/polyglot-reader', 'Polyglot BIN opening book reader and validator'],
        ['/downloads', 'Chess software downloads'],
        ['/blog', 'CAISSA chess blog and articles'],
        ['/about', 'About CAISSA and contact information'],
        ['/help', 'Help with chess tools']
      ];
      await context.registerTool({
        name: 'search_caissa',
        description: 'Find public CAISSA chess tools and resources by keyword or short English question. For opening codes like C60 use lookup_caissa_eco.',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string', description: 'For example: How do I analyze a PGN?', minLength: 1, maxLength: 100 } },
          required: ['query'],
          additionalProperties: false
        },
        async execute({ query } = {}) {
          const words = searchTerms(query);
          if (!words.length) return '[]';
          const matches = resources.filter(([path, title]) =>
            words.every(word => (title.toLowerCase() + ' ' + path).includes(word)));
          return JSON.stringify(matches.map(([path, title]) => ({
            title, url: 'https://www.caissa-chess.org' + path
          })));
        }
      });
      return 'registered';
    } catch {
      console.warn('CAISSA public search registration failed.');
      return 'rejected';
    }
  }

  // Exact lookups use the same public catalog as /eco. Never fetch a supplied URL.
  async function registerOpeningLookup(document) {
    try {
      const context = modelContextFor(document);
      if (typeof context?.registerTool !== 'function') return 'unavailable';
      await context.registerTool({
        name: 'lookup_caissa_eco',
        description: 'Look up a chess opening by ECO code, e.g. C60. Returns the catalog name, example moves and link.',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          properties: { code: { type: 'string', pattern: '^[A-Ea-e][0-9]{2}$' } },
          required: ['code'],
          additionalProperties: false
        },
        async execute({ code } = {}) {
          if (typeof code !== 'string' || !/^[A-Ea-e][0-9]{2}$/.test(code)) return '{"status":"invalid_code"}';
          const key = code.toUpperCase();
          try {
            const response = await global.fetch('/public/data/eco/eco_codes.json', {
              credentials: 'omit', redirect: 'error', signal: global.AbortSignal.timeout(5000)
            });
            if (!response.ok) return '{"status":"unavailable"}';
            const entry = (await response.json()).find(item => item.code === key);
            if (!entry) return '{"status":"not_in_catalog"}';
            return JSON.stringify({ code: key, name: entry.name, moves: entry.moves,
              url: 'https://www.caissa-chess.org/eco/' + key });
          } catch {
            return '{"status":"unavailable"}';
          }
        }
      });
      return 'registered';
    } catch {
      console.warn('CAISSA opening lookup registration failed.');
      return 'rejected';
    }
  }

  function setupFaqSearch(document) {
    const form = document.getElementById('faq-search');
    if (!form) return;
    const input = form.elements.namedItem('query');
    const status = form.querySelector('output');
    const entries = Array.from(document.querySelectorAll('#faq .faq-answers article'), node => ({
      node, question: node.querySelector('h3').textContent, answer: node.querySelector('p').textContent
    }));
    function reset() {
      entries.forEach(({ node }) => { node.hidden = false; });
      status.textContent = '';
    }
    form.addEventListener('reset', reset);
    input.addEventListener('input', () => { if (!input.value.trim()) reset(); });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const words = searchTerms(input.value);
      const matches = [];
      for (const { node, question, answer } of entries) {
        const text = (question + ' ' + answer).toLowerCase();
        node.hidden = !words.length || !words.every(word => text.includes(word));
        if (!node.hidden) matches.push({ question, answer });
      }
      status.textContent = matches.length ? 'Matching answers: ' + matches.length : 'No matches. Try another keyword or select Show all.';
      if (event.agentInvoked && typeof event.respondWith === 'function') {
        event.respondWith(Promise.resolve(matches));
      }
    });
    form.hidden = false;
  }

  global.CaissaHomeContract = Object.freeze({ classifyAuth, normalizePuzzleProgress, tools, registerPublicSearch, registerOpeningLookup, setupFaqSearch });
  if (!global.document) return;

  const document = global.document;
  void registerPublicSearch(document);
  void registerOpeningLookup(document);
  setupFaqSearch(document);
  const topbarAccount = document.getElementById('topbar-account');
  const accountPanel = document.getElementById('account-panel');
  const accountContent = document.getElementById('account-content');
  const settingsDialog = document.getElementById('home-settings');
  let accountRequest = 0;
  let progressModulePromise = null;
  let publicIdentityModulePromise = null;
  let accountDialogOpenPromise = null;
  let currentAuth = null;
  let recent = [];
  let settingsTrigger = null;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function appendLink(parent, { href, className = '', text, icon = '', label = '' }) {
    const link = element('a', className);
    link.href = href;
    if (label) link.setAttribute('aria-label', label);
    if (icon) {
      const image = element('i', icon);
      image.setAttribute('aria-hidden', 'true');
      link.append(image);
    }
    link.append(element('span', '', text));
    parent.append(link);
    return link;
  }

  function returnPath() {
    const location = global.location;
    const path = `${location?.pathname || '/'}${location?.search || ''}${location?.hash || ''}`;
    return path.startsWith('/') && !path.startsWith('//') ? path : '/';
  }

  function authHref(kind) {
    return `/${kind}?redirect_url=${encodeURIComponent(returnPath())}`;
  }

  function registrationOpen() {
    return global.CAISSA_AUTH_CONFIG?.REGISTRATION_OPEN === true;
  }

  function appendAuthEntryPoints(parent) {
    appendLink(parent, { href: authHref('signin'), className: 'topbar-control', text: 'Sign in' });
    if (registrationOpen()) {
      appendLink(parent, { href: authHref('signup'), className: 'topbar-control account-create', text: 'Create account' });
    }
  }

  function openSettings(trigger) {
    if (!settingsDialog) return;
    settingsTrigger = trigger;
    global.CaissaI18n?.apply?.(settingsDialog);
    if (typeof settingsDialog.showModal === 'function') settingsDialog.showModal();
    else settingsDialog.setAttribute('open', '');
    settingsDialog.querySelector('select, button')?.focus?.();
  }

  function appendSettings(parent) {
    const settings = element('button', 'quiet-button topbar-control settings-control');
    settings.type = 'button';
    settings.setAttribute('aria-label', 'Settings');
    const icon = element('i', 'fa-solid fa-gear');
    icon.setAttribute('aria-hidden', 'true');
    settings.append(icon, element('span', 'control-label', 'Settings'));
    settings.addEventListener('click', () => openSettings(settings));
    parent.append(settings);
    return settings;
  }

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'C';
    return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts.at(-1)[0]).toUpperCase();
  }

  function displayName(auth) {
    const explicit = String(auth?.fullName || '').trim();
    if (explicit && explicit.toLowerCase() !== 'user') return explicit;
    const email = String(auth?.email || '').trim();
    return email ? email.split('@')[0] : 'CAISSA player';
  }

  function loadPublicIdentityModule() {
    if (!publicIdentityModulePromise) {
      publicIdentityModulePromise = import('/js/identity/public-identity-dialog.js').catch(error => {
        publicIdentityModulePromise = null;
        throw error;
      });
    }
    return publicIdentityModulePromise;
  }

  async function openAccountIdentity(auth, opener, action, status) {
    if (classifyAuth(currentAuth) !== 'signed-in' || auth !== currentAuth) return;
    if (accountDialogOpenPromise) return accountDialogOpenPromise;

    status.textContent = '';
    action.disabled = true;
    action.setAttribute('aria-busy', 'true');
    accountDialogOpenPromise = (async () => {
      try {
        const module = await loadPublicIdentityModule();
        if (classifyAuth(currentAuth) !== 'signed-in' || auth !== currentAuth) return;
        await module.openPublicIdentityAccount({ auth, opener });
      } catch {
        const message = 'Account settings are temporarily unavailable.';
        status.textContent = message;
        global.CaissaNotify?.error?.(message);
        global.CAISSA_NOTIFICATIONS?.error?.(message);
        opener.focus?.();
        console.error('[CAISSA Home] Account & identity unavailable');
      } finally {
        action.disabled = false;
        action.removeAttribute('aria-busy');
        accountDialogOpenPromise = null;
      }
    })();
    return accountDialogOpenPromise;
  }

  function renderTopbar(auth, state) {
    topbarAccount.replaceChildren();
    if (state === 'loading') {
      topbarAccount.append(element('span', 'account-loading', 'Checking account…'));
      appendAuthEntryPoints(topbarAccount);
      appendSettings(topbarAccount);
      return;
    }
    if (state === 'guest') {
      appendAuthEntryPoints(topbarAccount);
      appendSettings(topbarAccount);
      return;
    }
    if (state === 'error') {
      topbarAccount.append(element('span', 'account-error', 'Account unavailable'));
      const retry = element('button', 'quiet-button', 'Retry');
      retry.type = 'button';
      retry.addEventListener('click', () => global.location.reload());
      topbarAccount.append(retry);
      appendAuthEntryPoints(topbarAccount);
      appendSettings(topbarAccount);
      return;
    }

    appendSettings(topbarAccount);
    const menu = element('details', 'account-menu');
    const account = element('summary', 'account-identity account-trigger');
    const accountName = displayName(auth);
    account.setAttribute('role', 'button');
    if (auth.imageUrl) {
      const image = element('img', 'account-avatar');
      image.src = auth.imageUrl;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      account.append(image);
    } else {
      const avatarInitials = element('span', 'account-avatar account-initials', initials(accountName));
      account.append(avatarInitials);
    }
    account.append(element('span', 'account-name', accountName));
    const chevron = element('i', 'fa-solid fa-chevron-down account-chevron');
    chevron.setAttribute('aria-hidden', 'true');
    account.append(chevron, element('span', 'account-menu-assistive', 'account menu'));

    const panel = element('div', 'account-menu-panel');
    const identity = element('div', 'account-menu-identity');
    identity.append(
      element('strong', '', displayName(auth)),
      element('span', '', auth.email || 'CAISSA account')
    );
    const accountIdentity = element('button', 'account-menu-action', 'Account & identity');
    accountIdentity.type = 'button';
    accountIdentity.setAttribute('aria-label', 'Account & identity');
    const accountDialogStatus = element('span', 'account-dialog-status');
    accountDialogStatus.setAttribute('role', 'status');
    accountDialogStatus.setAttribute('aria-live', 'polite');
    accountIdentity.addEventListener('click', () => {
      menu.removeAttribute('open');
      void openAccountIdentity(auth, account, accountIdentity, accountDialogStatus);
    });
    const profile = element('button', 'account-menu-action', 'Profile');
    profile.type = 'button';
    profile.setAttribute('aria-label', 'Profile');
    profile.addEventListener('click', async () => {
      menu.removeAttribute('open');
      const openProfile = auth.clerk?.openUserProfile;
      if (typeof openProfile === 'function') await openProfile.call(auth.clerk);
    });
    const signOut = element('button', 'account-menu-action', 'Sign out');
    signOut.type = 'button';
    signOut.setAttribute('aria-label', 'Sign out');
    signOut.addEventListener('click', async () => {
      menu.removeAttribute('open');
      signOut.disabled = true;
      try {
        await auth.signOut?.();
      } finally {
        signOut.disabled = false;
      }
    });
    panel.append(identity, accountIdentity, profile, signOut);
    menu.append(account, panel);
    topbarAccount.append(menu, accountDialogStatus);
  }

  function resetAccountContent() {
    accountContent.replaceChildren();
    accountPanel.removeAttribute('data-state');
  }

  function renderAccount(auth, state, progress = null) {
    resetAccountContent();
    accountPanel.dataset.state = progress?.state || state;
    accountPanel.setAttribute('aria-busy', String(state === 'loading' || progress?.state === 'loading'));

    if (state === 'loading') {
      accountContent.append(
        element('div', 'journey-mark account-spinner', '♙'),
        element('h3', '', 'Loading your account…'),
        element('p', '', 'Checking for a CAISSA session.')
      );
      return;
    }
    if (state === 'guest') {
      accountContent.append(element('div', 'journey-mark', '♙'));
      if (registrationOpen()) {
        accountContent.append(
          element('h3', '', 'Begin your CAISSA journey.'),
          element('p', '', 'Create an account to save puzzle progress and build your public chess identity.')
        );
        appendLink(accountContent, { href: authHref('signup'), className: 'button', text: 'Create account' });
        appendLink(accountContent, { href: authHref('signin'), className: 'subtle-link', text: 'Already a member? Sign in' });
      } else {
        accountContent.append(
          element('h3', '', 'Your chess journey, when you are ready.'),
          element('p', '', 'Existing members can sign in; free chess tools remain available to everyone.')
        );
        appendLink(accountContent, { href: authHref('signin'), className: 'subtle-link', text: 'Sign in' });
      }
      return;
    }
    if (state === 'error') {
      accountContent.append(
        element('div', 'journey-mark account-warning', '!'),
        element('h3', '', 'Account status unavailable.'),
        element('p', '', 'CAISSA could not check your session. You can retry or continue to the secure account pages.')
      );
      appendLink(accountContent, { href: authHref('signin'), className: 'button', text: 'Sign in' });
      if (registrationOpen()) {
        appendLink(accountContent, { href: authHref('signup'), className: 'subtle-link', text: 'Create account' });
      }
      return;
    }

    const name = displayName(auth);
    const avatar = element('div', 'journey-mark account-profile');
    if (auth.imageUrl) {
      const image = element('img', '');
      image.src = auth.imageUrl;
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      avatar.append(image);
    } else {
      avatar.textContent = initials(name);
    }
    accountContent.append(avatar, element('h3', '', `Welcome back, ${name}.`));

    if (progress?.state === 'loading') {
      accountContent.append(element('p', '', 'Loading your saved puzzle progress…'));
      return;
    }
    if (progress?.state === 'empty') {
      accountContent.append(element('p', '', 'No saved puzzle activity yet. Your first completed puzzle will appear here.'));
      appendLink(accountContent, { href: '/puzzles', className: 'button', text: 'Start training' });
      return;
    }
    if (progress?.state === 'ready') {
      const stats = element('dl', 'account-stats');
      for (const [label, value] of [
        ['Puzzle rating', progress.rating.toLocaleString()],
        ['Solved', progress.solved.toLocaleString()],
        ['Attempted', progress.attempts.toLocaleString()]
      ]) {
        const item = element('div', '');
        item.append(element('dt', '', label), element('dd', '', value));
        stats.append(item);
      }
      accountContent.append(element('p', '', 'Your saved CAISSA puzzle progress.'), stats);
      appendLink(accountContent, { href: '/puzzles', className: 'button', text: 'Continue puzzles' });
      return;
    }

    accountContent.append(
      element('p', '', 'Your account is connected, but saved puzzle progress is unavailable right now.')
    );
    appendLink(accountContent, { href: '/puzzles', className: 'subtle-link', text: 'Open Puzzles' });
  }

  async function loadProgress(auth, request, userId) {
    try {
      progressModulePromise ||= import('/js/puzzles/account-progress-api.js');
      const { loadAccountProgress } = await progressModulePromise;
      const payload = await loadAccountProgress(auth);
      if (request !== accountRequest || classifyAuth(auth) !== 'signed-in' || auth.userId !== userId) return;
      renderAccount(auth, 'signed-in', normalizePuzzleProgress(payload));
    } catch {
      if (request !== accountRequest || classifyAuth(auth) !== 'signed-in' || auth.userId !== userId) return;
      renderAccount(auth, 'signed-in', { state: 'error' });
    }
  }

  function handleAuth(auth) {
    currentAuth = auth;
    const state = classifyAuth(auth);
    const request = ++accountRequest;
    renderTopbar(auth, state);
    if (state !== 'signed-in') {
      renderAccount(auth, state);
      return;
    }
    renderAccount(auth, state, { state: 'loading' });
    void loadProgress(auth, request, auth.userId);
  }

  function refreshRestoredProgress(event) {
    if (!event.persisted || classifyAuth(currentAuth) !== 'signed-in') return;
    handleAuth(currentAuth);
  }

  function readRecent() {
    try {
      const saved = JSON.parse(global.localStorage.getItem(recentKey) || '[]');
      if (Array.isArray(saved)) {
        return [...new Set(saved.filter(id => Object.hasOwn(tools, id)))].slice(0, 4);
      }
    } catch {
      // Optional Home-owned history remains empty when browser storage is unavailable.
    }
    return [];
  }

  function writeRecent() {
    try {
      if (recent.length) global.localStorage.setItem(recentKey, JSON.stringify(recent));
      else global.localStorage.removeItem(recentKey);
    } catch {
      // Optional Home-owned history does not block navigation.
    }
  }

  function renderRecent() {
    const container = document.getElementById('recent-tools');
    container.replaceChildren();
    for (const id of recent) {
      const link = element('a', '', tools[id][0]);
      link.href = tools[id][1];
      link.dataset.tool = id;
      container.append(link);
    }
    document.getElementById('recent').hidden = recent.length === 0;
  }

  function renderAllTools() {
    const host = document.getElementById('all-tools-groups');
    const navigation = global.CaissaPrimaryNavigation;
    if (!host || !Array.isArray(navigation?.inventory?.groups)) return;
    host.replaceChildren();
    navigation.availableGroups().forEach((group, index) => {
      const section = element('section', 'all-tools-group');
      section.append(element('h3', '', navigation.groupLabels[index] || 'CAISSA tools'));
      const links = element('div', 'all-tools-links');
      group.forEach(item => {
        const displayLabel = item.feature === 'lichess' ? navigation.i18n.t('nav.item.lichess', item.label) : (item.allToolsLabel || item.label);
        const link = appendLink(links, {
          href: item.route,
          className: 'all-tools-link',
          text: displayLabel,
          icon: item.icon,
          label: displayLabel
        });
        link.dataset.toolId = item.id;
        if (item.description) {
          link.classList.add('all-tools-card');
          link.querySelector('span')?.classList.add('all-tools-card-title');
          if (item.statusLabel) {
            link.classList.add('has-status');
            link.append(element('span', 'all-tools-card-status', item.statusLabel));
          }
          link.append(element('small', 'all-tools-card-description', item.description));
          link.setAttribute('aria-label', [displayLabel, item.statusLabel, item.description].filter(Boolean).join('. '));
        }
        if (item.id === 'yahooClassic') link.classList.add('desktop-only');
      });
      section.append(links);
      host.append(section);
    });
  }

  function renderBoards() {
    const names = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };
    document.querySelectorAll('[data-fen]').forEach(board => {
      board.replaceChildren();
      board.dataset.fen.split('/').slice(0, 8).forEach((row, rank) => {
        let file = 0;
        for (const token of row) {
          const empty = /^[1-8]$/.test(token);
          const count = empty ? Number(token) : 1;
          for (let index = 0; index < count && file < 8; index += 1) {
            const square = element('span', `square${(rank + file) % 2 ? ' dark' : ''}`);
            if (!empty && names[token.toLowerCase()]) {
              const piece = element('img', '');
              const color = token === token.toUpperCase() ? 'w' : 'b';
              piece.src = `/scanner/recognition/datasets/piece-sets/assets/kosal/original/${color}${names[token.toLowerCase()]}.svg`;
              piece.alt = '';
              piece.draggable = false;
              square.append(piece);
            }
            board.append(square);
            file += 1;
          }
        }
      });
    });
  }

  recent = readRecent();
  renderRecent();
  renderAllTools();
  global.addEventListener('caissa:lichess-navigation-ready', renderAllTools);
  renderBoards();

  document.addEventListener('click', event => {
    const id = event.target.closest?.('a[data-tool]')?.dataset.tool;
    if (!id || !Object.hasOwn(tools, id)) return;
    recent = [id, ...recent.filter(item => item !== id)].slice(0, 4);
    writeRecent();
    renderRecent();
  });

  document.getElementById('clear-recent')?.addEventListener('click', () => {
    recent = [];
    writeRecent();
    renderRecent();
    const target = document.getElementById('journey-title');
    target.tabIndex = -1;
    target.focus();
  });

  settingsDialog?.addEventListener('close', () => {
    settingsTrigger?.focus?.();
    settingsTrigger = null;
  });
  settingsDialog?.addEventListener('click', event => {
    if (event.target === settingsDialog) settingsDialog.close?.();
  });
  document.addEventListener('click', event => {
    document.querySelectorAll('.account-menu[open]').forEach(menu => {
      if (!menu.contains(event.target)) menu.removeAttribute('open');
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    document.querySelectorAll('.account-menu[open]').forEach(menu => {
      menu.removeAttribute('open');
      menu.querySelector('summary')?.focus?.();
    });
  });

  const auth = global.CAISSA_AUTH;
  if (!auth) {
    handleAuth({ isLoaded: true, status: 'unavailable' });
  } else {
    handleAuth(auth);
    auth.onAuthStateChange?.(handleAuth);
    global.addEventListener('pageshow', refreshRestoredProgress);
  }
})(globalThis);

