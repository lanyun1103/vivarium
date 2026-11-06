# Architecture

Vivarium (活体台) is a **self-hosted**, harness-agnostic platform for Agent **lifecycle visibility** and **chat observability**. It does not replace your harness; hooks and adapters report structured events to a central server. The web UI renders cute Agent cards, step progress, logs, and transcript replay. **Handoff** packages context so the same conversation can continue on another harness.

## Independent companion (current)

The standalone CLI serves compiled web assets, REST, SSE, SQLite and native queue collection in one loopback process. It has no required dependency on Paseo, Magpie or a model provider. `scripts/lib/native-hooks.mjs` is a dependency-free, metadata-only emitter for Claude Code and Codex; `packages/api/src/collector.ts` drains its bounded local queue. The older HTTP adapters remain supported.

`connectors.ts` defines capabilities and dispatches commands by persisted verified connector bindings. `app.ts` has no Paseo dependency; `server.ts` composes the optional Paseo implementation. Hook-only sessions expose no command channel. Magpie is an explicit read-only usage source with no lifecycle synthesis. Native project metadata creates stable groups by exact directory identity; user-created groups and manual locks remain supported. Schema v5 adds event replay deduplication and connector-qualified remote identities.

Setup, lifecycle semantics, install/uninstall and distribution details: [native-integrations.md](native-integrations.md). Magpie embedding, Codex App Server control, signed desktop builds and cloud storage remain future work.

## High-level flow

```mermaid
flowchart LR
  subgraph harnesses [Harnesses]
    CC[Claude Code]
    GB[Grok Bot]
    P[Paseo / others]
  end
  subgraph adapters [Adapters / hooks]
    H[POST /v1/events]
  end
  subgraph vivarium [Vivarium server]
    API[Ingest API]
    STORE[(SQLite)]
    WEB[Web UI]
  end
  CC --> H
  GB --> H
  P --> H
  H --> API --> STORE
  WEB --> API
```

## Components

| Layer | Role |
|-------|------|
| **Schema** (`@vivarium/schema`) | Canonical event + transcript + handoff types (Zod). |
| **SDK** (`@vivarium/sdk`) | Small client: authenticate, batch POST events. |
| **API** (`@vivarium/api`) | Ingest + query. **M7:** `agents` table, light router on `session.start`, `POST /v1/brain/suggest`. |
| **Web** (`@vivarium/web`) | React workspace. A scene plugin visualizes product-line agents; a complete roster and theme-only list fallback remain available. Selecting a line drills into sessions, steps and transcript. |
| **Plugins** | Manifest + slots (theme, emoji, avatar, optional scene world, future adapters). Switching atomically replaces the contribution. |
| **Adapters** | Claude Code hooks (M2); more harnesses later. |

Storage details: [storage.md](./storage.md).

## Product model

- **Project/group** = a lasting workspace grouping. The legacy DB/API field remains `agent_id`; fresh databases seed only `inbox`. Personal sample policies live in `examples/product-lines.json` and are imported explicitly.
- **Session** = one harness run. It always hangs under a real `agent_id`. The same line can have many sessions on many harnesses.
- The id an adapter sends on `session.start` is a **hint** (`reported_agent_id`). Values like `claude-code:dry-run` are not product lines.
- A **light router** classifies that hint plus cwd / `#tags` / task keywords once at ingest. Low confidence goes to `inbox`.
- The **brain** reads a line later: progress in plain language, and suggestions (`reassign` | `nudge` | `summary` | `handoff`). It does not call the harness.

See [routing.md](./routing.md).

## Session model

- Events are **append-only** in SQLite (`events` table). The stored payload keeps the adapter’s original `agent_id`.
- Session metadata is denormalized in `sessions`, including the routed product-line id.
- **Transcript** is derived from `session.turn` events ordered by event `id` (and `session.step` merged by `step_id` for current step view).
- The zoo home visualizes **product lines as rows and sessions as animals**. Selecting an animal opens that exact session without leaving the overview. Selecting a row title opens the line summary. Flat “all sessions” is a secondary filter. Older habitat packs retain their aggregate-agent view.

## Privacy

- Never send API keys, OAuth tokens, or `.env` contents.
- Prefer **workspace-relative** paths; if you must send `cwd`, document redaction in the adapter (e.g. replace `$HOME` with `~`).
- Handoff payloads reference a **transcript_ref** on the server rather than duplicating secrets.

## Plugin host (sketch)

Inspired by DeepSeek Harness “everything is a plugin”:

1. Load `manifest.json` (id, version, `provides`, `slots`).
2. Register contributions into named slots (e.g. `theme.default`, `emoji.semantic.*`).
3. On unload, run plugin `cleanup` and revert slot overrides.

See [plugins.md](./plugins.md).

The declarative `scene.world` slot supplies background/character assets, percentage placements, state motions and optional scene language. It supports habitat and lane layouts. Zoo World uses lanes and supplies house/warehouse endpoints. Session IDs preserve each animal's identity and animation position across polling. Explicit runtime states distinguish running, paused and waiting_input; silence never implies human intervention. Running without any activity for ten minutes becomes uncertain, while explicit paused/waiting states remain intact. Packs do not execute scripts or alter ingest. Missing or invalid scene resources fall back to the neutral list view.

## Deployment notes

- **Local dev**: SQLite file (`VIVARIUM_DB_PATH`, default `./data/vivarium.db`).
- **Single binary / Docker**: API + static web assets; mount a volume for `data/`.
- **Edge (future)**: D1 for the same tables; R2 for large transcript blobs; Workers for API.

See [roadmap.md](./roadmap.md) for milestone status.


## Explicit Paseo command channel

Reporting adapters remain telemetry-only. A separate server-owned Paseo connection now binds a local Session to an exact upstream agent and exposes deliberate user replies and per-request decisions. Only connected sessions receive these capabilities. The installed client authenticates locally; the browser never receives daemon credentials. Upstream snapshot refresh is every five seconds. The API publishes committed changes through authenticated `GET /v1/live` SSE; the browser shares one stream, refreshes existing REST views on ready/change, and falls back to polling when disconnected. Connected views retain a 60-second reconciliation read. Identical upstream snapshots do not generate notifications. This is single-process invalidation, not upstream token streaming or cross-worker pub/sub. Local session archive does not archive or interrupt the upstream agent. See [session-control.md](./session-control.md) for protocol, origin configuration, delivery receipts and tested version.
