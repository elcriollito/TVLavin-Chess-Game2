# CAISSA Lichess Connect S001 — P0 Discovery

Baseline: `ea765924fca32bf265cae7eaaa3e7ce54deb5ee4` (`origin/main`, 2026-11-30).

The owner’s December 1 architecture revision places S001 on the standalone `/lichess` route. The capability assessment below applies to that product. See [Architecture](ARCHITECTURE.md) for the route, data and recovery decisions.

## Existing architecture

- CAISSA Online is a static board-first page (`online.html`) with a single `CaissaBoardAdapter`, a tabbed workspace, Clerk session JWTs, `/api/online`, and server-authoritative Supabase/PostgreSQL state.
- Native matchmaking, challenges, clocks, moves, draws, resignation, live/daily games, tournaments, recurring tournaments, history, and rating separation already exist and remain authoritative for the native provider.
- Game History already removes completed games from active Daily Games. Analyze V2 uses the opaque `CaissaAnalyzeHandoff` transport and one existing Stockfish owner.
- FICS is a separate external provider with its own gateway and client. Its useful precedent is provider labelling and reconnection; it is not reused as a Lichess protocol transport.
- Existing Lichess code was limited to public PGN import, broadcasts/TV, and public game fetches. No account OAuth or Board API gameplay existed.
- The shared Fair Play policy already denies live assistance for `external-server` authority. S001 adds an active-external-game gate at the common engine-construction boundary.

## Official capability contract

Verified against the official Lichess OpenAPI repository, API documentation, Fair Play page, eBoard guidance, and Terms on 2026-11-30.

| Capability | Status | S001 contract |
| --- | --- | --- |
| OAuth authorization code + PKCE S256 | SUPPORTED | Public/unregistered client; state is one-time and PKCE verifier stays server-side encrypted. |
| Refresh tokens | NOT SUPPORTED | Lichess does not issue refresh tokens; reconnect after token expiry/revocation. |
| Board API human play | SUPPORTED | `board:play`; never use Bot API for human accounts. |
| Public seek matchmaking | RESTRICTED | Rapid, Classical, Correspondence only. |
| Direct challenge | SUPPORTED | Blitz, Rapid, Classical and Correspondence in Standard. Board-compatible incoming challenges can be accepted or declined. Outgoing challenges can be cancelled. |
| Bullet public seek | NOT SUPPORTED | Hidden/disabled for Lichess matchmaking. |
| Event stream | SUPPORTED | One global stream per token; opening a new stream closes the previous stream. |
| Game stream | SUPPORTED | NDJSON `gameFull`, `gameState`, chat, and opponent-gone events. |
| Moves, draw, resign, abort | SUPPORTED | Lichess remains authoritative; abort is exposed only when a future UI can prove it is available. |
| Correspondence | SUPPORTED | 1, 2, 3, 5, 7, 10, or 14 days per move. |
| Rated/casual | SUPPORTED | Kept entirely separate from CAISSA ratings and standings. |
| Active-game history query | SUPPORTED | `/api/account/playing`, maximum 50. |
| Completed PGN/history import | SUPPORTED | Official game export; idempotent `(clerk_user_id, provider, external_game_id)` key. |
| Engines during active Board API game | NOT SUPPORTED | Blocked. |
| Opening explorer/book during real-time game | NOT SUPPORTED | Blocked. |
| Opening explorer/book during correspondence | RESTRICTED | Officially permitted, but S001 deliberately keeps assistance disabled to fail closed. |
| Tablebase/coach/hints during any active human game | NOT SUPPORTED | Blocked. |
| Tournaments through Board API | REQUIRES VERIFICATION | Not offered by S001. |
| Non-standard variants | REQUIRES VERIFICATION | S001 offers standard chess only. |

## Infrastructure finding

Lichess real-time seeks must remain open, and Board/event APIs are NDJSON streams. Vercel Functions can stream, but function-duration limits still end a connection. S001 therefore relays tokens only on the server, caps each relay below the configured 300-second function limit, and reconnects the event stream with bounded delay. It does not use private WebSockets, browser automation, scraping, or aggressive polling.

## Sources

- <https://lichess.org/api>
- <https://github.com/lichess-org/api/blob/master/doc/specs/lichess-api.yaml>
- <https://lichess.org/page/fair-play>
- <https://lichess.org/page/eboards>
- <https://lichess.org/terms-of-service>
- <https://vercel.com/docs/functions/limitations>
- <https://vercel.com/docs/functions/streaming-functions>
