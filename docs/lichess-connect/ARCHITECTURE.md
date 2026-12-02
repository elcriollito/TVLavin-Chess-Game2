# Lichess Connect S001 architecture

The owner’s December 1 revision replaces the shared workspace in candidate `ce548b5ab68f5fb78bf91d17f4c236cfb9f95e7e` with three independent product routes.

| Route | Workspace and authority |
| --- | --- |
| `/online` | CAISSA Online board and native controller, using `/api/online` and CAISSA PostgreSQL. |
| `/lichess` | Lichess board and controller, using `/api/lichess/board`, the official Board API and separate QA connection and history storage. |
| `/fics` | FICS board, client and gateway. |

The native Online document, stylesheet and controller match the S001 main baseline. Lichess imports the shared board adapter, chess rules library and pure clock functions. It keeps its own board instance, selected game, clock projection, move queue, connection lifecycle and game lists. The native competitive database, ratings, events, tournaments, standings, podiums and history have separate code paths. Lichess history uses `(clerk_user_id, provider, external_game_id)` and accepts completed exports. Browser state for Lichess is limited to route selection, account-scoped streams and a Fair Play marker. Completed PGN goes to Analyze V2 through the existing short-lived opaque handoff.

## Connection, streams and Fair Play

- Clerk authenticates the CAISSA owner before each account or Board request. OAuth uses a ten-minute, one-use, owner-bound state and PKCE S256. The callback GET sends the response to a fragment on `/lichess`. The new page strips the fragment and posts the response with a current Clerk session. State is stored as a hash, and the verifier and token use identity-bound AES-256-GCM. RLS and explicit revokes restrict the credential tables to server use.
- The server uses the `board:play` scope, a fixed upstream origin, validated IDs and an identifying User-Agent. Disconnect revokes the upstream grant and marks the isolated QA connection revoked. The branch flag and the stable protected origin are reused with the existing Clerk, Supabase and encryption configuration.
- Web Locks elect an upstream event stream per account, a game stream per account and game, and one live seek per account in a browser profile. Account-scoped BroadcastChannel messages carry game and challenge projections. The bounded Vercel lifecycle closes the relay and the client reconnects with backoff. Separate devices and browser profiles coordinate through Lichess.
- Active IDs include live and correspondence games. The shared Fair Play marker blocks engine startup and searches, stops running workers across tabs, and blocks direct explorer, tablebase and Scanner handoffs. The gate clears when upstream confirms a game ended or an authoritative active-games read reconciles the set. Disconnect can leave the marker active until upstream status can be confirmed after reconnection. The existing marker expiry is 30 days. CAISSA enforces these controls within the same origin and browser profile.
- Live matchmaking offers Rapid and Classical. Direct challenges add Blitz. Correspondence seeks are acknowledged and managed by Lichess until they match. S001 plays Standard games. The ongoing list links unsupported variants to Lichess. The history and ongoing queries are bounded to 50 entries each.

## Preview and recovery

`CAISSA_LICHESS_CONNECT_ENABLED` controls the standalone route, desktop and mobile entries, and the account and Board APIs. The flag uses Preview configuration. The stable alias is the OAuth origin and gives both routes the same Clerk session. Keep `CAISSA_LICHESS_BASE_URL` on that origin and retain the existing Preview encryption key and QA data.

For a kill switch, set the branch Preview flag to 0 and redeploy the branch. To recover the preceding architecture in Git, revert the standalone commit on the S001 branch. The previous candidate is the ancestor `ce548b5ab68f5fb78bf91d17f4c236cfb9f95e7e` and is also available as [its protected immutable deployment](https://tv-lavin-chess-game2-klt411pf8-elcriollitos-projects.vercel.app/online). Use the stable origin when exercising OAuth. Keep Issue #144 and draft PR #145 open while the owner runs the [Human QA checklist](HUMAN_QA.md).
