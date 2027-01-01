const page = document.querySelector('#chronicles-page');
const personal = document.querySelector('#chronicles-personal');
const localControls = globalThis.CAISSA_CHRONICLES_LOCAL;

function element(tag, text, attrs = {}, children = []) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    node.append(...children);
    return node;
}

const link = (text, href) => element('a', text, { href });
const title = text => element('h1', text);
const detail = id => '/tournaments/' + encodeURIComponent(id);
const date = value => value ? new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '';
const notice = text => element('p', text, { role: 'status', class: 'chronicles-notice' });

function viewerKey(auth = globalThis.CAISSA_AUTH) {
    if (!auth && localControls) return 'local-fixture';
    if (!auth?.isSignedIn || auth.isGuest || typeof auth.userId !== 'string' || !auth.userId.trim()) return null;
    return JSON.stringify([auth.userId, auth.clerk?.session?.id ?? auth.sessionId ?? null]);
}

async function read(params, signal) {
    const viewer = viewerKey();
    const headers = new Headers();
    if (['daily', 'personal', 'game', 'detail'].includes(params.view) && globalThis.CAISSA_AUTH) {
        await globalThis.CAISSA_AUTH.whenReady();
        signal?.throwIfAborted();
        const token = await globalThis.CAISSA_AUTH.getToken();
        signal?.throwIfAborted();
        if (viewer !== viewerKey()) throw new Error('Sign in again to load this view.');
        if (!token && params.view === 'personal' && !localControls) {
            throw Object.assign(new Error('Sign in to see My Tournaments.'), { status: 401 });
        }
        if (token) headers.set('Authorization', 'Bearer ' + token);
    }
    const response = await fetch('/api/tournament-chronicles?' + new URLSearchParams(params), {
        headers, signal, credentials: 'same-origin', cache: 'no-store'
    });
    const data = await response.json();
    signal?.throwIfAborted();
    if (viewer !== viewerKey() && params.view) throw new Error('Sign in again to load this view.');
    if (!response.ok) throw Object.assign(new Error(data.error || 'Unable to load tournaments.'), { status: response.status });
    return data;
}

function fixtureBanner(data) {
    return localControls?.banner(data, { element, link }) ?? document.createDocumentFragment();
}

function stateText(row) {
    if (row.status === 'cancelled') return 'Cancelled';
    if (row.certified) return 'Certified result';
    if (row.status === 'completed') return 'Awaiting certification';
    return { open: 'Registration open', upcoming: 'Upcoming', active: 'In progress' }[row.lifecycle] || '';
}

function formatText(row) {
    const control = row.timeControl;
    const arenaPace = control?.baseMs
        ? (control.baseMs % 60000 === 0 ? control.baseMs / 60000 : control.baseMs / 1000 + 's')
            + '+' + control.incrementMs / 1000 : '';
    return [
        row.format === 'daily' ? 'Daily' : 'Arena',
        row.classification === 'official' ? 'Official event' : 'Community event',
        row.pace || (control?.daysPerMove ? control.daysPerMove + ' days per move' : arenaPace)
    ].filter(Boolean).join(' · ');
}

function cards(rows, daily = false, signal) {
    return element('ul', '', { class: 'chronicles-list' }, rows.map(row => {
        const hasDetail = ['completed', 'cancelled'].includes(row.status);
        const heading = element('h3', hasDetail ? '' : row.name);
        if (hasDetail) heading.append(link(row.name, detail(row.tournamentId) + (daily ? '?from=daily' : '')));
        const info = [heading, element('p', formatText(row)), element('p', stateText(row), { class: 'chronicles-muted' }),
            element('p', date(row.completedAt || row.startsAt))];
        if (daily && row.groupSize) info.push(element('p', 'Groups of up to ' + row.groupSize + ' · up to ' + row.qualifiersPerGroup + ' advance'));
        if (daily && row.participationState) info.push(element('p', 'Your participation: '
            + ({ withdrawn: 'Withdrawn', playing: row.status === 'completed' ? 'Played' : 'In progress',
                registered: 'Registered' }[row.participationState] || 'Joined')));
        if (row.lifecycle === 'open' && row.registrationClosesAt) info.push(element('p', 'Registration closes ' + date(row.registrationClosesAt)));
        if (daily && row.playable && row.lifecycle === 'open' && row.participationState !== 'registered') {
            const join = element('button', 'Join Daily tournament', { type: 'button', class: 'chronicles-button' });
            const feedback = notice('');
            join.addEventListener('click', async () => {
                join.disabled = true;
                try {
                    const { createOnlineApi } = await import('./online/online-api.js');
                    signal.throwIfAborted();
                    const api = createOnlineApi({
                        fetchImpl(url, options) {
                            signal.throwIfAborted();
                            return fetch(url, { ...options, signal });
                        }
                    });
                    await api.command('daily.join', { tournamentId: row.tournamentId });
                    signal.throwIfAborted();
                    await showDaily();
                } catch (error) {
                    feedback.textContent = error.code === 'AUTH_REQUIRED' ? 'Sign in to join.' : error.message;
                    join.disabled = false;
                }
            });
            info.push(join, feedback);
        }
        if (daily) info.push(...(localControls?.actions(row, { element, notice, showDaily }) ?? []));
        if (daily && !hasDetail) info.push(link(row.playable ? 'Open My Daily games' : 'Open CAISSA Online',
            row.playable ? '/online?games=daily' : '/online/tournaments'));
        return element('li', '', { class: 'chronicles-result' }, info);
    }));
}

function select(name, options) {
    return element('select', '', { name }, options.map(([value, label]) => element('option', label, { value })));
}

function archive() {
    document.title = 'Tournament Archive | CAISSA Chess';
    const filters = element('form', '', { class: 'chronicles-filters chronicles-panel' });
    for (const [label, control] of [
        ['Name', element('input', '', { name: 'q', type: 'search', maxlength: '120' })],
        ['Date (UTC)', element('input', '', { name: 'date', type: 'date' })],
        ['Pace', select('pace', [['', 'Any pace'], ...['Bullet', 'Blitz', 'Rapid', '1 day per move',
            '3 days per move', '5 days per move', '7 days per move'].map(value => [value, value])])],
        ['Format', select('format', [['', 'Any format'], ['arena', 'Arena'], ['daily', 'Daily']])],
        ['Event identity', select('classification', [['', 'All events'], ['official', 'Official'], ['community', 'Community']])]
    ]) filters.append(element('label', label, {}, [control]));
    filters.append(element('button', 'Filter results', { class: 'chronicles-button', type: 'submit' }));
    const banner = element('div');
    const results = element('div', '', { 'aria-busy': 'true' });
    const feedback = element('p', '', { role: 'status', class: 'chronicles-muted' });
    const next = element('button', 'Load more', { type: 'button', class: 'chronicles-button', hidden: '' });
    page.replaceChildren(title('Tournament Archive'), element('p', 'Final standings from CAISSA Online and Daily correspondence.'),
        banner, filters, results, feedback, next);

    let cursor = null;
    let controller;
    async function load(append, moveFocus = false) {
        controller?.abort();
        const active = new AbortController();
        controller = active;
        const params = new URLSearchParams(new FormData(filters));
        if (append && cursor) params.set('cursor', cursor);
        feedback.textContent = 'Loading results…';
        results.setAttribute('aria-busy', 'true');
        next.disabled = true;
        if (!append) results.replaceChildren();
        try {
            const data = await read(params, active.signal);
            banner.replaceChildren(fixtureBanner(data));
            if (data.events.length) {
                const list = cards(data.events);
                results.append(list);
                if (append && moveFocus) list.querySelector('a')?.focus();
            }
            cursor = data.nextCursor;
            next.hidden = !cursor;
            feedback.textContent = cursor ? 'More tournaments are available.' : results.childElementCount ? 'End of results.' : 'No tournaments match these filters.';
            if (append && !cursor && document.activeElement === next) {
                feedback.tabIndex = -1;
                feedback.focus();
            }
        } catch (error) {
            if (active.signal.aborted) return;
            feedback.textContent = error.message;
            next.hidden = true;
        } finally {
            if (controller === active) {
                next.disabled = false;
                results.setAttribute('aria-busy', 'false');
            }
        }
    }
    filters.addEventListener('submit', event => { event.preventDefault(); load(false); });
    next.addEventListener('click', () => load(true, true));
    return load(false);
}

async function daily(signal) {
    document.title = 'Daily Hub | CAISSA Chess';
    const data = await read({ view: 'daily' }, signal);
    const sections = [['open', 'Open'], ['upcoming', 'Upcoming'], ['active', 'In progress'], ['completed', 'Completed']];
    page.replaceChildren(title('Daily Hub'), element('p', 'Correspondence chess with days to make each move.'), fixtureBanner(data),
        ...sections.map(([key, label]) => {
            const rows = data.events.filter(row => row.lifecycle === key);
            return element('section', '', { 'aria-labelledby': 'daily-' + key }, [
                element('h2', label, { id: 'daily-' + key }), rows.length ? cards(rows, true, signal) : notice('No events in this state.')
            ]);
        }));
}

let pageController;
async function loadViewerPage(render) {
    pageController?.abort();
    const active = new AbortController();
    pageController = active;
    page.setAttribute('aria-busy', 'true');
    try {
        await render(active.signal);
    } catch (error) {
        if (!active.signal.aborted) {
            page.replaceChildren(title('Tournament Chronicles'), notice(error.message),
                link('Tournament Archive', '/tournaments/history'));
        }
    } finally {
        if (pageController === active) page.setAttribute('aria-busy', 'false');
    }
}

const showDaily = () => loadViewerPage(daily);

function standings(scope, format) {
    const columns = format === 'daily' ? ['Player', 'Place', 'Pts', 'W/D/L', 'SB', 'Advance'] : ['Player', 'Place', 'Pts', 'W/D/L'];
    const heading = scope.scope === 'group' ? 'Round ' + scope.roundNumber + ' · Group ' + scope.groupNumber : 'Final standings';
    const table = element('table', '', { class: 'chronicles-table', 'aria-label': heading }, [
        element('thead', '', {}, [element('tr', '', {}, columns.map(label => element('th', label, { scope: 'col' })))]),
        element('tbody', '', {}, scope.rows.map(row => {
            const cells = [row.displayName, row.rank, row.pointsHalfUnits / 2, row.wins + '/' + row.draws + '/' + row.losses];
            if (format === 'daily') cells.push(row.sonnebornBergerQuarterUnits / 4, row.qualified ? 'Qualified' : '—');
            return element('tr', '', {}, cells.map(cell => element('td', String(cell))));
        }))
    ]);
    return element('section', '', { class: 'chronicles-panel' }, [element('h3', heading), table]);
}

function podium(data) {
    const heading = element('h2', 'Hall of Fame');
    const rows = localControls?.podiumRows(data) ?? data.podium;
    if (Array.isArray(rows) && rows.length) {
        const medals = ['Gold', 'Silver', 'Bronze'];
        return [heading, element('ol', '', { class: 'chronicles-podium' },
            rows.map(row => element('li', medals[row.place - 1] + ' · ' + row.displayName)))];
    }
    return [heading, notice(localControls?.podiumNotice(data) ?? 'Medal recognition is pending.')];
}

function games(rows) {
    if (!rows?.length) return notice('No game links are available.');
    return element('ul', '', {}, rows.map(row => element('li', '', {}, [
        row.ref ? link(row.result || 'Game record', '/tournaments/history?game=' + encodeURIComponent(row.ref))
            : element('span', row.result || 'Game record'),
        element('span', ' · ' + date(row.completedAt) + (row.termination ? ' · ' + row.termination : ''))
    ])));
}

async function showDetail(id, signal) {
    const data = await read({ view: 'detail', id }, signal);
    document.title = data.name + ' | CAISSA Chess';
    const from = new URLSearchParams(location.search).get('from');
    const [backLabel, backUrl] = from === 'mine' ? ['My Tournaments', '/history?view=tournaments']
        : from === 'daily' ? ['Daily Hub', '/tournaments/daily'] : ['Archive', '/tournaments/history'];
    if (!data.certified) {
        page.replaceChildren(link('Back to ' + backLabel, backUrl), title(data.name), element('p', formatText(data)),
            fixtureBanner(data), notice(stateText(data)));
        return;
    }
    page.replaceChildren(link('Back to ' + backLabel, backUrl), title(data.name), element('p', formatText(data)),
        element('p', 'Finished ' + date(data.completedAt) + ' · ' + data.registeredCount + ' registered · ' + data.playedCount + ' played'),
        fixtureBanner(data), ...podium(data), element('h2', 'Standings'),
        ...(data.format === 'arena' ? [element('p', 'Order: points, wins, draws, signup order and server tie-break.')] : []),
        ...data.standings.map(scope => standings(scope, data.format)), element('h2', 'Games'), games(data.games));
}

async function showGame(id, signal) {
    const data = await read({ view: 'game', id }, signal);
    page.replaceChildren(link('Back to tournament', detail(data.tournamentId)), title('Tournament game'),
        fixtureBanner(data), element('p', data.result + ' · ' + data.termination), element('p', data.notation || 'Game record available.'));
}

function bindPersonal() {
    const game = document.querySelector('#chronicles-game-history');
    const buttons = [...document.querySelectorAll('[data-chronicles-tab]')];
    let controller;
    let identityGeneration = 0;
    let identityKey = viewerKey(globalThis.CAISSA_AUTH);

    function personalShell(message, { signIn = false } = {}) {
        const children = [element('h2', 'My Tournaments'), link('Browse Tournament Archive', '/tournaments/history'), notice(message)];
        if (signIn) children.push(link('Sign in', '/signin?redirect_url=%2Fhistory%3Fview%3Dtournaments'));
        personal.replaceChildren(...children);
    }

    async function selectView(mine, writeUrl = false) {
        controller?.abort();
        controller = undefined;
        const generation = ++identityGeneration;
        game.hidden = mine;
        personal.hidden = !mine;
        for (const button of buttons) button.setAttribute('aria-pressed', String((button.dataset.chroniclesTab === 'mine') === mine));
        if (writeUrl && location.pathname === '/history') {
            const url = new URL(location.href);
            if (mine) url.searchParams.set('view', 'tournaments');
            else url.searchParams.delete('view');
            history.replaceState(history.state, '', url);
        }
        if (!mine) { personal.replaceChildren(); return; }
        if (!identityKey || identityKey !== viewerKey(globalThis.CAISSA_AUTH)) {
            personalShell('Sign in to see My Tournaments.', { signIn: true });
            return;
        }
        const requestIdentity = identityKey;
        const active = new AbortController();
        controller = active;
        const heading = element('h2', 'My Tournaments');
        const archiveLink = link('Browse Tournament Archive', '/tournaments/history');
        personal.replaceChildren(heading, archiveLink, notice('Loading your tournaments…'));
        try {
            const data = await read({ view: 'personal' }, active.signal);
            if (active.signal.aborted || generation !== identityGeneration
                || requestIdentity !== viewerKey(globalThis.CAISSA_AUTH)) return;
            personal.replaceChildren(heading, archiveLink, fixtureBanner(data));
            if (!data.events.length) personal.append(notice('No tournament participation is available.'));
            for (const row of data.events) {
                const scopes = row.standings.map(scope => element('li',
                    (scope.roundNumber ? 'Round ' + scope.roundNumber + ' · Group ' + scope.groupNumber + ' · ' : '')
                    + 'Place ' + scope.rank + ' · ' + scope.pointsHalfUnits / 2 + ' pts · ' + scope.wins + '/' + scope.draws + '/' + scope.losses));
                personal.append(element('article', '', { class: 'chronicles-result' }, [
                    element('h3', '', {}, [link(row.name, detail(row.tournamentId) + '?from=mine')]),
                    element('p', row.registrationState === 'withdrawn' ? 'Withdrawn' : row.played ? 'Played' : 'Registered'),
                    element('ul', '', {}, scopes), games(row.games)
                ]));
            }
        } catch (error) {
            if (!active.signal.aborted && generation === identityGeneration && requestIdentity === viewerKey()) {
                personal.replaceChildren(heading, archiveLink, notice(error.message));
                if (error.status === 401) personal.append(link('Sign in', '/signin?redirect_url=%2Fhistory%3Fview%3Dtournaments'));
                if (localControls) {
                    read({ view: 'archive' }, active.signal).then(data => {
                        if (!active.signal.aborted && generation === identityGeneration) personal.append(fixtureBanner(data));
                    }).catch(() => {});
                }
            }
        } finally {
            if (controller === active) controller = undefined;
        }
    }

    function onIdentityChange(event) {
        const nextKey = viewerKey(event.detail);
        if (nextKey === identityKey) return;
        identityKey = nextKey;
        identityGeneration += 1;
        controller?.abort();
        controller = undefined;
        personalShell(nextKey ? 'Loading your tournaments…' : 'Sign in to see My Tournaments.', {
            signIn: !nextKey
        });
        if (!personal.hidden && nextKey) void selectView(true);
    }

    for (const button of buttons) button.addEventListener('click', () => selectView(button.dataset.chroniclesTab === 'mine', true));
    window.addEventListener('caissa-auth-change', onIdentityChange);
    window.addEventListener('pagehide', () => {
        identityGeneration++;
        controller?.abort();
        personal.replaceChildren();
    });
    if (location.pathname === '/history' && new URLSearchParams(location.search).get('view') === 'tournaments') selectView(true);
}

if (page) {
    const path = location.pathname.replace(/\/$/u, '');
    const gameId = new URLSearchParams(location.search).get('game');
    if (path === '/tournaments/history' && !gameId) {
        void loadViewerPage(archive);
    } else {
        const render = path === '/tournaments/daily' ? daily : path === '/tournaments/history'
            ? signal => showGame(gameId, signal) : signal => showDetail(path.split('/').at(-1), signal);
        let viewer = viewerKey();
        const clear = () => {
            pageController?.abort();
            page.replaceChildren();
            document.title = 'Tournament Chronicles | CAISSA Chess';
        };
        window.addEventListener('caissa-auth-change', event => {
            const next = viewerKey(event.detail);
            if (next === viewer) return;
            viewer = next;
            clear();
            void loadViewerPage(render);
        });
        window.addEventListener('pagehide', clear);
        void loadViewerPage(render);
    }
}
if (personal) bindPersonal();
if (page || personal) {
    window.addEventListener('pageshow', event => {
        if (event.persisted && (page || !personal.hidden)) location.reload();
    });
}
