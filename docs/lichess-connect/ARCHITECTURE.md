# Lichess Connect S001 architecture

```text
CAISSA Online UI
  ├─ Native provider → /api/online → CAISSA PostgreSQL authority
  └─ Lichess provider → /api/lichess/* → official Lichess OAuth/Board APIs
                                      └→ encrypted server-only connection records
```

The native provider and its contracts are unchanged. External identities use the tuple `(provider, external_game_id)` and cannot collide with native UUIDs. External games never enter native rating, tournament, standings, podium, or Hall of Fame code paths.

## Security boundaries

- Clerk authenticates the CAISSA owner before OAuth starts or any Board action is relayed. The callback GET redirects to Online with the short-lived response in a URL fragment because the Clerk session JWT may expire during Lichess consent. Online removes the fragment and posts the response with a current Clerk bearer token. The database atomically consumes only an unexpired transaction owned by that verified Clerk subject.
- OAuth state is 256-bit random, stored only as a SHA-256 hash, expires in ten minutes, and is consumed atomically before code exchange.
- PKCE verifier and Lichess access token use AES-256-GCM with distinct identity-bound AAD. The encryption key is server-only.
- Lichess consent requests only `board:play`. Lichess accepts that scope on the account event stream and on direct-challenge creation.
- One Lichess account has a database uniqueness constraint and cannot be linked to two CAISSA identities.
- Tokens never enter browser responses, URLs, logs, analytics, or public Supabase roles.
- Lichess calls use a fixed origin, validated identifiers, minimal scopes, an identifying User-Agent, sequential requests, and explicit 429 handling.
- Disconnect revokes upstream first, then marks the local connection revoked.

## Fair Play boundary

An active-game marker is shared across same-origin tabs and refreshed from Lichess's authoritative ongoing-game and game-stream state. The common engine adapter rejects construction while that marker is active. Direct mentor explorer, opening database, endgame tablebase, scanner, Play V2, and legacy analysis entry points load the gate before their analysis services; non-engine explorer and tablebase requests also assert the gate. A completed/absent ongoing game clears the marker and restores post-game analysis.

This is a CAISSA product control, not an anti-tamper guarantee: CAISSA cannot prevent a player from using another device, site, browser profile, or modified local client. Real-account Human QA remains mandatory before release.

## Required preview environment

Use Preview Secrets for credentials and branch-scoped Preview Config for flags. Do not assign these values to Production for S001.

| Variable | Type | Purpose |
| --- | --- | --- |
| `CAISSA_LICHESS_CONNECT_ENABLED=1` | Preview Config | Kill switch; absent/off in Production. |
| `CAISSA_LICHESS_CLIENT_ID` | Preview Config | Unique public OAuth client ID. |
| `CAISSA_LICHESS_BASE_URL` | Branch Preview Config | Stable protected branch origin used for sign-in and OAuth redirects. |
| `CAISSA_LICHESS_USER_AGENT` | Preview Config | Contactable application identity for Lichess. |
| `CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY` | Preview Secret | Exactly 32 random bytes encoded as canonical base64. |
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | Preview Secret | Isolated QA database only. |
| Clerk keys/authority variables | Preview Secret/Config | Isolated QA Clerk instance only. |

Generate the encryption value locally without printing it into logs, then add it via stdin as a Vercel Secret. Never prefix it with `NEXT_PUBLIC_`.

## Rollback

1. Set `CAISSA_LICHESS_CONNECT_ENABLED=0` (or remove it) in Preview and redeploy.
2. Existing CAISSA Online behavior continues; the provider is not a startup dependency.
3. Revoke test Lichess grants from Lichess Settings → OAuth Apps or use Disconnect Account while the provider is enabled. The Preview kill switch preserves QA records.
4. For immediate comparison, open the previous flag-off deployment by its immutable URL. Redeploy the S001 branch after changing its Preview variable to update the stable alias.
5. Preserve QA records unless isolated data removal is separately authorized.
