# CAISSA Chess release and backlog review

Reviewed December 24, 2026 UTC against `main` at `f0111978b04dbc7e61821f2ff3ad587aecbedf55`. Vercel’s public project `tv-lavin-chess-game2` serves that revision from deployment `dpl_EFRco9fiU6BZ1g11Meed78PkosaE`.

## Release candidates

| PR | Exact head SHA | Status | Scope and evidence |
| --- | --- | --- | --- |
| [#160](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/160) | `9a33c554d2557ddbad5954c12b4a6131da14f0f1` | READY FOR REVIEW | My Tournaments clears account state and discards stale requests. Chromium and WebKit lifecycle tests passed with synthetic identities. Protected Preview History returned 200. Independent privacy sign-off precedes release. |
| [#161](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/161) | `dcc4bf584b69096fcc99c14581ce3f52385ab995` | READY FOR REVIEW once Scanner CI completes | PGN Mentor requires a stream, bounds decoded bytes and applies cache headers only to validated responses. Scanner FEN keeps only side-compatible en-passant metadata. 35 focused tests passed. Protected Preview returned a 9,670-byte allowlisted PGN with HTTP 200. |
| [#162](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/162) | `22ce1313e8b8ebabb9dc8a9da9ab09e53544de04` | READY FOR REVIEW | Reader stops offering Load more at exhaustion and reports traversal truncation. 38 Reader unit tests passed. Protected Preview Reader returned 200. The diff adds no mobile navigation entry. |
| [#164](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/164) | `f9cfb053e879fa0377e8dbd9724ab52501c724e7` | READY FOR REVIEW | The sitemap check validated 51 canonical URLs, publication state and embedded artifact parity. The served Preview matched the tracked XML after the expected production-only Lichess entry filter. |
| [#166](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/166) | `75e316a5ce886dd5f6346dbf3c387259db643a4f` | READY FOR REVIEW | The Arena test compares the canonical share URL with the browser origin. 39 browser cases passed in the earlier standalone run. This PR changes a test only. |
| [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) | `e5224292d7f18c0a7fc9200546a03e349536c6f4` | BLOCKED | The relay now enforces 5 MiB on decoded stream reads, cancels on limits and disconnect, and times out stalled bodies. 64 targeted tests passed. No active client called the SmallChess route and protected Preview returned 410 for the retired endpoint. Independent security review remains open. Provider-wide admission, retention, isolation and historical FICS logs remain tracked separately. |
| [#163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `cd2d2edc36d195ebe3fdb3b7d6f236467a01afd8` | BLOCKED | Rated and unrated group concurrency, transaction failure, retry and score preservation passed on PostgreSQL 17. The 243 Online tests include Daily/Live board selection. Independent review and rehearsal against the hosted migration baseline and scheduler configuration remain open. |
| [#167](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167) | See report PR head | ACTIVE | Documentation and counsel review packet. Legal publication and provider-side PayPal retirement remain owner decisions. |

The authoritative project built the seven code and test candidates successfully. The secondary `caissa-chess` log showed `api/scanner/beta/recognize` at 334.47 MB against its 250 MB uncompressed limit. GitHub can display UNSTABLE while the authoritative deployment succeeds. [Secondary build log](https://vercel.com/elcriollitos-projects/caissa-chess/27xzTY3V3PB1VWYXmYSvgUduwosW)

The local combined candidate `90d51b8c26595f02e42254d0e8db4afc7486754a` merged all seven code and test heads without conflicts. It passed 306 focused Node tests, 24 Chromium tests across Arena and Reader, two separate Chronicles journeys in Chromium and WebKit, and 38 Reader source tests after installing the nested dependencies. The combined candidate ran locally. Vercel evidence is per PR.

## Database and release gates

- **Daily.** On the loopback database, the historical baseline used the documented Windows fixture procedure that omits two `pg_cron` setup blocks. The actual candidate migration ran as checked in. The rollback rehearsal restored the prior `daily_score_and_advance(uuid)` body from migration `20261121042618` and removed the new trigger and helper functions in one transaction. Reapplying the migration and rerunning concurrent scoring passed. A production rollback should use a forward corrective migration with that transaction and preserve existing rows and migration history.
- **Account Control.** Both account SQL suites passed on disposable PostgreSQL 17. Hosted Clerk factors, email verification and destructive acceptance with dedicated identities are open. [Issue #81](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/81)
- **Arena.** The strict-deadline PostgreSQL assertions passed with four synthetic identities and verified that deadline-aborted games have NULL results and award no points. Four-human operational acceptance is open. [Issue #130](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/130)
- **Lichess.** Unlink, policy and old-schema compatibility SQL fixtures passed on disposable PostgreSQL 17 for #149. Reconciliation with current main, protected Clerk/Lichess certification and approval of the pending-seek limitation remain open. The unlink flag stays off. [Issue #148](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/148)
- **Dependencies.** The production-only npm audit returned one moderate finding in `onnxruntime-node → global-agent → semver@7.8.5`. No application request path supplying a version range was identified. The affected 7.x line has a patch at 7.8.6. Full `npm ci` still reported 10 findings across the installed tree. [GitHub advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)

## Draft and issue reconciliation

- **#44 retained, ACTIVE.** Current modular Insights uses Stockfish 18. The draft still contains the dedicated Stockfish 19 engine and Coach export/lifecycle evidence. Existing SF19 use elsewhere does not replace that feature. [PR #44](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/44)
- **#103 retained, BLOCKED.** Transactional consent grants, private upload quota and expiry migrations, and lifecycle tests lack a complete replacement. Privacy and storage activation remain held. [PR #103](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/103)
- **#149 retained, BLOCKED.** The guarded recovery implementation still owns the outstanding migration and provider acceptance work. [PR #149](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149)
- Zero PRs or issues closed and zero branches deleted. Issues #148, #130, #125 and #81 received updated evidence. #126 and #80 still track release and ownership obligations that the candidates do not discharge.

## Consolidated approval

Approve the exact heads above for the following order once applicable CI and independent privacy review pass. Merge #160 first, followed by #161, #162, #164 and test-only #166. These cover Chronicles, PGN Mentor and Scanner FEN, Polyglot Reader, sitemap generation and verification, and a browser test. This wave has no database migration. Recheck each final GitHub commit against the authoritative Vercel deployment and smoke-test its affected routes. Revert the individual PR or restore the previous verified authoritative deployment if a regression requires rollback. Review #165 and #163 separately after their outstanding gates clear.
