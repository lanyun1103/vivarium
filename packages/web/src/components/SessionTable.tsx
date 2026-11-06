import type { ReactNode } from "react";
import type { SceneWorldSlot } from "@vivarium/schema";
import type { SessionSummary } from "../api/types";
import { BUCKET_ORDER, bucketOf, formatDuration, sessionDuration, sessionTitle, toolOf, type Bucket } from "../lib/display";
import { sessionState, SESSION_STATE_LABEL } from "../lib/sessionState";
import { relativeTime } from "../lib/worldState";
import { Sprite } from "./Ecosystem";
import { WorkspaceIcon as Icon, type WorkspaceIconName } from "./WorkspaceIcon";

export type SessionFilter = "all" | "wait" | "run" | "pause" | "done";

const FILTERS: Array<{ id: SessionFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "wait", label: "需要你" },
  { id: "run", label: "运行中" },
  { id: "pause", label: "已暂停" },
  { id: "done", label: "已结束" },
];

const PILL_ICON: Record<Bucket, WorkspaceIconName> = {
  wait: "hand", run: "play", quiet: "clock", pause: "pause", done: "check",
};

/** "运行中" also covers running sessions that have gone quiet. */
const matches = (filter: SessionFilter, bucket: Bucket) =>
  filter === "all" || filter === bucket || (filter === "run" && bucket === "quiet");

export function StatePill({ session, now }: { session: SessionSummary; now: number }) {
  const state = sessionState(session, now);
  const bucket = bucketOf(state);
  return (
    <span className={`pill ${bucket}`}>
      <Icon name={PILL_ICON[bucket]} size={13} />
      {bucket === "wait" ? "需要你" : SESSION_STATE_LABEL[state]}
    </span>
  );
}

export function SessionTable({
  sessions,
  names,
  scene,
  now,
  filter,
  onFilter,
  onOpen,
  footer,
}: {
  sessions: SessionSummary[];
  names: Map<string, string>;
  scene: SceneWorldSlot | null;
  now: number;
  filter: SessionFilter;
  onFilter: (filter: SessionFilter) => void;
  onOpen: (id: string) => void;
  footer?: ReactNode;
}) {
  const rows = sessions
    .map((session) => ({ session, bucket: bucketOf(sessionState(session, now)) }))
    .sort((a, b) => BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] || b.session.updated_at.localeCompare(a.session.updated_at));
  const visible = rows.filter((row) => matches(filter, row.bucket));
  return (
    <>
      <div className="toolbar">
        <div className="seg" role="group" aria-label="按状态筛选">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              className={`${filter === item.id ? "is-active" : ""} ${item.id === "wait" ? "need" : ""}`}
              aria-pressed={filter === item.id}
              onClick={() => onFilter(item.id)}
            >
              {item.label} <span className="c">{rows.filter((row) => matches(item.id, row.bucket)).length}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="table" role="table" aria-label="会话列表">
        <div className="tr th" role="row">
          <span role="columnheader">会话</span>
          <span role="columnheader">工具</span>
          <span role="columnheader">状态</span>
          <span role="columnheader">运行时长</span>
          <span role="columnheader">最近活动</span>
          <span />
        </div>
        {visible.map(({ session, bucket }) => {
          const tool = toolOf(session.harness);
          return (
            <button
              key={session.session_id}
              role="row"
              className={`tr ${bucket === "wait" ? "need-row" : ""}`}
              onClick={() => onOpen(session.session_id)}
            >
              <span className="who" role="cell">
                <span className="avatar"><Sprite scene={scene} session={session} /></span>
                <span className="who-text">
                  <b>{sessionTitle(session)}</b>
                  <span>{names.get(session.agent_id ?? "") ?? "未归组"}{session.archived_at ? " · 已归档" : ""}</span>
                </span>
              </span>
              <span className="tool" role="cell">
                <span className={`tool-mark ${tool.key}`}>{tool.mark}</span>
                <span>{tool.name}<br /><small>{!session.model || session.model === "unknown" ? "未上报模型" : session.model}</small></span>
              </span>
              <span role="cell"><StatePill session={session} now={now} /></span>
              <span className="cell-muted" role="cell">{formatDuration(sessionDuration(session, now))}</span>
              <span className="cell-muted" role="cell">{relativeTime(session.updated_at, now)}</span>
              <span className="row-more" role="cell"><Icon name="chevron" size={16} /></span>
            </button>
          );
        })}
        {!visible.length && (
          <div className="table-empty">
            <Icon name="leaf" size={26} />
            <b>{sessions.length ? "这个筛选下没有会话" : "还没有会话"}</b>
            <span>{sessions.length ? "换一个状态看看。" : "下一次工作开始时，会出现在这里。"}</span>
          </div>
        )}
        <div className="table-foot">
          <span>{visible.length} 段会话 · 按「需要你 → 运行中 → 已暂停 → 已结束」排序</span>
          {footer}
        </div>
      </div>
    </>
  );
}
