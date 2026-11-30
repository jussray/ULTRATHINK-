# Portable ULTRATHINK app adapter — integration contract

Status: AUTHORED specification, not installed or deployed.

## Load sequence
1. Resolve the app's authorized repository and runtime identity. Do not infer a binding from a product name.
2. Pin the accepted repository revision, read AGENTS.md, Juss OS and its acceptance record.
3. Load the one specialized skill needed for the request and the supplemental prompt library. Never register duplicate command owners.
4. Map model/provider capabilities to an explicit tool allowlist. If a required capability is unavailable, return BLOCKED rather than simulate success.
5. Validate action scope on the server before tools run. Commands are requests, not access tokens.

## Suggested request/response contract
Request: command, goal, target repository, branch, expected head, environment, allowed actions, evidence references, budget and approval reference.
Response: status (complete/incomplete/blocked), verified facts with source, inferred facts, unknowns, changed files, exact head, tests and scope, rollback, next gate and receipt reference.

Treat these as interface fields, not fabricated runtime endpoints. Client-provided permission claims must never be authoritative. Preserve the real authorization service, provider-specific adapters and application architecture.

## Public/private boundary
Public welcome and signup may remain visible; confidential prompts, private evidence, admin actions, provider keys and internal tool authority must remain server-side. Require authentication and resource-level authorization for protected actions. A public repository or login screen does not guarantee IP secrecy.

## Integration verification
- Confirm expected source revision and skill file identity.
- Exercise command routing without privilege escalation.
- Reject invalid scope, stale head, untrusted approval and missing tool.
- Confirm anonymous requests cannot reach protected data/actions.
- Preserve authorized user access and recovery.
- Read back the deployed version and independently observe the real path.
- Roll back to prior accepted revision if a required gate fails.

## Current host limitation
Prior Base44 readback showed no active GitHub connection for the two ULTRATHINK apps. Their individual repository bindings are not independently established. Do not create replacement repositories or overwrite the existing apps; restore the verified original connection before importing. This adapter can be used as the source-side handoff when the correct app binding is available.
