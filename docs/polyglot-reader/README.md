# CAISSA Polyglot Book Reader & Validator

Public route: `/tools/polyglot-reader`

Version 0.2.2 is a browser-only Polyglot BIN reader and validator. A dedicated module Worker owns the selected `File`, scans 16-byte big-endian records in bounded chunks, and performs binary searches over sorted books with a bounded page cache. No selected file is uploaded, persisted, or sent to an API.

## Ownership and independence

- `tools/polyglot-reader-source/src/core/` owns independent record decoding, Polyglot Zobrist keys, structural validation, contextual queries and JSON reports.
- `tools/polyglot-reader-source/src/polyglot-worker.js` owns the active `File`/`Blob`, cancellation generation, validation and queries.
- `tools/polyglot-reader-source/src/app.js` is the sole chess-position, FEN, history and playback owner.
- The CAISSA board adapter is presentation-only and preserves Quiet Drag.
- Creator code under `js/polyglot-core.js` and `api/_lib/polyglot-builder.js` is not imported by the Reader.

Structural validation reports length, ordering, duplicate records, reserved move bits, invalid promotion codes, null moves, weights and `learn` data. Contextual legality is evaluated separately against a supplied position. Unsorted books are diagnosed but are not repaired or indexed in this release.

## Reproducible build

```powershell
npm ci --prefix tools/polyglot-reader-source
npm run build --prefix tools/polyglot-reader-source
```

The deterministic build outputs are copied to:

- `js/polyglot-reader/polyglot-reader.js`
- `js/polyglot-reader/polyglot-reader-worker.js`
- `css/polyglot-reader.css`

The public page adds only production metadata and educational content in `polyglot-reader.html`; the approved product workspace remains unchanged.

## Verification

```powershell
npm test --prefix tools/polyglot-reader-source
npm run test:browser:matrix --prefix tools/polyglot-reader-source
node --test tests/polyglot-reader.test.js
npx playwright test tests/browser/polyglot-reader.spec.js --project=chromium --project=firefox
```

The independent corpus is stored under `tools/corpus/`. It contains 13 fixtures plus expected results and checksums, including castling versus ordinary coordinates, en passant, promotions, duplicates, truncation, unsorted records, reserved encodings, extreme weights/learn values and a 16 MiB sorted book.

## Security and privacy boundaries

- CSP must keep `worker-src 'self' blob:` enabled.
- UI rendering uses text nodes for decoded record values; selected filenames use `textContent`.
- JSON report URLs are revoked after download.
- Worker requests use generations and tokens so stale validation/query responses cannot replace a newer file or FEN.
- `beforeunload` stops playback, destroys the board and terminates the Worker.
- The optional full SHA-256 scan is incremental; normal queries do not require the entire book in memory.

## Known limitations

- Standard chess only.
- Sorted books are queryable; unsorted books are report-only.
- No OPFS index, repair, sorting, recent-file persistence or automatic Creator handoff.
- Polyglot BIN does not contain original game history, so every record cannot be assigned contextual legality without an external position.
- Automated mobile coverage uses emulated viewports. Physical devices, human screen readers and human Quiet Drag acceptance remain separate manual evidence.
