import type { AgentSummary, SessionSummary } from "../api/types";
import { sessionState } from "./sessionState";

export type WorldState = "running" | "stalled" | "idle" | "success";

export function agentWorldState(
  agent: AgentSummary,
  sessions: SessionSummary[],
  now = Date.now(),
): WorldState {
  const own = sessions.filter((session) => session.agent_id === agent.agent_id);
  const open = own.filter((session) => !session.ended_at && !session.outcome);
  if (open.some((session) => sessionState(session, now) === "running"))
    return "running";
  if (open.length || agent.running_count > 0) return "stalled";
  if (
    own.some(
      (session) =>
        session.outcome === "success" &&
        now - Date.parse(session.updated_at) >= 0 &&
        now - Date.parse(session.updated_at) < 60_000,
    )
  )
    return "success";
  return "idle";
}

export const WORLD_STATE_LABEL: Record<WorldState, string> = {
  running: "忙碌中",
  stalled: "暂无更新",
  idle: "休息中",
  success: "刚刚完成",
};

export function agentStatusLabel(
  agent: AgentSummary,
  state: WorldState,
): string {
  return agent.agent_id === "inbox" && agent.session_count > 0
    ? "有任务待分拣"
    : WORLD_STATE_LABEL[state];
}

export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return "还没有动态";
  const elapsed = Math.max(0, now - Date.parse(iso));
  if (!Number.isFinite(elapsed)) return "时间未知";
  if (elapsed < 60_000) return "刚刚";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} 分钟前`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} 小时前`;
  return `${Math.floor(elapsed / 86_400_000)} 天前`;
}
