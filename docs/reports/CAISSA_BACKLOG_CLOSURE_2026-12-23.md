# CAISSA backlog closure report — 2026-12-23

Historical snapshot. The [2027 register](CAISSA_2027_UNFINISHED_PROJECTS_CLOSEOUT.md) tracks the newer Production baseline and replacement drafts.

## A. Executive summary

- Initial and final analyzed `main`: `f0111978b04dbc7e61821f2ff3ad587aecbedf55`.
- Twelve of twelve workstreams were investigated. Six are complete at the
  repository/test boundary; six retain explicit external or technical gates.
- Twelve safely actionable defects were repaired: My Tournaments identity
  invalidation; two Daily/round-selection defects; Polyglot pagination;
  sitemap drift; PGN Mentor decoded streaming; Scanner en-passant output; four
  security findings; and the Arena acceptance-suite origin defect.
- Already-resolved behavior verified: PayPal is absent from active product
  surfaces and Account Control authorization/isolation controls pass locally.
- New risk result: no novel security category beyond the eleven-item register;
  the baseline scan confirmed four concrete instances (three medium, one low).
- Release recommendation: review and independently land PRs #160, #161, #162
  and #164 after CI. Review #165 as security hardening. Hold #163 for disposable
  PostgreSQL/Preview concurrency rehearsal. Do not claim whole-backlog closure,
  enable unlink/Scanner persistence, publish legal pages, or run a public Arena
  until their gates below are satisfied.

No merge, Production deployment, Production migration, real-user mutation,
credential rotation, log purge, payment-provider change, or legal publication
was performed.

## B. Twelve-task status matrix

| # | Priority | Finding | Status | Fix/PR | Tests | Production gate |
|---|---|---|---|---|---|---|
| 1 | P0 | My Tournaments retained account A state across auth transitions | **FIXED — TESTED** | [#160](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/160) | 22 Node + 2 browser | Normal review/deploy |
| 2 | P0 | 11 residual security rows; four concrete code findings confirmed | **BLOCKED — TECHNICAL** | [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) closes code portions | 62/62 | Durable quotas/leases, retention jobs, parser/decode isolation, historical-log operations |
| 3 | P1 | Daily preference ordering and duplicate round creation | **FIXED — TESTED** | [#163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | 243/243 | Disposable PostgreSQL concurrency and migration rollback rehearsal |
| 4 | P1 | Polyglot `hasMore` stayed true at exact exhaustion | **FIXED — TESTED** | [#162](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/162) | 38 unit + 3 integration + 33 browser | Normal review/deploy |
| 5 | P1 | Account controls are locally fail-closed; hosted identity lifecycle not exercised | **BLOCKED — EXTERNAL APPROVAL** | No new code | 47 Node + 18 browser | Disposable Clerk/Supabase identities, real email and destructive-account authorization |
| 6 | P2 | Simulated Arena lifecycle works; no real isolated four-human run | **BLOCKED — TECHNICAL** | Test portability [#166](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/166) | 34 Node + 39 browser | Authorized isolated DB, four identities and optional separate public-human acceptance |
| 7 | P2 | Sitemap had multiple manually synchronized artifacts | **FIXED — TESTED** | [#164](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/164) | 25/25 | Normal review/deploy |
| 8 | P2 | PGN Mentor rejected valid compressed/chunked responses; Scanner emitted incompatible EP | **FIXED — TESTED** | [#161](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/161) | 29/29 | Normal review/deploy |
| 9 | P2 | PayPal code is retired; six legal decisions remain | **BLOCKED — EXTERNAL APPROVAL** | Counsel packet in this PR | 5 Node + 12 browser | PayPal dashboard retirement evidence and qualified legal approval/publication plan |
| 10 | P2 | PR #149 is guarded and tested but stale/dirty | **IN PROGRESS** | Existing [#149](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/149) | 49 Node; 59 browser passed, 4 skipped | Rebase, migration rehearsal, protected Preview config and isolated identities; keep flag off |
| 11 | P3 | Draft PRs #44 and #103 are incompatible with current main | **IN PROGRESS** | Recommendations below | Insights 76/76; current Scanner 35/35 | Fresh extraction, Preview evidence and privacy/legal approval |
| 12 | P3 | Housekeeping candidates need owner sequencing, not deletion | **ALREADY RESOLVED — VERIFIED** | Inventory below | Git/build/test inspection | Destructive cleanup separately authorized |

## C. Delivered change evidence

| PR | Branch / head | Exact verification | Result / limitation |
| --- | --- | --- | --- |
| [#160](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/160) | `fix/my-tournaments-identity-privacy` / `9a33c554d2557ddbad5954c12b4a6131da14f0f1` | `node --test tests/browser/chronicles-local.test.mjs` plus targeted Playwright lifecycle | 22 Node + 2 browser passed; mocked identities, no Production |
| [#161](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/161) | `fix/pgnmentor-scanner-fen-compat` / `d0638b7e2fa13cff5a806cfacbcc1f13b64a143e` | targeted PGN Mentor and Scanner tests | 29 passed |
| [#162](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/162) | `fix/polyglot-reader-pagination-boundary` / `22ce1313e8b8ebabb9dc8a9da9ab09e53544de04` | reader unit, integration and Chromium/Firefox/WebKit suites | 74 passed |
| [#163](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/163) | `fix/daily-round-selection-concurrency` / `ae412add993d982c206ae179d7507da6857c1193` | `node --test tests/online/*.test.js` | 243 passed; no local PostgreSQL server, SQL gate open |
| [#164](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/164) | `fix/sitemap-artifact-integrity` / `f9cfb053e879fa0377e8dbd9724ab52501c724e7` | `npm run check:sitemap-artifacts`; selected blog/presentation tests | 51 URLs verified; 25 tests passed |
| [#165](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/165) | `remediation/caissa-security-residuals` / `c4de493bda3a93f6528ab0f5ba4016562a0ca44a` | five targeted security suites | 62 passed; scan `3072a0c1-d71f-405c-997d-673d33d76378` sealed with 3 medium + 1 low baseline findings |
| [#166](https://github.com/elcriollito/TVLavin-Chess-Game2/pull/166) | `test/arena-share-origin-portability` / `75e316a5ce886dd5f6346dbf3c387259db643a4f` | `npx playwright test tests/browser/online-arena.spec.js --reporter=line` | Reproduced 3/3 port failures; after fix 39/39 passed |

Additional evidence: baseline Online suite 242/242; Account Control selection
47/47 Node and 18/18 browser; Arena selection 34/34 Node; PayPal 5/5 Node
and 12/12 browser; Insights 76/76; current Scanner governance 35/35.
`npm ci` reports 10 dependency advisories (2 moderate, 8 high); automated
breaking remediation was not applied.

## Draft reconciliation

1. **PR #44 — REQUIRES REMEDIATION.** Current main has a substantially newer
   owner-scoped Insights pipeline, attributed engine requests, cancellation,
   immutable retry/save, API authorization, legal replay and report generation.
   It still intentionally uses `stockfish-18-lite`; #44 proves a Stockfish 19
   direction but rewrites the old monolithic `app.js`, conflicts in three core
   files, and bypasses the current modular contract. Port only the dedicated
   verified SF19 factory and identity tests onto current main, then repeat real
   browser WASM, import/reset/reopen/export and credit acceptance. Do not merge
   the draft as-is.
2. **PR #103 — REQUIRES REMEDIATION.** Current main already has private raw
   evidence, separate human certification, explicit consent gates, immutable
   history, owner/reviewer authorization and no automatic training path. #103
   adds useful transactional upload grants, quotas and lifecycle mechanics, but
   mixes them with stale Scanner UX/arrow changes, two unrehearsed migrations
   and legal-policy drafts. Extract governance/storage changes onto current
   main; rehearse migrations and retention cleanup in disposable Preview; keep
   image persistence/training disabled until legal and privacy approval.

## D. Production release checklist

Independently deployable after normal review/CI: #160, #161, #162 and #164.
Review #165 separately because it retires a legacy route and changes resource
admission. #166 is test-only.

Held gates:

- #163: apply forward migration only in disposable Preview, execute concurrent
  reconciliation/rollback evidence, then request exact-SHA Production approval.
- Account Control: use two disposable Clerk identities plus a deletion-only
  identity; verify email normalization/collision, nickname, relogin, cross-user
  export/progress, concurrent reset/delete, revocation and completeness.
- Arena: create an isolated four-player tournament; verify Directory, join,
  start, two pairings/clocks, moves, reconnect, results/standings, deadline NULL
  result/no new points, preserved completed results, finalize/archive, day/DST.
- Legal/PayPal: provider-side Hosted Button retirement evidence, counsel
  decisions, exact policy versions and authorized publication.
- Lichess: rebase #149, resolve release-manifest/presentation conflicts, rehearse
  both migrations and concurrency SQL, configure protected Preview, use isolated
  linked identities, and retain disabled-by-default unlink.
- Scanner consent: no new retention, upload, training use or feature activation
  until migration, quota, cleanup, privacy and legal gates pass.

## E. Owner decisions

1. Approve the order in which the independent draft PRs enter review; authorize
   no merge or deployment by implication.
2. Provide or authorize disposable Clerk/Supabase/Preview identities and a
   four-participant Arena environment.
3. Select durable quota/lease infrastructure and retention policies for the
   remaining security rows; authorize historical FICS log investigation/purge
   and credential rotation if evidence requires it.
4. Obtain qualified legal decisions for the six AUTH-004I clauses and decide
   whether/when withheld pages may be published.
5. Retire and independently verify the PayPal Hosted Button in the provider
   dashboard without deleting historical financial records.
6. Decide whether to fund fresh extractions of PR #44 (SF19 Insights) and #103
   (Scanner consent/storage), rather than merging either stale draft.

## F. Housekeeping candidates — no deletion performed

| Candidate | Dependency / risk | Recommendation |
| --- | --- | --- |
| Stale draft branches for #44, #103 and #149 | Contain unique evidence/migrations; all are DIRTY against main | Preserve until fresh replacement PRs cite copied commits and artifacts, then owner may archive |
| `api/pgn/smallchess.js` tombstone after #165 | Old clients may still call the route | Retain 410 through a measured deprecation window; delete only with route telemetry and owner approval |
| Sitemap copies in `public/sitemap.xml` and embedded presentation | Both are runtime artifacts, not accidental duplicates | Keep; #164 makes generation/parity authoritative |
| Polyglot Reader source and built public bundle | Source/build separation is intentional; Windows line endings can produce byte drift | Build in canonical Linux CI and compare artifacts before any cleanup |
| Older security-remediation branch | Contains partial controls and advisory notes that overlap #165 | Preserve until #165 review; cherry-pick only separately validated non-overlapping work |
| AUTH-004I historical legal branch | Withheld drafts are intentionally absent from main | Do not delete or publish; preserve as counsel work product |
| Dependency advisories | `npm audit` reports 2 moderate and 8 high; forced fix may be breaking | Open a dedicated dependency triage with reachability and regression evidence |

The repository is materially safer and seven focused draft PRs are ready for
owner review, but the overall backlog remains open by design until the listed
security, migration, identity, legal and human-acceptance gates are cleared.
