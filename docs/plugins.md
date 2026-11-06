# Plugins and scene worlds

Vivarium plugins use a **DSH-style manifest + slots** model. The web console loads packs from `plugins/` (copied to `packages/web/public/plugins` on dev/build).

## Manifest

```json
{
  "id": "org.vivarium.example-skin",
  "version": "0.1.0",
  "name": "Example Pastel Skin",
  "provides": ["theme", "emoji", "avatar"],
  "slots": {
    "theme.default": "./theme.json",
    "emoji.map": "./emoji-map.json",
    "avatar.default": "./assets/avatar-default.svg"
  },
  "vivarium": ">=0.3.6"
}
```

| Field | Description |
|-------|-------------|
| `id` | Unique plugin id (reverse-DNS) |
| `version` | Semver |
| `provides` | `theme`, `emoji`, `avatar`, `scene`, (future) `adapter` |
| `slots` | Slot name → path relative to manifest directory |

Validate locally: `pnpm validate`

## Semantic emoji keys

The UI **never** hardcodes PNG/SVG paths. It asks the active plugin for stable keys defined in `@vivarium/schema`:

`agent.happy`, `agent.thinking`, `agent.blocked`, `agent.idle`, `agent.running`, `agent.stalled`, `agent.success`, `status.*`, `step.*`

Your `emoji-map.json` maps each key to `./assets/...`. Missing keys fall back to Unicode glyphs (fail-soft).

## Web plugin host

1. Picker loads catalog entry (`packages/web/src/plugins/host.ts`).
2. Fetches and validates `manifest.json`, theme slot, emoji map and optional scene world; resolves asset paths within the pack.
3. Activates the finished pack and applies CSS variables. Loading has no theme side effects, and the latest requested switch wins.
4. `SemanticIcon` resolves `agent.running` → plugin asset URL.

**ZIP packs:** not loaded in M3.6 — unzip into `plugins/your-pack/` with the same layout as `example-skin`. Registry/signatures planned later.

## Add a new pack

1. Copy `plugins/example-skin/` → `plugins/my-skin/`.
2. Edit `manifest.json` (`id`, `name`, `slots`).
3. Tune `theme.json` colors + replace SVGs under `assets/`.
4. Map all recommended keys in `emoji-map.json`.
5. Register in `PLUGIN_CATALOG` inside `packages/web/src/plugins/host.ts`.
6. Run `pnpm validate` and `pnpm dev:web` (runs `sync-plugins`).

Shipped examples:

| Pack | Id | Look |
|------|-----|------|
| Default | `builtin:default` | Built-in pastel CSS (no assets) |
| Example Pastel | `org.vivarium.example-skin` | Purple tint + SVG expressions |
| Mint Pop | `org.vivarium.mint-skin` | Green tint + SVG expressions |
| Zoo World | `org.vivarium.zoo-world` | Illustrated zoo, six animal roles and state-driven movement |

## Scene world slot

Add `"scene"` to `provides` and `"scene.world": "./scene.json"` to `slots`. A scene pack also supplies the existing required `theme.default` slot. The scene file is declarative JSON:

```json
{
  "version": 1,
  "name": "Animal Zoo",
  "description": "A living workspace for your agents",
  "background": "./assets/zoo.svg",
  "characters": [
    { "id": "panda", "name": "Panda", "asset": "./assets/panda.svg" },
    { "id": "fox", "name": "Fox", "asset": "./assets/fox.svg", "agent_id": "my-project" }
  ],
  "placements": [{ "x": 25, "y": 38 }, { "x": 65, "y": 60 }],
  "motions": { "running": "walk", "stalled": "bob", "idle": "none", "success": "bob" }
}
```

`background` and character `asset` paths are relative to the pack root. Assets must exist and stay inside that directory. The browser verifies scene image responses before activating the pack. Character IDs are unique; coordinates are percentages from 0 to 100. At least one character and placement are required. Optional `agent_id` assigns a character to a durable product-line ID; the renderer assigns other agents from the remaining characters and placements, retaining access to new agents. The scene changes presentation only: it does not invent sessions or change identity, tasks or progress.

### Product-line lanes

Zoo World sets `"layout": "lanes"` and declares `"route": { "start_asset": "./assets/cottage.svg", "finish_asset": "./assets/warehouse.svg", "start_label": "出发小屋", "finish_label": "成果仓库" }`. Both endpoint images are required and verified. Omitted layout retains the original habitat renderer; theme-only packs retain their list fallback.

The lane renderer shows every loaded product line as a row and each loaded session as an individually selectable animal. The product line chooses its species; the session ID keeps its actor stable. Running sessions patrol; explicit paused sessions freeze at their current position; explicit waiting_input sessions freeze with a question mark. A heartbeat does not clear pause or wait. Completed/failed/cancelled outcomes remain authoritative. Running without any new activity for ten minutes becomes `quiet` rather than inventing a pause or approval request. Global motion pause affects presentation only. Empty rows show endpoints without animals; rows with many sessions scroll horizontally. The overview currently shows up to the API's 200 most recent sessions and labels the total loaded per row.

Supported motion values are `bob`, `walk` and `none`, keyed by normalized `running`, `stalled`, `idle` and `success` states. A stalled state means there have been no recent updates; it does not imply human approval is required. The host renderer honors reduced-motion preferences. Scene packs cannot provide executable scripts.

Optional `copy` fields (`overview_label`, `headline`, `tagline`, `note_label`, `note_title`, `note_text`) customize the surrounding scene language. For example, the zoo supplies “园区总览” and “饲养员手记”; an office pack can supply its own workspace and manager labels. Unset fields use neutral workspace copy. Unmapped agent IDs receive a deterministic character, so reordering activity never changes their animal. When there are more agents than scene placements, the complete roster and navigation remain available; the scene explains the overflow.

Run `pnpm validate` to validate declarations, slot JSON and scene assets. Missing optional emoji assets are reported as warnings for existing theme packs. A factory or office pack can use the same contract with its own background, characters, placements and motion choices.

## Lifecycle

First-time visitors start with Zoo World. An explicit stored selection, including the built-in theme, is preserved. Switching replaces the complete theme, emoji, avatar and scene contribution after loading succeeds. Theme-only packs use the list view. Invalid JSON, missing scene images or failed fetches produce an error and a usable built-in theme/list fallback. Rapid switches cannot let an older request overwrite the latest choice.

Open `/?scene=org.vivarium.zoo-world` to select a world explicitly from a link. Later selections update that link and are also stored locally. `pnpm test` includes scene contract/loading and truthful actor-state regressions.

ZIP installation, adapters and signed remote packs remain future work.

## Security

Load **local/trusted** packs only. Do not fetch remote plugins without verification.

See also [adapters.md](./adapters.md) · [handoff.md](./handoff.md) · [architecture.md](./architecture.md) · [CONTRIBUTING.md](../CONTRIBUTING.md).
