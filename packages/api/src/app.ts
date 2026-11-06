import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { cors } from "hono/cors";
import { bodyLimit } from "hono/body-limit";
import { parseEventsBatch } from "@vivarium/schema";
import { BrainService } from "./brain.js";
import { readMagpieUsage } from "./magpie.js";
import { ConnectorRegistry } from "./connectors.js";
import { createHandoff } from "./handoff.js";
import type { SummaryStyle } from "./lines.js";
import { StoreError, type CreateAgentInput, type EventStore, type UpdateAgentInput } from "./store.js";

const API_VERSION = "0.8.0";

function authorize(c: { req: { header: (name: string) => string | undefined } }): boolean {
  const expected = process.env.VIVARIUM_TOKEN;
  if (!expected) return true;
  const auth = c.req.header("Authorization");
  return auth === `Bearer ${expected}`;
}

function statusFor(err: StoreError): 400 | 404 | 409 {
  if (err.code === "not_found") return 404;
  if (err.code === "conflict") return 409;
  return 400;
}

async function readJson(c: { req: { json: () => Promise<unknown> } }): Promise<unknown | undefined> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isStyle(value: unknown): value is SummaryStyle {
  return value === "ops" || value === "product" || value === "inbox";
}

function policyPatch(value: unknown): CreateAgentInput["policy"] {
  const rec = asRecord(value);
  if (!rec) return undefined;
  const aliases = Array.isArray(rec.aliases) ? rec.aliases.filter((item): item is string => typeof item === "string") : undefined;
  const cwdHints = Array.isArray(rec.cwd_hints)
    ? rec.cwd_hints.filter((item): item is string => typeof item === "string")
    : undefined;
  return {
    summary_style: isStyle(rec.summary_style) ? rec.summary_style : undefined,
    nudge_copy: optionalString(rec.nudge_copy),
    handoff_hint: optionalString(rec.handoff_hint),
    aliases,
    cwd_hints: cwdHints,
  };
}

export function createApp(store: EventStore, connectors = new ConnectorRegistry(store)): Hono {
  const app = new Hono();
  const brain = new BrainService(store);
  app.use("/v1/events", bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  app.use("/v1/*/control/actions", bodyLimit({ maxSize: 128 * 1024 }));
  app.onError((error, c) => {
    if (error instanceof StoreError) return c.json({ error: error.code, detail: error.message }, statusFor(error));
    return c.json({ error: "failed", detail: "请求失败，请检查连接器状态" }, 502);
  });

  app.use(
    "*",
    cors({
      origin: "*",
      allowHeaders: ["Authorization", "Content-Type", "X-Vivarium-Control"],
    }),
  );

  // Browser writes must come from our own UI (or explicitly configured dev origins).
  app.use("/v1/*", async (c, next) => {
    const origin = c.req.header("Origin");
    const allowed = (process.env.VIVARIUM_CONTROL_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173").split(",").map(s => s.trim());
    if (origin && origin !== new URL(c.req.url).origin && !allowed.includes(origin)) return c.json({ error: "forbidden" }, 403);
    return next();
  });

  // Real AI commands accept only explicit UI requests from configured origins.
  app.use("/v1/*", async (c, next) => {
    const path = c.req.path;
    const controls = path.startsWith("/v1/connections/") || /\/control(?:\/actions)?$/.test(path) || /\/archive$/.test(path);
    if (!controls) return next();
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    if (c.req.method !== "GET") {
      const origins = (process.env.VIVARIUM_CONTROL_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173").split(",").map(s => s.trim());
      const origin = c.req.header("Origin");
      if (c.req.header("X-Vivarium-Control") !== "1" || (origin && origin !== new URL(c.req.url).origin && !origins.includes(origin))) {
        return c.json({ error: "forbidden", detail: "此来源未获准操作 AI 会话" }, 403);
      }
    }
    try { await next(); } catch (error) {
      if (error instanceof StoreError) return c.json({ error: error.code, detail: error.message }, statusFor(error));
      return c.json({ error: "connection_failed", detail: error instanceof Error ? error.message : "连接失败" }, 502);
    }
  });

  app.get("/v1/telemetry/magpie", async (c) => authorize(c) ? c.json(await readMagpieUsage()) : c.json({ error: "unauthorized" }, 401));
  app.get("/v1/connectors", (c) => authorize(c) ? c.json({ connectors: connectors.descriptors() }) : c.json({ error: "unauthorized" }, 401));
  app.get("/v1/connections/:connector", async (c) => c.json({ agents: await connectors.get(c.req.param("connector")).list() }));
  app.post("/v1/connections/:connector", async (c) => {
    const body = asRecord(await readJson(c));
    if (typeof body?.remote_id !== "string" || typeof body?.agent_id !== "string") return c.json({ error: "invalid" }, 400);
    return c.json({ session: await connectors.get(c.req.param("connector")).connect(body.remote_id, body.agent_id) });
  });
  app.post("/v1/sessions/:sessionId/archive", async (c) => {
    const body = asRecord(await readJson(c));
    if (typeof body?.archived !== "boolean") return c.json({ error: "invalid" }, 400);
    return c.json({ session: store.archiveSession(c.req.param("sessionId"), body.archived) });
  });
  app.get("/v1/sessions/:sessionId/control", async (c) => c.json(await connectors.control(c.req.param("sessionId"))));
  app.post("/v1/sessions/:sessionId/control/actions", async (c) => {
    const body = asRecord(await readJson(c));
    const action = asRecord(body?.action);
    if (typeof body?.command_id !== "string" || !action) return c.json({ error: "invalid" }, 400);
    return c.json(await connectors.act(c.req.param("sessionId"), body.command_id, action));
  });

  app.get("/health", (c) =>
    c.json({ ok: true, service: "vivarium-api", version: API_VERSION, storage: "sqlite" }),
  );

  // Invalidation only: clients read current REST snapshots on ready/change.
  // There is no replay log and no credential in the URL or event payload.
  app.get("/v1/live", (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      let changed = false;
      let heartbeat = false;
      let wake: (() => void) | undefined;
      let disposed = false;
      const unsubscribe = store.subscribeChanges(() => { changed = true; wake?.(); });
      const timer = setInterval(() => { heartbeat = true; wake?.(); }, 15000);
      timer.unref();
      const abort = () => stream.abort();
      const cleanup = () => {
        if (disposed) return;
        disposed = true;
        unsubscribe(); clearInterval(timer);
        c.req.raw.signal.removeEventListener("abort", abort);
        wake?.();
      };
      stream.onAbort(cleanup);
      c.req.raw.signal.addEventListener("abort", abort, { once: true });
      try {
        if (c.req.raw.signal.aborted) { abort(); return; }
        await stream.writeSSE({ event: "ready", data: "{}" });
        while (!stream.aborted) {
          if (!changed && !heartbeat) await new Promise<void>(resolve => { wake = resolve; });
          wake = undefined;
          if (stream.aborted) break;
          if (changed) {
            // Bound bursts/slow readers to a single pending invalidation.
            await stream.sleep(50);
            if (stream.aborted) break;
            changed = false; heartbeat = false;
            await stream.writeSSE({ event: "change", data: "{}" });
          } else {
            heartbeat = false;
            await stream.writeSSE({ event: "heartbeat", data: "{}" });
          }
        }
      } finally { cleanup(); }
    });
  });

  app.get("/v1/sessions", (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const limit = Math.min(Number(c.req.query("limit") ?? 50) || 50, 200);
    const agentId = c.req.query("agent_id")?.trim() || undefined;
    const offset = Math.max(0, Math.floor(Number(c.req.query("offset")) || 0));
    const archived = c.req.query("archived") === "1";
    const sessions = store.listSessions({ limit, agentId, archived, offset });
    const hasMore = store.listSessions({ limit: 1, agentId, archived, offset: offset + sessions.length }).length > 0;
    return c.json({ sessions, count: store.countEvents(), has_more: hasMore });
  });

  app.get("/v1/agents", (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const limit = Math.min(Number(c.req.query("limit") ?? 50) || 50, 200);
    const includeArchived = c.req.query("include_archived") === "1" || c.req.query("include_archived") === "true";
    const agents = store.listAgents({ limit, includeArchived });
    return c.json({ agents });
  });

  app.post("/v1/agents", async (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const body = asRecord(await readJson(c));
    if (!body || typeof body.agent_id !== "string" || typeof body.display_name !== "string") {
      return c.json({ error: "invalid", detail: "agent_id and display_name are required" }, 400);
    }
    try {
      const agent = store.createAgent({
        agent_id: body.agent_id,
        display_name: body.display_name,
        line: optionalString(body.line),
        avatar: body.avatar === null ? null : optionalString(body.avatar),
        description: body.description === null ? null : optionalString(body.description),
        policy: policyPatch(body.policy),
      });
      return c.json({ agent }, 201);
    } catch (err) {
      if (err instanceof StoreError) return c.json({ error: err.code, detail: err.message }, statusFor(err));
      return c.json({ error: "failed", detail: String(err) }, 500);
    }
  });

  app.get("/v1/agents/:agentId", (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const agent = store.getAgent(c.req.param("agentId"));
    if (!agent) return c.json({ error: "not_found" }, 404);
    const sessions = store.listSessions({ agentId: agent.agent_id, limit: 50 });
    return c.json({ agent, sessions });
  });

  app.patch("/v1/agents/:agentId", async (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const body = asRecord(await readJson(c));
    if (!body) return c.json({ error: "invalid", detail: "JSON object required" }, 400);
    const patch: UpdateAgentInput = {};
    if (typeof body.display_name === "string") patch.display_name = body.display_name;
    if (typeof body.line === "string") patch.line = body.line;
    if (body.avatar === null || typeof body.avatar === "string") patch.avatar = body.avatar;
    if (body.description === null || typeof body.description === "string") patch.description = body.description;
    if (typeof body.archived === "boolean") patch.archived = body.archived;
    if (body.policy !== undefined) patch.policy = policyPatch(body.policy);
    try {
      const agent = store.updateAgent(c.req.param("agentId"), patch);
      return c.json({ agent });
    } catch (err) {
      if (err instanceof StoreError) return c.json({ error: err.code, detail: err.message }, statusFor(err));
      return c.json({ error: "failed", detail: String(err) }, 500);
    }
  });

  app.get("/v1/sessions/:sessionId", (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const detail = store.getSession(c.req.param("sessionId"));
    if (!detail) return c.json({ error: "not_found" }, 404);
    return c.json(detail);
  });

  app.post("/v1/sessions/:sessionId/reassign", async (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const body = asRecord(await readJson(c));
    if (!body || typeof body.agent_id !== "string") {
      return c.json({ error: "invalid", detail: "agent_id is required" }, 400);
    }
    try {
      const session = brain.reassign(c.req.param("sessionId"), body.agent_id);
      return c.json({ session });
    } catch (err) {
      if (err instanceof StoreError) return c.json({ error: err.code, detail: err.message }, statusFor(err));
      return c.json({ error: "failed", detail: String(err) }, 500);
    }
  });

  app.post("/v1/sessions/:sessionId/handoff", async (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    let body: { to_harness?: string; max_turns?: number } = {};
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      body = {};
    }
    const toHarness = body.to_harness ?? c.req.query("to_harness") ?? "generic";
    const maxTurns = Number(body.max_turns ?? c.req.query("max_turns") ?? 20);
    try {
      const result = createHandoff(store, {
        sessionId: c.req.param("sessionId"),
        toHarness: String(toHarness),
        maxTurns: Number.isFinite(maxTurns) ? maxTurns : 20,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof Error && err.message === "not_found") {
        return c.json({ error: "not_found" }, 404);
      }
      return c.json({ error: "handoff_failed", detail: String(err) }, 500);
    }
  });

  app.post("/v1/brain/suggest", async (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const body = asRecord(await readJson(c));
    if (!body) return c.json({ error: "invalid", detail: "JSON object required" }, 400);
    const agentId = optionalString(body.agent_id)?.trim();
    const sessionId = optionalString(body.session_id)?.trim();
    try {
      const result = await brain.suggest({ agent_id: agentId, session_id: sessionId });
      return c.json(result);
    } catch (err) {
      if (err instanceof StoreError) return c.json({ error: err.code, detail: err.message }, statusFor(err));
      return c.json({ error: "failed", detail: String(err) }, 500);
    }
  });

  app.post("/v1/events", async (c) => {
    if (!authorize(c)) return c.json({ error: "unauthorized" }, 401);
    const body = await readJson(c);
    if (body === undefined) return c.json({ error: "invalid_json" }, 400);

    let parsed;
    try {
      parsed = parseEventsBatch(body);
    } catch (err) {
      return c.json({ error: "validation_failed", detail: String(err) }, 400);
    }

    const accepted = await store.insertEvents(parsed.events);
    return c.json({ accepted });
  });

  return app;
}
