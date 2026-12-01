# Juss Distribution Service (implementation)

A single authenticated Cloudflare Worker endpoint for council skills sourced from `jussray/ULTRATHINK-`. This directory does not alter the Juss OS kernel or the founder acceptance record. **Source is implemented, but no production endpoint, credential binding, or deployment is implied by the code.**

## Source of truth and canonicalization

- Default repository: `jussray/ULTRATHINK-`, branch `main` (currently a **public** repository). The Worker may also use a private repo if its scoped `GITHUB_TOKEN` can read it.
- Each response includes a full **repository commit SHA** (`sha` / `repo_sha`) that immutably pins `SKILL.md` *and all bundled references*, and `source_sha` for the `SKILL.md` Git blob.
- `juss-os` remains `draft` unless `acceptance.md` contains a matching `Founder-Canonicalized: <UTC timestamp> | v<version> @ <full SKILL.md blob SHA>` record and exactly one `Founder-Signature: <signature>` line. The signature must verify against a founder-controlled P-256 public JWK supplied separately through `FOUNDER_ACCEPTANCE_PUBLIC_JWK`. No private signing key belongs in the Worker, repository or chat.
- A merge record is **not** founder acceptance. The operator addendum is independently accepted but does not canonicalize the kernel.
- **Governance requirement:** protect `acceptance.md` and the separately provisioned verification key with founder-controlled permissions. Missing, malformed or mismatched signatures keep the kernel in `draft`, including on previously cached and pinned kernel responses. A repository record alone is not proof of authority.
- **Signing contract:** SHA-256 hash the UTF-8 JSON serialization of an object with `skill_md` first and `references` second, with reference filenames sorted lexicographically and `acceptance.md` excluded to avoid self-reference. Sign the UTF-8 JSON serialization of the array `['juss-founder-acceptance-v1', lowercaseRepository, 'juss-os', normalizedVersion, fullSkillBlobSha, lowercasePackageDigest, exactUtcTimestamp]` using ECDSA P-256/SHA-256. Encode the 64-byte IEEE P1363 signature as unpadded base64url. Verification reports `founder_signature_verified` and `signed_package_sha256`; no actual founder signature is created by these changes.
- Skills without explicit source status are conservatively returned as `draft`; `juss-os` legacy `metadata.version`/`metadata.status` are normalized without editing the kernel. Unsupported or malformed YAML is quarantined. The parser intentionally allows only the repository's narrow safe YAML subset, not arbitrary YAML language features.
- AF triggers are exactly `/afvideo`, `/makevideo`, `/MAKEVIDEO`, `/makeimage`, `/MAKEIMAGE`, `/advertise`, `/campaign`. Any non-AF `ULTRATHINK` triggers remain kernel-owned.

## Endpoints

All endpoints require auth except OPTIONS preflight (which exposes no data) and the GitHub webhook route (which requires raw-body HMAC):

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/skills` | Validated skill inventory with kernel status |
| GET | `/api/v1/skills/{name}/latest` | Current validated package |
| GET | `/api/v1/skills/{name}/sha/{40-char-repo-commit-sha}` | Immutable source snapshot |
| GET | `/api/v1/skills/{name}/version/{version}` | Resolved version binding |
| GET | `/api/v1/acceptance` | Kernel merge and founder-acceptance states |
| POST | `/api/v1/validate` | Compare status, trigger exact set, kernel boundary |
| POST | `/api/v1/invalidate` | Admin-authenticated main HEAD revalidation |
| POST | `/api/v1/webhooks/github` | GitHub-signed push-to-main revalidation |

A failed source refresh retains the last-known-good source revision, and `GET` responses include `X-Distribution-State: stale`. No rejected revision becomes current. Invalid skills are not served. The service logs diagnostic error codes, not response bodies or credentials.

Current contract validation fails closed on a degraded snapshot: `POST /api/v1/validate` returns HTTP 503 with `valid: false`, `stale: true`, the served repository SHA, and `X-Distribution-State: stale`. A request for an obsolete revision returns HTTP 409 without marking an otherwise healthy current snapshot degraded. `REVOKED_REPO_SHAS_JSON` is an optional provider-managed JSON array of full lowercase repository commit SHAs (default empty). Revoked revisions return HTTP 410 on refresh, current inventory, acceptance, validation, latest, version and pinned reads, including stale fallback; malformed configuration fails closed with HTTP 503. `REVOKED_PACKAGE_SHA256_JSON` optionally blocks content across revisions using the sorted-reference SHA-256 package digest defined above. Any revoked package blocks the containing snapshot, including historical and version reads. Malformed policy fails closed. Signed webhook bodies are fingerprinted and successful receipts are persisted in a repository/branch-scoped SQLite-backed Durable Object; duplicates return `duplicate: true`, `refreshed: false`. Failed attempts remain retryable. All HTTP, cron and cold-start refresh paths use the same serialized coordinator. Current release metadata, version bindings and successful webhook receipt are committed together in a SQLite-backed Durable Object transaction, after immutable snapshot caching and a second GitHub HEAD check. All current/version reads consult that object. KV cache propagation is not atomic; an absent snapshot is reconstructed from the exact pinned GitHub revision or the request fails. Exactly-once external GitHub requests and KV writes are not claimed.

## Deployment prerequisites and verification gates

Before production activation, independently provision the founder's public verification key and the revocation policy, and confirm unique council, admin and FCR credentials. Duplicate role credentials fail closed with HTTP 503. Key provisioning and actual founder signing remain separate authorized operations; do not substitute a test key.

1. Confirm the configured KV and rate-limit namespace bindings and the `RELEASE_COORDINATOR` Durable Object binding against the authorized target environment. Apply the `release-coordinator-v1` migration in staging and verify replay behavior there before production rollout. Before the first coordinated release, freeze the old publisher, inventory/reconcile all legacy KV version keys against an authoritative backup, and verify the coordinator imports the complete set. Legacy KV listings are eventually consistent; missing historic version entries cannot be discovered from the listing alone. Configuration alone does not establish a deployed binding.
2. Add **Worker secrets** using your organization's approved secure process: `GITHUB_TOKEN` (fine-grained, read-only contents, scoped to the authoritative repo), `COUNCIL_API_TOKENS_JSON` (JSON object mapping council client IDs to unique 24+ character service tokens), `ADMIN_API_TOKEN` (separate), and `GITHUB_WEBHOOK_SECRET` (separate). Never commit values or put them in build artifacts.
3. Optionally configure `ALLOWED_ORIGINS` (comma-separated exact HTTPS browser origins). Model-to-server clients normally do not need CORS. **Never embed council bearer tokens in browser-side JavaScript.**
   - Optional FCR inventory-only integration: provide a separate provider-held `FCR_DISTRIBUTION_CLIENT_TOKEN` (minimum 24 characters, no whitespace) on **this** Worker and the identical value under `FCR_DISTRIBUTION_READ_TOKEN` on the canonical FCR Worker. This distinct credential authorizes only `GET /api/v1/skills`; it never grants access to skill bodies, acceptance, validation, invalidation, or webhooks. **Do not change, export, or replace `COUNCIL_API_TOKENS_JSON`**. The names are declarations only; secure provisioning and authenticated production proof remain separate gates. No URL- or caller-supplied token may be persisted to public source.

4. Configure GitHub push-to-main webhook endpoint with `application/json` and the exact matching webhook secret. The webhook is invalid unless `X-Hub-Signature-256` HMAC verifies over the raw body. Configure the Worker route/custom domain separately after explicit deployment approval.
5. Use a deployment gate: check the source file version, Node tests, Wrangler dry-run, and a served URL bound to the deployed SHA. Do not cut over council clients without authenticated and unauthorized real-path checks.

## Caching and safety

- Every GitHub refresh revalidates the source commit SHA, trees, frontmatter, reference dependencies, AF trigger contract and kernel binding. Publication writes immutable snapshots first, then transactionally updates the authoritative `release:state`, version index and webhook receipt. A failure preserves the prior published release and marks it degraded.
- Version reuse with changed executable skill/reference package content fails; the acceptance record is explicitly excluded from package identity, so approval alone does not require a new version.
- KV is eventually consistent across Cloudflare locations. The coordinator owns the authoritative release index; mutable KV pointers are not read after initial version migration. Exact-SHA cache misses are rehydrated or fail closed rather than silently serving a different revision. Provider-level atomicity and live latency still require staging verification.
- The last successful release pointer remains in `release:state` on a rejected refresh; historic KV entries are retained, not deleted. Pinned SHA remains immutable, even when a newer revision is rejected.
- The rate-limit binding enforces 1000 requests/minute per IP **per Cloudflare locality**; this is not a global abuse-control guarantee. Production should add Cloudflare WAF/rate rules as appropriate.
- Use HTTPS only. All skill-body and acceptance responses use `Cache-Control: private, no-store` to avoid browser/CDN storing sensitive responses. Do not whitelist `*` for CORS.
- Hourly scheduled refresh helps recover from missed webhooks.

## Local verification

Run `node --check src/worker.mjs && npm test` inside this directory. Tests use Node's built-in runner with a bounded, mocked GitHub API + KV, exercising auth, acceptance, immutable pinning, webhook signatures, bad-source rollback, conservative normalization and rate-limit failure.

A separate Playwright API smoke check is supplied in `test/playwright-smoke.py`, using the local HTTP harness `test/dev-server.mjs`. It tests the **local mocked API**, not an actual Cloudflare deployment. A production Playwright check still requires the real deployment URL, SHA and secrets.

## Rollback

Do not delete canonical records. For a bad deploy, roll back the Worker deployment to the previous release. For a bad repo refresh, preserve `release:state` and the immutable cache, diagnose the rejected SHA, then publish only a validated source revision. If a version identity changed, increment the skill version. The service cannot and must not reverse founder acceptance itself.
