import { mkdir, readdir, readFile, rename, unlink, lstat } from "node:fs/promises";
import { join } from "node:path";
import { parseEventsBatch } from "@vivarium/schema";
import type { EventStore } from "./store.js";

/** Serialized, crash-safe drain: commit first, unlink second; event IDs deduplicate replay. */
export function createCollector(store: EventStore, dataDir: string) {
  let draining: Promise<void> | undefined;
  async function drain() {
    const queue = join(dataDir, "queue");
    await mkdir(queue, { recursive: true, mode: 0o700 });
    const names = (await readdir(queue)).filter(name => /^[0-9]+-[0-9]+-[a-f0-9-]+\.json$/.test(name)).sort().slice(0, 500);
    for (const name of names) {
      const path = join(queue, name);
      let events;
      try {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Invalid queue record");
        events = parseEventsBatch(JSON.parse(await readFile(path, "utf8"))).events;
        if (!events.every(e => e.event_id)) throw new Error("Queue events require identity");
      } catch {
        const rejected = join(dataDir, "queue-rejected");
        await mkdir(rejected, { recursive: true, mode: 0o700 });
        await rename(path, join(rejected, name)).catch(() => {});
        continue;
      }
      await store.insertEvents(events);
      await unlink(path);
    }
  }
  return { drain: () => draining ?? (draining = drain().finally(() => { draining = undefined; })) };
}
