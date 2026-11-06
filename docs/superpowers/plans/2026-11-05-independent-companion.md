# Independent Companion Implementation Plan

> **For agentic workers:** Execute this approved plan task-by-task in the current milestone branch. Preserve the existing dirty workspace; the baseline is snapshotted outside the repository. No commit, publication, or modification of the user's live agent configuration is part of validation.

**Goal:** Run Vivarium independently of Paseo/Magpie, collect Claude Code and Codex lifecycle events with reversible native hooks, and distribute one local process serving the UI.

**Architecture:** Preserve SQLite, event projections and the scene UI. Introduce a small connector interface with explicit capabilities, local metadata-only hook spooling and a CLI for install/doctor/uninstall. Optional Magpie telemetry does not manufacture lifecycle or control authority.

**Tech Stack:** Existing TypeScript/Hono/React/SQLite; dependency-free Node.js CLI and hook emitter.

## Global constraints

- Node.js 20+; no model credentials required; loopback by default.
- Hooks write a local queue, exit 0 and emit no model-visible output. No network in hooks; no transcript or prompt collection in the default native adapter.
- Core works without Paseo or Magpie. Control requires an explicit verified binding.
- Preserve existing groups/databases and tests. Personal groups become an explicitly loaded example.
- Native hook installation defaults to a preview; `--apply` is explicit configuration mutation. Back up existing JSON and remove only exact owned handlers on uninstall. Do not change provider settings, prompts, or hook trust.
- Artifact packaging is platform/Node-ABI-specific until cross-platform builds are verified; do not claim a signed desktop installer or an npm publication.

## Task 1 — Generic connectors and project defaults

Files: `packages/api/src/{connectors,app,index,paseo,store,migrate,lines}.ts`, `packages/schema/src/index.ts`, `examples/product-lines.json`, connection UI and API types.

- [x] Test a fresh database has only Inbox; explicit example seeding and existing records survive reopening.
- [x] Export a connector contract (descriptor, list/connect/control/act/sync); dispatch control by persisted connector identity, never telemetry names.
- [x] Test metadata-only sessions have no control and unknown connectors are rejected.
- [x] Add optional event IDs with SQLite deduplication and optional project metadata for exact automatic grouping. Test replay and same-name projects.
- [x] Change the connection UI to select native sources or optional Paseo; render controls by capabilities.

## Task 2 — Native hooks and reversible setup

Files: `scripts/vivarium.mjs`, `scripts/lib/{native-hooks,setup}.mjs`, `packages/api/src/collector.ts`, `scripts/test-native-hooks.mjs`.

- [x] Test Claude/Codex lifecycle payloads produce only allowlisted metadata; malformed/oversized input is fail-soft.
- [x] Namespace identity by installation/tool/native session; after explicit SessionEnd, resume uses a new run identity. Compact preserves identity. Stop means paused, not completed.
- [x] Spool atomically with bounded input and queue; collector replays in order, quarantines invalid records, removes only after ingestion. Event IDs prevent crash replay duplication.
- [x] Preview/install/doctor/uninstall supports user and project JSON config, exact ownership, backups and idempotent setup. Codex trust remains user-managed.
- [x] Validate all configuration operations against temporary homes, including shell metacharacters and existing third-party hooks.

## Task 3 — Independent runtime and portable distribution

Files: `packages/api/src/{index,server}.ts`, `scripts/{vivarium,package-release}.mjs`, `package.json`, `.gitignore`.

- [x] Start one process serving API, SSE, built web and collector; default to loopback and stable local data directory. Preserve API-only developer startup.
- [x] Test UI assets, API errors, startup/shutdown, queue restart recovery, authentication and same-origin controls through real HTTP.
- [x] Build a portable archive containing compiled code, UI, hooks, Paseo bridge and production dependencies. Extract elsewhere and smoke-test without checkout dependencies.

## Task 4 — Optional Magpie and documentation

Files: optional Magpie connector, connection UI, tests, `README.md`, `docs/{architecture,adapters,roadmap,routing,session-control}.md`, `AGENTS.md`.

- [x] Add explicit read-only Magpie discovery/usage access through documented APIs with timeout. No provider configuration changes, body forwarding, inferred session states or arbitrary URL proxy.
- [x] Test Magpie absence, incompatible responses, metadata filtering and no state changes.
- [x] Document source/version support and Codex hook trust, default privacy, exact commands, platform limitations and remaining desktop/App Server work.
- [x] Run typecheck, tests, build, plugin validation, API smoke and extracted-artifact smoke. Review the delta against the saved baseline.


## Execution evidence

- Implemented the four tasks without changing the user's live Claude/Codex configuration, sending AI prompts, committing or publishing.
- `pnpm typecheck`: passed. `pnpm test`: 39 API tests, 20 UI/state/stream tests, 8 native integration tests plus the legacy hook suite passed.
- `pnpm validate`: passed with existing optional Mint emoji warnings. `pnpm smoke:api`: passed.
- `pnpm package:release` produces a macOS ARM64 Node ABI 127 archive and SHA-256; extracted-archive smoke verifies page/assets, offline native queue, restart, observation-only capabilities and uninstall from outside the checkout, with unavailable optional upstream paths.
- Read-only local Magpie 0.1.2901 discovery/usage schema verified. Installed Claude Code 2.1.296 / Codex CLI 0.162.0 were detected by doctor, not enrolled or claimed as end-to-end host-verified.
- Release gates deliberately remain: host hook review/trust and real delivery, visual browser acceptance, other platforms/Node ABIs, signed desktop packaging/public release. App Server control and Magpie embedding remain separate future capabilities.

## Follow-up acceptance — 2026-11-06

The user subsequently authorized project-only native integration and real-host acceptance. This extends the original fixture-only validation scope; global tool/provider settings remain unchanged.

- Claude Code 2.1.296 delivered real SessionStart, UserPromptSubmit, Stop and SessionEnd events during one no-tool prompt. No prompt or answer was collected by the native adapter. SessionEnd remained `unknown`, without inventing task success.
- Browser inspection confirmed one animal for the session and observation-only controls. Browser archive succeeded; API restore and exact session persistence after restarting the companion succeeded.
- Project-only Claude uninstall removed all seven owned handlers; reinstall and doctor succeeded. Existing fixture tests cover preservation of unrelated hooks.
- Fixed visible copy: project-group terminology, automatic synchronization, missing-model and unknown-outcome labels. Typecheck and build passed.
- Codex CLI 0.162.0 project hooks passed real host acceptance. With explicit user authorization to operate the review, verified the seven project commands and installed emitter, then enabled them through the normal Codex Hooks review screen. All seven trust records were persisted by Codex; no bypass flag or direct trust-record edits were used.
- A real no-tool `codex exec` prompt delivered SessionStart → UserPromptSubmit → Stop → SessionEnd. Assertions verified paused/running/paused/closed states, outcome `unknown`, no prompt/answer in stored events and the same project group as Claude Code. Archived the empty setup-only session locally; retained the actual test session for inspection.
- Real permission waits/resume, other platforms, signed desktop packaging and public release remain open gates.
