# CAISSA Polyglot Reader & Validator 0.2.3

Browser-only prototype that joins the independent Stage 1 Polyglot core to a dedicated Web Worker, the CAISSA persistent board adapter and Quiet Drag. No file is uploaded.

Version 0.2.3 adds the **Book Lines** explorer. It reconstructs bounded, legal variants from the selected root FEN and the moves available in the BIN. These variants are not recovered PGN games: a Polyglot book does not preserve game boundaries, player names, results, events or source order.

The 0.2.2 navigation remains intact: First/Previous/Play-Pause/Next/Last, deterministic variant choice, route replay, cycle protection and configurable depth. Previous Line and Next Line choose among reconstructed variants; the existing transport controls then navigate inside that selected line.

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

The browser matrix includes all 13 Stage 1 corpus files, malformed/unsorted behavior, castling versus ordinary coordinates, file replacement, cancellation, Quiet Drag, JSON export, mobile viewport and Axe. It also covers Book Lines from two distinct openings and two games sharing an opening, line selection, Previous/Next Line, autoplay and backwards navigation.

The navigation corpus in `tests/fixtures` additionally covers equal-weight deterministic ties, explicit alternatives, five-ply playback, knight repetition cycles and depth limits. Clicking a move row selects that alternative; **Next**, **Play** or **Last** executes it. With no explicit selection, the legal highest-weight entry is used, with ties resolved by raw move and then UCI.

### Independent two-game reproduction corpus

`tests/fixtures/book-lines` contains two source PGNs and the BINs generated locally by CAISSA Polyglot Creator with `maxPly=12`, `minCount=1`, `side=both`:

- `two-distinct-openings.bin` — 12 records, SHA-256 `b67f46d82cdfeef2f9a5bf3f28d77d20307df6b8a4f9e6b72880003fe81b31e7`; expected Book Lines: `d4 d5 c4 e6 Nc3 Nf6` and `e4 e5 Nf3 Nc6 Bb5 a6`.
- `two-shared-opening.bin` — 9 records, SHA-256 `fa00398fbe2732e6a49e1f2e4ecbf2c8b36b81b8f7e52ac82952d594d5d119e1`; expected Book Lines: `e4 e5 Nf3 Nc6 Bb5 a6` and `e4 e5 Nf3 Nf6 Nxe5 d6`.

The baseline 0.2.2 Reader exposed the root moves but had no line list or Previous/Next Line controls. This demonstrates a missing exploration layer, not lost BIN records. The equality between two reconstructed lines and two source games is specific to this controlled corpus and must not be generalized.

For the 256 MiB benchmark:

```powershell
npm run generate:large
npm run benchmark:browser
```

The generated 256 MiB BIN is excluded from the ZIP. The 16 MiB corpus fixture is included.

## Ownership

- `src/core`: independent Stage 1 reader/validator, not Creator code.
- `src/core/book-lines.js`: bounded asynchronous DFS, contextual legality checks, deterministic weight/raw-move/UCI ordering, depth/node limits, per-path cycle detection, transposition accounting and offset/limit pagination.
- `src/polyglot-worker.js`: owns the active File/Blob, book cache, validation and query operations.
- `src/worker-client.js`: request generation, stale response isolation, cancellation and disposal.
- `src/board`: copied CAISSA persistent renderer/adapter/Quiet Drag components from baseline `c554da5...`; the board remains presentation-only.
- `src/app.js`: sole owner of chess position, history and navigation through chess.js.

An unsorted book is diagnosed before normal querying and then receives `UNSORTED_BOOK`. Stage 2 does not repair or persist an index. Creator integration remains download → select file.

## Privacy and memory

Processing uses browser `File.slice()` and a Worker. Full scans use 8 MiB slices by default. Queries use a bounded 64-page × 64 KiB LRU. Full SHA-256 is optional and incremental. No network API, analytics or storage service receives book contents.

Book Line enumeration asks the independent core for positions as needed and yields periodically. It does not load the complete BIN into RAM. The initial page is at most 10 lines; additional pages are requested explicitly.

Browser process memory is not certified: Firefox exposes no standard heap metric and Chromium's `performance.memory` was quantized in the automated environment. Parser and cache bounds are testable; total browser RSS requires an external profiling protocol in Stage 3.

## Known limitations

- Standard chess only.
- No OPFS index, repair, sorting or persistent recent files.
- Books containing entries for only one color cannot supply the missing replies. Enumeration stops at the first position without a legal book move; it never invents the opponent's response.
- Transpositions are reported while enumeration remains path-based; identical resulting positions do not prove identical original game histories.
- Original Games import is not implemented. A separate future PGN mode could provide Game 1/Game 2, players, Event, Result and Next/Previous Game without conflating those records with Book Lines.
- Responsive coverage used emulated 390×844 viewports, not physical mobile devices.
- Axe ran in Chromium; no physical screen reader or full manual keyboard audit was performed.
- TinyFish cannot reach localhost, so local journeys were executed with Playwright only.
- The first query waits for a complete structural scan; cancellation granularity follows Blob chunks.
- Creator integration remains a crawlable reciprocal link and local download/select-file workflow; no BIN contents are transferred between pages or sent to a server.
