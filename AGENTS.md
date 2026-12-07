# Tampermonkey maintenance rules

- Read latest GitHub source, branch and release catalog before editing. Keep each script independent.
- Installable artifacts: scripts/<name>.user.js; optional source: src/<name>/; tests: tests/; docs: docs/ or existing legacy docs; tools: tools/; vendor: vendor/ with license.
- Preserve existing paths, branch history, @name, @namespace, storage keys, attribution and licenses. No branch deletion, force push or merge to main without approval.
- Develop independently; prepare release candidates based on the current release/userscripts head. Validate syntax, relevant tests, generated build consistency, metadata and exact diff. Publish approved candidates only after CI by fast-forwarding release/userscripts with an expected head. Never develop on the stable branch.
- Stable @updateURL and @downloadURL: https://raw.githubusercontent.com/kevinsmemo/tampermonkey-scripts/refs/heads/release/userscripts/scripts/<name>.user.js. Increment release version; keep source and generated files aligned. Provide both stable and fixed SHA installation URLs. Never reuse a published version.
- Preserve old Twitter feature-branch update URL during migration; avoid unverified pushes to that legacy update channel. Retain old commits for rollback; automatic rollback requires a new higher version containing previously validated content.
- Public repository: no private URLs, tokens, credentials or browsing data. Least privilege, local processing, authorized media only; no DRM or access-control bypass. Use synthetic or authorized public fixtures. Distinguish CI from live browser acceptance.
- Do not alter other scripts for a single-script task. Meta and Page Video Downloader remain separate.
