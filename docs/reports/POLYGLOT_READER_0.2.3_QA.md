# CAISSA Polyglot Reader & Validator 0.2.3 — Implementation and QA Report

Date: 2026-12-23

Branch: `feat/polyglot-reader-0.2.3`

Scope: Book Lines Explorer, reciprocal discovery and technical SEO

Decision: **PASS WITH LIMITATIONS**

## 1. Owner-reported problem

The 0.2.2 Reader could query every position and expose alternatives at the current position, but it did not enumerate complete routes or provide a control for switching between reconstructed routes. The Reader was not discarding valid BIN records; the missing capability was a line-enumeration and line-navigation layer.

Two controlled Creator reproductions demonstrate this:

| Corpus | Source PGN | Creator BIN | 0.2.2 root view | 0.2.3 expected Book Lines |
| --- | ---: | ---: | --- | --- |
| Distinct openings | 2 games | 12 records | `d4`, `e4` alternatives | `d4 d5 c4 e6 Nc3 Nf6`; `e4 e5 Nf3 Nc6 Bb5 a6` |
| Shared opening | 2 games | 9 records | one root move, `e4` | `e4 e5 Nf3 Nc6 Bb5 a6`; `e4 e5 Nf3 Nf6 Nxe5 d6` |

The two reconstructed lines happen to correspond to the two controlled source games in this corpus. Polyglot does not preserve game boundaries, headers, results or source ordering, so this equality must not be generalized.

## 2. Implementation

The independent Worker now owns asynchronous Book Line enumeration. Starting from the selected root FEN, it:

1. Queries the existing bounded `BlobBook` index on demand.
2. Retains only moves legal in the current contextual position.
3. Orders alternatives by weight descending, then raw record/UCI/index for deterministic ties, matching the existing Reader default.
4. Explores paths with configurable depth and node bounds.
5. Detects repeated Polyglot position keys on the current path as cycles.
6. Counts transposition encounters without treating them as recovered game history.
7. Yields periodically so cancellation and UI updates remain responsive.
8. Returns offset/limit pages; the UI requests 10 lines initially and loads later pages only on demand.

Selecting a line prepares its complete route at the root. Previous Line and Next Line change the selected route. First, Previous, Play/Pause, Next and Last continue to navigate inside the selected route without changing their 0.2.2 semantics.

## 3. Format boundary

The interface explicitly calls these results **Book Lines** and describes them as reconstructed variants. It does not label them Game 1/Game 2 and does not infer players, Event, Result or original game count.

A book containing moves for only one color stops when the missing side has no book entry. The Reader never invents a reply. A future **Original Games** mode should accept an independent PGN and provide game metadata and Next/Previous Game separately; it is not part of 0.2.3.

## 4. Discoverability and SEO

- Creator: one highlighted, keyboard-accessible Reader card at the top of the right column; the prior low-priority Reader link was removed to avoid duplication.
- Main navigation: one `Polyglot Reader` entry immediately after `Polyglot Tool`, with EN/ES/PT labels.
- Reciprocal links: Creator → Reader and Reader → Creator remain real HTML anchors. Downloads and Help keep their existing Reader links.
- Reader metadata: one descriptive H1, unique title/description, `index, follow`, production canonical, Open Graph, Twitter and `SoftwareApplication` JSON-LD.
- Server HTML: explanatory copy, privacy, format limits and reciprocal links are present before JavaScript runs.
- Repository `robots.txt`: allows the public route and resources.
- Repository sitemap: contains the exact canonical Reader URL once.

Production was checked read-only before deployment: the current route returns HTTP 200, has `index, follow`, one H1, the correct canonical and no `X-Robots-Tag: noindex`. The currently deployed sitemap does **not** yet contain the Reader URL, and Production does not yet contain Book Lines, the Creator card or `SoftwareApplication` markup. Those are candidate changes in this branch and must be verified again only after owner-approved Production deployment. Preview/staging remains intentionally excluded from indexing.

## 5. QA results

| Suite | Result | Evidence |
| --- | --- | --- |
| Independent core and all 13 Stage 1 fixtures | PASS | 37/37 Node tests |
| Stage 2 browser regression, Chrome + Firefox | PASS | 51 passed; 3 intentional Firefox-only visual skips |
| Public Reader integration, Chrome + Firefox | PASS | 22/22 Playwright tests |
| Creator localization/discovery responsive subset | PASS | 6/6 Playwright tests |
| Navigation, route inventory, Creator, Downloads and Reader unit integration | PASS | 71/71 Node tests |
| Axe critical/serious scan | PASS | 0 findings after accessible-name correction |
| Initial 10 + Load More | PASS | 11-line synthetic BIN: 10 initial, 1 on demand |
| Cycles and depth | PASS | deterministic cycle terminal and 128-ply/default configurable bound |
| Special moves and FEN | PASS | castling/ordinary coordinates, en passant and promotion |
| Replacement/cancellation/stale work | PASS | book replacement, validation cancellation and stale query guards |
| Mobile | PASS WITH LIMITATION | 390×844 emulation, ≥44 px controls, no horizontal overflow; no physical-device lab |

The first 8-worker full run produced one Firefox interaction timeout while the 256 MiB benchmark ran concurrently. The exact test then passed 5/5, and the full matrix passed with four workers. This is recorded as test-environment saturation, not hidden as a functional pass.

## 6. Performance and memory

| Browser | BIN | Structural open/scan | Cold query | Warm p50 | Warm p95 | Maximum Blob slice | Query bytes read |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chromium | 16 MiB | 215 ms | 12 ms | 6.73 ms | 9.01 ms | 64 KiB | 512 KiB |
| Firefox | 16 MiB | 373 ms | 25 ms | 19.17 ms | 27.83 ms | 64 KiB | 512 KiB |
| Chromium | 256 MiB | 1,973 ms | 12 ms | 9.12 ms | 14.48 ms | 64 KiB | 768 KiB |
| Firefox | 256 MiB | 2,002 ms | 20 ms | 14.74 ms | 18.10 ms | 64 KiB | 768 KiB |

The generated 256 MiB fixture is intentionally excluded from source and release ZIPs. Chromium heap reporting was quantized at roughly 10 MB and Firefox exposes no comparable standard metric; therefore total browser RSS is not certified. Bounded Blob slices, cache pages and parser buffers are directly verified.

## 7. Reproducibility

```powershell
cd tools/polyglot-reader-source
npm ci
npm run build
npm test
npm run generate:large
npx playwright test --project=chromium --project=firefox --workers=4

cd ../..
node --test tests/polyglot-tool.test.js tests/polyglot-reader.test.js tests/downloads-page.test.js tests/navigation-integrity.test.js tests/global-navigation-order-policy.test.js tests/public-route-inventory.test.js
npx playwright test tests/browser/polyglot-reader.spec.js --project=chromium --project=firefox
```

Creator corpus SHA-256:

- `two-distinct-openings.bin`: `b67f46d82cdfeef2f9a5bf3f28d77d20307df6b8a4f9e6b72880003fe81b31e7`
- `two-shared-opening.bin`: `fa00398fbe2732e6a49e1f2e4ecbf2c8b36b81b8f7e52ac82952d594d5d119e1`

## 8. Limitations and release gate

- Book Lines are bounded reconstructions, not original games.
- Enumeration is available only for structurally sorted books; 0.2.3 does not repair or index unsorted books.
- A combinatorial book can have more valid paths than the configured node/depth budget; the UI exposes pages rather than claiming exhaustive recovery.
- No physical mobile/browser lab or manual screen-reader certification was performed.
- Search engine accessibility can be verified, but indexing and ranking cannot be guaranteed.
- Production sitemap and candidate links remain pending because merge and Production deployment are explicitly owner-gated.

Recommendation: approve Preview review and merge only after the owner confirms the Book Lines model and screenshots. After an approved Production deployment, repeat HTTP headers, canonical, robots, sitemap, internal-link and mobile checks against the public URL.
