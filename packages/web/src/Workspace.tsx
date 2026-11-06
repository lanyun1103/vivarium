import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SceneWorldSlot } from "@vivarium/schema";
import {
  fetchAgent,
  fetchAgents,
  fetchSessionDetail,
  fetchSessions,
  patchAgent,
  suggestBrain,
} from "./api/client";
import type { AgentSummary, SessionSummary } from "./api/types";
import { BrainPanel, CreateAgentForm } from "./components/AgentViews";
import { ConnectAI } from "./components/ConnectAI";
import { Ecosystem, Sprite } from "./components/Ecosystem";
import { PluginPicker } from "./components/PluginPicker";
import { SessionTable, type SessionFilter } from "./components/SessionTable";
import { SessionDrawer } from "./components/SessionViews";
import { WorkspaceIcon as Icon } from "./components/WorkspaceIcon";
import { usePoll } from "./hooks/usePoll";
import { usePrefs } from "./hooks/usePrefs";
import { bucketOf, formatDuration, isToday, sessionDuration, sessionTitle, toolOf, type Bucket, type ToolKey } from "./lib/display";
import { sessionState, SESSION_STATE_LABEL } from "./lib/sessionState";
import { relativeTime } from "./lib/worldState";
import { usePlugins } from "./plugins/PluginContext";
import "./workspace.css";

const POLL_MS = 4000;
const PAGE = 200;

type View = "overview" | "sessions";

export function Workspace() {
  const { plugin, error: pluginError } = usePlugins();
  const scene = plugin.scene;
  const prefs = usePrefs();
  const [view, setView] = useState<View>("overview");
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [archiveView, setArchiveView] = useState(false);
  const [openAgentId, setOpenAgentId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [showConnect, setShowConnect] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const drawerOpener = useRef<HTMLElement | null>(null);
  const now = Date.now();

  const loadDashboard = useCallback(async () => {
    const [agents, sessions] = await Promise.all([fetchAgents(200, showArchived), fetchSessions(PAGE)]);
    return { agents: agents.agents, sessions: sessions.sessions, hasMore: Boolean(sessions.has_more) };
  }, [showArchived]);
  const dashboard = usePoll(loadDashboard, POLL_MS);
  const agents = dashboard.data?.agents ?? [];
  const sessions = dashboard.data?.sessions ?? [];

  // Archived sessions and later pages are only fetched while the list asks for them.
  const pagedList = archiveView || offset > 0;
  const loadPage = useCallback(
    () => fetchSessions(PAGE, undefined, archiveView, offset),
    [archiveView, offset],
  );
  const pagePoll = usePoll(loadPage, POLL_MS, view === "sessions" && pagedList);
  const loadAgent = useCallback(
    () => (openAgentId ? fetchAgent(openAgentId) : Promise.resolve(null)),
    [openAgentId],
  );
  const agentPoll = usePoll(loadAgent, POLL_MS, Boolean(openAgentId));
  const loadBrain = useCallback(
    () => (openAgentId ? suggestBrain({ agent_id: openAgentId }) : Promise.resolve(null)),
    [openAgentId],
  );
  const brainPoll = usePoll(loadBrain, POLL_MS, Boolean(openAgentId));
  const loadDetail = useCallback(
    () => (selectedId ? fetchSessionDetail(selectedId) : Promise.resolve(null)),
    [selectedId],
  );
  const detailPoll = usePoll(loadDetail, POLL_MS, Boolean(selectedId));

  const names = useMemo(
    () => new Map(agents.map((agent) => [agent.agent_id, agent.display_name])),
    [agents],
  );
  const activeAgent = agentPoll.data?.agent;
  const listSource = openAgentId
    ? (agentPoll.data?.sessions ?? [])
    : pagedList
      ? (pagePoll.data?.sessions ?? [])
      : sessions;
  const hasMore = pagedList ? Boolean(pagePoll.data?.has_more) : Boolean(dashboard.data?.hasMore);
  const query = search.trim().toLowerCase();
  const listSessions = query
    ? listSource.filter((session) =>
      [session.task, toolOf(session.harness).name, session.model, names.get(session.agent_id ?? "")].some(
        (text) => text?.toLowerCase().includes(query),
      ))
    : listSource;
  const buckets = sessions.map((session) => bucketOf(sessionState(session, now)));
  const waitCount = buckets.filter((bucket) => bucket === "wait").length;

  function navigate(next: View, options: { filter?: SessionFilter; archive?: boolean; agent?: string | null } = {}) {
    setView(next);
    setFilter(options.filter ?? "all");
    setArchiveView(Boolean(options.archive));
    setOpenAgentId(options.agent ?? null);
    setOffset(0);
    setMutationError(null);
    if (next === "overview") setSearch("");
  }
  const openAgent = (id: string) => navigate("sessions", { agent: id });
  function openSession(id: string) {
    drawerOpener.current = document.activeElement as HTMLElement | null;
    setSelectedId(id);
  }
  const closeSession = useCallback(() => {
    setSelectedId(null);
    drawerOpener.current?.focus();
  }, []);
  async function refreshAll() {
    await Promise.all([
      dashboard.refresh(),
      pagePoll.refresh(),
      agentPoll.refresh(),
      brainPoll.refresh(),
      detailPoll.refresh(),
    ]);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === "Escape" && selectedId && !showCreate) {
        closeSession();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectedId, showCreate, closeSession]);

  useEffect(() => {
    if (!showCreate) return;
    const previous = document.activeElement as HTMLElement | null;
    modalRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setShowCreate(false);
      if (event.key !== "Tab") return;
      const items = modalRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)");
      if (!items?.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, [showCreate]);

  const overview = view === "overview";
  const title = openAgentId
    ? (activeAgent?.display_name ?? names.get(openAgentId) ?? "项目分组")
    : overview ? "总览" : archiveView ? "归档" : filter === "wait" ? "需要你" : "会话";
  const subtitle = openAgentId
    ? (activeAgent?.description ?? "这个项目分组下的全部会话")
    : overview
      ? `${new Date(now).toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "short" })} · ${agents.length} 个项目里有 ${sessions.length}${dashboard.data?.hasMore ? "+" : ""} 段工作`
      : archiveView ? "归档的会话收起了动物，记录仍然保留" : "来自 Claude Code、Codex 和 Paseo 的所有会话";
  const errorText = mutationError ?? detailPoll.error ?? agentPoll.error ?? pagePoll.error ??
    (dashboard.error ? "本地服务连接中断，请确认 Vivarium 正在运行。" : null);
  const pager = !openAgentId && (offset > 0 || hasMore) && (
    <span className="pager">
      <button disabled={offset === 0} onClick={() => setOffset((n) => Math.max(0, n - PAGE))}>上一页</button>
      <span>第 {offset / PAGE + 1} 页</span>
      <button disabled={!hasMore} onClick={() => setOffset((n) => n + PAGE)}>下一页</button>
    </span>
  );

  return (
    <div className="app">
      <a href="#main" className="skip-link">跳到主要内容</a>
      <aside className="side">
        <button className="brand" onClick={() => navigate("overview")} aria-label="Vivarium 总览">
          <span className="brand-mark"><Icon name="leaf" /></span>
          <span className="brand-name">Vivarium<span className="brand-sub">你的 AI 生态箱</span></span>
        </button>
        <nav className="nav nav-main" aria-label="主导航">
          <button className={`nav-item ${overview ? "is-active" : ""}`} onClick={() => navigate("overview")}>
            <Icon name="home" />总览
          </button>
          <button
            className={`nav-item ${view === "sessions" && !openAgentId && !archiveView && filter !== "wait" ? "is-active" : ""}`}
            onClick={() => navigate("sessions")}
          >
            <Icon name="list" />会话<span className="count">{sessions.length}{dashboard.data?.hasMore ? "+" : ""}</span>
          </button>
          <button
            className={`nav-item ${view === "sessions" && !openAgentId && !archiveView && filter === "wait" ? "is-active" : ""}`}
            onClick={() => navigate("sessions", { filter: "wait" })}
          >
            <Icon name="bell" />需要你{waitCount > 0 && <span className="badge">{waitCount}</span>}
          </button>
          <button
            className={`nav-item ${archiveView && !openAgentId ? "is-active" : ""}`}
            onClick={() => navigate("sessions", { archive: true })}
          >
            <Icon name="archive" />归档
          </button>
        </nav>
        <div className="side-projects">
          <div className="nav-label">
            <span>项目</span>
            <button
              className={showArchived ? "is-on" : ""}
              aria-pressed={showArchived}
              onClick={() => setShowArchived((value) => !value)}
              title={showArchived ? "隐藏已归档的项目" : "显示已归档的项目"}
            >
              {showArchived ? "含归档" : agents.length}
            </button>
          </div>
          <nav className="nav" aria-label="项目分组">
            {agents.map((agent) => (
              <ProjectItem
                key={agent.agent_id}
                agent={agent}
                sessions={sessions}
                scene={scene}
                now={now}
                active={openAgentId === agent.agent_id}
                onOpen={() => openAgent(agent.agent_id)}
              />
            ))}
          </nav>
          <button className="nav-item nav-add" onClick={() => setShowCreate(true)}>
            <Icon name="plus" />新建分组
          </button>
        </div>
        <div className="side-foot">
          <PluginPicker />
          <div className="conn">
            <span className={`dot ${dashboard.error ? "wait" : dashboard.data ? "run" : "quiet"}`} />
            {dashboard.error ? "本地服务连接中断" : dashboard.data ? "本地服务已连接" : "正在连接"}
            <button onClick={() => setShowConnect((value) => !value)}>连接 AI</button>
          </div>
        </div>
      </aside>

      <main className="main" id="main">
        <header className="topbar">
          <div className="page-title">
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
          <div className="topbar-right">
            {openAgentId && (
              <button
                className="chip-btn"
                disabled={!activeAgent || archiving || openAgentId === "inbox"}
                onClick={() => {
                  if (!activeAgent) return;
                  setArchiving(true);
                  setMutationError(null);
                  void patchAgent(openAgentId, { archived: !activeAgent.archived })
                    .then(refreshAll)
                    .catch((error: unknown) => setMutationError(error instanceof Error ? error.message : String(error)))
                    .finally(() => setArchiving(false));
                }}
              >
                <Icon name="archive" size={15} />
                {archiving ? "处理中…" : activeAgent?.archived ? "取消归档" : "归档分组"}
              </button>
            )}
            <label className="search">
              <Icon name="search" />
              <input
                ref={searchRef}
                type="search"
                aria-label="搜索会话"
                placeholder="搜索会话、项目或工具"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  if (overview && event.target.value) navigate("sessions");
                }}
              />
              <kbd>⌘K</kbd>
            </label>
            <button className="icon-btn" title="刷新" aria-label="刷新" onClick={() => void refreshAll()}>
              <Icon name="refresh" />
            </button>
          </div>
        </header>

        {errorText && <div className="notice-error" role="alert">{errorText}</div>}
        {pluginError && <div className="notice-error" role="alert">小世界加载失败，已切回基础视图。{pluginError}</div>}
        {showConnect && (
          <ConnectAI
            agents={agents}
            onClose={() => setShowConnect(false)}
            onConnected={async (id) => {
              navigate("overview");
              setShowConnect(false);
              openSession(id);
              await refreshAll();
            }}
          />
        )}

        {overview ? (
          <section className="view" aria-label="总览">
            <Ecosystem
              scene={scene}
              agents={agents}
              sessions={sessions}
              now={now}
              prefs={prefs}
              onOpenSession={openSession}
              onOpenAgent={openAgent}
            />
            <div className="grid-2">
              <RecentCard
                sessions={sessions}
                scene={scene}
                names={names}
                now={now}
                onOpen={openSession}
                onAll={() => navigate("sessions")}
              />
              <TodayCard sessions={sessions} now={now} />
            </div>
          </section>
        ) : (
          <section className="view" aria-label={title}>
            {openAgentId && (
              <div className="card brain-card">
                <BrainPanel
                  key={openAgentId}
                  data={brainPoll.data}
                  loading={brainPoll.loading}
                  error={brainPoll.error}
                  onApplied={() => void refreshAll()}
                />
              </div>
            )}
            <SessionTable
              sessions={listSessions}
              names={names}
              scene={scene}
              now={now}
              filter={filter}
              onFilter={setFilter}
              onOpen={openSession}
              footer={pager}
            />
          </section>
        )}
      </main>

      {selectedId && (
        <SessionDrawer
          key={selectedId}
          detail={detailPoll.data}
          loading={detailPoll.loading}
          scene={scene}
          now={now}
          agentName={names.get(detailPoll.data?.session.agent_id ?? "")}
          onClose={closeSession}
          onChanged={refreshAll}
        />
      )}

      {showCreate && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setShowCreate(false);
          }}
        >
          <div className="modal" role="dialog" aria-modal="true" aria-label="新建项目分组" ref={modalRef}>
            <button className="modal-close" aria-label="关闭" onClick={() => setShowCreate(false)}>
              <Icon name="close" />
            </button>
            <span className="modal-eyebrow"><Icon name="leaf" size={18} />给新的工作，一块地方</span>
            <CreateAgentForm
              onCreated={() => {
                setShowCreate(false);
                void dashboard.refresh();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectItem({
  agent,
  sessions,
  scene,
  now,
  active,
  onOpen,
}: {
  agent: AgentSummary;
  sessions: SessionSummary[];
  scene: SceneWorldSlot | null;
  now: number;
  active: boolean;
  onOpen: () => void;
}) {
  const own = sessions.filter((session) => session.agent_id === agent.agent_id);
  const states = own.map((session) => ({ session, bucket: bucketOf(sessionState(session, now)) }));
  const live = states.filter((entry) => entry.bucket !== "done");
  const top: Bucket = states.some((entry) => entry.bucket === "wait")
    ? "wait"
    : live.some((entry) => entry.bucket === "run")
      ? "run"
      : live.length ? "pause" : "done";
  const faces = (live.length ? live : states).slice(0, 3);
  return (
    <button className={`proj ${active ? "is-active" : ""} ${agent.archived ? "is-archived" : ""}`} onClick={onOpen}>
      <span className="proj-stack">
        {faces.length
          ? faces.map(({ session }) => <Sprite key={session.session_id} scene={scene} session={session} />)
          : scene?.route ? <img src={scene.route.start_asset} alt="" /> : <span className="sprite-token other">{agent.display_name.slice(0, 1)}</span>}
      </span>
      <span className="proj-name">{agent.display_name}</span>
      <span className={`dot ${top}`} title={{ wait: "有会话需要你", run: "有会话在运行", pause: "有会话未结束", done: "没有进行中的会话", quiet: "" }[top]} />
    </button>
  );
}

function RecentCard({
  sessions,
  scene,
  names,
  now,
  onOpen,
  onAll,
}: {
  sessions: SessionSummary[];
  scene: SceneWorldSlot | null;
  names: Map<string, string>;
  now: number;
  onOpen: (id: string) => void;
  onAll: () => void;
}) {
  const recent = [...sessions].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6);
  return (
    <div className="card">
      <div className="card-head">
        <h2>最近动态</h2>
        <button className="link" onClick={onAll}>全部会话 <Icon name="arrow" size={14} /></button>
      </div>
      <ul className="feed">
        {recent.map((session) => {
          const state = sessionState(session, now);
          const wait = bucketOf(state) === "wait";
          return (
            <li key={session.session_id}>
              <button onClick={() => onOpen(session.session_id)}>
                <span className="avatar"><Sprite scene={scene} session={session} /></span>
                <span className="feed-main">
                  <span className="feed-title">{sessionTitle(session)}</span>
                  <span className={`feed-desc ${wait ? "wait" : ""}`}>
                    {wait ? "需要你处理" : SESSION_STATE_LABEL[state]}
                    {session.state_reason ? ` · ${session.state_reason}` : ` · ${names.get(session.agent_id ?? "") ?? "未归组"}`}
                  </span>
                </span>
                <time dateTime={session.updated_at}>{relativeTime(session.updated_at, now)}</time>
              </button>
            </li>
          );
        })}
      </ul>
      {!recent.length && <p className="card-empty">还没有会话。接入一个工具，工作就会在这里留下足迹。</p>}
    </div>
  );
}

const TOOL_ORDER: Array<{ key: ToolKey; name: string }> = [
  { key: "claude", name: "Claude Code" },
  { key: "codex", name: "Codex" },
  { key: "paseo", name: "Paseo" },
  { key: "other", name: "其他" },
];

function TodayCard({ sessions, now }: { sessions: SessionSummary[]; now: number }) {
  const today = sessions.filter((session) => isToday(session.started_at ?? session.updated_at, now));
  const runtime = today.reduce((sum, session) => sum + (sessionDuration(session, now) ?? 0), 0);
  const tools = TOOL_ORDER
    .map((tool) => ({ ...tool, count: today.filter((session) => toolOf(session.harness).key === tool.key).length }))
    .filter((tool) => tool.count > 0);
  const percent = (count: number) => `${Math.round((count / today.length) * 100)}%`;
  return (
    <div className="card">
      <div className="card-head">
        <h2>今天</h2>
        <span className="card-sub">截至 {new Date(now).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</span>
      </div>
      <div className="today-stats">
        <div><b>{today.length}</b><span>段会话</span></div>
        <div><b>{today.length ? formatDuration(runtime) : "—"}</b><span>累计运行</span></div>
      </div>
      {today.length > 0 ? (
        <>
          <div className="dist-label"><span>按工具</span><span>{today.length} 段</span></div>
          <div
            className="dist"
            role="img"
            aria-label={tools.map((tool) => `${tool.name} ${tool.count} 段`).join("，")}
          >
            {tools.map((tool) => (
              <i key={tool.key} className={tool.key} style={{ flex: tool.count }} title={`${tool.name} · ${tool.count} 段 · ${percent(tool.count)}`} />
            ))}
          </div>
          <ul className="dist-legend">
            {tools.map((tool) => (
              <li key={tool.key}>
                <span className={`tool-dot ${tool.key}`} />{tool.name}<b>{tool.count}</b><small>{percent(tool.count)}</small>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="card-empty">今天还没有新的会话。</p>
      )}
    </div>
  );
}
