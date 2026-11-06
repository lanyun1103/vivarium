import { useEffect, useRef, useState } from "react";
import type { SceneWorldSlot } from "@vivarium/schema";
import type { SessionDetail } from "../api/types";
import { bucketOf, formatDuration, sessionDuration, sessionTitle, toolOf } from "../lib/display";
import { sessionState, SESSION_STATE_LABEL } from "../lib/sessionState";
import { relativeTime } from "../lib/worldState";
import { Sprite } from "./Ecosystem";
import { StepsTimeline } from "./FlowAndSteps";
import { HandoffPanel } from "./HandoffPanel";
import { SessionControlPanel } from "./SessionControl";
import { StatePill } from "./SessionTable";
import { TranscriptReplay } from "./TranscriptReplay";
import { WorkspaceIcon as Icon } from "./WorkspaceIcon";

type DrawerProps = {
  detail: SessionDetail | null;
  loading: boolean;
  scene: SceneWorldSlot | null;
  agentName?: string;
  now: number;
  onClose: () => void;
  onChanged: () => Promise<void>;
};

export function SessionDrawer({ detail, loading, scene, agentName, now, onClose, onChanged }: DrawerProps) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => closeButton.current?.focus(), []);
  const s = detail?.session;
  const tool = toolOf(s?.harness ?? null);
  const waiting = s && bucketOf(sessionState(s, now)) === "wait";

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="会话详情">
        <div className="d-hero">
          <button className="close" aria-label="关闭" onClick={onClose} ref={closeButton}>
            <Icon name="close" />
          </button>
          {s ? (
            <>
              <div className="d-portrait"><Sprite scene={scene} session={s} /></div>
              <h3>{sessionTitle(s)}</h3>
              <div className="d-meta">
                <StatePill session={s} now={now} />
                <span>{agentName ?? s.agent_id ?? "未归组"}</span>
                <span className="sep" />
                <span className="tool"><span className={`tool-dot ${tool.key}`} />{tool.name}</span>
                <span className="sep" />
                <span>{!s.model || s.model === "unknown" ? "未上报模型" : s.model}</span>
                <span className="sep" />
                <span>运行 {formatDuration(sessionDuration(s, now))}</span>
              </div>
            </>
          ) : (
            <p className="d-loading">{loading ? "正在打开这段工作的记录…" : "没有找到这个会话。"}</p>
          )}
        </div>
        {s && detail && (
          <div className="d-body">
            {waiting && (
              <div className="alert">
                <b><Icon name="hand" size={17} />正在等你处理</b>
                {s.state_reason && <code>{s.state_reason}</code>}
                <p>请回到 {tool.name} 中回复或授权。已连接控制的会话，可以在下方直接处理。</p>
              </div>
            )}
            <SessionControlPanel key={s.session_id} session={s} onChanged={onChanged} />
            <section>
              <div className="sec-title">任务</div>
              <p className="d-text">{s.task?.trim() || "未上报任务描述"}</p>
              {s.summary && (
                <p className="d-text d-result">
                  {s.outcome === "unknown" ? "已结束，任务结果未上报" : SESSION_STATE_LABEL[sessionState(s, now)]}
                  {s.summary !== "Session closed; task outcome not reported" && <>：{s.summary}</>}
                </p>
              )}
            </section>
            <section>
              <div className="sec-title">执行步骤</div>
              <StepsTimeline steps={detail.steps} />
            </section>
            <section>
              <div className="sec-title">会话信息</div>
              <dl className="kv">
                <dt>工作目录</dt>
                <dd className="mono"><span title={s.cwd ?? undefined}>{s.cwd || "未上报"}</span></dd>
                <dt>会话 ID</dt>
                <dd className="mono">
                  <span title={s.session_id}>{s.session_id}</span>
                  <button
                    title={copied ? "已复制" : "复制"}
                    aria-label="复制会话 ID"
                    onClick={() => void navigator.clipboard?.writeText(s.session_id).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    })}
                  >
                    <Icon name={copied ? "check" : "copy"} size={15} />
                  </button>
                </dd>
                <dt>开始于</dt>
                <dd>{s.started_at ? new Date(s.started_at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "未上报"}</dd>
                {s.host && <><dt>主机</dt><dd className="mono"><span>{s.host}</span></dd></>}
                {s.route_reason && (
                  <>
                    <dt>归组依据</dt>
                    <dd>{s.route_source ?? "?"} · {s.route_reason}{s.agent_locked ? " · 已锁定" : ""}</dd>
                  </>
                )}
              </dl>
            </section>
            <section>
              <div className="sec-title">会话回放</div>
              <TranscriptReplay turns={detail.turns} />
            </section>
            <HandoffPanel sessionId={s.session_id} defaultHarness={s.harness} />
          </div>
        )}
        {s && <div className="d-foot"><span>最近活动 {relativeTime(s.updated_at, now)}</span><span>{tool.name}</span></div>}
      </aside>
    </>
  );
}
