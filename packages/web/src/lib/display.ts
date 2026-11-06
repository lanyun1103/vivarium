import type { SceneWorldSlot } from "@vivarium/schema";
import type { SessionSummary } from "../api/types";
import { shortSessionName, type SessionState } from "./sessionState";

/** Visual buckets used by the overview, filters and pills. */
export type Bucket = "wait" | "run" | "quiet" | "pause" | "done";

export function bucketOf(state: SessionState): Bucket {
  if (state === "waiting_input") return "wait";
  if (state === "running") return "run";
  if (state === "quiet") return "quiet";
  if (state === "paused") return "pause";
  return "done";
}

export const BUCKET_ORDER: Record<Bucket, number> = { wait: 0, run: 1, quiet: 2, pause: 3, done: 4 };

export type ToolKey = "claude" | "codex" | "paseo" | "other";

export function toolOf(harness: string | null): { key: ToolKey; name: string; mark: string } {
  switch (harness) {
    case "claude-code": return { key: "claude", name: "Claude Code", mark: "C" };
    case "codex": return { key: "codex", name: "Codex", mark: "X" };
    case "paseo": return { key: "paseo", name: "Paseo", mark: "P" };
    case "grok-bot": return { key: "other", name: "Grok", mark: "G" };
    default: return { key: "other", name: harness ?? "未知工具", mark: (harness ?? "?").slice(0, 1).toUpperCase() };
  }
}

/** Native hooks report a generic "<Tool> session" task; show the short id instead. */
export function sessionTitle(session: SessionSummary): string {
  const task = session.task?.trim();
  return task && !/^(Claude Code|Codex) session$/.test(task) ? task : shortSessionName(session);
}

/** The tag under a critter: the tool, then the session's name when the host reported one. */
export function critterLabel(session: SessionSummary): string {
  const title = sessionTitle(session);
  if (title === shortSessionName(session)) return title;
  const tool = toolOf(session.harness);
  return `${tool.key === "claude" ? "Claude" : tool.name} · ${title}`;
}

export const hash = (id: string) =>
  Array.from(id).reduce((value, character) => (value * 31 + character.codePointAt(0)!) >>> 0, 0);

/** Each session keeps the same animal for its whole life. */
export function sessionCharacter(scene: SceneWorldSlot | null, session: SessionSummary) {
  const characters = scene?.characters ?? [];
  return characters.length ? characters[hash(session.session_id) % characters.length] : undefined;
}

export function sessionDuration(session: SessionSummary, now = Date.now()): number | null {
  const start = Date.parse(session.started_at ?? "");
  if (!Number.isFinite(start)) return null;
  const ended = session.ended_at || session.outcome;
  const end = ended ? Date.parse(session.ended_at ?? session.updated_at) : now;
  return Number.isFinite(end) ? Math.max(0, end - start) : null;
}

export function formatDuration(ms: number | null): string {
  if (ms == null) return "—";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "不到 1 分";
  if (minutes < 60) return `${minutes} 分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} 时 ${minutes % 60} 分` : `${hours} 时`;
  return `${Math.floor(hours / 24)} 天`;
}

export function isToday(iso: string | null, now = Date.now()): boolean {
  const time = Date.parse(iso ?? "");
  return Number.isFinite(time) && new Date(time).toDateString() === new Date(now).toDateString();
}
