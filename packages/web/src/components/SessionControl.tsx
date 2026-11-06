import { useCallback, useEffect, useRef, useState } from "react";
import { archiveSession, ControlError, fetchSessionControl, sendSessionAction } from "../api/client";
import type { AIRequest, SessionSummary } from "../api/types";
import { usePoll } from "../hooks/usePoll";
import "../session-control.css";

function newCommandId() {
  // crypto.randomUUID is unavailable on plain HTTP LAN origins.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
}

export function SessionControlPanel({ session, onChanged }: { session: SessionSummary; onChanged: () => Promise<void> }) {
  const load = useCallback(() => fetchSessionControl(session.session_id), [session.session_id]);
  const control = usePoll(load, 5000);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef<{ id: string; action: Record<string, unknown> } | null>(null);
  const sending = useRef(false);
  const data = control.data;
  const conversation = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const lastTurn = data?.turns?.at(-1)?.content;
  useEffect(() => {
    if (followLatest.current && conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight;
  }, [lastTurn]);

  async function send(action?: Record<string, unknown>) {
    if (sending.current) return;
    if (!pending.current && action) pending.current = { id: newCommandId(), action };
    const command = pending.current;
    if (!command) return;
    sending.current = true; setBusy(true); setError(""); setNotice("");
    try {
      const result = await sendSessionAction(session.session_id, command.id, command.action);
      if (result.status === "sent") {
        if (command.action.kind === "message") setDraft("");
        pending.current = null; setUncertain(false);
        setNotice("原工具已确认收到，AI 的后续回复会显示在下方。");
        await Promise.allSettled([control.refresh(), onChanged()]);
      } else {
        setUncertain(true);
        setError(result.detail ?? "正在核对送达状态，请勿重复发送。");
      }
    } catch (e) {
      if (e instanceof ControlError && e.status >= 400 && e.status < 500) {
        pending.current = null; setUncertain(false);
      } else setUncertain(true);
      setError(e instanceof Error ? e.message : "发送失败");
    } finally { setBusy(false); sending.current = false; }
  }

  const disabled = busy || uncertain || Boolean(session.archived_at) || Boolean(control.error || data?.error) || !data?.connected;
  return <section className="session-control" aria-label="会话操作">
    <div className="session-control__heading">
      <h3>{session.archived_at ? "已归档的会话" : data?.capabilities?.reply ? "与 AI 对话" : "会话观测"}</h3>
      <button className="btn-ghost" disabled={archiving || busy} onClick={async () => {
        setArchiving(true); setError("");
        try { await archiveSession(session.session_id, !session.archived_at); await onChanged(); }
        catch (e) { setError(e instanceof Error ? e.message : "归档失败"); }
        finally { setArchiving(false); }
      }}>{archiving ? "处理中…" : session.archived_at ? "恢复会话" : "归档会话"}</button>
    </div>
    <p className="muted">归档会收起动物并保留记录；AI 在原工具中的运行不受影响。</p>
    {control.loading && !data && <p>正在连接原 AI…</p>}
    {(control.error || data?.error) && <p className="control-error" role="alert">{control.error || data?.error}</p>}
    {data?.notice && <p className="muted">{data.notice}</p>}
    {data?.connected && <>
      <p className="control-connection">{data.connector_name} · {data.provider} · {data.model} <span>{data.error ? "连接异常" : "已连接"}</span></p>
      <p className="muted">原会话 {data.remote_id?.slice(0, 8)} · {data.status}</p>
      {data.capabilities?.permissions && data.requests?.map(request => <RequestForm key={request.id} request={request} disabled={disabled} onSend={send} />)}
      <div className="control-conversation" aria-label="AI 最近对话" ref={conversation} onScroll={event => {
        const element = event.currentTarget;
        followLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 50;
      }}>
        {!data.turns?.length && <p className="muted">暂时没有对话内容。</p>}
        {data.turns?.map((turn, i) => <article key={turn.id ?? i} className={`control-turn control-turn--${turn.role}`}>
          <strong>{turn.role === "user" ? "你" : "AI"}</strong><p>{turn.content}</p>
        </article>)}
      </div>
      {data.capabilities?.reply && <form onSubmit={event => { event.preventDefault(); void send({ kind: "message", text: draft }); }}>
        <label htmlFor={`reply-${session.session_id}`}>回复这个 AI</label>
        <textarea id={`reply-${session.session_id}`} value={draft} maxLength={32000} rows={3}
          disabled={disabled || !data.can_reply} placeholder={data.requests?.length ? "先回答上方的问题或处理权限请求" : "输入回答或下一步要求…"}
          onChange={event => setDraft(event.target.value)} />
        <button className="workspace-primary" disabled={disabled || !data.can_reply || !draft.trim()}>{busy ? "发送中…" : "发送给 AI"}</button>
      </form>}
    </>}
    {notice && <p role="status" className="control-success">{notice}</p>}
    {error && <p role="alert" className="control-error">{error}</p>}
    {uncertain && <div className="control-actions">
      <button className="btn-ghost" disabled={busy} onClick={() => void send()}>核对上次送达</button>
      <button className="btn-ghost" disabled={busy} onClick={() => { pending.current = null; setUncertain(false); setError(""); }}>已在原会话核对，开始新消息</button>
    </div>}
  </section>;
}

function RequestForm({ request, disabled, onSend }: { request: AIRequest; disabled: boolean; onSend: (action: Record<string, unknown>) => Promise<void> }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const questions = request.input?.questions;
  const isQuestion = request.kind === "question";
  const supported = !isQuestion || (Array.isArray(questions) && questions.length > 0 && questions.every(q => typeof q.question === "string"));
  const ready = !isQuestion || Boolean(questions?.every((q, i) => answers[q.header ?? q.id ?? String(i)]?.trim()));
  const actions = request.actions?.length ? request.actions : [
    { id: "", label: isQuestion ? "提交回答" : "允许本次", behavior: "allow" as const },
    { id: "", label: isQuestion ? "暂不回答" : "拒绝", behavior: "deny" as const },
  ];
  return <div className="control-request">
    <h4>{isQuestion ? "AI 正在问你" : "AI 请求你的确认"} · {request.title ?? request.name}</h4>
    {request.description && <p>{request.description}</p>}
    {isQuestion && supported && questions!.map((q, i) => {
      const key = q.header ?? q.id ?? String(i);
      return <fieldset key={key} disabled={disabled}><legend>{q.question}</legend>
        {q.options?.map(option => <label className="control-option" key={option.label}>
          <input type={q.multiSelect ? "checkbox" : "radio"} name={`${request.id}-${key}`} checked={q.multiSelect ? (answers[key] ?? "").split(", ").includes(option.label) : answers[key] === option.label}
            onChange={event => setAnswers(old => {
              if (!q.multiSelect) return { ...old, [key]: option.label };
              const values = (old[key] ?? "").split(", ").filter(Boolean).filter(x => x !== option.label);
              if (event.target.checked) values.push(option.label);
              return { ...old, [key]: values.join(", ") };
            })} />
          <span>{option.label}{option.description && <small>{option.description}</small>}</span>
        </label>)}
        <textarea aria-label={`回答：${q.question}`} placeholder="也可以直接输入你的回答" rows={2} maxLength={8000}
          value={answers[key] ?? ""} onChange={event => setAnswers(old => ({ ...old, [key]: event.target.value }))} />
      </fieldset>;
    })}
    {!isQuestion && <pre>{JSON.stringify(request.input ?? request.detail ?? {}, null, 2)}</pre>}
    {!supported && <p>该问题格式暂不支持，请到原工具的会话中回答。</p>}
    <div className="control-actions">{actions.map(action => <button key={`${action.id}-${action.behavior}`} className={action.behavior === "allow" ? "workspace-primary" : "btn-ghost"}
      disabled={disabled || (action.behavior === "allow" && (!supported || !ready))}
      onClick={() => void onSend({ kind: "permission", request_id: request.id, behavior: action.behavior, action_id: action.id, ...(isQuestion && action.behavior === "allow" ? { answers } : {}) })}>{action.label}</button>)}</div>
  </div>;
}
