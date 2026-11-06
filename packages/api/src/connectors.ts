import { StoreError, type EventStore, type SessionSummary } from "./store.js";

export type Capabilities = { observe: boolean; transcript: boolean; reply: boolean; permissions: boolean; usage: boolean };
export type ConnectorDescriptor = { id: string; name: string; kind: "hooks" | "connection" | "telemetry"; capabilities: Capabilities };
export const OBSERVE_ONLY: Capabilities = { observe: true, transcript: false, reply: false, permissions: false, usage: false };
export type Permission = {
  id: string; name: string; kind: string; title?: string; description?: string;
  input?: Record<string, unknown>; detail?: unknown;
  actions?: Array<{ id: string; label: string; behavior: "allow" | "deny" }>;
};
export type RemoteAgent = {
  id: string; title?: string; provider: string; model?: string; cwd: string; status: string;
  archivedAt?: string | null; createdAt?: string; updatedAt?: string;
  runtimeInfo?: { model?: string }; pendingPermissions?: Permission[];
};
export type Snapshot = { agent: RemoteAgent; items: Array<{ type: string; text?: string; messageId?: string }> };
export type ControlSnapshot = {
  connected: boolean; connector_id?: string; connector_name?: string; capabilities?: Capabilities;
  remote_id?: string; synced_at?: string | null; error?: string | null; notice?: string;
  provider?: string; model?: string; status?: string; can_reply?: boolean;
  requests?: Permission[]; turns?: Array<{ role: string; content: string; id?: string }>;
};
export interface SessionConnector {
  readonly descriptor: ConnectorDescriptor;
  list(): Promise<RemoteAgent[]>;
  connect(remoteId: string, agentId: string): Promise<SessionSummary>;
  sync(sessionId: string): Promise<unknown>;
  control(sessionId: string): Promise<ControlSnapshot>;
  act(sessionId: string, commandId: string, action: Record<string, unknown>): Promise<{ status: string; detail?: string | null }>;
}

/** Only verified persisted bindings select a command transport. */
export class ConnectorRegistry {
  private readonly connectors: Map<string, SessionConnector>;
  constructor(private readonly store: EventStore, connectors: SessionConnector[] = []) {
    this.connectors = new Map(connectors.map(c => [c.descriptor.id, c]));
    if (this.connectors.size !== connectors.length) throw new Error("Duplicate connector ID");
  }
  descriptors(): ConnectorDescriptor[] {
    return [
      { id: "claude-code", name: "Claude Code", kind: "hooks", capabilities: { ...OBSERVE_ONLY } },
      { id: "codex", name: "Codex", kind: "hooks", capabilities: { ...OBSERVE_ONLY } },
      ...Array.from(this.connectors.values(), c => c.descriptor),
      { id: "magpie", name: "Magpie", kind: "telemetry", capabilities: { ...OBSERVE_ONLY, observe: false, usage: true } },
    ];
  }
  get(id: string): SessionConnector {
    const connector = this.connectors.get(id);
    if (!connector) throw new StoreError("not_found", "此来源没有可用的会话连接器");
    return connector;
  }
  private bound(sessionId: string): SessionConnector | null {
    if (!this.store.getSession(sessionId)) throw new StoreError("not_found", "会话不存在");
    const binding = this.store.connection(sessionId);
    return binding ? this.get(binding.connector_id) : null;
  }
  async control(sessionId: string): Promise<ControlSnapshot> {
    const connector = this.bound(sessionId);
    if (!connector) return { connected: false, capabilities: { ...OBSERVE_ONLY }, notice: "此会话仅提供观测。请在原工具中回复或处理授权。" };
    return { ...await connector.control(sessionId), connector_id: connector.descriptor.id, connector_name: connector.descriptor.name, capabilities: connector.descriptor.capabilities };
  }
  async act(sessionId: string, commandId: string, action: Record<string, unknown>) {
    const connector = this.bound(sessionId);
    if (!connector) throw new StoreError("conflict", "此会话没有经过验证的控制连接");
    const caps = connector.descriptor.capabilities;
    if ((action.kind === "message" && !caps.reply) || (action.kind === "permission" && !caps.permissions)) {
      throw new StoreError("invalid", "此连接器不支持该操作");
    }
    return connector.act(sessionId, commandId, action);
  }
  async syncConnected(): Promise<void> {
    for (const session of this.store.connectedSessions()) {
      try { await this.bound(session.session_id)?.sync(session.session_id); } catch { /* one unavailable source must not stop other sources */ }
    }
  }
}
