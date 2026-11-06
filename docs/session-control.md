# Session archive and real AI control

Choose **连接 AI** in the sidebar, select the optional **Paseo** source, then an existing local Paseo agent and project group. This explicitly binds `paseo:<remote UUID>` to the exact upstream agent. Clicking its animal opens recent real conversation, a reply composer, and any pending questions or permission requests.

The connection uses the client bundled with the installed Paseo desktop app. Windows desktop discovery and live read access were verified with Paseo **0.11.4**; macOS discovery, identity binding, recent conversation reads and local archive/restore were verified with **0.14.0** on 2026-11-05 using a temporary database. No live prompts or permission decisions were sent during that verification. This is a version-dependent client integration, not the hypothetical `/v1/runs` API used by the older mock adapter. Re-check compatibility when upgrading Paseo. Other installs require explicit runtime/client paths and have not been verified.

## Server configuration

Windows defaults to `%LOCALAPPDATA%/Programs/Paseo/Paseo.exe` and its bundled `@getpaseo/cli/dist` directory. macOS defaults to `/Applications/Paseo.app/Contents/Frameworks/Paseo Helper.app/Contents/MacOS/Paseo Helper` and `Contents/Resources/app.asar/node_modules/@getpaseo/cli/dist`. The Helper follows the installed CLI launch convention; it does not launch the main desktop window. Custom installs, including `~/Applications`, require explicit overrides. The bridge process runs with `ELECTRON_RUN_AS_NODE=1`, hidden, without a shell. JSON enters through stdin; user replies are never interpolated into command lines. Local credentials are resolved by Paseo and never sent to the browser.

- `VIVARIUM_PASEO_EXECUTABLE`: optional absolute path to the Paseo Electron executable or a compatible Node runtime.
- `VIVARIUM_PASEO_CLIENT`: optional absolute path to installed `@getpaseo/cli/dist` containing `utils/client.js` and `utils/daemon-target.js`.
- `VIVARIUM_PASEO_HOME`: optional daemon home override.
- `VIVARIUM_CONTROL_ORIGINS`: comma-separated **exact browser origins** permitted to send controls; defaults to `http://localhost:5173,http://127.0.0.1:5173`. Add the LAN preview origin when using another device. This is server configuration; restart the API after changing it. The API does not automatically load `.env` files.
- Existing `VIVARIUM_TOKEN` and the web `VITE_VIVARIUM_TOKEN` apply to these routes too. Origins are CSRF protection, not authentication; use the bearer token when access must be restricted.

## Behavior

- **归档会话** persists a local visibility flag, removes the animal and active counts, and retains records. It does not stop/archive the upstream AI. **已归档会话 → 恢复会话** reverses it. Later telemetry never unarchives it.
- **发送给 AI** sends text to the bound original agent. It supports both idle follow-ups and running-agent messages as handled by Paseo. Pending requests must be answered separately first.
- **Questions** use Paseo's normalized `input.questions` and header-keyed answers, including single/multiple choice and typed answers. Unsupported question formats are visibly deferred to the original Paseo UI.
- **Permissions / plans** display request context and the action labels supplied by Paseo. Only the chosen exact request and action are answered. No blanket approval is inferred from a text reply.
- Success means the Paseo client acknowledged delivery, not that the model finished its work. The model's following messages arrive through refresh.
- Every command has a persisted unique ID and content fingerprint. Repeated delivery checks cannot send it twice. A timeout/disconnect after dispatch becomes **unknown**; the UI retains the draft and offers receipt checking. Nothing automatically retries an ambiguous command. If a browser tab is closed before acknowledgement, inspect the original conversation before retyping the answer.
- The bridge synchronizes unarchived connected sessions every five seconds, and on detail reads/actions. It fetches the last 60 projected timeline items and stores a replaceable snapshot, not a complete transcript archive. Conversation text is shown separately from the older event-based replay/handoff.
- Reporting-only Claude/Grok/mock sessions do not acquire a command channel from their harness names or IDs. Their detail panel explains the missing connection. Only the explicit connection endpoint can establish one.

## Live updates

`GET /v1/live` is an SSE invalidation stream, authenticated with the same `Authorization: Bearer …` header as REST (when `VIVARIUM_TOKEN` is configured). Tokens are not accepted in query parameters. The web client uses streaming fetch to preserve the header, sharing one connection across mounted views.

- `ready` triggers a current-state REST refresh on first connection and every reconnect. There is no event replay log or Last-Event-ID recovery; current snapshots recover missed changes.
- `change` follows committed store mutations, including events, product-line edits, reassignment, archive/restore and changed Paseo snapshots/errors. Bursts coalesce over 50 ms; payload is `{}`, with no conversation or credentials. Unchanged upstream snapshots do not broadcast, preventing read/refresh loops.
- `heartbeat` is emitted every 15 seconds. The client aborts a silent stream after 45 seconds and reconnects with exponential backoff capped at 30 seconds.
- Connected views retain a 60-second reconciliation read. On disconnect they return to their original polling intervals (dashboard 4 seconds, session controls 5 seconds). An invalidation during a pending read queues one follow-up refresh.
- Paseo upstream snapshots still synchronize every five seconds; this is not upstream token streaming. Notifications are local to one API process, suitable for the current single-process SQLite deployment, not cross-worker broadcasting.
- Proxies must allow streaming and disable buffering for this route (`X-Accel-Buffering: no` is returned). Cancellation releases subscriptions and heartbeat timers.

Validation includes protocol tests and a real HTTP test through the Vite proxy for authentication, mutation delivery, disconnect and reconnect recovery. Visual browser acceptance for this slice was unavailable because the computer-use browser tool failed; do not infer UI acceptance from transport tests.

## API

Control POSTs require `X-Vivarium-Control: 1`, JSON, any configured bearer token, and an allowed Origin when a browser supplies one.

| Method | Path | Payload / result |
| --- | --- | --- |
| GET | `/v1/live` | Authenticated SSE: `ready`, `change`, `heartbeat` |
| GET | `/v1/connections/paseo` | Discover upstream agents |
| POST | `/v1/connections/paseo` | `{remote_id, agent_id}` → bound session |
| GET | `/v1/sessions/:id/control` | Connection, capabilities, pending requests, recent dialogue |
| POST | `/v1/sessions/:id/control/actions` | `{command_id, action}` → `sent`, `pending`, or `unknown` |
| POST | `/v1/sessions/:id/archive` | `{archived: true/false}` |
| GET | `/v1/sessions?archived=1&offset=0&limit=50` | Archived page; default is unarchived; `has_more` signals next page |

Message action: `{kind:"message",text:"…"}`. Request action: `{kind:"permission",request_id:"…",behavior:"allow"|"deny",action_id:"…",answers:{"Question header":"…"}}`. `answers` is required for question submission; `action_id` must match the upstream action when actions are supplied.

Validation: `pnpm test` covers archive persistence, filtering/pagination, command targeting/idempotency, ambiguous delivery, question completeness, permission actions, offline/archived/closed sessions, origin checks, and actual subprocess JSON transport. Live verification reads existing user sessions; automated reply tests use isolated transport fixtures rather than prompting unrelated live AI work.


## Source-neutral control boundary

`GET /v1/connectors` advertises sources and their capability flags. `/v1/connections/:connector` lists/binds controllable sources; the existing `/v1/connections/paseo` URL remains valid. Per-session control dispatch uses `session_connections.connector_id`, never the event's harness name. Hook-only sessions return an observation notice with reply/permission capabilities disabled; UI hides unsupported controls. Same-origin standalone requests are accepted alongside configured development origins, still requiring the explicit control header.
