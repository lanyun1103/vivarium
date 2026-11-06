import { createLiveUpdates } from "./live";

import type {
  AgentDetailResponse,
  AgentsResponse,
  BrainSuggestResponse,
  HandoffResponse,
  SessionDetail,
  SessionsResponse,
} from "./types";

const baseUrl = (import.meta.env.VITE_VIVARIUM_URL as string | undefined)?.replace(/\/$/, "") ?? "";
const configuredToken = import.meta.env.VITE_VIVARIUM_TOKEN as string | undefined;

function headers(): HeadersInit {
  const h: Record<string, string> = { Accept: "application/json" };
  const token = configuredToken || (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("vivarium.token") : null);
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export const liveUpdates = createLiveUpdates({ url: `${baseUrl}/v1/live`, headers });

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { ...headers(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${path} → ${res.status}${text ? `: ${text}` : ""}`);
  }
  return res.json() as Promise<T>;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, { headers: headers() });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${path} → ${res.status}${text ? `: ${text}` : ""}`);
  }
  return res.json() as Promise<T>;
}

export function apiBaseLabel(): string {
  return baseUrl || "(同源本地服务)";
}

export async function fetchSessions(limit = 50, agentId?: string, archived = false, offset = 0): Promise<SessionsResponse> {
  const agent = agentId ? `&agent_id=${encodeURIComponent(agentId)}` : "";
  return getJson(`/v1/sessions?limit=${limit}${agent}&archived=${archived ? 1 : 0}&offset=${offset}`);
}

export class ControlError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export async function controlPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST", headers: { ...headers(), "Content-Type": "application/json", "X-Vivarium-Control": "1" },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw new ControlError(result.detail ?? result.error ?? "操作失败", res.status);
  return result as T;
}
export const archiveSession = (id: string, archived: boolean) => controlPost(`/v1/sessions/${encodeURIComponent(id)}/archive`, { archived });
export const fetchSessionControl = (id: string) => getJson<import("./types").SessionControl>(`/v1/sessions/${encodeURIComponent(id)}/control`);
export const fetchConnectors = () => getJson<{ connectors: import("./types").ConnectorDescriptor[] }>("/v1/connectors");
export const fetchConnectionSessions = (connector: string) => getJson<{ agents: import("./types").PaseoAgent[] }>(`/v1/connections/${encodeURIComponent(connector)}`);
export const connectSession = (connector: string, remoteId: string, agentId: string) => controlPost<{ session: import("./types").SessionSummary }>(`/v1/connections/${encodeURIComponent(connector)}`, { remote_id: remoteId, agent_id: agentId });
export const fetchMagpieUsage = () => getJson<import("./types").MagpieUsage>("/v1/telemetry/magpie");
export const sendSessionAction = (id: string, commandId: string, action: Record<string, unknown>) =>
  controlPost<{ status: string; detail?: string }>(`/v1/sessions/${encodeURIComponent(id)}/control/actions`, { command_id: commandId, action });

export async function fetchAgents(limit = 50, includeArchived = false): Promise<AgentsResponse> {
  const archived = includeArchived ? "&include_archived=1" : "";
  return getJson(`/v1/agents?limit=${limit}${archived}`);
}

export async function fetchAgent(agentId: string): Promise<AgentDetailResponse> {
  return getJson(`/v1/agents/${encodeURIComponent(agentId)}`);
}

export async function createAgent(input: {
  agent_id: string;
  display_name: string;
  avatar?: string;
}): Promise<{ agent: AgentDetailResponse["agent"] }> {
  return postJson("/v1/agents", input);
}

export async function patchAgent(
  agentId: string,
  patch: { archived?: boolean; display_name?: string },
): Promise<{ agent: AgentDetailResponse["agent"] }> {
  const res = await fetch(`${baseUrl}/v1/agents/${encodeURIComponent(agentId)}`, {
    method: "PATCH",
    headers: { ...headers(), "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`patch agent → ${res.status}${text ? `: ${text}` : ""}`);
  }
  return res.json() as Promise<{ agent: AgentDetailResponse["agent"] }>;
}

export async function suggestBrain(body: { agent_id?: string; session_id?: string }): Promise<BrainSuggestResponse> {
  return postJson("/v1/brain/suggest", body);
}

export async function reassignSession(sessionId: string, agentId: string): Promise<void> {
  await postJson(`/v1/sessions/${encodeURIComponent(sessionId)}/reassign`, { agent_id: agentId });
}

export async function fetchSessionDetail(sessionId: string): Promise<SessionDetail> {
  return getJson(`/v1/sessions/${encodeURIComponent(sessionId)}`);
}

export async function fetchHealth(): Promise<{ ok: boolean }> {
  return getJson("/health");
}

export async function createHandoff(
  sessionId: string,
  toHarness: string,
  maxTurns = 20,
): Promise<HandoffResponse> {
  const res = await fetch(`${baseUrl}/v1/sessions/${encodeURIComponent(sessionId)}/handoff`, {
    method: "POST",
    headers: { ...headers(), "Content-Type": "application/json" },
    body: JSON.stringify({ to_harness: toHarness, max_turns: maxTurns }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`handoff → ${res.status}${text ? `: ${text}` : ""}`);
  }
  return res.json() as Promise<HandoffResponse>;
}
