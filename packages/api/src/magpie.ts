import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type MagpieUsage = { available: boolean; version?: string; period?: string; calls?: number; errors?: number; input?: number; output?: number; cost?: number; error?: string };
function localPort(): number {
  let port: unknown = process.env.VIVARIUM_MAGPIE_PORT;
  if (port === undefined) {
    try { port = (JSON.parse(readFileSync(join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "magpie/settings.json"), "utf8")) as { port?: unknown }).port; }
    catch { /* default local gateway */ }
  }
  const value = Number(port ?? 3425);
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error("Invalid Magpie port");
  return value;
}
/** Read-only allowlist. Never return raw gateway records/accounts or forward model requests. */
export async function readMagpieUsage(fetchImpl: typeof fetch = fetch, port?: number): Promise<MagpieUsage> {
  async function get(path: string): Promise<Record<string, unknown>> {
    const response = await fetchImpl(`http://127.0.0.1:${port}${path}`, {
      headers: { Authorization: "Bearer magpie-vivarium", Accept: "application/json" }, signal: AbortSignal.timeout(2000), redirect: "error",
    });
    if (!response.ok || !response.body) throw new Error("Gateway unavailable");
    const reader = response.body.getReader();
    let size = 0; const chunks: Uint8Array[] = [];
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.length; if (size > 1024 * 1024) throw new Error("Oversized gateway response");
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const result: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Unexpected gateway response");
    return result as Record<string, unknown>;
  }
  try {
    port ??= localPort();
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Magpie port");
    const hello = await get("/api/hello");
    if (hello.name !== "magpie" || typeof hello.version !== "string") throw new Error("Not Magpie");
    const usage = await get("/v1/magpie/usage");
    const result: MagpieUsage = { available: true, version: hello.version.slice(0, 80), period: typeof usage.period === "string" ? usage.period.slice(0, 40) : undefined };
    for (const key of ["calls", "errors", "input", "output", "cost"] as const) {
      const value = usage[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("Incompatible usage schema");
      result[key] = value;
    }
    return result;
  } catch { return { available: false, error: "未连接到兼容的本机 Magpie 网关；原生会话观测仍可独立使用。" }; }
}
