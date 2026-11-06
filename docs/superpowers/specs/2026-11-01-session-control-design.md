# Session control and Paseo connection

The user approved Paseo Codex/Claude as the first real AI connection. Keep the zoo lanes and small animals. Extend session details with real conversation, replies, pending permission/question forms, and local archive/restore.

- Session archive is a persisted local visibility flag. It never interrupts or archives the upstream AI; later telemetry cannot undo it. Active and archived session lists are separate, with pagination.
- Discover existing Paseo agents through the installed local Paseo client, then explicitly connect a selected agent to a product line. Store the verified upstream identity separately from ingest events. No arbitrary ingest payload can grant command capabilities.
- The server invokes a fixed bridge process without a shell; the bridge uses the installed Paseo client and its existing local credentials. Credentials stay on the server. Windows desktop installation is discovered automatically; other installations can configure executable/client paths.
- Inspect real status, recent conversation, and pending requests before enabling reply. Send text to the same upstream agent. Pending tool permissions require an explicit per-request decision; supported structured questions collect answers separately. Unsupported requests remain visible with a clear explanation.
- Mutations require a control header and an allowed browser origin. Request IDs and persisted receipts prevent duplicate sends; ambiguous delivery is marked unknown, never silently retried. Upstream acknowledgement, not a local animation, determines success.
- Synchronize only connected sessions. Keep failures visible and do not fabricate running or waiting states. Existing reporting-only sessions explain that no reply channel is connected.
- Verify archive persistence/filtering, explicit identity binding, duplicate/failed/ambiguous delivery, permission targeting, safe subprocess argument handling, UI forms, and read-only connectivity against the installed daemon. Do not send test prompts into unrelated live user sessions.
