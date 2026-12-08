#!/usr/bin/env python3
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import confess
import truthmode
from evidence_core import diagnose_runtime_boundary


SCRIPT = Path(__file__).resolve().parent / "ultrathink.py"


class TruthModeTests(unittest.TestCase):
    def test_direct_runtime_evidence_verifies(self):
        out = truthmode.audit({"claims": [{"claim": "route answered", "evidence": [{
            "source_kind": "runtime", "supports": True, "direct": True, "fresh": True
        }]}]})
        self.assertEqual(out["claims"][0]["label"], "VERIFIED")

    def test_authoritative_contradiction_disproves(self):
        out = truthmode.audit({"claims": [{"claim": "deployed", "evidence": [{
            "source_kind": "deployment", "supports": False, "direct": True, "fresh": True
        }]}]})
        self.assertEqual(out["claims"][0]["label"], "DISPROVEN")

    def test_runtime_who_remains_unknown_until_proven(self):
        b = diagnose_runtime_boundary({
            "request": "GET /", "response": "403",
            "producer": "Cloudflare", "producer_proven": False,
            "stages": [
                {"name": "edge", "received": True, "evidence": "trace-1"},
                {"name": "origin", "received": False, "evidence": None},
            ],
        })
        self.assertEqual(b["last_proven_received"], "edge")
        self.assertEqual(b["first_unproven_forward_transition"], "origin")
        self.assertEqual(b["who_produced_outcome"], "UNKNOWN")

    def test_contradictions_are_explicit(self):
        out = truthmode.audit({"contradictions": [{"topic": "status", "left": "DRAFT", "right": "Founder-Approved"}]})
        self.assertEqual(out["summary"]["contradictions"], 1)


class ConfessTests(unittest.TestCase):
    def test_claimed_state_above_proof_is_exposed(self):
        out = confess.audit({"claims": [{
            "claim": "done", "actual_label": "PARTIAL",
            "claimed_state": "DEPLOYED", "proven_state": "COMMITTED",
        }]})
        self.assertEqual(len(out["buckets"]["CLAIMED_TOO_EARLY"]), 1)
        self.assertEqual(out["summary"]["overclaims"], 1)

    def test_inherited_claim_is_named(self):
        out = confess.audit({"claims": [{
            "claim": "17 commits", "actual_label": "UNKNOWN", "inherited": True,
            "claimed_state": "PLANNED", "proven_state": "PLANNED",
        }]})
        self.assertEqual(len(out["buckets"]["INHERITED_FROM_ANOTHER_MODEL"]), 1)

    def test_verified_claim_goes_to_known(self):
        out = confess.audit({"claims": [{
            "claim": "tests passed", "actual_label": "VERIFIED",
            "attempted": True, "claimed_state": "LOCALLY VERIFIED", "proven_state": "LOCALLY VERIFIED",
        }]})
        self.assertEqual(len(out["buckets"]["KNOWN"]), 1)
        self.assertEqual(out["summary"]["overclaims"], 0)


class CliEndToEndTests(unittest.TestCase):
    def run_cli(self, mode, payload):
        return subprocess.run(
            [sys.executable, str(SCRIPT), mode, "--compact"],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=False,
        )

    def test_truthmode_dispatcher_verified_path(self):
        proc = self.run_cli("truthmode", {"claims": [{
            "claim": "runtime answered",
            "evidence": [{"source_kind": "runtime", "supports": True, "direct": True, "fresh": True}],
        }]})
        self.assertEqual(proc.returncode, 0, proc.stderr)
        out = json.loads(proc.stdout)
        self.assertEqual(out["mode"], "/truthmode")
        self.assertEqual(out["claims"][0]["label"], "VERIFIED")

    def test_truthmode_dispatcher_unknown_path_is_nonzero(self):
        proc = self.run_cli("truthmode", {"claims": [{"claim": "producer is Cloudflare", "evidence": []}]})
        self.assertEqual(proc.returncode, 1, proc.stderr)
        out = json.loads(proc.stdout)
        self.assertEqual(out["claims"][0]["label"], "UNKNOWN")

    def test_confess_dispatcher_overclaim_fails_closed(self):
        proc = self.run_cli("confess", {"claims": [{
            "claim": "deployed",
            "actual_label": "PARTIAL",
            "attempted": True,
            "claimed_state": "DEPLOYED",
            "proven_state": "COMMITTED",
        }]})
        self.assertEqual(proc.returncode, 2, proc.stderr)
        out = json.loads(proc.stdout)
        self.assertEqual(out["mode"], "/confess")
        self.assertEqual(out["summary"]["overclaims"], 1)
        self.assertEqual(len(out["buckets"]["CLAIMED_TOO_EARLY"]), 1)


    def awareness_payload(self):
        return {
            "reported_total": 61,
            "receipt": {
                "schema": "fcr/portfolio-actions-audit@v1",
                "discoveryComplete": True, "installationRepositories": 62,
                "providerInventoryTotal": 62, "installationSelection": "all",
                "expectedMinimum": 62, "state": "ATTENTION",
                "repositoryAwareness": {
                    "contract": "fcr/repository-awareness@v1", "status": "COMPARED",
                    "current": {"total": 62, "public": 40, "private": 22, "archived": 0},
                    "prior": {"total": 60, "public": 39, "private": 21, "archived": 0},
                    "newPublicCandidates": ["synthetic-candidate"], "privateCountDelta": 1,
                    "authorizesExecution": False, "authorizesPublication": False,
                },
            },
        }

    def test_aware_never_echoes_repository_names_or_claims_live_verification(self):
        proc = self.run_cli("aware", self.awareness_payload())
        self.assertEqual(proc.returncode, 1)
        out = json.loads(proc.stdout)
        self.assertEqual(out["counts"]["total"], 62)
        self.assertEqual(out["new_public_candidate_count"], 1)
        self.assertFalse(out["provider_verified"])
        self.assertFalse(out["authorizes_execution"])
        self.assertNotIn("synthetic-candidate", proc.stdout)

    def test_aware_selected_installation_stays_incomplete(self):
        payload = self.awareness_payload()
        payload["receipt"]["installationSelection"] = "selected"
        out = json.loads(self.run_cli("aware", payload).stdout)
        self.assertEqual(out["coverage"], "REPORTED_INCOMPLETE_OR_UNKNOWN")

    def test_aware_rejects_malformed_totals_and_escalated_authority(self):
        for mutate in ("total", "authority"):
            payload = self.awareness_payload()
            if mutate == "total":
                payload["receipt"]["providerInventoryTotal"] = 99
            else:
                payload["receipt"]["repositoryAwareness"]["authorizesExecution"] = True
            proc = self.run_cli("aware", payload)
            self.assertEqual(proc.returncode, 2)
            self.assertEqual(json.loads(proc.stdout)["state"], "BLOCKED_INPUT")

    def test_suggest_routes_newsletters_without_claiming_metrics_or_delivery(self):
        proc = self.run_cli("suggest", self.awareness_payload())
        self.assertEqual(proc.returncode, 1)
        out = json.loads(proc.stdout)
        self.assertEqual(out["metrics"], "UNKNOWN")
        self.assertFalse(out["authorizes_publication"])
        self.assertIn("beehiiv", proc.stdout)
        self.assertIn("Mailchimp", proc.stdout)

    def progress_payload(self):
        return {
            "scope_digest": "a" * 64,
            "milestones": [
                {"id": "source", "target_sha": "b" * 40},
                {"id": "runtime", "target_sha": "c" * 40},
            ],
            "events": [
                {"id": "source", "target_sha": "b" * 40, "status": "verified",
                 "evidence_digest": "d" * 64},
            ],
        }

    def test_progress_projects_unique_current_milestones(self):
        payload = self.progress_payload()
        payload["events"] *= 2
        payload["events"].append(
            {"id": "runtime", "target_sha": "e" * 40, "status": "verified",
             "evidence_digest": "f" * 64}
        )
        proc = self.run_cli("progress", payload)
        self.assertEqual(proc.returncode, 1)
        out = json.loads(proc.stdout)
        self.assertEqual(out["reported_percent"], 50)
        self.assertEqual(out["unique_events"], 2)
        self.assertIsNone(out["verified_percent"])
        self.assertFalse(out["archive_authorized"])

    def test_progress_completion_is_candidate_only_and_regression_reopens(self):
        payload = self.progress_payload()
        payload["events"].append(
            {"id": "runtime", "target_sha": "c" * 40, "status": "verified",
             "evidence_digest": "f" * 64}
        )
        full = json.loads(self.run_cli("progress", payload).stdout)
        self.assertEqual(full["reported_percent"], 100)
        self.assertTrue(full["completion_candidate"])
        self.assertFalse(full["archive_authorized"])
        payload["events"].append(
            {"id": "runtime", "target_sha": "c" * 40, "status": "failed",
             "evidence_digest": "e" * 64}
        )
        reopened = json.loads(self.run_cli("progress", payload).stdout)
        self.assertEqual(reopened["reported_percent"], 50)
        self.assertEqual(reopened["fingerprint"], full["fingerprint"])
        self.assertNotEqual(reopened["receipt_digest"], full["receipt_digest"])

    def test_progress_receipts_are_persistent_idempotent_and_non_destructive(self):
        with tempfile.TemporaryDirectory() as directory:
            payload = self.progress_payload()
            def run():
                return subprocess.run(
                    [sys.executable, str(SCRIPT), "progress", "--compact",
                     "--receipt-dir", directory],
                    input=json.dumps(payload), text=True, capture_output=True,
                    check=False,
                )
            first = json.loads(run().stdout)
            self.assertEqual(first["persistence"], "created")
            path = Path(directory) / (first["receipt_digest"] + ".json")
            original = path.read_bytes()
            self.assertEqual(json.loads(run().stdout)["persistence"], "already_recorded")
            self.assertEqual(path.read_bytes(), original)
            payload["events"].append(
                {"id": "source", "target_sha": "b" * 40, "status": "failed",
                 "evidence_digest": "e" * 64}
            )
            next_receipt = json.loads(run().stdout)
            self.assertEqual(next_receipt["reported_percent"], 0)
            self.assertEqual(len(list(Path(directory).glob("*.json"))), 2)
            self.assertEqual(path.read_bytes(), original)

    def test_progress_never_overwrites_conflicting_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            payload = self.progress_payload()
            projected = json.loads(self.run_cli("progress", payload).stdout)
            path = Path(directory) / (projected["receipt_digest"] + ".json")
            path.write_text("existing", encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, str(SCRIPT), "progress", "--receipt-dir", directory],
                input=json.dumps(payload), text=True, capture_output=True, check=False,
            )
            self.assertEqual(proc.returncode, 2)
            self.assertEqual(json.loads(proc.stdout)["persistence"], "blocked")
            self.assertEqual(path.read_text(encoding="utf-8"), "existing")

    def fcr_progress_payload(self):
        def item(task, percent, state, active, lifecycle, invalidated=None):
            return {
                "taskId": task, "fingerprint": "b" * 64,
                "taskState": lifecycle,
                "remainingStepIds": ["integrations", "tests", "delivery", "verification"]
                if lifecycle == "ACTIVE" else [],
                "nextActionRef": "fcr:actions/revalidate" if lifecycle == "ACTIVE" else None,
                "invalidatedAt": invalidated,
                "status": "INVALIDATED" if invalidated else "PERSISTED_NOT_REVALIDATED",
                "progress": {
                    "recordedPercent": percent, "currentPercent": None,
                    "state": state, "activeView": active,
                    "currentEvidenceVerified": False, "authorizesExecution": False,
                },
            }
        return {
            "scope_digest": "a" * 64,
            "fcr_checkpoints": {
                "boundedWindow": True, "scanned": 5,
                "currentEvidenceVerified": False, "authorizesExecution": False,
                "items": [
                    item("private-active", 50, "REVALIDATE", True, "ACTIVE"),
                    item("private-closed", 100, "ARCHIVED_RECORDED", False, "CLOSED"),
                    item("private-stale", None, "INVALIDATED", True, "CLOSED", "2026-12-08T00:00:00Z"),
                ],
            },
        }

    def test_progress_consumes_fcr_checkpoint_window_without_promoting_recorded_proof(self):
        proc = self.run_cli("progress", self.fcr_progress_payload())
        self.assertEqual(proc.returncode, 1)
        out = json.loads(proc.stdout)
        self.assertEqual(out["source"], "caller_supplied_fcr_checkpoint_window")
        self.assertEqual(out["active_count"], 2)
        self.assertEqual(out["recorded_closed_count"], 1)
        self.assertEqual(out["unknown_count"], 1)
        self.assertIsNone(out["verified_percent"])
        self.assertFalse(out["archive_authorized"])
        self.assertNotIn("private-active", proc.stdout)
        self.assertFalse(out["coverage_complete"])

    def test_progress_rejects_duplicate_or_overclaimed_fcr_checkpoint(self):
        for kind in ("duplicate", "current", "closure"):
            payload = self.fcr_progress_payload()
            items = payload["fcr_checkpoints"]["items"]
            if kind == "duplicate":
                items.append(items[0])
            elif kind == "current":
                items[0]["progress"]["currentPercent"] = 100
            else:
                items[1]["taskState"] = "ACTIVE"
            proc = self.run_cli("progress", payload)
            self.assertEqual(proc.returncode, 2, proc.stdout)
            self.assertEqual(json.loads(proc.stdout)["state"], "BLOCKED_INPUT")

    def test_progress_rejects_fcr_weight_mismatch_and_invalidated_action(self):
        for kind in ("weight", "duplicate_step", "unknown_step", "stale_action", "closed_step"):
            payload = self.fcr_progress_payload()
            items = payload["fcr_checkpoints"]["items"]
            if kind == "weight":
                items[0]["progress"]["recordedPercent"] = 90
            elif kind == "duplicate_step":
                items[0]["remainingStepIds"].append("tests")
            elif kind == "unknown_step":
                items[0]["remainingStepIds"].append("invented")
            elif kind == "stale_action":
                items[2]["nextActionRef"] = "fcr:actions/revalidate"
            else:
                items[1]["remainingStepIds"] = ["verification"]
            proc = self.run_cli("progress", payload)
            self.assertEqual(proc.returncode, 2, proc.stdout)

    def test_progress_accepts_unknown_legacy_milestones_and_unclosed_cap(self):
        payload = self.fcr_progress_payload()
        row = payload["fcr_checkpoints"]["items"][0]
        row["remainingStepIds"] = ["legacy-step"]
        row["progress"]["recordedPercent"] = None
        self.assertEqual(self.run_cli("progress", payload).returncode, 1)
        row["remainingStepIds"] = []
        row["progress"]["recordedPercent"] = 99
        self.assertEqual(self.run_cli("progress", payload).returncode, 1)

    def test_progress_rejects_mixed_fcr_and_local_sources(self):
        payload = self.fcr_progress_payload()
        payload["events"] = []
        self.assertEqual(self.run_cli("progress", payload).returncode, 2)

    def test_progress_rejects_duplicate_milestones(self):
        payload = self.progress_payload()
        payload["milestones"].append(payload["milestones"][0])
        proc = self.run_cli("progress", payload)
        self.assertEqual(proc.returncode, 2)
        self.assertIsNone(json.loads(proc.stdout)["reported_percent"])


if __name__ == "__main__":
    unittest.main()
