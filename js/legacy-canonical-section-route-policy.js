(function (global) {
    'use strict';

    const definitions = Object.freeze({
        '/academy': Object.freeze({ section: 'academy', surface: 'academy', title: 'CAISSA Academy Preview | Chess Learning Paths', description: 'Preview the planned CAISSA Academy learning paths, course structure, mentor roles, and certification framework before lessons become active.', robots: 'noindex, follow' }),
        '/insights': Object.freeze({ section: 'insights', surface: 'insights', title: 'Personal Chess Reports & Game Insights | CAISSA Chess', description: 'Sign in to import games from Chess.com, Lichess, or a PGN file and generate a personal chess report with results and coaching recommendations.', robots: 'index, follow' }),
        '/fics': Object.freeze({ section: 'fics', surface: 'fics', title: 'FICS — Free Internet Chess Server | Play on CAISSA', description: 'Experience the Free Internet Chess Server through CAISSA. Play as a guest or registered player, find opponents, and watch games on the CAISSA board.', robots: 'index, follow' }),
        '/analyze': Object.freeze({ section: 'analyze', surface: 'analyze', title: 'Analyze Chess Games with Stockfish | CAISSA Chess', description: 'Import a PGN, set up a position, explore variations, and analyze chess games with Stockfish on the CAISSA analysis board.', robots: 'index, follow' }),
        '/spectator-tv': Object.freeze({ section: 'spectator', surface: 'spectator-tv', title: 'Watch Live Chess on FICS | CAISSA Chess TV', description: 'Browse live FICS games and channels, choose a broadcast, and follow the moves on the CAISSA Chess TV board.', robots: 'index, follow' }),
        '/arena': Object.freeze({ section: 'arena', surface: 'arena', title: 'Chess Engine Arena & Tournaments | CAISSA Chess', description: 'Run chess engine matches and tournaments, choose ECO opening positions, review completed games, and export PGNs in CAISSA Engine Arena.', robots: 'index, follow' }),
        '/cheater-insight': Object.freeze({ section: 'cheater-insight', surface: 'cheater-insight', title: 'Chess.com Fair Play Account Status | CAISSA Chess', description: 'Review opponents whose public Chess.com accounts were later closed for Fair Play violations. Results do not prove cheating in any individual game.', robots: 'index, follow' }),
        '/game-library': Object.freeze({ section: 'library', surface: 'game-library', title: 'Game Library | CAISSA Chess' }),
        '/history': Object.freeze({ section: 'history', surface: 'history', title: 'Game History Preview | CAISSA Chess', description: 'Preview the CAISSA game history workspace. The full browser is still under construction; saved games remain available through Game Library.', robots: 'noindex, follow' }),
        '/dos-chess': Object.freeze({ section: 'dosChess', surface: 'dos-chess', title: 'Classic MS-DOS Chess Games | CAISSA Chess', description: 'Browse and filter a catalog of classic MS-DOS chess games, then open individual titles through external archive links to play in your browser.', robots: 'index, follow' })
    });
    const routes = Object.freeze(Object.fromEntries(Object.entries(definitions).map(([route, value]) => [route, value.section])));
    const sections = Object.freeze(Object.fromEntries(
        Object.entries(routes).map(([route, section]) => [section, route])
    ));

    function resolve(input = global.location) {
        let pathname;
        try {
            pathname = typeof input === 'string'
                ? new URL(input, global.location?.origin || 'http://localhost').pathname
                : input?.pathname;
        } catch (_) {
            return null;
        }
        const normalized = String(pathname || '').replace(/\/+$/, '') || '/';
        const definition = definitions[normalized] || null;
        return definition ? Object.freeze({ route: normalized, ...definition }) : null;
    }

    function applyDocumentMetadata(definition, document = global.document) {
        if (!definition || !document?.head) return false;
        if (definition.title) document.title = definition.title;
        document.documentElement?.setAttribute('data-caissa-route-surface', definition.surface || definition.section);
        const absoluteUrl = new URL(definition.route, 'https://www.caissa-chess.org').href;
        let canonical = document.querySelector('link[rel="canonical"]');
        if (!canonical) {
            canonical = document.createElement('link');
            canonical.rel = 'canonical';
            document.head.append(canonical);
        }
        canonical.href = absoluteUrl;
        for (const [name, content] of [
            ['description', definition.description], ['robots', definition.robots],
            ['twitter:title', definition.title], ['twitter:description', definition.description]
        ]) {
            if (!content) continue;
            let meta = document.querySelector(`meta[name="${name}"]`);
            if (!meta) {
                meta = document.createElement('meta');
                meta.name = name;
                document.head.append(meta);
            }
            meta.content = content;
        }
        for (const [property, content] of [['og:title', definition.title], ['og:description', definition.description]]) {
            if (!content) continue;
            let meta = document.querySelector(`meta[property="${property}"]`);
            if (!meta) {
                meta = document.createElement('meta');
                meta.setAttribute('property', property);
                document.head.append(meta);
            }
            meta.content = content;
        }
        for (const [selector, attribute] of [
            ['meta[property="og:url"]', 'property'],
            ['meta[name="twitter:url"]', 'name']
        ]) {
            let meta = document.querySelector(selector);
            if (!meta) {
                meta = document.createElement('meta');
                meta.setAttribute(attribute, selector.includes('og:url') ? 'og:url' : 'twitter:url');
                document.head.append(meta);
            }
            meta.content = absoluteUrl;
        }
        return true;
    }

    global.LegacyCanonicalSectionRoutePolicy = Object.freeze({
        contractId: 'LegacyCanonicalSectionRoutePolicy@1.1.0',
        routes,
        sections,
        resolve,
        applyDocumentMetadata,
        routeForSection: section => sections[section] || null,
        surfaceForSection: section => definitions[sections[section]]?.surface || section,
        titleForSection: section => definitions[sections[section]]?.title || null
    });

    const current = resolve(global.location);
    if (current) {
        global.document?.documentElement?.setAttribute('data-caissa-navigation-pending', 'true');
        applyDocumentMetadata(current);
    }
})(typeof window !== 'undefined' ? window : globalThis);
