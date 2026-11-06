# Adapters

The recommended Claude Code / Codex setup is the metadata-only [native integration](native-integrations.md): local queue, no model configuration changes, reversible CLI setup. It does not use `VIVARIUM_URL` or an HTTP token.

The remaining sections document the **legacy/custom HTTP adapters**. Do not install the legacy Claude adapter alongside the native emitter. These are harness-specific shims that POST Vivarium **`session.*`** events to the ingest API. All adapters share:

| Variable | Description |
|----------|-------------|
| `VIVARIUM_URL` | API base (required), e.g. `http://127.0.0.1:8787` |
| `VIVARIUM_TOKEN` | Optional Bearer token |

Schema: [@vivarium/schema](../packages/schema) · HTTP: `POST /v1/events`

## Overview

| Harness | Package | Integration style | Dry-run |
|---------|---------|-------------------|---------|
| **Claude Code** | [adapters/claude-code](../adapters/claude-code) | Session/turn state hooks; opt-in permission notifications (fail-soft) | `pnpm dry-run:claude` |
| **Grok Bot** | [adapters/grok-bot](../adapters/grok-bot) | CLI `report` subcommands from bot routines | `pnpm dry-run:grok` |
| **Paseo** | [adapters/paseo](../adapters/paseo) | Real local client bridge for conversation/control; legacy snapshot fixtures | `pnpm dry-run:paseo` |

## Quick demo (web UI)

```bash
pnpm dev:api
pnpm dev:web
pnpm dry-run:claude
pnpm dry-run:grok
pnpm dry-run:paseo
```

Open http://127.0.0.1:5173. The home is **product lines**, not a flat session dump. Dry-run fixtures use harness-scoped ids (`claude-code:dry-run`, …) and land in **待分拣** unless the task contains a line tag such as `#天眼`. Set `VIVARIUM_AGENT_ID=tianyan` when the adapter should name a real line. Routing: [routing.md](./routing.md).

## Claude Code

Hook-based; installs into `.claude/settings.local.json`. See [adapters/claude-code/README.md](../adapters/claude-code/README.md).

`UserPromptSubmit` reports `running`, `Stop` reports `paused`, and `SessionEnd` remains terminal. Optional `install.sh --with-permissions` reports `waiting_input` only for explicit permission notifications and resumes at a tool result. Ordinary response completion and idle reminders never imply human intervention. Run `pnpm --filter @vivarium/adapter-claude-code test:hooks` for deterministic fixtures without a live server.

## Grok Bot / Temporal-style agents

Use the CLI from worker code (no IDE hooks):

```bash
export VIVARIUM_URL=http://127.0.0.1:8787
pnpm --filter @vivarium/adapter-grok-bot report start --task "My job" --session-id run-42
pnpm --filter @vivarium/adapter-grok-bot report turn --session-id run-42 --role assistant --content "Done"
pnpm --filter @vivarium/adapter-grok-bot report end --session-id run-42
```

Webhook/cron: `report post --json '[{...}]'`.

Details: [adapters/grok-bot/README.md](../adapters/grok-bot/README.md).

## Paseo

1. **Dry-run / CI**: `pnpm dry-run:paseo` (mock snapshot).
2. **Fixture file**: `pnpm --filter @vivarium/adapter-paseo ingest --file fixtures/mock-run.json`.
3. **Real AI connection**: use **连接 AI** in the sidebar. The server uses the installed Paseo client for exact agent binding, recent conversation, replies, and per-request question/permission responses. See [session-control.md](./session-control.md).

The older `poll` command still targets an illustrative `/v1/runs` contract; it is not used by the real connection. The live bridge uses existing local Paseo credentials and was verified on Windows Paseo 0.11.4.

## Privacy

Redact paths and secrets before POST. Adapters should not send API keys or tokens in event payloads.

See also [plugins.md](./plugins.md) · [handoff.md](./handoff.md) · [architecture.md](./architecture.md) · [event-schema.md](./event-schema.md).
