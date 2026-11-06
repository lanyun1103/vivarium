# Vivarium / 活体台

**A local companion for your coding agents.** Keep using Claude Code, Codex and your existing tools; see their sessions together as a small living world or a conventional list.

Vivarium collects lifecycle events into local SQLite and shows which sessions are working, paused, waiting for input or closed. Native hooks work independently of Paseo and Magpie. No model API key or provider reconfiguration is required.

[Apache-2.0](LICENSE) · [Native setup and compatibility](docs/native-integrations.md) · [Architecture](docs/architecture.md) · [Roadmap](docs/roadmap.md)

## Start from source

Node.js 20+ and pnpm 9.15.0:

```sh
git clone https://github.com/lanyun1103/vivarium.git
cd vivarium
pnpm install
pnpm build
pnpm start
```

Open **http://127.0.0.1:8787**. One process serves the API, live updates and built UI. Data defaults to `~/.vivarium`; Ctrl-C stops the companion without stopping your AI tools.

## Connect your tools

In another terminal in the installation directory:

```sh
# Preview the configuration patch, then apply it
node scripts/vivarium.mjs connect claude-code
node scripts/vivarium.mjs connect claude-code --apply

# Codex is also supported through its native local hooks
node scripts/vivarium.mjs connect codex
node scripts/vivarium.mjs connect codex --apply
```

Restart Claude Code after setup. For Codex, review and trust the hooks in **`/hooks`**. Start a normal conversation; its next activity appears under its project. Add `--project /path/to/project` for project-only installation. Installation preserves other settings and creates a backup. Default observation records metadata plus a session name (the host's title or thread name, else the first prompt, 80 characters), not other prompts, tool arguments or transcripts.

```sh
node scripts/vivarium.mjs doctor
node scripts/vivarium.mjs disconnect claude-code --apply
```

Use the same scope and data directory when disconnecting. Do not enable the legacy Claude transcript adapter alongside the new native emitter. Supported hosts, privacy, offline queues and limitations: [native integrations](docs/native-integrations.md).

## Sources and capabilities

| Source | Observation | Optional interaction |
| --- | --- | --- |
| Claude Code | Native local lifecycle hooks | Reply/approve in the original tool |
| Codex | Native local lifecycle hooks | Reply/approve in the original tool; App Server integration is future work |
| Paseo | Explicit connection, recent conversation and state | Reply and respond to supported requests through a verified binding |
| Magpie | Explicit read-only local usage summary | No inferred session lifecycle or control |
| Custom adapters | Validated `/v1/events` protocol | Observation alone never grants control |

A fresh install starts with Inbox. Native sessions create project groups from exact working-directory identity; same-named directories remain distinct. Existing groups and databases are preserved. Personal sample policies are optional: `node scripts/vivarium.mjs examples --apply`.

## A little world for your sessions

Zoo World shows one row per project group and one animal per session. Running sessions move, paused sessions rest, and explicit pending input is marked. Quiet telemetry never implies approval is needed. Empty groups do not invent animals. Animation can be paused and respects reduced-motion preferences.

![Zoo World with explicitly labelled demo sessions](docs/assets/zoo-world.png)

The screenshot contains optional example groups, not the default installation. Scene/theme packs are declarative visual plugins, separate from source connectors. Local archive hides a session without stopping the original tool. Handoff exports a manual context package; it does not automatically launch another agent.

## Portable distribution

Maintainers can build a self-contained archive:

```sh
pnpm package:release
```

Extract the generated archive into a permanent directory and run `node scripts/vivarium.mjs start`; no source checkout or pnpm is needed. Archives include the native SQLite dependency and are specific to OS, architecture and Node ABI. This branch's build tooling does not imply that a public release, signed desktop installer or npm package has been published.

## Development and documentation

```sh
pnpm typecheck
pnpm test
pnpm validate
pnpm smoke:api
# Optional two-process development mode
pnpm dev:api
pnpm dev:web
```

| Topic | Guide |
| --- | --- |
| Setup, uninstall, privacy and compatibility | [Native integrations](docs/native-integrations.md) |
| Event adapters and protocol | [Adapters](docs/adapters.md), [Event schema](docs/event-schema.md) |
| Architecture and persistence | [Architecture](docs/architecture.md), [Storage](docs/storage.md) |
| Project routing and optional summaries | [Routing](docs/routing.md) |
| Paseo connection/control | [Session control](docs/session-control.md) |
| Themes and scenes | [Plugins](docs/plugins.md) |
| Manual context handoff | [Handoff](docs/handoff.md) |
| Contribution and security | [Contributing](CONTRIBUTING.md), [Security](SECURITY.md) |

Keep credentials and real conversation data out of events and Git. The native adapter is metadata-only; legacy/custom adapters can collect more and have their own configuration. See [.env.example](.env.example) for optional service settings.
