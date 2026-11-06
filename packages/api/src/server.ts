import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "./app.js";
import { openStore } from "./store.js";
import { createLightModelFromEnv } from "./router.js";
import { PaseoService } from "./paseo.js";
import { ConnectorRegistry } from "./connectors.js";
import { createCollector } from "./collector.js";

function acquireCollectorLock(dataDir: string): () => void {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, "collector.lock");
  if (existsSync(file)) {
    const pid = Number(readFileSync(file, "utf8"));
    if (!Number.isInteger(pid) || pid <= 0) throw new Error("Invalid collector lock; inspect the data directory before restarting");
    try { process.kill(pid, 0); throw new Error("This data directory already has a running Vivarium collector"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      unlinkSync(file);
    }
  }
  writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
  return () => { try { if (readFileSync(file, "utf8") === String(process.pid)) unlinkSync(file); } catch { /* already released */ } };
}

export async function startServer(options: { dataDir: string; dbPath?: string; webRoot?: string; port?: number; hostname?: string }) {
  const releaseLock = acquireCollectorLock(options.dataDir);
  let store: ReturnType<typeof openStore>;
  try { store = openStore(options.dbPath ?? join(options.dataDir, "vivarium.db"), { classifier: createLightModelFromEnv() }); }
  catch (error) { releaseLock(); throw error; }
  const registry = new ConnectorRegistry(store, [new PaseoService(store)]);
  const app = createApp(store, registry);
  const collector = createCollector(store, options.dataDir);
  const hostname = options.hostname ?? "127.0.0.1";
  // The standalone default accepts only loopback authorities, including for static files.
  if (["127.0.0.1", "localhost", "::1"].includes(hostname)) {
    const originalFetch = app.fetch.bind(app);
    app.fetch = ((request: Request, ...args: Parameters<typeof originalFetch> extends [Request, ...infer T] ? T : never) => {
      if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(request.url).hostname)) return Promise.resolve(new Response("Forbidden host", { status: 403 }));
      return originalFetch(request, ...args);
    }) as typeof app.fetch;
  }
  if (options.webRoot && existsSync(join(options.webRoot, "index.html"))) {
    app.get("*", async (c, next) => {
      if (c.req.path.startsWith("/v1/")) return c.json({ error: "not_found" }, 404);
      return next();
    });
    app.use("*", serveStatic({ root: options.webRoot }));
    app.get("/", serveStatic({ path: join(options.webRoot, "index.html") }));
  }
  let sync: Promise<void> | undefined;
  const syncTimer = setInterval(() => {
    sync ??= registry.syncConnected().catch(() => {}).finally(() => { sync = undefined; });
  }, 5000);
  const drain = () => collector.drain().catch(() => { console.error("Vivarium: local event collection failed; queued events retained."); });
  const queueTimer = setInterval(() => { void drain(); }, 500);
  syncTimer.unref(); queueTimer.unref();
  await drain();
  const server = serve({ fetch: app.fetch, hostname, port: options.port ?? 8787 });
  try {
    await new Promise<void>((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
  } catch (error) { clearInterval(syncTimer); clearInterval(queueTimer); store.close(); releaseLock(); throw error; }
  let closing: Promise<void> | undefined;
  return {
    store, app, server,
    close: () => closing ??= (async () => {
      clearInterval(syncTimer); clearInterval(queueTimer);
      const stopped = new Promise<void>(resolve => server.close(() => resolve()));
      if ("closeAllConnections" in server) server.closeAllConnections();
      await Promise.all([stopped, sync, collector.drain().catch(() => {})]);
      store.close(); releaseLock();
    })(),
  };
}
