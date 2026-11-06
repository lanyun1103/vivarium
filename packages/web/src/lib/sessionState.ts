import type { SessionSummary } from "../api/types";
import { liveStatus } from "./sessionUi";

export type SessionState =
  | "running"
  | "paused"
  | "waiting_input"
  | "quiet"
  | "completed"
  | "failed"
  | "cancelled";

export function sessionState(
  session: SessionSummary,
  now = Date.now(),
): SessionState {
  if (session.outcome === "success") return "completed";
  if (session.outcome === "failed") return "failed";
  if (session.ended_at || session.outcome) return "cancelled";
  if (session.runtime_state === "waiting_input") return "waiting_input";
  if (session.runtime_state === "paused") return "paused";
  if (session.runtime_state === "running") {
    const age = now - Date.parse(session.updated_at);
    return Number.isFinite(age) && age <= 10 * 60_000 ? "running" : "quiet";
  }
  return liveStatus(session, now) === "running" ? "running" : "quiet";
}

export const SESSION_STATE_LABEL: Record<SessionState, string> = {
  running: "运行中",
  paused: "已暂停",
  waiting_input: "需要你帮忙",
  quiet: "暂无更新",
  completed: "已完成",
  failed: "执行失败",
  cancelled: "已结束",
};

export function shortSessionName(session: SessionSummary): string {
  const harness =
    session.harness === "claude-code"
      ? "Claude"
      : session.harness === "grok-bot"
        ? "Grok"
        : session.harness === "paseo"
          ? "Paseo"
          : (session.harness ?? "会话");
  const suffix = session.session_id.replace(/^preview-/, "").slice(-8);
  return `${harness} · ${suffix}`;
}
