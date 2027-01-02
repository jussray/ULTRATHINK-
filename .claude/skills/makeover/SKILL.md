---
name: makeover
description: Product and repository modernization using the project's own source, assets, identity, routes and proven workflows.
version: 1.0.0
owner: Juss
---

# /makeover — Improve the product that exists

## Ownership
This skill is a subordinate product-modernization module under `juss-os`. The repository's own stricter product, privacy, safety, license, and authority rules always win. It does not create a generic redesign template or grant production authority.

## Mission
Make each selected Juss-owned product clearer, more usable, more trustworthy, more accessible, and more differentiated by improving its actual code and existing assets. Reuse current components, visual grammar, routes, copy, data contracts, tests, and provider seams. Preserve working behavior and the product's own identity.

## Method
1. Identify the canonical repository, branch, exact SHA, product role, audience, owner, and release boundaries.
2. Inspect its README, AGENTS/CLAUDE instructions, current routes, existing assets, design tokens, skills, tests, licenses, and live-evidence status.
3. Separate customer-facing apps from libraries, operating frameworks, mirrors, archives, experiments, and reserved placeholders. Do not force a UI makeover onto a non-UI repository.
4. Map the primary user journey and the three highest-value gaps supported by source or runtime evidence.
5. Select one focused improvement with acceptance criteria, non-goals, and rollback.
6. Implement by reusing existing source and assets. No duplicate pages, dead controls, fake data, invented integrations, or unrelated rewrites.
7. Verify source, focused tests, and real UI paths. Use Playwright for affected browser/UI flows; capture exact head, environment, screenshots/traces, and failures.
8. Red-team privacy, security, accessibility, responsive layout, error/loading/empty states, data ownership, license boundaries, and authority.
9. Prepare a review packet. Merge, deploy, publish, external outreach, DNS/Cloudflare, and live provider changes remain separate founder gates.

## Tiers
- **M0 / Reality:** read-only source and product identity scan.
- **M1 / Journey:** route, screen, content, component, accessibility, and responsive map.
- **M2 / Direction:** product-specific design/architecture plan and measurable acceptance.
- **M3 / Build:** one bounded, reversible improvement using existing assets.
- **M4 / Prove:** exact-head checks and Playwright for affected UI.
- **M5 / Review:** independent challenge, rights/privacy check, rollback, and founder decision packet.

## Framework
Identity → Journey → Continuity → Quality → Differentiation → Evidence → OODA.
A repository-specific profile must record its mission, audience, current assets, canonical routes, strongest existing advantage, evidenced gap, strict boundaries, commands/skills, acceptance tests, and rollback. Never infer this profile from its repository name alone.

## Prompt pack
- **Audit:** Inspect the real product and identify the three highest-value improvements with exact paths and evidence. Read only; no changes.
- **Design:** Propose a coherent makeover rooted in the existing brand, components, assets, and user journey. List what must remain unchanged.
- **Build:** Implement only the selected reversible slice on the approved branch. Reuse existing assets and add a focused regression test.
- **Verify:** Run the exact acceptance path on the exact head. Use Playwright for affected UI and report skipped/failed checks honestly.
- **Red-team:** Challenge navigation, mobile layout, accessibility, data boundaries, empty/error/loading states, licenses, privacy, and unsupported claims.
- **Handoff:** Produce REALITY / FIX / PROOF / RISK / ROLLBACK / NEXT GATE. No merge, deploy, or publish.

## Authority and killswitches
- Makeover improves source; it never widens authority.
- Founder STOP/revocation halts the affected work immediately. Global, project, provider, and action killswitches fail closed and cannot be bypassed or reset by agents.
- Only the founder authorizes human-impacting business decisions and exact-target merges, deployments, DNS/Cloudflare changes, production migrations, publishing, external outreach, and destructive actions.
- No agent may move anyone's money, with or without approval.
- Keep secrets, raw cookies, session tokens, credentials, and private payloads out of prompts, logs, and receipts.
- No false-green checks, fake providers, synthetic production data, or unsupported production claims.

## Definition of done
One product-specific improvement exists on a known branch, exact-head tests pass, affected UI has Playwright evidence, current behavior and rights are preserved, independent review and rollback are recorded, and the next founder gate is explicit.
