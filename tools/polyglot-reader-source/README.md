# CAISSA Polyglot Reader & Validator — Stage 2 local prototype

Browser-only prototype that joins the independent Stage 1 Polyglot core to a dedicated Web Worker, the CAISSA persistent board adapter and Quiet Drag. No file is uploaded.

Version 0.2.2 closes the Stage 2 presentation: the public interface is fully English, Turn and Variation indicators live in the original file bar, and the 800 ms/128-ply controls are hidden behind a compact settings menu. The navigation hotfix remains unchanged: root/previous/play-pause/next/end, deterministic variant choice, route replay, cycle protection and configurable depth.

## Run

```powershell
npm ci
npm run dev
```

Open the printed localhost URL, select a `.bin`, wait for structural validation, then load a FEN or choose a listed move.

## Verify

The corpus must be beside this directory as `../corpus`.

```powershell
npm run build
npm test
npx playwright install chromium firefox
npm run test:browser:matrix
```

The browser matrix includes all 13 corpus files, malformed/unsorted behavior, castling versus ordinary coordinates, file replacement, cancellation, Quiet Drag, JSON export, mobile viewport and Axe. The intentional Firefox skip is the single Chromium-only screenshot/Axe capture; Firefox exercises all functional journeys.

The navigation corpus in `tests/fixtures` additionally covers equal-weight deterministic ties, explicit alternatives, five-ply playback, knight repetition cycles and depth limits. Clicking a move row selects that alternative; **Siguiente**, **Play** or **Final** executes it. With no explicit selection, the legal highest-weight entry is used, with ties resolved by raw move and then UCI.

For the 256 MiB benchmark:

```powershell
npm run generate:large
npm run benchmark:browser
```

The generated 256 MiB BIN is excluded from the ZIP. The 16 MiB corpus fixture is included.

## Ownership

- `src/core`: independent Stage 1 reader/validator, not Creator code.
- `src/polyglot-worker.js`: owns the active File/Blob, book cache, validation and query operations.
- `src/worker-client.js`: request generation, stale response isolation, cancellation and disposal.
- `src/board`: copied CAISSA persistent renderer/adapter/Quiet Drag components from baseline `c554da5...`; the board remains presentation-only.
- `src/app.js`: sole owner of chess position, history and navigation through chess.js.

An unsorted book is diagnosed before normal querying and then receives `UNSORTED_BOOK`. Stage 2 does not repair or persist an index. Creator integration remains download → select file.

## Privacy and memory

Processing uses browser `File.slice()` and a Worker. Full scans use 8 MiB slices by default. Queries use a bounded 64-page × 64 KiB LRU. Full SHA-256 is optional and incremental. No network API, analytics or storage service receives book contents.

Browser process memory is not certified: Firefox exposes no standard heap metric and Chromium's `performance.memory` was quantized in the automated environment. Parser and cache bounds are testable; total browser RSS requires an external profiling protocol in Stage 3.

## Known limitations

- Standard chess only.
- No OPFS index, repair, sorting or persistent recent files.
- Responsive coverage used emulated 390×844 viewports, not physical mobile devices.
- Axe ran in Chromium; no physical screen reader or full manual keyboard audit was performed.
- TinyFish cannot reach localhost, so local journeys were executed with Playwright only.
- The first query waits for a complete structural scan; cancellation granularity follows Blob chunks.
- No automatic Creator handoff and no production route integration.
