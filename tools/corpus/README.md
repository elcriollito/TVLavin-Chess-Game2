# CAISSA Polyglot Reader & Validator - Independent Test Corpus v1

This corpus is a design-phase QA artifact for `/tools/polyglot-reader`. It is not production code and is not imported by CAISSA Polyglot Creator.

## Independence

- Valid position keys and legal moves are generated with `python-chess`.
- Negative fixtures are serialized directly as big-endian `>QHHI` records.
- No module, constant, encoder, parser, or worker from the CAISSA Creator is imported.
- `expected-results.json` is the machine-readable oracle; `SHA256SUMS.txt` fixes artifact identity.

## Contents

- `valid_special_moves.bin`: real castling, ordinary e1-g1 rook move, en passant, and queen promotion.
- `valid_initial_alternatives.bin`: three alternatives and weights for the initial position.
- `valid_opaque_key.bin`: structurally valid record whose legality cannot be inferred from the BIN.
- Duplicate, truncated, unsorted, reserved-bit, invalid-promotion, null-move, and extreme-field fixtures.
- `large_sorted_16m.bin`: 1,048,576 sorted structural records for partial-read and memory tests. It is not a chess-semantic book.
- Reproducible generator and verifier scripts.

## Reproduce

```powershell
python scripts/generate_corpus.py
python scripts/verify_corpus.py
```

The verifier must finish with an empty `failures` array. A product validator may classify some non-fatal conditions differently, but it must not silently omit them.

## Interpretation boundary

File length, record decoding, order, duplicate rows, reserved move bits, promotion codes, weights, and learn values are visible from the BIN alone. Move legality, whether an apparent e1-h1 move is actual castling, and whether a key matches a board position require a valid board/FEN or other external position context. Zobrist keys are not reversible.
