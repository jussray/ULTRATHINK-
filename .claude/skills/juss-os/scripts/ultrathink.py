#!/usr/bin/env python3
"""Portable ULTRATHINK mode dispatcher."""
from __future__ import annotations

import argparse

import confess
import truthmode
import portfolio_awareness
import task_progress
import repo_reality


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="mode", required=True)
    for name in ("truthmode", "confess", "aware", "suggest", "progress", "repo-reality"):
        p = sub.add_parser(name)
        p.add_argument("--input")
        p.add_argument("--compact", action="store_true")
        if name == "progress":
            p.add_argument("--receipt-dir")
    args = ap.parse_args(argv)
    delegated = []
    if args.input:
        delegated += ["--input", args.input]
    if args.compact:
        delegated.append("--compact")
    if args.mode == "repo-reality":
        return repo_reality.main(delegated)
    if args.mode == "progress":
        if args.receipt_dir:
            delegated += ["--receipt-dir", args.receipt_dir]
        return task_progress.main(delegated)
    if args.mode in ("aware", "suggest"):
        return portfolio_awareness.main(delegated, mode=args.mode)
    return truthmode.main(delegated) if args.mode == "truthmode" else confess.main(delegated)


if __name__ == "__main__":
    raise SystemExit(main())
