import { z } from "zod";

export const harnessId = z.string().min(1);
export const sessionId = z.string().min(1);
export const agentId = z.string().min(1);

export const isoDateTime = z.string().datetime({ offset: true }).or(z.string().min(1));

export const eventEnvelope = z.object({
  type: z.string(),
  session_id: sessionId,
  event_id: z.string().min(1).max(200).optional(),
  at: isoDateTime.optional(),
});

export const sessionStartEvent = eventEnvelope.extend({
  type: z.literal("session.start"),
  agent_id: agentId,
  harness: harnessId,
  model: z.string(),
  cwd: z.string(),
  task: z.string(),
  host: z.string(),
  project: z.object({ key: z.string().min(1).max(200), name: z.string().min(1).max(80) }).optional(),
});

export const toolCall = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.unknown().optional(),
});

export const sessionTurnEvent = eventEnvelope.extend({
  type: z.literal("session.turn"),
  role: z.enum(["user", "assistant", "system", "tool"]),
  content: z.string(),
  tool_calls: z.array(toolCall).optional(),
  model: z.string().optional(),
  tokens: z
    .object({
      prompt: z.number().int().nonnegative().optional(),
      completion: z.number().int().nonnegative().optional(),
      total: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

export const sessionStepEvent = eventEnvelope.extend({
  type: z.literal("session.step"),
  step_id: z.string(),
  title: z.string(),
  status: z.enum(["pending", "running", "done", "failed"]),
  progress: z.number().min(0).max(1).optional(),
});

export const sessionLogEvent = eventEnvelope.extend({
  type: z.literal("session.log"),
  level: z.enum(["debug", "info", "warn", "error"]),
  message: z.string(),
});

export const sessionHeartbeatEvent = eventEnvelope.extend({
  type: z.literal("session.heartbeat"),
  alive: z.boolean(),
  metrics: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
});

/** Explicit harness state; ordinary activity does not resume a session. */
export const sessionRuntimeState = z.enum(["running", "paused", "waiting_input"]);
export type SessionRuntimeState = z.infer<typeof sessionRuntimeState>;

export const sessionStateEvent = eventEnvelope.extend({
  type: z.literal("session.state"),
  state: sessionRuntimeState,
  reason: z.string().optional(),
});

export const sessionHandoffEvent = eventEnvelope.extend({
  type: z.literal("session.handoff"),
  from_harness: harnessId,
  to_harness: harnessId,
  transcript_ref: z.string(),
  task_digest: z.string(),
});

export const sessionEndEvent = eventEnvelope.extend({
  type: z.literal("session.end"),
  outcome: z.enum(["success", "failed", "cancelled", "unknown"]),
  summary: z.string().optional(),
});

export const vivariumEvent = z.discriminatedUnion("type", [
  sessionStartEvent,
  sessionTurnEvent,
  sessionStepEvent,
  sessionLogEvent,
  sessionHeartbeatEvent,
  sessionStateEvent,
  sessionHandoffEvent,
  sessionEndEvent,
]);

export type VivariumEvent = z.infer<typeof vivariumEvent>;

export const ingestEventsRequest = z.object({
  events: z.array(vivariumEvent).min(1),
});

export type IngestEventsRequest = z.infer<typeof ingestEventsRequest>;

export const transcriptTurn = z.object({
  role: z.enum(["user", "assistant", "system", "tool"]),
  content: z.string(),
  tool_calls: z.array(toolCall).optional(),
  model: z.string().optional(),
  at: isoDateTime.optional(),
});

export const transcript = z.object({
  session_id: sessionId,
  agent_id: agentId,
  harness: harnessId,
  turns: z.array(transcriptTurn),
});

export type Transcript = z.infer<typeof transcript>;

export const handoffPackage = z.object({
  version: z.literal(1),
  session_id: sessionId,
  agent_id: agentId,
  from_harness: harnessId,
  to_harness: harnessId,
  transcript_ref: z.string(),
  task_digest: z.string(),
  task: z.string().optional(),
  cwd_redacted: z.string().optional(),
  created_at: isoDateTime,
  /** Last N turns included for PoC manual resume (optional). */
  turns: z.array(transcriptTurn).optional(),
  /** Plain-text block to paste into the target harness. */
  resume_prompt: z.string().optional(),
});

export type HandoffPackage = z.infer<typeof handoffPackage>;

export const pluginProvides = z.enum(["theme", "emoji", "avatar", "scene", "adapter"]);

export const pluginManifest = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  name: z.string().optional(),
  provides: z.array(pluginProvides).min(1),
  slots: z.record(z.string()),
  vivarium: z.string().optional(),
}).superRefine((manifest, ctx) => {
  if (manifest.provides.includes("scene") !== Boolean(manifest.slots["scene.world"])) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "scene requires both provides: scene and a scene.world slot", path: ["slots", "scene.world"] });
  }
});

export type PluginManifest = z.infer<typeof pluginManifest>;

/** Stable semantic keys — UI never hardcodes asset paths; plugins map keys → URLs. */
export const semanticEmojiKey = z.enum([
  "agent.happy",
  "agent.thinking",
  "agent.blocked",
  "agent.idle",
  "agent.running",
  "agent.stalled",
  "agent.success",
  "status.running",
  "status.stalled",
  "status.idle",
  "step.running",
  "step.done",
]);

export type SemanticEmojiKey = z.infer<typeof semanticEmojiKey>;

export const recommendedEmojiKeys: SemanticEmojiKey[] = [
  "agent.happy",
  "agent.thinking",
  "agent.blocked",
  "agent.idle",
  "agent.running",
  "agent.stalled",
  "agent.success",
  "status.running",
  "status.stalled",
  "status.idle",
  "step.running",
  "step.done",
];

export const themeSlot = z.object({
  id: z.string(),
  colors: z.object({
    bg: z.string(),
    card: z.string(),
    accent: z.string(),
    accentSoft: z.string(),
    text: z.string(),
    muted: z.string(),
    ok: z.string().optional(),
    warn: z.string().optional(),
  }),
  radius: z.object({ card: z.string(), chip: z.string().optional() }).optional(),
});

export type ThemeSlot = z.infer<typeof themeSlot>;

/** Emoji slot: semantic key → relative asset path (resolved by host). */
export const emojiMapSlot = z.record(z.string());

export type EmojiMapSlot = z.infer<typeof emojiMapSlot>;

/** Scene packs are declarative; files stay inside the trusted pack directory. */
export const pluginAssetPath = z.string().min(1).refine((path) => {
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { return false; }
  return !/[\\\\:?#\u0000-\u001f]/.test(decoded) && !decoded.startsWith("/") &&
    !decoded.split("/").includes("..");
}, "asset path must be relative to the plugin directory");

export const sceneMotion = z.enum(["bob", "walk", "none"]);

export const sceneWorldSlot = z.object({
  version: z.literal(1),
  name: z.string().min(1),
  description: z.string().optional(),
  background: pluginAssetPath,
  layout: z.enum(["habitat", "lanes"]).optional(),
  route: z.object({
    start_asset: pluginAssetPath,
    finish_asset: pluginAssetPath,
    start_label: z.string().min(1).optional(),
    finish_label: z.string().min(1).optional(),
  }).optional(),
  copy: z.object({
    overview_label: z.string().min(1).optional(),
    headline: z.string().min(1).optional(),
    tagline: z.string().min(1).optional(),
    note_label: z.string().min(1).optional(),
    note_title: z.string().min(1).optional(),
    note_text: z.string().min(1).optional(),
  }).optional(),
  characters: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    asset: pluginAssetPath,
    agent_id: z.string().min(1).optional(),
  })).min(1),
  placements: z.array(z.object({
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
  })).min(1),
  motions: z.object({
    running: sceneMotion.optional(),
    stalled: sceneMotion.optional(),
    idle: sceneMotion.optional(),
    success: sceneMotion.optional(),
  }).optional(),
}).superRefine((scene, ctx) => {
  if (scene.layout === "lanes" && !scene.route) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "lanes layout requires route assets", path: ["route"] });
  }
  if (new Set(scene.characters.map((character) => character.id)).size !== scene.characters.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "character ids must be unique", path: ["characters"] });
  }
});

export type SceneWorldSlot = z.infer<typeof sceneWorldSlot>;

export function parsePluginManifest(input: unknown): PluginManifest {
  return pluginManifest.parse(input);
}

export function parseEvent(input: unknown): VivariumEvent {
  return vivariumEvent.parse(input);
}

export function parseEventsBatch(input: unknown): IngestEventsRequest {
  return ingestEventsRequest.parse(input);
}
