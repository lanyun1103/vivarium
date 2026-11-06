# Zoo world — approved direction

The user selected an animal zoo as the first scene plugin after approving a shared scene/character/state approach. Continue directly within that direction.

## Experience

Replace the dashboard's first impression with an illustrated, animated zoo. A restrained cream-and-forest workspace surrounds the scene: a narrow navigation sidebar, a clear page title and live status, an expansive zoo, and a compact activity rail. Agent characters represent the existing durable product-line records, not invented sessions. Clicking a character opens that product line and its real sessions, steps, transcript, suggestions and handoff controls. The existing flat session view stays available. New product lines remain discoverable in both the scene/roster and navigation.

The first pack is a gentle illustrated zoo with panda, fox, rabbit, capybara, penguin and lion characters. Animation conveys active work, lack of recent updates, rest and a completed task. A quiet connection is described as no recent update; it must not claim that a session is waiting for human input without supporting events. Show session counts and last real tasks. Demo records remain explicitly labelled.

## Plugin boundary

Add an optional, validated `scene.world` contribution to the existing manifest/slots mechanism. The local trusted pack supplies its background, character assets, positions and motion preferences. A generic web scene renderer consumes that declarative data and normalized agent status. Avoid executable plugin scripts and a zoo-specific backend model. Old theme/emoji packs still load and use a polished list fallback. Switching packs is atomic and latest-request-wins, with a usable fallback if a scene fails validation.

## Boundaries

- Schema and plugin host: optional scene contract, asset URL resolution, switch lifecycle, validation; no API changes.
- Scene pack: `plugins/zoo-world/` with manifest, theme, original scene and animal assets.
- Web: scene renderer, navigation, activity, detail integration, accessible styles and motion controls.
- Verification: plugin validation, existing API tests and persistence smoke, typecheck/build, browser desktop/mobile, role click-through, new-agent creation, plugin switching, failed load fallback, reduced motion.

## Acceptance

The page looks like an inhabited zoo at desktop and mobile sizes; animals visibly move when motion is enabled. Agent names and state remain readable. Scene and list views show identical actual data. Opening a character and then a session preserves existing functionality. Theme-only plugins work; newly created lines remain reachable. Keyboard users can select every character, labels do not rely on color, and reduced-motion preferences stop ambient/actor animation. Polling correctness from the preceding M7 fixes remains intact.

## Delivery

Keep prior uncommitted M7 fixes. No commit, push, harness configuration or external messages are required. Run and retain the local preview at port 5173, capture the real implemented UI, and report limitations honestly. Future factory/office packs can use the scene contribution without changing ingest or agent identity.
