# Native integrations and standalone runtime

Vivarium is a local companion. Claude Code and Codex continue to use their existing model/provider settings and launch commands. The default native adapters collect lifecycle metadata only. Paseo and Magpie are optional.

## Run

Source checkout (Node.js 20+, pinned pnpm 9.15.0):

```sh
pnpm install
pnpm build
pnpm start
```

A portable release archive already contains the compiled UI/API and production dependencies. Extract it into a permanent directory, then run:

```sh
node scripts/vivarium.mjs start
```

Open `http://127.0.0.1:8787`. One foreground process serves UI, REST, SSE and the queue collector. Ctrl-C stops it. Nothing registers a login item or daemon. The CLI defaults to `~/.vivarium`; use `--data-dir PATH` or `VIVARIUM_HOME` to choose another directory. Use the same directory for `start`, `connect`, `disconnect`, `doctor` and `examples`. An optional `VIVARIUM_DB_PATH` overrides only the SQLite path, not the hook queue location.

The older developer `pnpm dev:api` retains its cwd-relative DB path and supports `VIVARIUM_HOSTNAME`; it is not the default standalone entry. Existing databases are migrated additively to v5; no existing project groups are removed. To use an existing DB in standalone mode, explicitly point `VIVARIUM_DB_PATH` at that file. A process lock prevents two collectors from draining the same data directory. Stale locks are reclaimed only when their process no longer exists.

## Connect / disconnect

Preview then apply one source (do not install both old legacy Claude adapter hooks and the new native hooks):

```sh
node scripts/vivarium.mjs connect claude-code
node scripts/vivarium.mjs connect claude-code --apply
# or
node scripts/vivarium.mjs connect codex
node scripts/vivarium.mjs connect codex --apply
```

Default locations are `~/.claude/settings.json` and `~/.codex/hooks.json`, respecting `CLAUDE_CONFIG_DIR` / `CODEX_HOME`. To install only for one project, add `--project /path/to/project`: Claude uses `.claude/settings.local.json`; Codex uses `.codex/hooks.json`. Project hooks contain absolute local paths and should not be committed. Choose user scope or project scope, not both for the same source.

Preview prints only Vivarium's patch, never existing settings or credentials. Apply backs up changed JSON beside the file, merges owned handlers, copies a standalone Node emitter into the data directory, and records exact ownership. Repeated unchanged installs do not duplicate handlers. Edited owned handlers and overlapping user/project installations are rejected before mutation. Malformed or symlinked config files are rejected instead of overwritten. Provider, model, prompt and permission settings are untouched.

Restart Claude Code and inspect `/hooks`. For Codex, **review and trust the new hooks in `/hooks` or the desktop Hooks settings**. Vivarium does not alter trust records or use bypass flags. Project trust and administrator policy can prevent hooks from running. Codex cloud orchestration does not execute local command hooks; this adapter targets supported local execution, not every interface labelled Codex.

For project-only Codex setup, launch `codex -C /path/to/project`, review folder trust, then review the seven Vivarium handlers from that project's `.codex/hooks.json`. Trusting existing user-level hooks is separate and does not enable project hooks. The Vivarium command contains `native-hook.mjs`. A successful model reply or an `installed: true` doctor result does not prove event delivery; confirm a new Codex session appears in Vivarium.

```sh
node scripts/vivarium.mjs doctor
node scripts/vivarium.mjs disconnect codex
node scripts/vivarium.mjs disconnect codex --apply
```

Use the same `--project` and `--data-dir` as installation when disconnecting. Uninstall removes only exactly matching owned handlers, preserves other settings and subsequent additions, and makes a backup. Edited handlers are retained and reported; do not restore an old whole-file backup over newer settings. Local observations/databases are retained. The emitter is retained for other scopes or user-edited handlers; after all scopes are disconnected, its data directory can be removed manually if desired. Moving/removing Node requires rerunning connect to update the command path.

## Signals and privacy

| Hook | Normalized result |
| --- | --- |
| SessionStart | Session metadata; initial startup/resume shown paused until work begins; compact preserves current state |
| UserPromptSubmit | Running; the first non-slash prompt of an untitled session is kept (80 characters) as its name, later prompts are discarded |
| PermissionRequest | Waiting for input; permission payload discarded, no decision returned |
| PostToolUse / Claude PostToolUseFailure | Activity/resolution signal; parameters/results discarded |
| Stop | Paused response, not successful task completion; recursive stop hooks do not infer completion |
| Codex Interrupt | Paused |
| SessionEnd | Closed with outcome `unknown`, not a guessed success |

The emitter emits no stdout/stderr or model context and always exits 0. It does no network reads. To label sessions it reads only the session name the host already shows: Claude Code's `custom-title`/`ai-title` records in the transcript, or Codex's `thread_name` in `~/.codex/session_index.jsonl`; only bytes appended since the previous hook are scanned, and only those records are parsed. It accepts at most 1 MiB of stdin, enforces a 1.5-second read deadline, and uses host hook timeouts of 3 seconds. Normal handlers run synchronously only for the short local write, preserving ordering; no background model-context output is used.

Queue records contain allowlisted event metadata (source, model, project name, session name, home-redacted cwd, installation ID, timestamps, states). The session name (a `/rename` title, else the host's automatic title or Codex thread name, else the first prompt, at most 80 characters) is sent as the session task, like the host's own session list; other prompt text is not kept. Apart from that name, no prompt, answer, tool input/output, credentials, transcript path, raw hostname or raw native session ID is stored by this adapter. This is metadata-only, not full conversation replay. The legacy Claude adapter remains an opt-in transcript-capable path with separate behavior; existing installations are not silently upgraded.

Identity uses installation + source + hashed native session ID + run ID. Matching cwd does not merge sessions. Project keys hash the exact cwd and installation, so different tools share a project, while equal directory basenames do not collapse unrelated projects. This version groups exact directories, not Git roots/worktrees automatically. SessionEnd followed by explicit SessionStart/resume produces a new run; compaction retains the run. A crash without SessionEnd is not reported as completion.

PermissionRequest lacks a tool-call ID in the native contracts. The emitter retains only a local opaque digest of turn/tool/input to match an unchanged tool result; different result IDs do not leave the session stuck waiting. If another hook rewrites the tool input, correlation can remain unresolved until a later explicit Stop/new prompt. Concurrent indistinguishable calls cannot be precisely resolved by this protocol.

Queue files are atomically published and drained in order. Every event has a persisted unique ID, so replay after a commit-before-delete crash is harmless. Invalid files are quarantined under `queue-rejected`. Queue backlog is bounded at 10,000 files; overflow, malformed/oversized input, lock contention and disk errors drop observations without interrupting the agent. This is best-effort observation, not an audit log. Dead process locks are recovered after 10 seconds. Quiet or missing telemetry is not an inferred approval request.

## Optional sources

- **Paseo**: choose it in the connection panel and explicitly bind an existing remote session. Only that binding enables advertised reply/permission capabilities. Telemetry never grants control. Current bridge packaging/discovery limits are in [session-control.md](session-control.md).
- **Magpie**: select it and click “读取本机用量”. Vivarium checks `/api/hello`, then reads `/v1/magpie/usage` through loopback. Only version, period, call/error counts, input/output tokens and cost are exposed. It neither proxies model requests nor changes provider configuration. `VIVARIUM_MAGPIE_PORT` overrides the port; otherwise read only `port` from the documented settings file, default 3425. No account/provider keys, request bodies or session lists are forwarded. No lifecycle inference or speculative cross-source identity merge. This is an independent connector, not an embedded Magpie plugin page.

## Compatibility and validation

| Surface | Validation / boundary |
| --- | --- |
| Native emitter | Fixture lifecycle payloads for both tools, subprocess execution, privacy, offline queue, restart replay and exact install/uninstall tested |
| Claude Code host | macOS 2.1.296: real no-tool prompt delivered SessionStart → UserPromptSubmit → Stop → SessionEnd; session appeared in the browser, with observation-only controls. Project-only uninstall/reinstall verified. Real permission waits and resume remain unverified |
| Codex host | macOS CLI 0.162.0: after normal host review of seven project hooks, a real no-tool `codex exec` delivered SessionStart → UserPromptSubmit → Stop → SessionEnd. Verified paused/running/paused/closed states, outcome `unknown`, metadata-only events and shared project grouping with Claude Code. Real permission waits and resume remain unverified |
| Automatic setup | macOS/Linux shell format; executed on macOS with paths containing spaces, quotes and shell metacharacters. Windows apply is explicitly unsupported |
| Standalone UI/API | Real loopback HTTP, auth, same-origin writes, SSE and shutdown tested. On 2026-11-06, a real Claude session was archived in the browser, restored through the API and retained unchanged after restarting the local companion |
| Magpie | Read-only discovery/usage checked on local 0.1.2901; absent and incompatible responses have isolated fallback |
| Paseo | Existing Mac 0.14.0 read-only verification retained; control writes remain fixture-tested |

Official contract references (checked 2026-11-05): [Claude Code Hooks](https://code.claude.com/docs/en/hooks), [Codex Hooks](https://learn.chatgpt.com/docs/hooks), [Codex App Server](https://learn.chatgpt.com/docs/app-server), [Magpie integration](https://usemagpie.ai/docs/integrate). App Server control and Magpie plugin embedding are separate future integrations.

## Distribution and security boundaries

```sh
pnpm package:release
```

Creates `releases/vivarium-<platform>-<arch>-node<ABI>.tar.gz` plus SHA-256. The archive includes production dependencies and audits symlinks so they cannot point back to the checkout. `better-sqlite3` is native: use the matching OS/CPU and Node ABI listed in `release.json`. Build on each target before publishing; this is not a universal binary, signed desktop installer, npm publication or automatic updater. Release artifacts are ignored by Git.

Standalone binds loopback and rejects non-loopback Host values. Optional `VIVARIUM_TOKEN` protects APIs; set it in the service environment and enter the token in the connection panel when prompted (stored only in that tab's session storage). Never bake a real token into a distributed Vite bundle. Browser writes/read requests from other origins are rejected except explicitly configured development/control origins. Native queue collection does not carry HTTP credentials.
