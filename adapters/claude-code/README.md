# Claude Code adapter (M2 PoC)

> For new installations use the metadata-only [native setup](../../docs/native-integrations.md). This directory is the legacy, optional transcript-capable HTTP adapter. Do not install both adapters for the same sessions.


Report Vivarium [`session.*`](../../docs/event-schema.md) events from [Claude Code](https://code.claude.com/docs/en/hooks) hooks into your self-hosted API (SQLite from M1).

## What you get

| Hook | Vivarium events | Notes |
|------|-----------------|-------|
| **SessionStart** | `session.start`, `session.log` | Uses hook JSON (`session_id`, `model`, `session_title`, `cwd`) |
| **SessionEnd** | `session.end` | Maps Claude `reason` → outcome |
| **UserPromptSubmit** | `session.state` (`running`), `session.turn` (`role: user`) | Redacted + truncated prompts |
| **Stop** | `session.turn` (`role: assistant`), `session.state` (`paused`) | A completed response is paused, not a request for human help |
| **Notification** *(opt-in)* | `session.state` (`waiting_input`) | Only exact `notification_type: permission_prompt` |
| **PostToolUse / PostToolUseFailure** *(opt-in)* | `session.state` (`running`) | Resumes status once the tool result arrives |

Hooks **always exit 0** and **fail soft** if Vivarium is down — your Claude session must never break.

State hooks run synchronously so an old background `Stop` process cannot start after a newer prompt and overwrite its running state. Ingest has a one-second network deadline; state hook commands have a three-second overall timeout including Node startup. A missed report is dropped silently. Reinstalling replaces previous async Vivarium entries while preserving other integrations.

## Limitations (read before prod use)

- **Transcript JSONL (M3.5)**: on **SessionEnd**, we best-effort parse `transcript_path` JSONL (`VIVARIUM_TRANSCRIPT_MAX_LINES`, default 400). May **duplicate** turns already sent via UserPromptSubmit/Stop.
- **Partial coverage**: tool blocks become `[tool:name]` text; no full argument payloads. Missing file → hooks-only transcript.
- **Stop hook skips** when `stop_hook_active` is true (continuations).
- Permission telemetry is optional and incomplete: `permission_prompt` usually fires after about six seconds without typing. It is absent when permission is resolved sooner. After approval, the display resumes at the tool result (or the next prompt), so a long approved tool can temporarily retain the waiting marker. A manual denial clears it at the next lifecycle signal, usually `Stop`. Ordinary `idle_prompt` reminders are ignored. These semantics follow the [official Notification reference](https://code.claude.com/docs/en/hooks#notification) and [PostToolUse reference](https://code.claude.com/docs/en/hooks#posttooluse), verified 2026-11-01.
- Requires **Node + tsx** from the Vivarium repo (`pnpm install` once at repo root).
- Set `VIVARIUM_SKIP_TRANSCRIPT=1` to disable JSONL ingest.

Env: `VIVARIUM_TRANSCRIPT_MAX_LINES`, `VIVARIUM_SKIP_TRANSCRIPT`, `VIVARIUM_MAX_TURN_CHARS`.

## One-time: Vivarium server

```bash
cd /path/to/vivarium
pnpm install
pnpm dev:api   # http://127.0.0.1:8787 — SQLite under ./data/vivarium.db
```

Optional auth: set `VIVARIUM_TOKEN` on the API and in `.claude/vivarium.env`.

## Install hooks (copy-paste)

From your **project** directory (where you run Claude Code):

```bash
bash /path/to/vivarium/adapters/claude-code/install.sh --project "$(pwd)"
# Optional permission-wait telemetry (also installs tool-result hooks):
bash /path/to/vivarium/adapters/claude-code/install.sh --project "$(pwd)" --with-permissions
```

This writes:

| Path | Purpose |
|------|---------|
| `.claude/vivarium.env` | `VIVARIUM_URL`, optional `VIVARIUM_TOKEN` (gitignore this file) |
| `.claude/vivarium.env.example` | Safe template to commit |
| `.claude/hooks/vivarium/*.sh` | Wrappers → Vivarium adapter scripts |
| `.claude/settings.local.json` | Merged `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `Stop` hooks; opt-in permission hooks |

Edit `.claude/vivarium.env`:

```bash
VIVARIUM_URL=http://127.0.0.1:8787
# VIVARIUM_TOKEN=your-token-if-api-requires-it
```

Restart Claude Code in that project. Run `/hooks` inside Claude Code to confirm Vivarium hooks are listed.

### Manual settings (if you skip `install.sh`)

Use [`templates/settings.local.fragment.json`](./templates/settings.local.fragment.json). Hook commands must be executable and point at `.claude/hooks/vivarium/…` wrappers (or absolute paths to this adapter).

Optionally also merge [`templates/settings.permissions.fragment.json`](./templates/settings.permissions.fragment.json). The installer preserves other integrations' hooks and avoids adding identical entries on reinstall. These telemetry hooks emit no stdout or permission decision; they never approve or reject tools.

Official hook names: **`SessionStart`**, **`SessionEnd`**, **`UserPromptSubmit`**, **`Stop`** — there is no `SessionStop` event.

### User-wide hooks

```bash
./install.sh --project "$(pwd)" --user
```

Copy the generated hooks block into `~/.claude/settings.json`, adjusting paths to your Vivarium checkout.

## Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `VIVARIUM_URL` | yes | API base URL, no trailing slash |
| `VIVARIUM_TOKEN` | no | Bearer token when API enforces auth |
| `VIVARIUM_AGENT_ID` | no | Override Agent card id (default: `claude-code:<project-folder>`) |
| `VIVARIUM_MAX_TURN_CHARS` | no | Max turn body size (default `8000`) |
| `VIVARIUM_TASK` | no | Fallback task string if Claude sends no `session_title` |
| `VIVARIUM_SOFT_FAIL` | no | Default soft-fail; set `0` to surface errors in CLI tools only |

Claude Code also sets `CLAUDE_PROJECT_DIR`, `CLAUDE_ENV_FILE`, etc. See [hooks reference](https://code.claude.com/docs/en/hooks).

## Dry-run (no Claude Code)

Posts a fixture `start → turns → end` session:

```bash
export VIVARIUM_URL=http://127.0.0.1:8787
pnpm dry-run:claude
# or from repo root:
pnpm --filter @vivarium/adapter-claude-code dry-run
```

Deterministic lifecycle fixtures without a live server or Claude Code:

```bash
pnpm --filter @vivarium/adapter-claude-code test:hooks
```

This checks running/paused/waiting transitions, continuation filtering, input without turn text, non-permission notifications, schema validation, and silent fail-soft subprocesses.

Query:

```bash
curl -s "$VIVARIUM_URL/v1/sessions" | jq
curl -s "$VIVARIUM_URL/v1/sessions/<session_id>" | jq
```

Full persistence smoke (API + SQLite + dry-run + restart):

```bash
pnpm smoke:claude
```

## Implementation notes

- Shell hooks delegate to TypeScript [`tools/hook-run.ts`](./tools/hook-run.ts) via `tsx`.
- Payloads are validated with `@vivarium/schema` before POST.
- Path redaction: `$HOME` → `~`, `/Users/*` and `/home/*` masked; common secret patterns stripped from text fields.

## Privacy

Do not log API keys in hook commands. Keep tokens in `.claude/vivarium.env` (local, gitignored). See [event schema — redaction](../../docs/event-schema.md).

## See also

- [docs/adapters.md](../../docs/adapters.md) · [docs/handoff.md](../../docs/handoff.md)
- [Repository README](../../README.md) · [CONTRIBUTING](../../CONTRIBUTING.md)
