# Session lanes — user correction to the zoo scene

The user specified a different information model after seeing the zoo: **one product line per row, one session per animal**. This supersedes the habitat overview's one-character-per-agent presentation for the zoo pack.

Each row has a small house on the left, a warehouse on the right, and a route between them. All loaded sessions appear individually along that route, with a readable session identity, task and state. Running sessions patrol; paused sessions stop; explicit waiting-for-human sessions stop with a question mark above the animal. Silence alone never means human intervention. Terminal sessions remain distinguishable near the delivery end. Empty lines contain no invented animals. Tianyan appears first, then other product lines in stable order, and inbox last. Many sessions use a horizontally scrollable row rather than silently collapsing actors.

The complete line list is on the same page. Selecting a session opens its existing details in an overlay inspector without navigating away from the lanes. Global animation pause changes presentation only, never the reported runtime state. Reduced-motion preferences remain respected.

Add a canonical `session.state` event for running, paused and waiting_input. An additive migration persists explicit runtime state and reason. Ordinary traffic cannot clear explicit pause or wait; explicit running resumes it. Session end is authoritative. Claude prompt and Stop hooks report running and paused, and an optional verified permission hook can report actual waiting; do not install hooks into the user's live configuration.

The scene contract gains optional layout `habitat`/`lanes` and route endpoint assets. The zoo selects lanes and supplies house/warehouse art; old habitat/skin plugins retain their prior behavior. No business identity, task routing, handoff or existing API fixes are discarded.

Verify multiple simultaneous sessions on the same line, runtime transitions, freeze-in-place, question marks only on waiting_input, terminal precedence, restart persistence, six visible rows, empty rows, many sessions, mobile horizontal scrolling, keyboard selection, reduced motion, scene switching and local/LAN preview. Demo states are clearly labelled fixtures.
