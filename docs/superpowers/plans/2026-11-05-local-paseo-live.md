# Local Paseo and live updates implementation plan

Goal: Verify the current worktree, support the installed macOS Paseo client, and deliver authenticated SSE invalidations with polling fallback.

Architecture: Reuse EventStore mutations and existing REST reads. One browser connection receives ready/change/heartbeat events, never credentials or conversation text. Reconnect triggers a full refresh of mounted views. Paseo remains a five-second upstream snapshot sync; this slice does not implement upstream token streaming, OIDC or retention.

Constraints: Preserve pre-existing worktree changes. No commit/push or test messages to unrelated live agents. Use isolated SQLite/Bridge fixtures for command tests. Retain unknown-delivery/idempotency and local archive semantics.

- [x] Baseline: run pnpm typecheck, test, validate and build. Save worktree snapshot outside repository.
- [x] Inspect installed macOS Paseo CLI/runtime and read-only list connectivity.
- [x] macOS discovery: add platform resolver tests in packages/api/src/paseo-installation.test.ts, observe failure, implement resolvePaseoInstallation in paseo.ts using the macOS Helper executable and bundled CLI. Preserve Windows defaults and explicit env overrides. Verify real list/inspect with no sends.
- [x] SSE backend: add packages/api/src/live.test.ts. Assert authentication, initial ready, committed writes, no events on rejected writes, snapshot/error change detection, no read-refresh feedback loop and disconnect cleanup. Add Store subscribeChanges/notifyChanged and GET /v1/live with coalesced change events and heartbeats. Reuse hono/streaming, bound pending notifications to one.
- [x] Browser client: add scripts/test-live-updates.mts for framing across chunks, bearer transport, shared connection, reconnect, watchdog and cancellation. Implement packages/web/src/api/live.ts, configure it in client.ts, integrate usePoll so SSE refreshes mounted views, concurrent invalidations queue one follow-up, fallback polling resumes on disconnect. No new dependency.
- [x] Validate: run targeted tests then typecheck/test/validate/build and persistence smoke. Run an isolated local API/Web preview with labelled fixtures; exercise updates and reconnect through the Vite HTTP proxy without touching live AI sessions. Browser visual acceptance is separately pending: no browser surface/window was available through the computer-use tool.
- [x] Update AGENTS.md, docs/session-control.md, docs/architecture.md, docs/roadmap.md and .env.example with verified behavior and limitations. Review diff against saved worktree baseline.


## Verification result (2026-11-05)

- `pnpm typecheck`, `pnpm test` (32 API + 20 web/state tests and Claude hook checks), `pnpm validate`, `pnpm build`, and `pnpm smoke:api`: passed. Optional skin emoji warnings predate this change.
- macOS Paseo 0.14.0: real list, exact identity binding, recent dialogue read and temporary local archive/restore passed; no upstream writes.
- Actual Vite proxy + authenticated API + production SSE client: mutation notification received in 63 ms in the local sample; forced disconnect, update during outage and reconnect/current-state recovery passed.
- Compared changes against the saved worktree snapshot; prior uncommitted changes retained. No commit or push.
- Pending acceptance: visual browser check (computer-use browser unavailable) and live AI message/permission round-trip in a dedicated test session. Existing isolated command fixtures pass. These are not claimed as live-verified.
