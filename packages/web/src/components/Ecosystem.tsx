import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { SceneWorldSlot } from "@vivarium/schema";
import type { AgentSummary, SessionSummary } from "../api/types";
import type { Prefs, ThemeName } from "../hooks/usePrefs";
import { bucketOf, critterLabel, hash, isToday, sessionCharacter, sessionTitle, toolOf, type Bucket } from "../lib/display";
import { sessionState, SESSION_STATE_LABEL } from "../lib/sessionState";
import { WorkspaceIcon as Icon, type WorkspaceIconName } from "./WorkspaceIcon";

type Entry = { session: SessionSummary; bucket: Bucket };

type Props = {
  scene: SceneWorldSlot | null;
  agents: AgentSummary[];
  sessions: SessionSummary[];
  now: number;
  prefs: Prefs;
  onOpenSession: (id: string) => void;
  onOpenAgent: (id: string) => void;
};

/** The winding trail every terrace shares; critters are placed on it. */
const trailY = (t: number, h: number) => h * 0.62 + Math.sin(t * Math.PI * 2.2 + 0.6) * h * 0.08;
const SPEED = 32; // px per second along the trail
/** Trip progress spent fading in at the cottage and out at the warehouse. */
const FADE = 0.05;
/** Trip progress at which the bag is handed in to the warehouse. */
const DROP_AT = 0.9;
/** A walker closer than this to a standing critter hides its own tag. */
const PASSING_PX = 120;
/** Pixels kept clear at each end of the trail for the landmarks (and the done pile on wide terraces). */
const clearance = (w: number, hasPile: boolean) =>
  w < 600 ? { left: 90, right: 90 } :{ left: 150, right: hasPile ? 300 : 150 };
/** When critters stand closer than this, alternate them in front of / behind the trail. */
const CROWDED_PX = 84;

const STARS = Array.from({ length: 46 }, (_, i) => ({
  left: `${(i * 37.3) % 100}%`,
  top: `${((i * 53.7) % 150) + 6}px`,
  animationDelay: `-${(i % 7) * 0.4}s`,
  opacity: 0.4 + (i % 5) / 8,
}));

const THEMES: Array<{ id: ThemeName; label: string; icon: WorkspaceIconName }> = [
  { id: "day", label: "白天", icon: "sun" },
  { id: "dusk", label: "黄昏", icon: "sunset" },
  { id: "night", label: "夜晚", icon: "moon" },
];
const MOTION_LABEL = { system: "跟随系统", on: "动画开", off: "动画关" } as const;

export function Ecosystem({ scene, agents, sessions, now, prefs, onOpenSession, onOpenAgent }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const entries: Entry[] = sessions.map((session) => ({ session, bucket: bucketOf(sessionState(session, now)) }));
  const count = (bucket: Bucket) => entries.filter((entry) => entry.bucket === bucket).length;
  const waiting = entries
    .filter((entry) => entry.bucket === "wait")
    .sort((a, b) => b.session.updated_at.localeCompare(a.session.updated_at));
  const endedToday = entries.filter(
    ({ session, bucket }) => bucket === "done" && isToday(session.ended_at ?? session.updated_at, now),
  ).length;
  const quiet = count("quiet");
  const ordered = [...agents].sort((a, b) => {
    const rank = (agent: AgentSummary) =>
      agent.agent_id === "inbox" ? 2 : sessions.some((session) => session.agent_id === agent.agent_id) ? 0 : 1;
    return rank(a) - rank(b) || a.created_at.localeCompare(b.created_at) || a.agent_id.localeCompare(b.agent_id);
  });

  // Working critters carry their bag from the cottage on the left to the warehouse on the right, then set off again.
  useEffect(() => {
    const scope = root.current;
    if (!prefs.motionOn || !scope) return;
    let frame = 0;
    const walkers = () => scope.querySelectorAll<HTMLElement>(".critter[data-walk]");
    const step = (time: number) => {
      walkers().forEach((critter) => {
        const geo = critter.parentElement!.dataset;
        const x0 = Number(geo.x0), x1 = Number(geo.x1), h = Number(geo.h);
        if (!h) return;
        const t = ((time / 1000) * (SPEED / (x1 - x0)) + Number(critter.dataset.phase)) % 1;
        critter.style.left = `${x0 + (x1 - x0) * t}px`;
        critter.style.top = `${trailY(t, h) + 8}px`;
        critter.style.opacity = String(Math.min(1, t / FADE, (1 - t) / FADE));
        critter.classList.toggle("dropped", t > DROP_AT);
        // Hide the walker's tag while it passes a critter standing still, so the two tags never stack.
        const x = x0 + (x1 - x0) * t;
        const passing = [...critter.parentElement!.querySelectorAll<HTMLElement>(".critter:not([data-walk])")]
          .some((other) => Math.abs(parseFloat(other.style.left) - x) < PASSING_PX);
        critter.classList.toggle("passing", passing);
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      walkers().forEach((critter) => {
        const geo = critter.parentElement!.dataset;
        const x0 = Number(geo.x0), x1 = Number(geo.x1), t = Number(critter.dataset.x);
        critter.style.left = `${x0 + (x1 - x0) * t}px`;
        critter.style.top = `${trailY(t, Number(geo.h)) + 8 + Number(critter.dataset.lane)}px`;
        critter.style.opacity = "";
        critter.classList.remove("dropped", "passing");
      });
    };
  }, [prefs.motionOn]);

  const first = waiting[0]?.session;
  const motionBlocked = prefs.motion === "system" && prefs.systemReduced;
  return (
    <div className="scene" ref={root}>
      <div className="sky-deco" aria-hidden="true">
        <div className="stars">{STARS.map((style, i) => <span className="star" style={style} key={i} />)}</div>
        <div className="sun" />
        <div className="cloud" style={{ top: 44, width: 90, animationDelay: "-12s" }} />
        <div className="cloud" style={{ top: 86, width: 64, animationDelay: "-38s", animationDuration: "80s" }} />
      </div>
      <svg className="hills" viewBox="0 0 1200 100" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 70 C120 30 220 40 330 58 S560 20 700 44 S960 18 1200 50 V100 H0Z" style={{ fill: "var(--hill-far)" }} />
        <path d="M0 86 C160 56 300 70 430 80 S700 54 860 72 S1080 66 1200 74 V100 H0Z" style={{ fill: "var(--hill-mid)" }} />
        <path d="M0 96 C240 86 520 92 760 90 S1080 88 1200 92 V100 H0Z" style={{ fill: "var(--ground)" }} />
      </svg>

      <div className="scene-top">
        <div className="kpis">
          {first ? (
            <button className="glass kpi need" onClick={() => onOpenSession(first.session_id)}>
              <span className="need-count">{waiting.length}</span>
              <span className="need-body">
                <b>需要你处理</b>
                <span>{sessionTitle(first)}</span>
                <small>{first.state_reason || "等待你的回复或授权"} · {toolOf(first.harness).name}</small>
              </span>
              <span className="need-go">去处理 →</span>
            </button>
          ) : (
            <div className="glass kpi need is-calm">
              <span className="need-count"><Icon name="check" size={22} /></span>
              <span className="need-body">
                <b>没有需要你处理的</b>
                <span>会话需要授权或回复时，会出现在这里。</span>
              </span>
            </div>
          )}
          <div className="glass kpi run">
            <span className="kpi-label"><Icon name="play" size={14} />运行中</span>
            <span className="kpi-value">{count("run")}</span>
            {quiet > 0 && <span className="kpi-note">另有 {quiet} 个暂无更新</span>}
          </div>
          <div className="glass kpi pause">
            <span className="kpi-label"><Icon name="pause" size={14} />已暂停</span>
            <span className="kpi-value">{count("pause")}</span>
          </div>
          <div className="glass kpi done">
            <span className="kpi-label"><Icon name="check" size={14} />今日结束</span>
            <span className="kpi-value">{endedToday}</span>
          </div>
        </div>
        <div className="scene-tools">
          <div className="seg theme-seg" role="group" aria-label="场景时间">
            {THEMES.map((theme) => (
              <button
                key={theme.id}
                className={prefs.theme === theme.id ? "is-active" : ""}
                aria-pressed={prefs.theme === theme.id}
                onClick={() => prefs.setTheme(theme.id)}
              >
                <Icon name={theme.icon} size={15} />
                <span>{theme.label}</span>
              </button>
            ))}
          </div>
          <div className="seg">
            <button
              className={`motion-btn ${motionBlocked ? "sys-off" : ""}`}
              onClick={prefs.cycleMotion}
              title={motionBlocked
                ? "系统开启了「减少动态效果」，动物保持静止。点击切换为「动画开」"
                : `动画：${MOTION_LABEL[prefs.motion]}（点击切换）`}
            >
              <Icon name={prefs.motionOn ? "play" : "pause"} size={15} />
              <span>{MOTION_LABEL[prefs.motion]}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="terraces" role="group" aria-label="按项目分组排列的会话">
        {ordered.map((agent) => (
          <Terrace
            key={agent.agent_id}
            agent={agent}
            entries={entries.filter((entry) => entry.session.agent_id === agent.agent_id)}
            scene={scene}
            onOpenSession={onOpenSession}
            onOpenAgent={onOpenAgent}
          />
        ))}
        {!ordered.length && <p className="terraces-empty">还没有项目分组。接入一个工具，第一段工作就会出现在这里。</p>}
      </div>
      <div className="legend">
        <span><i className="dot run" />运行中 · 带着行李走向仓库</span>
        <span><i className="dot wait" />需要你 · 举牌等你</span>
        <span><i className="dot pause" />已暂停 · 停在原地</span>
        <span><i className="dot quiet" />暂无更新 · 原地打盹</span>
        <span><i className="dot done" />已结束 · 回到仓库</span>
        <span className="legend-note">动物的位置只表示状态，不代表完成进度</span>
      </div>
    </div>
  );
}

function Terrace({
  agent,
  entries,
  scene,
  onOpenSession,
  onOpenAgent,
}: {
  agent: AgentSummary;
  entries: Entry[];
  scene: SceneWorldSlot | null;
  onOpenSession: (id: string) => void;
  onOpenAgent: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const live = entries
    .filter((entry) => entry.bucket !== "done")
    .sort((a, b) => (a.session.started_at ?? a.session.session_id).localeCompare(b.session.started_at ?? b.session.session_id));
  const done = entries
    .filter((entry) => entry.bucket === "done")
    .sort((a, b) => b.session.updated_at.localeCompare(a.session.updated_at));
  const waits = live.filter((entry) => entry.bucket === "wait").length;
  const empty = !entries.length;

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ w: element.clientWidth, h: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [empty]);

  const title = (
    <button className="terrace-name" onClick={() => onOpenAgent(agent.agent_id)}>
      {agent.display_name}
    </button>
  );
  if (empty) {
    return (
      <div className={`terrace is-empty ${agent.archived ? "is-archived" : ""}`}>
        <div className="terrace-head">
          {title}
          <span className="terrace-meta">暂无会话<span className="quiet-note"> · 小路很安静，等下一次出发</span>{agent.archived && " · 已归档"}</span>
        </div>
      </div>
    );
  }

  const { w, h } = size;
  const x0 = w < 600 ? 56 : 84;
  const x1 = w - x0;
  let d = "";
  for (let i = 0; i <= 60 && h; i++) {
    const t = i / 60;
    d += `${i ? "L" : "M"}${(x0 + (x1 - x0) * t).toFixed(1)} ${trailY(t, h).toFixed(1)} `;
  }
  const span = Math.max(x1 - x0, 1);
  const clear = clearance(w, done.length > 0);
  const lo = Math.max(0, (clear.left - x0) / span);
  const hi = Math.max(lo, Math.min(1, (w - clear.right - x0) / span));
  const spacing = (hi - lo) / Math.max(live.length, 1);
  const walkers = live.filter((entry) => entry.bucket === "run").map((entry) => entry.session.session_id);
  const crowded = live.length > 1 && spacing * span < CROWDED_PX;
  return (
    <div
      className={`terrace ${agent.archived ? "is-archived" : ""}`}
      ref={ref}
      data-x0={x0}
      data-x1={x1}
      data-h={h}
    >
      <div className="terrace-head">
        {title}
        <span className="terrace-meta">
          <span>{live.length} 个进行中{done.length ? ` · ${done.length} 个已结束` : ""}{agent.archived && " · 已归档"}</span>
          {waits > 0 && <span className="wait-chip"><Icon name="hand" size={14} />{waits} 个需要你</span>}
        </span>
      </div>
      <svg className="path" viewBox={`0 0 ${w || 1} ${h || 1}`} aria-hidden="true">
        {h > 0 && [[0.2, -1], [0.36, 1], [0.53, -1], [0.8, 1], [0.9, -1]].map(([t, side], i) => (
          <g key={i} transform={`translate(${x0 + (x1 - x0) * t!} ${trailY(t!, h) + (side! > 0 ? 30 : -36)})`}>
            <path d="M-3 4l-2-7M0 4l1-9M3 4l3-6" className="grass" />
            {i % 2
              ? <circle cx="7" cy="-3" r="3" className="flower" />
              : <><circle cx="-7" cy="-1" r="2.4" className="flower" /><circle cx="8" cy="0" r="2" className="flower" /></>}
          </g>
        ))}
        <path d={d} className="edge" strokeWidth="26" fill="none" strokeLinecap="round" />
        <path d={d} className="band" strokeWidth="22" fill="none" strokeLinecap="round" />
        <path d={d} className="dash" strokeWidth="1.5" strokeDasharray="2 9" fill="none" strokeLinecap="round" />
      </svg>
      {scene?.route && (
        <>
          <div className="landmark home">
            <img src={scene.route.start_asset} alt={scene.route.start_label ?? "出发小屋"} />
            <span className="window-glow" />
          </div>
          <div className="landmark store">
            <img src={scene.route.finish_asset} alt={scene.route.finish_label ?? "成果仓库"} />
          </div>
        </>
      )}
      {done.length > 0 && (
        <button
          className="done-pile"
          onClick={() => onOpenAgent(agent.agent_id)}
          aria-label={`${agent.display_name}：${done.length} 个已结束的会话`}
        >
          {done.slice(0, 4).map(({ session }) => <Sprite key={session.session_id} scene={scene} session={session} />)}
          <span>{done.length} 个已到仓库</span>
        </button>
      )}
      {h > 0 && live.map(({ session, bucket }, index) => {
        const jitter = ((hash(session.session_id) % 7) - 3) * 0.006;
        const t = Math.min(Math.max(lo + spacing * (index + 0.5) + jitter, lo), hi);
        const trip = walkers.indexOf(session.session_id);
        const lane = crowded ? (index % 2 ? 14 : -10) : 0;
        const tool = toolOf(session.harness);
        const label = SESSION_STATE_LABEL[sessionState(session)];
        return (
          <button
            key={session.session_id}
            className={`critter ${bucket}${lane > 0 ? " front" : ""}`}
            data-walk={bucket === "run" ? "" : undefined}
            data-x={t}
            data-lane={lane}
            data-phase={trip < 0 ? undefined : (trip + 0.5) / walkers.length + jitter}
            style={{ left: x0 + span * t, top: trailY(t, h) + 8 + lane } as CSSProperties}
            onClick={() => onOpenSession(session.session_id)}
            aria-label={`${sessionTitle(session)}，${label}，${tool.name}`}
            title={`${sessionTitle(session)}\n${label}${session.state_reason ? `：${session.state_reason}` : ""}`}
          >
            <span className="critter-body">
              <span className="critter-glow" />
              <span className="critter-sprite">
                <Sprite scene={scene} session={session} />
                <svg className={`critter-bag ${tool.key}`} viewBox="0 0 24 22" aria-hidden="true">
                  <path className="bag-handle" d="M8.5 7.5V5a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v2.5" />
                  <rect x="2" y="7" width="20" height="13" rx="3.5" />
                  <path className="bag-strap" d="M7.5 7v13M16.5 7v13" />
                </svg>
              </span>
              {bucket === "wait" && <span className="critter-bubble">?</span>}
              {bucket === "pause" && (
                <span className="pause-badge">
                  <svg viewBox="0 0 10 10"><rect x="1.5" y="1" width="2.4" height="8" rx="1" /><rect x="6.1" y="1" width="2.4" height="8" rx="1" /></svg>
                </span>
              )}
              {bucket === "quiet" && <span className="pause-badge quiet-badge">z</span>}
            </span>
            <span className="critter-tag">
              <span className={`tool-dot ${tool.key}`} />
              <em>{critterLabel(session)}</em>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function Sprite({ scene, session }: { scene: SceneWorldSlot | null; session: SessionSummary }) {
  const character = sessionCharacter(scene, session);
  return character
    ? <img src={character.asset} alt="" draggable={false} />
    : <span className={`sprite-token ${toolOf(session.harness).key}`}>{toolOf(session.harness).mark}</span>;
}
