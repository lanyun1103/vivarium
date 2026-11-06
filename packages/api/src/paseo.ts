import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { StoreError, type EventStore } from "./store.js";

import type { ConnectorDescriptor, SessionConnector, RemoteAgent, Snapshot } from "./connectors.js";
export type { Permission, RemoteAgent, Snapshot } from "./connectors.js";

export type Bridge = (request: Record<string, unknown>) => Promise<unknown>;

export function resolvePaseoInstallation(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform) {
  const mac = "/Applications/Paseo.app/Contents";
  const resources = platform === "darwin" ? join(mac, "Resources")
    : platform === "win32" ? join(env.LOCALAPPDATA ?? "", "Programs", "Paseo", "resources") : "";
  return {
    executable: env.VIVARIUM_PASEO_EXECUTABLE ?? (platform === "darwin"
      ? join(mac, "Frameworks", "Paseo Helper.app", "Contents", "MacOS", "Paseo Helper")
      : platform === "win32" ? join(resources, "..", "Paseo.exe") : ""),
    cliDist: env.VIVARIUM_PASEO_CLIENT ?? (resources ? join(resources, "app.asar", "node_modules", "@getpaseo", "cli", "dist") : ""),
  };
}

export function createPaseoBridge(): Bridge {
  const { executable, cliDist } = resolvePaseoInstallation();
  const script = fileURLToPath(new URL("../../../adapters/paseo/bridge.mjs", import.meta.url));
  return (request) => new Promise((accept, reject) => {
    if (!executable || !cliDist || !existsSync(executable)) return reject(new Error("未找到 Paseo，请配置服务端连接路径。"));
    const child = spawn(resolve(executable), [script], {
      shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", VIVARIUM_PASEO_CLIENT: cliDist },
    });
    let output = "";
    let settled = false;
    const finish = (error?: Error, value?: unknown) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else accept(value);
    };
    const timer = setTimeout(() => {
      child.kill(); finish(new Error("Paseo 响应超时，请检查原会话。"));
    }, 25000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
      if (output.length > 8_000_000) { child.kill(); finish(new Error("Paseo 响应过大。")); }
    });
    child.stderr.resume(); // Do not return daemon paths or authentication errors to the browser.
    child.on("error", () => finish(new Error("无法启动 Paseo 连接。")));
    child.stdin.on("error", () => finish(new Error("Paseo 连接中断。")));
    child.on("close", (code) => {
      try {
        const parsed = JSON.parse(output);
        if (code !== 0 || parsed.ok !== true) finish(new Error("Paseo 未确认本次操作，请检查原会话。"));
        else finish(undefined, parsed.result);
      } catch { finish(new Error("Paseo 返回格式不兼容或连接已断开。")); }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

export class PaseoService implements SessionConnector {
  readonly descriptor: ConnectorDescriptor = { id: "paseo", name: "Paseo", kind: "connection", capabilities: { observe: true, transcript: true, reply: true, permissions: true, usage: false } };
  private syncing = new Map<string, Promise<Snapshot>>();
  private busy = new Set<string>();
  constructor(private store: EventStore, private bridge: Bridge = createPaseoBridge()) {}

  async list() { return await this.bridge({ op: "list" }) as RemoteAgent[]; }

  async connect(remoteId: string, agentId: string) {
    if (!/^[a-zA-Z0-9-]{8,100}$/.test(remoteId)) throw new StoreError("invalid", "无效的 Paseo 会话 ID");
    const line = this.store.getAgent(agentId);
    if (!line || line.archived) throw new StoreError("invalid", "请选择未归档的产品线");
    const snapshot = await this.bridge({ op: "inspect", id: remoteId }) as Snapshot;
    if (snapshot.agent.id !== remoteId) throw new StoreError("invalid", "会话身份不匹配");
    const sessionId = `paseo:${remoteId}`;
    if (!this.store.connection(sessionId)) {
      if (this.store.getSession(sessionId)) throw new StoreError("conflict", "已有同名上报会话，不能自动覆盖连接");
      const a = snapshot.agent;
      await this.store.insertEvents([{
        type: "session.start", session_id: sessionId, agent_id: agentId,
        harness: "paseo", model: `${a.provider}/${a.runtimeInfo?.model ?? a.model ?? "default"}`,
        cwd: a.cwd, task: a.title || "Paseo 会话", host: "local-paseo",
      }]);
      this.store.bindSession(sessionId, remoteId);
      this.store.reassignSession(sessionId, agentId);
    }
    this.save(sessionId, snapshot);
    return this.store.getSession(sessionId)!.session;
  }

  private save(sessionId: string, snapshot: Snapshot) {
    const a = snapshot.agent;
    const pending = a.pendingPermissions ?? [];
    const state = pending.length ? "waiting_input" : a.status === "running" ? "running" : "paused";
    const reason = pending.length ? pending[0]!.title ?? pending[0]!.description ?? pending[0]!.name
      : a.archivedAt ? "原 Paseo 会话已归档" : a.status === "closed" ? "原 Paseo 会话已关闭"
      : a.status === "error" ? "原 AI 执行出错，请查看对话" : null;
    this.store.saveConnection(sessionId, snapshot, state, reason);
  }

  sync(sessionId: string): Promise<Snapshot> {
    const current = this.syncing.get(sessionId);
    if (current) return current;
    const conn = this.store.connection(sessionId);
    if (!conn) return Promise.reject(new StoreError("invalid", "该会话只上报状态，尚未连接回复通道"));
    const promise = (async () => {
      try {
        const snapshot = await this.bridge({ op: "inspect", id: conn.remote_id }) as Snapshot;
        if (snapshot.agent.id !== conn.remote_id) throw new Error("Paseo 会话身份不匹配");
        this.save(sessionId, snapshot);
        return snapshot;
      } catch (error) {
        this.store.connectionError(sessionId, error instanceof Error ? error.message : "连接失败");
        throw error;
      } finally { this.syncing.delete(sessionId); }
    })();
    this.syncing.set(sessionId, promise);
    return promise;
  }

  async control(sessionId: string) {
    if (!this.store.getSession(sessionId)) throw new StoreError("not_found", "会话不存在");
    if (!this.store.connection(sessionId)) return { connected: false, error: "此会话仅提供观测，请在原工具中操作。" };
    await this.sync(sessionId).catch(() => {});
    const conn = this.store.connection(sessionId)!;
    const snapshot: Snapshot | null = conn.snapshot ? JSON.parse(conn.snapshot) : null;
    const a = snapshot?.agent;
    const local = this.store.getSession(sessionId)!.session;
    return {
      connected: true, remote_id: conn.remote_id, synced_at: conn.synced_at, error: conn.error,
      provider: a?.provider, model: a?.runtimeInfo?.model ?? a?.model, status: a?.status,
      can_reply: Boolean(a && !conn.error && !local.archived_at && !a.archivedAt && a.status !== "closed" && !a.pendingPermissions?.length),
      requests: a?.pendingPermissions ?? [],
      turns: (snapshot?.items ?? []).filter(item => item.type === "user_message" || item.type === "assistant_message")
        .map(item => ({ role: item.type === "user_message" ? "user" : "assistant", content: item.text ?? "", id: item.messageId })),
    };
  }

  async act(sessionId: string, commandId: string, action: Record<string, unknown>) {
    if (!/^[a-zA-Z0-9-]{16,100}$/.test(commandId)) throw new StoreError("invalid", "缺少有效的发送标识");
    const fingerprint = createHash("sha256").update(JSON.stringify(action)).digest("hex");
    const existing = this.store.command(commandId);
    if (existing) {
      if (existing.session_id !== sessionId || existing.fingerprint !== fingerprint) throw new StoreError("conflict", "发送标识已用于其他操作");
      return { status: existing.status === "pending" && !this.busy.has(sessionId) ? "unknown" : existing.status, detail: existing.detail };
    }
    if (this.busy.has(sessionId)) throw new StoreError("conflict", "此会话还有操作正在发送");
    this.busy.add(sessionId);
    try {
      const local = this.store.getSession(sessionId)?.session;
      if (!local) throw new StoreError("not_found", "会话不存在");
      if (local.archived_at) throw new StoreError("conflict", "请先恢复已归档会话");
      const snapshot = await this.sync(sessionId);
      if (this.store.getSession(sessionId)?.session.archived_at) throw new StoreError("conflict", "请先恢复已归档会话");
      const a = snapshot.agent;
      if (a.archivedAt || a.status === "closed") throw new StoreError("conflict", "原 AI 会话已关闭或归档");
      let request: Record<string, unknown>;
      if (action.kind === "message") {
        if (typeof action.text !== "string" || !action.text.trim() || action.text.length > 32000) throw new StoreError("invalid", "请输入 1–32000 字的回答");
        if (a.pendingPermissions?.length) throw new StoreError("conflict", "请先处理下方的具体请求");
        request = { op: "send", id: a.id, text: action.text };
      } else if (action.kind === "permission") {
        const p = a.pendingPermissions?.find(p => p.id === action.request_id);
        if (!p) throw new StoreError("conflict", "该请求已处理或已失效，请刷新");
        if (action.behavior !== "allow" && action.behavior !== "deny") throw new StoreError("invalid", "无效的请求回答");
        const response: Record<string, unknown> = { behavior: action.behavior };
        if (p.actions?.length) {
          const selected = p.actions.find(item => item.id === action.action_id && item.behavior === action.behavior);
          if (!selected) throw new StoreError("invalid", "请选择原请求提供的操作");
          response.selectedActionId = selected.id;
        }
        if (p.kind === "question" && action.behavior === "allow") {
          const answers = action.answers;
          if (!answers || typeof answers !== "object" || Array.isArray(answers) || !Object.keys(answers).length) throw new StoreError("invalid", "请填写问题的回答");
          const questions = p.input?.questions;
          if (!Array.isArray(questions) || !questions.length) throw new StoreError("invalid", "该问题格式暂不支持，请到原会话回答");
          const normalized: Record<string, string> = {};
          for (const [i, question] of questions.entries()) {
            const key = question.header ?? question.id ?? String(i);
            const answer = (answers as Record<string, unknown>)[key];
            if (typeof question.question !== "string" || typeof answer !== "string" || !answer.trim() || answer.length > 8000) throw new StoreError("invalid", "请完整填写所有问题的回答");
            normalized[key] = answer;
          }
          // Paseo providers consume the same answers record as their own question UI.
          response.updatedInput = { ...p.input, answers: normalized };
        }
        request = { op: "permission", id: a.id, requestId: p.id, response };
      } else throw new StoreError("invalid", "不支持的操作");
      this.store.beginCommand(commandId, sessionId, fingerprint);
      try {
        const result = await this.bridge(request) as { accepted?: boolean };
        if (!result?.accepted) throw new Error("原 AI 未确认收到操作");
        this.store.finishCommand(commandId, "sent");
        // A refresh failure must never turn an acknowledged send into a failed send.
        void this.sync(sessionId).catch(() => {});
        return { status: "sent" };
      } catch {
        const detail = "未能确认是否送达。请先查看原会话，避免重复发送。";
        this.store.finishCommand(commandId, "unknown", detail);
        return { status: "unknown", detail };
      }
    } finally { this.busy.delete(sessionId); }
  }
}
