import { useCallback, useState } from "react";
import { connectSession, fetchConnectionSessions, fetchConnectors, fetchMagpieUsage } from "../api/client";
import type { AgentSummary, MagpieUsage } from "../api/types";
import { usePoll } from "../hooks/usePoll";
import "../session-control.css";

type Props = { agents: AgentSummary[]; onConnected: (id: string) => Promise<void>; onClose: () => void };
export function ConnectAI(props: Props) {
  const load = useCallback(fetchConnectors, []);
  const catalog = usePoll(load, 60000);
  const [selected, setSelected] = useState("claude-code");
  const [token, setToken] = useState("");
  const connector = catalog.data?.connectors.find(item => item.id === selected);
  return <section className="connect-ai" aria-label="接入工具">
    <div className="session-control__heading"><h2>接入正在使用的工具</h2><button className="btn-ghost" onClick={props.onClose}>收起</button></div>
    <p className="muted">按原来的方式使用 AI，在这里查看项目与会话。原生接入只记录状态，回复和授权仍在原工具中完成。</p>
    {catalog.error && <><p className="control-error" role="alert">{catalog.error}</p><form onSubmit={event => {
      event.preventDefault(); sessionStorage.setItem("vivarium.token", token); window.location.reload();
    }}><label>如果本地服务设置了访问令牌<input type="password" value={token} onChange={e => setToken(e.target.value)} autoComplete="off" /></label><button className="btn-ghost">使用令牌重连</button></form></>}
    <label>来源工具<select value={selected} onChange={e => setSelected(e.target.value)}>
      {(catalog.data?.connectors ?? [{ id: "claude-code", name: "Claude Code" }, { id: "codex", name: "Codex" }]).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {(selected === "claude-code" || selected === "codex") && <>
      <p>在 Vivarium 安装目录运行以下命令，预览接入设置：</p>
      <pre>{`node scripts/vivarium.mjs connect ${selected}`}</pre>
      <p>确认后添加 <code>--apply</code> 安装。只接入某个项目时，添加 <code>--project /path/to/project</code>。使用自定义数据目录时，两条命令都需要相同的 <code>--data-dir</code>。</p>
      <p>{selected === "codex" ? "安装后在 Codex 的 /hooks 中审阅并信任这些 Hooks。仅支持执行本地命令 Hooks 的版本和运行模式。" : "安装后重新打开 Claude Code，在 /hooks 中确认接入。"}</p>
      <p className="muted">下一次正常会话活动会自动显示在对应项目下。默认不采集提示词、工具参数或对话正文。</p>
      <details><summary>检查或移除接入</summary><pre>{`node scripts/vivarium.mjs doctor\nnode scripts/vivarium.mjs disconnect ${selected} --apply`}</pre></details>
    </>}
    {connector?.kind === "connection" && <RemoteConnection key={connector.id} connector={connector.id} {...props} />}
    {selected === "magpie" && <MagpiePanel />}
  </section>;
}
function MagpiePanel() {
  const [data, setData] = useState<MagpieUsage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div>
    <p>可选读取本机 Magpie 的模型用量汇总。不会修改模型配置，也不会从请求完成推断会话已结束。</p>
    <button className="btn-ghost" disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try { setData(await fetchMagpieUsage()); } catch (e) { setError(e instanceof Error ? e.message : "读取失败"); }
      finally { setBusy(false); }
    }}>{busy ? "读取中…" : "读取本机用量"}</button>
    {data?.available && <p role="status">Magpie {data.version} · {data.period} · 请求 {data.calls} · 错误 {data.errors} · 输入 {data.input} / 输出 {data.output} tokens</p>}
    {(error || data?.error) && <p role="status">{error || data?.error}</p>}
  </div>;
}
function RemoteConnection({ connector, agents, onConnected }: Props & { connector: string }) {
  const load = useCallback(() => fetchConnectionSessions(connector), [connector]);
  const source = usePoll(load, 15000);
  const [remote, setRemote] = useState("");
  const [line, setLine] = useState("inbox");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div>
    <p className="muted">显式连接已有会话后，可以使用此连接器支持的对话与控制能力。</p>
    {source.loading && !source.data && <p>正在发现会话…</p>}
    {(source.error || error) && <p className="control-error" role="alert">{source.error || error}</p>}
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError("");
      try { const result = await connectSession(connector, remote, line); await onConnected(result.session.session_id); }
      catch (e) { setError(e instanceof Error ? e.message : "连接失败"); }
      finally { setBusy(false); }
    }}>
      <label>原 AI 会话<select value={remote} required disabled={busy} onChange={e => setRemote(e.target.value)}>
        <option value="">选择会话…</option>
        {source.data?.agents.map(a => <option key={a.id} value={a.id}>{a.title || a.id.slice(0, 8)} · {a.provider} · {a.status}</option>)}
      </select></label>
      <label>项目分组<select value={line} disabled={busy} onChange={e => setLine(e.target.value)}>
        {agents.filter(a => !a.archived).map(a => <option key={a.agent_id} value={a.agent_id}>{a.display_name}</option>)}
      </select></label>
      <button className="workspace-primary" disabled={busy || !remote}>{busy ? "连接中…" : "连接这个会话"}</button>
    </form>
  </div>;
}
