import unittest
from repo_reality import interpret

HEAD = 'a' * 40


def fixture():
    return {'repository': 'owner/repo', 'head': HEAD, 'runId': 123, 'runAttempt': 1,
            'receipt': {'contract': 'juss/repo-reality-receipt@v1', 'repository': 'owner/repo',
                        'expectedHead': HEAD, 'observedHead': HEAD, 'runId': 123, 'runAttempt': 1,
                        'event': 'pull_request', 'receiptClassification': 'AUTHORED',
                        'authorizesMerge': False, 'authorizesDeployment': False,
                        'checks': {k: {'status': v} for k, v in {
                            'checkout': 'VERIFIED', 'pr_evidence': 'VERIFIED', 'pr_claims': 'USER-REPORTED',
                            'app_tests': 'UNKNOWN', 'runtime': 'UNKNOWN', 'required_rules': 'UNKNOWN'}.items()}}}


class ReceiptTests(unittest.TestCase):
    def test_supplied_receipt_is_not_independent_proof(self):
        out = interpret(fixture())
        self.assertEqual(out['state'], 'REVIEW_REQUIRED')
        self.assertEqual(out['reported_percent'], 40)
        self.assertIsNone(out['verified_percent'])
        self.assertFalse(out['provider_verified'])
        self.assertFalse(out['authorizes_merge'])

    def test_stale_identity(self):
        for field, value in [('head', 'b' * 40), ('runAttempt', 2), ('runId', 124), ('repository', 'other/repo')]:
            p = fixture(); p[field] = value
            self.assertEqual(interpret(p)['state'], 'STALE_OR_MISMATCHED')

    def test_authority_or_runtime_promotion_rejected(self):
        p = fixture(); p['receipt']['authorizesMerge'] = True
        self.assertEqual(interpret(p)['state'], 'BLOCKED_INPUT')
        p = fixture(); p['receipt']['checks']['runtime']['status'] = 'VERIFIED'
        self.assertEqual(interpret(p)['state'], 'BLOCKED_INPUT')

    def test_inconsistent_checkout_rejected(self):
        p = fixture(); p['receipt']['observedHead'] = 'b' * 40
        self.assertEqual(interpret(p)['state'], 'BLOCKED_INPUT')

    def test_push_excludes_inapplicable_pr_check(self):
        p = fixture(); r = p['receipt']; r['event'] = 'push'
        r['checks']['pr_evidence']['status'] = r['checks']['pr_claims']['status'] = 'NOT_APPLICABLE'
        self.assertEqual(interpret(p)['reported_percent'], 25)

    def test_malformed_input_rejected(self):
        p = fixture(); p['runId'] = True
        self.assertEqual(interpret(p)['state'], 'BLOCKED_INPUT')
        self.assertEqual(interpret(None)['state'], 'BLOCKED_INPUT')

    def test_failed_checkout_not_counted(self):
        p = fixture(); r = p['receipt']; r['observedHead'] = 'b' * 40
        r['checks']['checkout']['status'] = 'FAILED'; r['checks']['pr_evidence']['status'] = 'UNKNOWN'
        self.assertEqual(interpret(p)['reported_percent'], 0)
