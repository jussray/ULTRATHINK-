# Repository knowledge — 2026-12-08

Baseline inspected: [ULTRATHINK- main@f7ce3bf595e7515d2c1d1da05a580f0019bf9397](https://github.com/jussray/ULTRATHINK-/commit/f7ce3bf595e7515d2c1d1da05a580f0019bf9397). Repository search returned 40 public repository records for jussray; this is not an asserted total account count. Private repositories and content are excluded from this historical public snapshot. See PUBLIC-REPO-KNOWLEDGE.json; never treat it as the founder's full inventory.

## Reconciliation

- PR [#4](https://github.com/jussray/ULTRATHINK-/pull/4) merged at 894bea71d3d86fefa5674a3ede4723c45dcf7aaf. The codex skill on the inspected head documents v0.2.0 and 14 commands.
- PR [#5](https://github.com/jussray/ULTRATHINK-/pull/5) merged at b01661062692139b69df18d0f9c7543ca23c94f9; FutureYou/Me V10 source inspected.
- PR [#7](https://github.com/jussray/ULTRATHINK-/pull/7) merged at 5298173f7f4db9cc7b12ad159a0a1c9fa52bf879.
- juss-os v3.1.1 source observed; formal canonicalization remains UNKNOWN per acceptance.md.
- The December 2 onboarding inventory is historical, not current verification. Keep its receipt unchanged. Skills, Python scripts, conformance tests and a GitHub workflow were observed at the inspected head. Baseline push workflow query returned no runs; CI success remains UNKNOWN.
- No project launch, live runtime, authentication, billing, integration, deployment or outcome verified from this inventory.

## Refresh before acting

Run `python3 .claude/skills/juss-os/scripts/repo_knowledge.py` for fresh public metadata; the tool is read-only and prints to stdout. New repositories appear when GitHub returns them. A network error fails rather than presenting an old snapshot as fresh. Private data must not be written to a public repository; obtain separate authorization and use a private destination for any private inventory.

Treat saved metadata as STALE for decisions until refreshed. Before any target change inspect its actual default branch and exact SHA, repo agent instructions, current relevant PRs and checks, and the user-facing runtime when applicable. Preserve separate source, CI, deploy and runtime evidence; UNKNOWN is not a failure or a passing result. Reuse applicable existing PRs. Stop at the authorization or verification boundary.

## Founder-only repository knowledge

The server-side `FounderReader` in `.claude/skills/juss-os/scripts/founder_repo_knowledge.py` supports public and private repositories owned by the bound GitHub account. Each inventory or file read verifies the current bearer with FCR `/auth/me`, matches the immutable founder subject configured on the server, verifies GitHub `/user` against the expected owner, and checks repository ownership and read permission. Source reads resolve the current default branch to an exact commit before requesting a bounded UTF-8 file. No client-supplied role, repository owner, GitHub credential, provider URL or mutation is accepted. Secret-like paths are denied; source contents are still confidential and must not be forwarded or logged. Provider errors fail closed.

Server-only configuration: `ULTRATHINK_FOUNDER_SUBJECT` is the authorized founder account UUID; `ULTRATHINK_FOUNDER_GITHUB_TOKEN` is the founder-bound read-only credential. Do not commit values or attach either to public CI. The host must require the founder session, avoid caching/logging results and keep them in founder-only memory or authorized private storage. The reader never persists an inventory or grants write authority. No live server wiring or authenticated end-to-end request is claimed until observed. Non-owner and unlinked accounts remain excluded; visibility alone grants no access.

## Change receipt

Phase: IMPLEMENTATION. Write owner: ChatGPT. Target: fix/repo-knowledge-20261208. Baseline SHA above. Scope: refresh knowledge and prevent stale or private metadata from being treated as current public proof. Historical branch head 2be160d7e4db1403d21ae8c6912ece129cc986ad: [CI run 48014482576](https://github.com/jussray/ULTRATHINK-/actions/runs/48014482576) completed successfully, including conformance and receipt-integrity steps. Founder-reader changes require their own exact-head CI and live founder-session verification. No merge, deployment or formal kernel acceptance claimed. Rollback: revert the branch commits or decline the branch change.
