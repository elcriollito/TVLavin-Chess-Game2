#!/usr/bin/env python3
"""Verify corpus hashes and independent expected structural findings."""

from __future__ import annotations

import hashlib
import json
import struct
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
RECORD = struct.Struct(">QHHI")


def issues_for(payload: bytes) -> list[str]:
    issues: list[str] = []
    if len(payload) % 16:
        issues.append("FILE_SIZE_NOT_MULTIPLE_OF_16")
    complete = len(payload) // 16
    previous = None
    exact = set()
    key_move = {}
    for index in range(complete):
        row = RECORD.unpack_from(payload, index * 16)
        key, move, weight, learn = row
        order = (key, move)
        if previous is not None and order < previous and "KEY_ORDER_DESCENT" not in issues:
            issues.append("KEY_ORDER_DESCENT")
        previous = order
        if row in exact and "DUPLICATE_EXACT" not in issues:
            issues.append("DUPLICATE_EXACT")
        exact.add(row)
        if order in key_move and key_move[order] != (weight, learn) and "DUPLICATE_KEY_MOVE_CONFLICT" not in issues:
            issues.append("DUPLICATE_KEY_MOVE_CONFLICT")
        key_move[order] = (weight, learn)
        promotion = (move >> 12) & 0x7
        if move & 0x8000 and "MOVE_RESERVED_BIT_15_SET" not in issues:
            issues.append("MOVE_RESERVED_BIT_15_SET")
        if promotion > 4 and "INVALID_PROMOTION_CODE" not in issues:
            issues.append("INVALID_PROMOTION_CODE")
        if move == 0 and "NULL_MOVE_SHOULD_BE_IGNORED" not in issues:
            issues.append("NULL_MOVE_SHOULD_BE_IGNORED")
        if weight == 0 and "ZERO_WEIGHT_ENTRY" not in issues:
            issues.append("ZERO_WEIGHT_ENTRY")
    return issues


def main() -> int:
    expected = json.loads((ROOT / "expected-results.json").read_text(encoding="utf-8"))
    failures = []
    summaries = []
    for item in expected["files"]:
        path = ROOT / "fixtures" / item["file"]
        payload = path.read_bytes()
        digest = hashlib.sha256(payload).hexdigest()
        actual_issues = issues_for(payload)
        required = item["expected"].get("issues", [])
        missing = sorted(set(required) - set(actual_issues))
        if digest != item["sha256"]:
            failures.append(f'{item["file"]}: SHA-256 mismatch')
        if len(payload) != item["bytes"]:
            failures.append(f'{item["file"]}: byte length mismatch')
        if missing:
            failures.append(f'{item["file"]}: missing expected issues {missing}')
        summaries.append({"file": item["file"], "issues": actual_issues, "missing": missing})
    result = {"schema": expected["schema"], "files": summaries, "failures": failures}
    print(json.dumps(result, indent=2))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
