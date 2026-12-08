"""Interpret a supplied Repo Reality receipt; never attest provider truth."""
import argparse
import json
import re
import sys

MAX_INPUT = 2 * 1024 * 1024
SHA = re.compile(r'[a-f0-9]{40}')
REPO = re.compile(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+')


def valid_identity(p, head_key):
    return (isinstance(p, dict) and isinstance(p.get('repository'), str)
            and REPO.fullmatch(p['repository']) is not None
            and isinstance(p.get(head_key), str) and SHA.fullmatch(p[head_key]) is not None
            and p[head_key] != '0' * 40
            and all(type(p.get(k)) is int and p[k] > 0 for k in ('runId', 'runAttempt')))


def interpret(payload):
    out = {'mode': '/repo-reality', 'state': 'BLOCKED_INPUT', 'reported_percent': None,
           'verified_percent': None, 'provider_verified': False,
           'authorizes_merge': False, 'authorizes_deployment': False}
    if not valid_identity(payload, 'head'):
        return out
    r = payload.get('receipt')
    if (not valid_identity(r, 'expectedHead') or r.get('contract') != 'juss/repo-reality-receipt@v1'
            or r.get('receiptClassification') != 'AUTHORED'
            or r.get('authorizesMerge') is not False or r.get('authorizesDeployment') is not False):
        return out
    if (r['expectedHead'] != payload['head'] or any(r[k] != payload[k] for k in ('repository', 'runId', 'runAttempt'))):
        return dict(out, state='STALE_OR_MISMATCHED')
    checks = r.get('checks')
    if not isinstance(checks, dict) or any(not isinstance(checks.get(k), dict) for k in (
            'checkout', 'pr_evidence', 'pr_claims', 'app_tests', 'runtime', 'required_rules')):
        return out
    states = {k: checks[k].get('status') for k in ('checkout', 'pr_evidence', 'pr_claims', 'app_tests', 'runtime', 'required_rules')}
    if any(states[k] != 'UNKNOWN' for k in ('app_tests', 'runtime', 'required_rules')):
        return out
    event = r.get('event')
    if event not in ('pull_request', 'push', 'workflow_dispatch'):
        return out
    observed = r.get('observedHead')
    if observed is not None and (not isinstance(observed, str) or not SHA.fullmatch(observed)):
        return out
    expected_status = 'UNKNOWN' if observed is None else 'VERIFIED' if observed == r['expectedHead'] else 'FAILED'
    if states['checkout'] != expected_status:
        return out
    keys = ['checkout', 'app_tests', 'runtime', 'required_rules']
    if event == 'pull_request':
        keys.append('pr_evidence')
        if (states['pr_claims'] != 'USER-REPORTED' or states['pr_evidence'] not in ('VERIFIED', 'FAILED', 'UNKNOWN')
                or (expected_status != 'VERIFIED' and states['pr_evidence'] != 'UNKNOWN')):
            return out
    elif states['pr_evidence'] != 'NOT_APPLICABLE' or states['pr_claims'] != 'NOT_APPLICABLE':
        return out
    passed = sum(states[k] == 'VERIFIED' for k in keys)
    percent = 100 * passed // len(keys)
    return dict(out, state='REVIEW_REQUIRED', reported_percent=percent,
                reported_passed=passed, total=len(keys), reported_statuses={k: states[k] for k in keys},
                bar='#' * (percent // 5) + '-' * (20 - percent // 5),
                source='caller_supplied_receipt', next_gate='Independently observe provider evidence for this exact run and head.')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input')
    parser.add_argument('--compact', action='store_true')
    args = parser.parse_args(argv)
    try:
        if args.input:
            with open(args.input, 'rb') as stream:
                raw = stream.read(MAX_INPUT + 1)
        else:
            raw = sys.stdin.buffer.read(MAX_INPUT + 1)
        result = interpret(json.loads(raw)) if len(raw) <= MAX_INPUT else interpret(None)
    except (OSError, ValueError, RecursionError):
        result = interpret(None)
    print(json.dumps(result, indent=None if args.compact else 2, sort_keys=True))
    return 1 if result['state'] == 'REVIEW_REQUIRED' else 2
