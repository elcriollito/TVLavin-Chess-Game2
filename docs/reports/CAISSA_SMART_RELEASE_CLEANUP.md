# CAISSA Chess release and backlog review

Historical snapshot. The five web candidates have since landed. See the [2027 recovery register](CAISSA_2027_UNFINISHED_PROJECTS_CLOSEOUT.md) for current status and later draft heads.

Reviewed December 24, 2026 UTC against `main` at `f0111978b04dbc7e61821f2ff3ad587aecbedf55`. Vercel’s public project `tv-lavin-chess-game2` serves that revision from deployment `dpl_EFRco9fiU6BZ1g11Meed78PkosaE`.

The [final release certificate](CAISSA_FINAL_RELEASE_CERTIFICATE.md) records the latest five candidate heads, their combined verification, and the hosted acceptance gate.

## Release candidates

| PR | Exact head SHA | Status | Scope and evidence |
| --- | --- | --- | --- |
| [#160](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/160) | `8880bd32d9a6d2618fc0956129f61fff0a2d9fc7` | READY FOR OWNER MERGE APPROVAL | My Tournaments clears account state and rejects results without a stable user ID. Hosted Chromium acceptance with Clerk Development and isolated Supabase, local Chromium and WebKit regressions, and independent exact-head security review passed. |
| [#161](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/161) | `dcc4bf584b69096fcc99c14581ce3f52385ab995` | READY FOR REVIEW | PGN Mentor requires a stream, bounds decoded bytes and applies cache headers only to validated responses. Scanner FEN keeps only side-compatible en-passant metadata. 35 focused tests passed and [Scanner CI passed](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51475244324). Protected Preview returned a 9,670-byte allowlisted PGN with HTTP 200. |
| [#162](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/162) | `22ce1313e8b8ebabb9dc8a9da9ab09e53544de04` | READY FOR REVIEW | Reader stops offering Load more at exhaustion and reports traversal truncation. 38 Reader unit tests passed. Protected Preview Reader returned 200. The diff adds no mobile navigation entry. |
| [#164](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/164) | `f9cfb053e879fa0377e8dbd9724ab52501c724e7` | READY FOR REVIEW | The sitemap check validated 51 canonical URLs, publication state and embedded artifact parity. The served Preview matched the tracked XML after the expected production-only Lichess entry filter. |
| [#166](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/166) | `75e316a5ce886dd5f6346dbf3c387259db643a4f` | READY FOR REVIEW | The Arena test compares the canonical share URL with the browser origin. 39 browser cases passed in the earlier standalone run. This PR changes a test only. |
| [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) | `2dc255c1e61c1d84dfa5b6982e3ded5b384abb4f` | HELD FOR REVIEW | The relay enforces 5 MiB on decoded stream reads, cancels on limits and disconnect, and times out stalled bodies. 64 targeted tests passed. The protected Preview returned 410 for SmallChess. The final head waits for the selected workspace sample and passed nine focused browser repetitions and [full Scanner CI](https://github.com/elcriollito/TVLavin-Chess-Game2/actions/runs/51476512216). Independent security review remains open. |
| [#163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `cd2d2edc36d195ebe3fdb3b7d6f236467a01afd8` | BLOCKED | Rated and unrated group concurrency, transaction failure, retry and score preservation passed on PostgreSQL 17. The 243 Online tests include Daily/Live board selection. Independent review and rehearsal against the hosted migration baseline and scheduler configuration remain open. |
| [#167](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/167) | See report PR head | READY FOR REVIEW | Engineering documentation and counsel review packet. Legal publication and provider-side PayPal retirement remain owner decisions. |

The authoritative project built all seven code and test candidate heads, including the final test-only update to #165. The secondary `caissa-chess` log showed `api/scanner/beta/recognize` at 334.47 MB against its 250 MB uncompressed limit. GitHub can display UNSTABLE while the authoritative deployment succeeds. [Secondary build log](https://vercel.com/elcriollitos-projects/caissa-chess/27xzTY3V3PB1VWYXmYSvgUduwosW)

The local combined candidate `90d51b8c26595f02e42254d0e8db4afc7486754a` combined the seven code and test branches before the final Scanner test-only commit. It passed 306 focused Node tests, 24 Chromium tests across Arena and Reader, six targeted Reader tests in Firefox and WebKit, two separate Chronicles journeys in Chromium and WebKit, and 38 Reader source tests. The blog generator reproduced the sitemap artifacts. The combined candidate ran locally. Vercel evidence is per PR.

## Database and release gates

- **Daily.** On the loopback database, the historical baseline used the documented Windows fixture procedure that omits two `pg_cron` setup blocks. The candidate migration ran as checked in. An additional rated and unrated rehearsal replaced the second player RPC in the fixture with a concurrent `daily_process` deadline tick. Both passed. The rollback rehearsal restored the prior `daily_score_and_advance(uuid)` body from migration `20261121042618` and removed the new trigger and helper functions in one transaction. Reapplying the migration and rerunning concurrent scoring passed. A production rollback should use a forward corrective migration with that transaction and preserve existing rows and migration history.
- **Account Control.** Both account SQL suites passed on disposable PostgreSQL 17. Hosted Clerk factors, email verification and destructive acceptance with dedicated identities are open. [Issue #81](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/81)
- **Arena.** The strict-deadline PostgreSQL assertions passed with four synthetic identities and verified that deadline-aborted games have NULL results and award no points. Four-human operational acceptance is open. [Issue #130](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/130)
- **Lichess.** Unlink, policy, old-schema compatibility and concurrent link/unlink SQL fixtures passed on disposable PostgreSQL 17. #149 now incorporates current main at `0c99f1002aef229cbdccb94469c9516242a9f6fb`. The two artifact conflicts were resolved by regenerating the presentation document and updating manifest digests for the candidate files. The reconciled head passed 49 Node tests and five targeted Chromium tests. Its protected Preview reports `unlinkEnabled: false`. Protected Clerk/Lichess certification and approval of the pending-seek limitation remain open. [Issue #148](https://github.com/elcriollito/TVLavin-Chess-Game2/issues/148)
- **Dependencies.** The production-only npm audit returned one moderate finding in `onnxruntime-node → global-agent → semver@7.8.5`. No application request path supplying a version range was identified. The affected 7.x line has a patch at 7.8.6. Full `npm ci` still reported 10 findings across the installed tree. [GitHub advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)

## Draft and issue reconciliation

- **#44 retained, ACTIVE.** Current modular Insights uses Stockfish 18. The draft still contains the dedicated Stockfish 19 engine and Coach export/lifecycle evidence. Existing SF19 use elsewhere does not replace that feature. [PR #44](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/44)
- **#103 retained, BLOCKED.** Transactional consent grants, private upload quota and expiry migrations, and lifecycle tests lack a complete replacement. Privacy and storage activation remain held. [PR #103](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/103)
- **#149 retained, BLOCKED.** The guarded recovery implementation still owns the outstanding migration and provider acceptance work. [PR #149](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149)
- Zero PRs or issues closed and zero branches deleted. Issues #148, #130, #125 and #81 received updated evidence. #126 and #80 still track release and ownership obligations that the candidates do not discharge.

## Consolidated approval

The [final certificate](CAISSA_FINAL_RELEASE_CERTIFICATE.md) records the certified heads and smoke tests. After new owner authorization, merge #160 first, followed by #161, #162, #164 and test-only #166. This wave carries no application database migration. Review #165 and #163 separately after their outstanding gates clear.
