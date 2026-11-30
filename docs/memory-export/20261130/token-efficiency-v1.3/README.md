# Token Efficiency v1.3 — exact source snapshot

Observed source: [FCR PR #1216](https://github.com/jussray/founder-control-room/pull/1216), candidate `4a2029bca89ab8d5bc7bc8c84b08fc7e1060cb08`. The PR was open at inspection. This snapshot preserves the five skill-local source files verbatim; it is not an accepted FCR merge, a native skill installation, or a performance benchmark. Its original frontmatter scope is intentionally unchanged. The FCR package.json is not imported because it belongs to a separate application.

Run from this directory with a compatible Node runtime:

```sh
node --test scripts/compare.test.mjs
node scripts/compare.mjs scripts/example.json
```

The included fixture is synthetic. Actual savings and comparative provider performance remain UNKNOWN. The verifier cannot grant promotion authority. No paid or private-data benchmark is authorized by this export.

Source blobs:
- SKILL.md: `013897360695d86c465c85d47c543ace38e98a1d`
- references/measurement.md: `9d95cdde8188eaf48f910767c7bee92aa2933b4f`
- scripts/compare.mjs: `49a4241b5ded15ce2072076fdcc3f0c41eab3e3f`
- scripts/compare.test.mjs: `aaf13ed9b59c03f514436f2ae405b4ffe63e9625`
- scripts/example.json: `8421ba5c90860ae26e215a7b0b8efa9370b8e0e5`
