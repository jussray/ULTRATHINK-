#!/usr/bin/env python3
"""Read-only aggregate FCR receipt interpretation; never grants authority."""
from __future__ import annotations

import argparse
import json
import sys

MAX_INPUT = 2 * 1024 * 1024


def count(value):
    return value if type(value) is int and 0 <= value <= 1000000 else None


def counts(value):
    if not isinstance(value, dict):
        return None
    result = {key: count(value.get(key)) for key in ("total", "public", "private", "archived")}
    if any(v is None for v in result.values()):
        return None
    if result["public"] + result["private"] != result["total"] or result["archived"] > result["total"]:
        return None
    return result


def awareness(payload):
    out = {
        "mode": "/aware", "state": "BLOCKED_INPUT", "coverage": "UNKNOWN",
        "counts": None, "reported_total": None, "reported_gap": None,
        "new_public_candidate_count": None, "private_count_delta": None,
        "source": "caller_supplied_fcr_receipt", "provider_verified": False,
        "authorizes_execution": False, "authorizes_publication": False,
    }
    if not isinstance(payload, dict):
        return out
    receipt = payload.get("receipt")
    if not isinstance(receipt, dict) or receipt.get("schema") != "fcr/portfolio-actions-audit@v1":
        return out
    report = receipt.get("repositoryAwareness")
    if not isinstance(report, dict) or report.get("contract") != "fcr/repository-awareness@v1":
        return out
    if report.get("authorizesExecution") is not False or report.get("authorizesPublication") is not False:
        return out
    current = counts(report.get("current"))
    if (receipt.get("discoveryComplete") is not True or current is None
            or report.get("status") not in ("COMPARED", "BASELINE_UNAVAILABLE")
            or count(receipt.get("installationRepositories")) != current["total"]
            or count(receipt.get("providerInventoryTotal")) != current["total"]):
        return out
    out["counts"] = current
    total = count(payload.get("reported_total"))
    out["reported_total"] = total
    if total is not None:
        out["reported_gap"] = max(0, total - current["total"])
    selection = receipt.get("installationSelection")
    minimum = count(receipt.get("expectedMinimum"))
    if (selection != "all" or minimum is None or current["total"] < minimum
            or (total is not None and current["total"] < total)
            or receipt.get("state") not in ("ATTENTION", "OBSERVED_CHECKS_ONLY")):
        out["coverage"] = "REPORTED_INCOMPLETE_OR_UNKNOWN"
    else:
        out["coverage"] = "REPORTED_COMPLETE_NOT_VERIFIED"
    if report.get("status") == "COMPARED":
        prior = counts(report.get("prior"))
        candidates = report.get("newPublicCandidates")
        delta = report.get("privateCountDelta")
        if (prior is None or not isinstance(candidates, list)
                or len(candidates) > current["public"]
                or type(delta) is not int or delta != current["private"] - prior["private"]):
            return out
        out["new_public_candidate_count"] = len(candidates)
        out["private_count_delta"] = delta
    out["state"] = "REVIEW_REQUIRED"
    return out


def suggest(payload):
    result = awareness(payload)
    next_steps = [
        "Verify FCR receipt origin and current installation coverage.",
        "Keep private engineering evidence separate from public editorial material.",
        "Use AI Field Notes for canonical articles, beehiiv for reviewed newsletter drafts, and Mailchimp for separately consented product email.",
        "Require exact content and destination approval plus durable delivery readback.",
    ]
    if result["new_public_candidate_count"]:
        next_steps.insert(1, "Review newly observed public sources before preparing editorial drafts.")
    if result["coverage"] != "REPORTED_COMPLETE_NOT_VERIFIED":
        next_steps.insert(1, "Resolve inventory gaps before claiming portfolio-wide coverage.")
    return {
        "mode": "/suggest", "state": result["state"], "awareness": result,
        "metrics": "UNKNOWN", "next": next_steps, "authorizes_publication": False,
        "authorizes_execution": False,
    }


def main(argv=None, mode="aware"):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input")
    parser.add_argument("--compact", action="store_true")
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
    result = awareness(payload) if mode == "aware" else suggest(payload)
    print(json.dumps(result, indent=None if args.compact else 2, sort_keys=True))
    # An offline interpretation cannot independently verify provider evidence.
    return 1 if result["state"] == "REVIEW_REQUIRED" else 2
