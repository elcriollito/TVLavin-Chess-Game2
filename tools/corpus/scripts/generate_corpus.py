#!/usr/bin/env python3
"""Generate the CAISSA Season 003 independent Polyglot corpus.

This script deliberately imports no CAISSA generator code. Canonical position
keys and legal move context come from python-chess; malformed records are built
directly with struct so negative cases remain independent of the product.
"""

from __future__ import annotations

import hashlib
import json
import struct
from pathlib import Path

import chess
import chess.polyglot


ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "fixtures"
RECORD = struct.Struct(">QHHI")


def encode_move(board: chess.Board, move: chess.Move) -> int:
    target = move.to_square
    if board.is_castling(move):
        target = {
            chess.G1: chess.H1,
            chess.C1: chess.A1,
            chess.G8: chess.H8,
            chess.C8: chess.A8,
        }[move.to_square]
    promotion = move.promotion - 1 if move.promotion else 0
    return target | (move.from_square << 6) | (promotion << 12)


def legal_record(fen: str, uci: str, weight: int = 1, learn: int = 0) -> tuple[bytes, dict]:
    board = chess.Board(fen)
    move = chess.Move.from_uci(uci)
    if move not in board.legal_moves:
        raise ValueError(f"illegal corpus move {uci} for {fen}")
    key = chess.polyglot.zobrist_hash(board)
    raw = encode_move(board, move)
    return RECORD.pack(key, raw, weight, learn), {
        "fen": fen,
        "uci": uci,
        "key_hex": f"{key:016x}",
        "raw_move": raw,
        "weight": weight,
        "learn": learn,
        "is_castling": board.is_castling(move),
        "is_en_passant": board.is_en_passant(move),
        "promotion": chess.piece_name(move.promotion) if move.promotion else None,
    }


def write_fixture(name: str, payload: bytes, classification: str, expected: dict, catalog: list[dict]) -> None:
    path = FIXTURES / name
    path.write_bytes(payload)
    catalog.append({
        "file": name,
        "bytes": len(payload),
        "records_floor": len(payload) // 16,
        "sha256": hashlib.sha256(payload).hexdigest(),
        "classification": classification,
        "expected": expected,
    })


def main() -> None:
    FIXTURES.mkdir(parents=True, exist_ok=True)
    catalog: list[dict] = []

    positions = [
        ("real_castling", "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1"),
        ("ordinary_castling_coordinates", "7k/8/8/8/8/8/8/K3R3 w - - 0 1", "e1g1"),
        ("en_passant", "k7/8/8/3pP3/8/8/8/4K3 w - d6 0 1", "e5d6"),
        ("promotion", "7k/P7/8/8/8/8/8/4K3 w - - 0 1", "a7a8q"),
    ]
    special_rows = []
    special_payload = []
    for label, fen, uci in positions:
        payload, metadata = legal_record(fen, uci)
        metadata["label"] = label
        special_payload.append((int(metadata["key_hex"], 16), metadata["raw_move"], payload))
        special_rows.append(metadata)
    special_payload.sort(key=lambda row: (row[0], row[1]))
    write_fixture(
        "valid_special_moves.bin",
        b"".join(row[2] for row in special_payload),
        "valid",
        {"structural": "PASS", "position_validation": "PASS", "positions": special_rows},
        catalog,
    )

    start = chess.Board()
    alternatives = []
    alt_rows = []
    for uci, weight in (("e2e4", 100), ("d2d4", 50), ("c2c4", 25)):
        payload, metadata = legal_record(start.fen(), uci, weight)
        alternatives.append((metadata["raw_move"], payload))
        alt_rows.append(metadata)
    alternatives.sort(key=lambda row: row[0])
    write_fixture(
        "valid_initial_alternatives.bin",
        b"".join(row[1] for row in alternatives),
        "valid",
        {"structural": "PASS", "position_validation": "PASS", "positions": alt_rows},
        catalog,
    )

    opaque = RECORD.pack(0x0123456789ABCDEF, 0x031C, 7, 0x12345678)
    write_fixture(
        "valid_opaque_key.bin",
        opaque,
        "valid_with_external_context_required",
        {
            "structural": "PASS",
            "position_validation": "UNKNOWN",
            "reason": "A 64-bit key is not reversible to a board position.",
        },
        catalog,
    )

    first_special = special_payload[0][2]
    write_fixture(
        "duplicate_exact.bin",
        first_special + first_special,
        "invalid_or_warning_by_policy",
        {"structural": "WARNING", "issues": ["DUPLICATE_EXACT"], "duplicate_count": 1},
        catalog,
    )

    key, raw, weight, learn = RECORD.unpack(first_special)
    conflicting = first_special + RECORD.pack(key, raw, min(weight + 9, 65535), learn)
    write_fixture(
        "duplicate_conflicting.bin",
        conflicting,
        "invalid_or_warning_by_policy",
        {"structural": "WARNING", "issues": ["DUPLICATE_KEY_MOVE_CONFLICT"], "duplicate_count": 1},
        catalog,
    )

    write_fixture(
        "truncated_15_bytes.bin",
        first_special[:15],
        "invalid",
        {"structural": "FAIL", "issues": ["FILE_SIZE_NOT_MULTIPLE_OF_16"], "trailing_bytes": 15},
        catalog,
    )
    write_fixture(
        "truncated_tail.bin",
        first_special + special_payload[1][2] + special_payload[2][2][:7],
        "invalid",
        {"structural": "FAIL", "issues": ["FILE_SIZE_NOT_MULTIPLE_OF_16"], "trailing_bytes": 7},
        catalog,
    )

    sorted_two = sorted((special_payload[0][2], special_payload[-1][2]), key=lambda p: RECORD.unpack(p)[:2])
    write_fixture(
        "unsorted_keys.bin",
        sorted_two[1] + sorted_two[0],
        "invalid",
        {"structural": "FAIL", "issues": ["KEY_ORDER_DESCENT"], "first_bad_record": 1},
        catalog,
    )

    start_key = chess.polyglot.zobrist_hash(start)
    e2e4 = encode_move(start, chess.Move.from_uci("e2e4"))
    d2d4 = encode_move(start, chess.Move.from_uci("d2d4"))
    extremes = b"".join(sorted((
        RECORD.pack(start_key, e2e4, 0, 0),
        RECORD.pack(start_key, d2d4, 65535, 0xFFFFFFFF),
    ), key=lambda p: RECORD.unpack(p)[:2]))
    write_fixture(
        "weight_and_learn_extremes.bin",
        extremes,
        "valid_with_warnings",
        {
            "structural": "PASS",
            "issues": ["ZERO_WEIGHT_ENTRY"],
            "notes": ["weight 65535 and learn 0xffffffff are representable; learn semantics are producer-defined"],
        },
        catalog,
    )

    write_fixture(
        "reserved_move_bit.bin",
        RECORD.pack(start_key, e2e4 | 0x8000, 1, 0),
        "invalid",
        {"structural": "FAIL", "issues": ["MOVE_RESERVED_BIT_15_SET"]},
        catalog,
    )
    promo_board = chess.Board("7k/P7/8/8/8/8/8/4K3 w - - 0 1")
    promo_key = chess.polyglot.zobrist_hash(promo_board)
    invalid_promo = chess.A8 | (chess.A7 << 6) | (7 << 12)
    write_fixture(
        "invalid_promotion_code.bin",
        RECORD.pack(promo_key, invalid_promo, 1, 0),
        "invalid",
        {"structural": "FAIL", "issues": ["INVALID_PROMOTION_CODE"], "promotion_code": 7},
        catalog,
    )
    write_fixture(
        "null_move.bin",
        RECORD.pack(start_key, 0, 1, 0),
        "valid_with_warnings",
        {"structural": "PASS", "issues": ["NULL_MOVE_SHOULD_BE_IGNORED"]},
        catalog,
    )

    # 1,048,576 records = exactly 16 MiB. Keys are monotonic and unique.
    large_path = FIXTURES / "large_sorted_16m.bin"
    digest = hashlib.sha256()
    with large_path.open("wb") as stream:
        for index in range(1_048_576):
            payload = RECORD.pack(index, 0x031C, (index % 65535) + 1, index & 0xFFFFFFFF)
            stream.write(payload)
            digest.update(payload)
    catalog.append({
        "file": large_path.name,
        "bytes": large_path.stat().st_size,
        "records_floor": 1_048_576,
        "sha256": digest.hexdigest(),
        "classification": "structural_performance_only",
        "expected": {
            "structural": "PASS",
            "position_validation": "NOT_APPLICABLE",
            "query": {"key_hex": "00000000000f4240", "record_index": 1_000_000},
            "memory_contract": "scan and query without retaining the full payload in RAM",
        },
    })

    document = {
        "schema": "caissa-polyglot-independent-corpus/v1",
        "generator": "python-chess plus direct big-endian struct fixtures",
        "record_layout": ">QHHI",
        "record_bytes": 16,
        "independence": "No CAISSA Creator modules imported.",
        "files": catalog,
    }
    (ROOT / "expected-results.json").write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")
    manifest = "\n".join(f'{entry["sha256"]}  fixtures/{entry["file"]}' for entry in catalog) + "\n"
    (ROOT / "SHA256SUMS.txt").write_text(manifest, encoding="utf-8")
    print(json.dumps({"fixtures": len(catalog), "bytes": sum(item["bytes"] for item in catalog)}, indent=2))


if __name__ == "__main__":
    main()
