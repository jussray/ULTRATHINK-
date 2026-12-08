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
FCR_WEIGHTS = {"audit": 10, "plan": 10, "implementation": 30,
               "integrations": 15, "tests": 15, "delivery": 10, "verification": 10}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


def project_fcr_window(payload, blocked):
    """Consume the existing FCR discovery response; never issue a checkpoint."""
    scope = payload.get("scope_digest")
    window = payload.get("fcr_checkpoints")
    if (not matches(HEX, scope) or not isinstance(window, dict)
            or "milestones" in payload or "events" in payload):
        return blocked
    items = window.get("items")
    scanned = window.get("scanned")
    if (window.get("boundedWindow") is not True
            or window.get("currentEvidenceVerified") is not False
            or window.get("authorizesExecution") is not False
            or not isinstance(items, list) or len(items) > 20
            or type(scanned) is not int or not len(items) <= scanned <= 200):
        return blocked
    seen, tasks = set(), []
    for item in items:
        if not isinstance(item, dict):
            return blocked
        task_id, checkpoint = item.get("taskId"), item.get("fingerprint")
        p = item.get("progress")
        if (not isinstance(task_id, str)
                or re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}", task_id) is None
                or task_id in seen or not matches(HEX, checkpoint)
                or not isinstance(p, dict)):
            return blocked
        seen.add(task_id)
        n, active = p.get("recordedPercent"), p.get("activeView")
        state, lifecycle = p.get("state"), item.get("taskState")
        invalidated = item.get("invalidatedAt")
        left = item.get("remainingStepIds")
        if (not isinstance(left, list) or len(left) > 40
                or not all(isinstance(step, str) for step in left)
                or "nextActionRef" not in item):
            return blocked
        if ("invalidatedAt" not in item or "recordedPercent" not in p
                or "currentPercent" not in p or p["currentPercent"] is not None
                or p.get("currentEvidenceVerified") is not False
                or p.get("authorizesExecution") is not False
                or type(active) is not bool
                or lifecycle not in ("ACTIVE", "RESULT_SUBMITTED", "VERIFIED", "CLOSED")
                or (n is not None and (type(n) is not int or not 0 <= n <= 100))):
            return blocked
        if invalidated is not None:
            if (not isinstance(invalidated, str) or not invalidated
                    or item.get("status") != "INVALIDATED" or state != "INVALIDATED"
                    or n is not None or not active or left or item["nextActionRef"] is not None):
                return blocked
        elif item.get("status") != "PERSISTED_NOT_REVALIDATED":
            return blocked
        elif state == "ARCHIVED_RECORDED":
            if (lifecycle != "CLOSED" or n != 100 or active or left
                    or item["nextActionRef"] is not None):
                return blocked
        elif state != "REVALIDATE" or not active or n == 100:
            return blocked
        elif n is not None:
            if (len(set(left)) != len(left) or any(step not in FCR_WEIGHTS for step in left)
                    or n != min(99, 100 - sum(FCR_WEIGHTS[step] for step in left))):
                return blocked
        tasks.append({
            "task_digest": digest([scope, task_id]),
            "checkpoint_digest": checkpoint,
            "recorded_percent": n, "state": state, "recorded_active": active,
            "bar": None if n is None else "#" * (n // 5) + "-" * (20 - n // 5),
        })
    tasks.sort(key=lambda t: t["task_digest"])
    fingerprint = digest(["fcr-checkpoint-window", scope])
    return {
        "mode": "/progress", "state": "REVIEW_REQUIRED",
        "source": "caller_supplied_fcr_checkpoint_window",
        "fingerprint": fingerprint, "receipt_digest": digest([fingerprint, scanned, tasks]),
        "reported_percent": None, "verified_percent": None,
        "coverage_complete": False, "scanned": scanned, "tasks": tasks,
        "active_count": sum(t["recorded_active"] for t in tasks),
        "recorded_closed_count": sum(not t["recorded_active"] for t in tasks),
        "unknown_count": sum(t["recorded_percent"] is None for t in tasks),
        "archive_authorized": False, "provider_verified": False,
        "next_gate": "Revalidate through authenticated FCR checkpoint discovery and independent evidence; no lifecycle mutation is authorized.",
    }


def project(payload):
    blocked = {"mode": "/progress", "state": "BLOCKED_INPUT",
               "reported_percent": None, "verified_percent": None,
               "archive_authorized": False, "provider_verified": False}
    if not isinstance(payload, dict):
        return blocked
    if "fcr_checkpoints" in payload:
        return project_fcr_window(payload, blocked)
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
