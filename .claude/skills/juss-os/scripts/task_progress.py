#!/usr/bin/env python3
"""Project a supplied milestone ledger without claiming independent verification."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys

MAX_INPUT = 2 * 1024 * 1024
HEX = re.compile(r"[a-f0-9]{64}")
SHA = re.compile(r"[a-f0-9]{40}")
ID = re.compile(r"[a-zA-Z0-9_.-]{1,100}")
STATES = {"pending", "blocked", "failed", "stale", "verified"}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def project(payload):
    blocked = {"mode": "/progress", "state": "BLOCKED_INPUT",
               "reported_percent": None, "verified_percent": None,
               "archive_authorized": False, "provider_verified": False}
    if not isinstance(payload, dict):
        return blocked
    scope = payload.get("scope_digest")
    milestones = payload.get("milestones")
    events = payload.get("events")
    if (not matches(HEX, scope) or not isinstance(milestones, list)
            or not 1 <= len(milestones) <= 1000 or not isinstance(events, list)
            or len(events) > 10000):
        return blocked
    targets = {}
    for row in milestones:
        if not isinstance(row, dict):
            return blocked
        key, target = row.get("id"), row.get("target_sha")
        if not matches(ID, key) or not matches(SHA, target) or key in targets:
            return blocked
        targets[key] = target
    fingerprint = digest({"scope_digest": scope, "milestone_ids": sorted(targets)})
    latest, seen = {}, set()
    for row in events:
        if not isinstance(row, dict):
            return blocked
        key, target = row.get("id"), row.get("target_sha")
        status, proof = row.get("status"), row.get("evidence_digest")
        if (not matches(ID, key) or key not in targets or not matches(SHA, target)
                or not isinstance(status, str) or status not in STATES
                or not matches(HEX, proof)):
            return blocked
        event_id = digest([fingerprint, key, target, status, proof])
        if event_id in seen:
            continue
        seen.add(event_id)
        if target != targets[key]:
            continue
        latest[key] = status
    counts = {state: 0 for state in sorted(STATES)}
    for key in targets:
        counts[latest.get(key, "pending")] += 1
    completed = counts["verified"]
    # Do not round a noncomplete scope to 100%.
    percent = 100 * completed // len(targets)
    return {
        "mode": "/progress", "state": "REVIEW_REQUIRED",
        "fingerprint": fingerprint, "receipt_digest": digest([fingerprint, sorted(targets.items()), sorted(seen), sorted(latest.items())]),
        "reported_percent": percent, "verified_percent": None,
        "bar": "#" * (percent // 5) + "-" * (20 - percent // 5),
        "counts": counts, "total": len(targets), "unique_events": len(seen),
        "completion_candidate": completed == len(targets),
        "archive_authorized": False, "provider_verified": False,
        "next_gate": "Verify current milestone evidence through its authoritative source; archive only after all acceptance criteria pass.",
    }


def persist_receipt(result, directory):
    # Operator-selected local storage only; never overwrite, delete, or export.
    base = Path(directory)
    if not base.is_dir() or base.is_symlink():
        return "blocked"
    path = base / (result["receipt_digest"] + ".json")
    data = (json.dumps(result, sort_keys=True, separators=(",", ":")) + "\n").encode()
    try:
        with path.open("xb") as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
        return "created"
    except FileExistsError:
        try:
            if path.is_symlink() or not path.is_file():
                return "blocked"
            with path.open("rb") as previous:
                return "already_recorded" if previous.read(len(data) + 1) == data else "blocked"
        except OSError:
            return "blocked"
    except OSError:
        # Preserve any partial file for review. Never silently replace evidence.
        return "blocked"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input")
    parser.add_argument("--compact", action="store_true")
    parser.add_argument("--receipt-dir", help="Existing local directory for immutable projection receipts")
    args = parser.parse_args(argv)
    try:
        if args.input:
            with open(args.input, "rb") as source:
                raw = source.read(MAX_INPUT + 1)
        else:
            raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        if len(raw) > MAX_INPUT:
            raise ValueError("input too large")
        payload = json.loads(raw)
    except (OSError, ValueError, RecursionError):
        payload = None
    result = project(payload)
    if args.receipt_dir and result["state"] == "REVIEW_REQUIRED":
        result["persistence"] = persist_receipt(result, args.receipt_dir)
    print(json.dumps(result, indent=None if args.compact else 2, sort_keys=True))
    if result.get("persistence") == "blocked":
        return 2
    return 1 if result["state"] == "REVIEW_REQUIRED" else 2
