import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../../online.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../../css/online.css', import.meta.url), 'utf8');
const onlinePage = fs.readFileSync(new URL('../../js/online/online-page.js', import.meta.url), 'utf8');
const vercel = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
const server = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');

test('online shell is board-first with one tabbed workspace and accessible status', () => {
    assert.match(html, /id="online-board"/);
    assert.match(html, /role="tablist"/);
    assert.match(html, /data-tab="new"[\s\S]+data-tab="lobby"[\s\S]+data-tab="games"[\s\S]+data-tab="tournaments"/);
    assert.equal((html.match(/data-tab="(?:new|lobby|games|tournaments)"/g) || []).length, 4);
    assert.doesNotMatch(html, /data-tab="players"/);
    assert.match(html, /aria-live="polite"/);
    assert.match(css, /--online-layout-gap:clamp\(24px,2vw,32px\)/);
    assert.match(css, /--online-board-size:min\(/);
    assert.match(css, /\.online-main\{container-type:inline-size\}/);
    assert.match(css, /calc\(100cqw - var\(--online-workspace-width\) - var\(--online-layout-gap\)\)/);
    assert.match(css, /justify-content:center/);
    assert.match(css, /--online-player-strip-height:60px/);
    assert.match(css, /grid-template-rows:var\(--online-player-strip-height\) var\(--online-board-size\) var\(--online-player-strip-height\)/);
    assert.match(css, /\.play-workspace\{[\s\S]*?align-self:stretch/);
    assert.match(css, /#game-view \.move-list\{[\s\S]*?overflow-y:auto/);
});

test('online shell removes horizontal chrome and keeps accessible side navigation', () => {
    assert.match(html, /<h1 id="online-title">Free Online Chess &amp; Tournaments<\/h1>/);
    assert.doesNotMatch(html, /class="online-header"/);
    assert.doesNotMatch(html, /class="online-titlebar"/);
    assert.equal((html.match(/<h1\b/g) || []).length, 1);
    assert.match(html, /id="room-status"[\s\S]*?id="find-game"/);
    assert.match(css, /--online-vertical-reserve:calc\(120px \+ clamp\(16px,3\.34dvh,48px\)\)/);
    assert.match(css, /width:min\(1540px,calc\(100vw - 112px\)\)/);
    assert.match(html, /class="online-menu-shell"[\s\S]*aria-label="Primary navigation"/);
    assert.match(html, /id="account-link"/);
});

test('visitor board stays visible and sign-in is an explicit dialog action', () => {
    assert.match(html, /id="board-curtain" hidden/);
    assert.match(html, /id="signin-dialog"[\s\S]*Sign in to play online/);
    assert.match(html, /Sign in to find an opponent or challenge a friend\./);
    assert.match(html, /<button value="cancel">Not now<\/button>/);
    assert.match(html, /<button value="signin" class="primary-action">Sign in<\/button>/);
    assert.match(html, /id="online-login"[^>]*>Log in<\/a>/);
    assert.match(html, /id="online-signup"[^>]*>Sign up<\/a>/);
    assert.match(html, /id="find-game" disabled>Start Game<\/button>/);
});

test('player-facing panel copy follows enabled capabilities without internal diagnostics', () => {
    assert.doesNotMatch(html, /Protocol 1\.0\.0|private-game contract|feature flag|service flag/i);
    assert.match(html, /id="game-mode-label">Casual/);
    assert.doesNotMatch(html, /Browse Daily offers|id="games-open"/);
    assert.match(html, /id="workspace-foot-context">Private, server-verified games/);
});

test('Tournaments is a real top-level destination with an accessible directory', () => {
    assert.ok(vercel.rewrites.some(item => item.source === '/online/tournament-demo' && item.destination === '/online.html'));
    assert.match(server, /pathname === '\/online\/tournament-demo'/);
    assert.doesNotMatch(html, /data-lobby-tab="tournaments"/);
    assert.match(html, /id="tournament-directory-dialog"[\s\S]*data-directory-tab="current"[\s\S]*data-directory-tab="schedule"[\s\S]*data-directory-tab="mine"[\s\S]*id="tournament-directory-create"[^>]*aria-controls="directory-panel-create"/);
    assert.doesNotMatch(html, /data-directory-tab="create"/);
    assert.match(html, /id="tab-tournaments"[^>]*data-tab="tournaments"[^>]*>Tournaments/);
    assert.match(html, /id="arena-directory"[^>]*hidden/);
    assert.match(html, /id="online-access-denied"[^>]*role="alert"[^>]*hidden/);
    assert.match(html, /id="browse-tournaments"[^>]*aria-haspopup="dialog"/);
    assert.match(html, /id="panel-tournaments"[^>]*data-panel="tournaments"[^>]*hidden/);
    assert.match(html, /id="arena-detail-rules"/);
    assert.match(html, /id="arena-create-form"[\s\S]*id="arena-create-capacity"[\s\S]*id="arena-create-late-join"/);
    assert.doesNotMatch(html, /NovaKnight|EndgameMuse/);
    assert.match(html, /data-arena-context="standings"[\s\S]*>Standings<[\s\S]*data-arena-context="games"[\s\S]*>Games</);
    assert.doesNotMatch(html, /tournament-demo-content|Visual demo/);
});

test('authorization failures replace Ready and Join with a persistent access-denied state', () => {
    assert.match(onlinePage, /ONLINE_INTERNAL_ONLY: 'Access denied\. This account cannot use the isolated beta\.'/);
    assert.match(onlinePage, /ARENA_BETA_NOT_AUTHORIZED: 'Access denied\. This account cannot access Arena Season 001\.'/);
    assert.match(onlinePage, /ui\.badge\.textContent = 'ACCESS DENIED'/);
    assert.match(onlinePage, /ui\.find\.textContent = 'Access required'/);
    assert.match(onlinePage, /ui\.arenaDirectory\.hidden = true/);
    assert.match(onlinePage, /ui\.accessDenied\.hidden = false/);
});

test('canonical Online retains SEO while nested routes remain noindex and responses stay private-cache', () => {
    assert.ok(vercel.rewrites.some(item => item.source === '/online' && item.destination === '/online.html'));
    assert.ok(vercel.rewrites.some(item => item.source === '/play' && item.destination === '/play-v2-unavailable.html'));
    const headers = vercel.headers.find(item => item.source === '/online').headers;
    assert.ok(headers.some(item => item.key === 'Cache-Control' && item.value.includes('no-store')));
    assert.equal(headers.find(item => item.key === 'X-Robots-Tag')?.value, 'index, follow');
    const nestedHeaders = vercel.headers.find(item => item.source === '/online/:path*').headers;
    assert.ok(nestedHeaders.some(item => item.key === 'X-Robots-Tag' && item.value.includes('noindex')));
    assert.ok(nestedHeaders.some(item => item.key === 'Cache-Control' && item.value.includes('no-store')));
    assert.ok(headers.some(item => item.key === 'Content-Security-Policy' && item.value.includes('wss://*.supabase.co')));
    const csp = headers.find(item => item.key === 'Content-Security-Policy')?.value || '';
    assert.match(csp, /script-src[^;]*https:\/\/\*\.protect\.clerk\.com/);
    assert.match(csp, /script-src-elem[^;]*https:\/\/\*\.protect\.clerk\.com/);
    assert.match(csp, /connect-src[^;]*https:\/\/\*\.protect\.clerk\.com:\*/);
    assert.match(csp, /frame-src[^;]*https:\/\/\*\.protect\.clerk\.com/);
    assert.doesNotMatch(csp, /'unsafe-eval'/);
});

test('completed games use the existing opaque Analyze handoff transport', () => {
    const source = fs.readFileSync(new URL('../../js/online/online-page.js', import.meta.url), 'utf8');
    assert.match(source, /CaissaAnalyzeHandoff\?\.createTransport/);
    assert.match(source, /\/analyze\?handoff=/);
    assert.doesNotMatch(source, /[?&](?:pgn|fen)=/i);
});

test('turn status is screen-reader only while clocks retain the visual turn signal', () => {
    assert.match(html, /id="turn-copy" class="sr-only" role="status" aria-live="polite"/);
    assert.doesNotMatch(html, /class="game-status-line"/);
    assert.match(css, /\.player-strip\[data-running=true\] \.player-clock/);
    assert.match(css, /\.sr-only\{/);
});

test('Games presents three contextual tabs and lists Daily offers inside Daily Games', () => {
    assert.match(html, /class="games-subtabs"[^>]*role="tablist"/);
    assert.match(html, /data-games-tab="daily"[^>]*>Daily Games[\s\S]*Coming soon/);
    assert.match(html, /data-games-tab="history"[^>]*>Game History/);
    assert.match(html, /data-games-tab="watch"[^>]*>Watch Games/);
    assert.match(html, /data-games-panel="daily"/);
    assert.match(html, /data-games-panel="history" hidden/);
    assert.match(html, /data-games-panel="watch" hidden/);
    assert.match(html, /id="games-panel-daily"[^>]*>\s*<div id="games-daily-offers"/);
    assert.match(html, /id="games-list"/);
    assert.doesNotMatch(html, /Browse Daily offers|id="games-open"/);
    assert.match(css, /\.games-subtabs\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
    assert.doesNotMatch(html, /class="games-column/);
    assert.doesNotMatch(html, /YOUR BOARD/);
    assert.doesNotMatch(html, /Review completed games\. Joinable public games/);
});

test('Players leads with active presence and guest play is explicit and temporary', () => {
    assert.match(html, /data-lobby-tab="players"[^>]*>Players/);
    assert.match(html, /data-lobby-panel="players"/);
    assert.match(html, /class="players-heading"[\s\S]*ACTIVE NOW[\s\S]*id="players-count"/);
    assert.match(html, /id="player-search"[\s\S]*id="players-list"/);
    assert.match(html, /id="play-as-guest" hidden>Play as Guest/);
    assert.match(html, /Guest identity is temporary\. Guest games are always unrated\./);
});

test('New Game keeps authentication actions in a flexible footer without absolute positioning', () => {
    assert.match(html, /id="lobby-view"[\s\S]*id="play-friend"[\s\S]*id="lobby-access"/);
    assert.match(html, /Choose how to enter the playing room\./);
    assert.match(css, /#lobby-view\{min-height:100%;display:flex;flex-direction:column\}/);
    assert.match(css, /\.lobby-access\{[^}]*margin-top:auto/);
    assert.match(css, /\.lobby-access__actions\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
    const accessRule = css.match(/\.lobby-access\{[^}]*\}/)?.[0] || '';
    assert.doesNotMatch(accessRule, /position:absolute|position:fixed/);
});

test('Lobby owns only Players and Tables / Offers, plus an active-game return', () => {
    assert.match(html, /id="tab-lobby"[^>]*aria-controls="panel-lobby"/);
    assert.match(html, /data-lobby-tab="players"[\s\S]*data-lobby-tab="offers"/);
    assert.doesNotMatch(html, /data-lobby-tab="tournaments"/);
    assert.match(html, /id="return-to-game"[^>]*hidden>Return to game/);
    assert.doesNotMatch(html, /class="lobby-hub-head"/);
    assert.match(html, /id="players-fixture-badge"[^>]*hidden>Local test data/);
    assert.match(html, /<th scope="col">Name<\/th><th scope="col">Rating<\/th><th scope="col">Time<\/th><th scope="col">Type<\/th>/);
    assert.match(html, /id="offers-table-wrap"[\s\S]*<th scope="col">Name<\/th>/);
    assert.match(html, /id="offers-state">Public offers are off · no Join yet\./);
    assert.doesNotMatch(html, /Browse public game offers|Public offers are unavailable|No queue or player data is exposed here/);
    assert.doesNotMatch(html, /PlayerOne|PlayerTwo|GuestPlayer/);
    assert.match(css, /\.lobby-subtabs\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
    assert.match(css, /\.offers-table\{[^}]*table-layout:fixed/);
    assert.match(css, /#lobby-panel-offers\{padding-top:4px\}/);
    assert.doesNotMatch(css, /\.offers-state\{[^}]*min-height/);
    assert.match(onlinePage, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
    assert.match(onlinePage, /PAGE_PARAMS\.get\('fixtures'\) === 'lobby'/);
    assert.match(onlinePage, /playersFixtureBadge\.hidden = !LOCAL_LOBBY_FIXTURES/);
    assert.match(onlinePage, /if \(!LOCAL_LOBBY_FIXTURES\) return/);
    assert.doesNotMatch(onlinePage, /offer\.(?:list|create|accept|join)|queue\.list/);
});

test('workspace and board-strip headings follow the selected tab and canonical game state', () => {
    assert.match(onlinePage, /model\.selectedTab = name/);
    assert.match(onlinePage, /model\.selectedTab === 'games'\) title = 'Games'/);
    assert.match(onlinePage, /model\.selectedTab === 'lobby'\) title = 'Lobby'/);
    assert.match(onlinePage, /model\.selectedTab === 'tournaments'\) title = model\.arena\?\.current\?\.name \|\| 'Tournaments'/);
    assert.match(onlinePage, /title = 'Finding an opponent'/);
    assert.match(onlinePage, /title = rival \? `Playing \$\{rival\}` : 'Game in progress'/);
    assert.match(onlinePage, /state === 'searching' \? 'Waiting for opponent'/);
    assert.match(onlinePage, /state === 'signed-out' \? 'Sign in to play'[\s\S]*state === 'access-denied' \? 'Private beta access required' : 'Ready to play'/);
});

test('Setup keeps help and a real device-scoped invitation preference', () => {
    assert.match(html, /id="setup-open"[^>]*aria-haspopup="dialog"/);
    assert.match(html, /id="setup-dialog"[\s\S]*id="mute-invitation-popups"[^>]*role="switch"/);
    assert.match(html, /Mute invitation pop-ups on this device/);
    assert.match(html, /href="\/help"[\s\S]*Fair Play &amp; Help/);
    assert.match(onlinePage, /model\.muteInvitationPopups[\s\S]*ui\.challengeNotice\.hidden = true/);
    assert.match(onlinePage, /renderPlayers\(model\.state\?\.players \|\| \[\], model\.state\?\.challenges \|\| \[\]\)/);
    assert.doesNotMatch(css.match(/\.workspace-foot button\{[^}]*\}/)?.[0] || '', /position:(?:absolute|fixed)/);
});

test('custom clock labels are complete and share one aligned control grid', () => {
    assert.match(html, /<span>Minutes<\/span><input id="custom-minutes"/);
    assert.match(html, /<span>Increment \(seconds\)<\/span><input id="custom-increment"/);
    assert.doesNotMatch(html, /<span>seconds<\/span>/);
    assert.match(css, /\.custom-clock\{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)[^}]*align-items:start/);
    assert.match(css, /\.custom-clock input\{[^}]*height:40px/);
});

test('active game actions own a semantic footer above the informational footer', () => {
    assert.match(html, /id="game-view"[\s\S]*?<footer class="game-action-footer" aria-label="Game actions">[\s\S]*?id="offer-draw"[\s\S]*?id="decline-draw"[\s\S]*?id="resign-game"[\s\S]*?<\/footer>[\s\S]*?<\/div>[\s\S]*?<footer class="workspace-foot"/);
    assert.equal((html.match(/id="offer-draw"/g) || []).length, 1);
    assert.equal((html.match(/id="decline-draw"/g) || []).length, 1);
    assert.equal((html.match(/id="resign-game"/g) || []).length, 1);
    assert.match(css, /#game-view:not\(\[hidden\]\)\{[\s\S]*?display:flex;[\s\S]*?flex-direction:column/);
    assert.match(css, /#game-view \.move-list\{[\s\S]*?flex:1 1 auto;[\s\S]*?overflow-y:auto/);
    assert.match(css, /\.game-action-footer\{[\s\S]*?flex:none;[\s\S]*?margin-top:auto/);
    assert.match(css, /\.game-actions\{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
    const footerRule = css.match(/\.game-action-footer\{[^}]*\}/)?.[0] || '';
    const actionsRule = css.match(/\.game-actions\{[^}]*\}/)?.[0] || '';
    assert.doesNotMatch(`${footerRule}${actionsRule}`, /position:(?:absolute|fixed|sticky)/);
});
