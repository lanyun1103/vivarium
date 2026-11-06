import { join } from "node:path";
import { startServer } from "./server.js";

// Developer API entry retains its existing cwd-relative DB path.
const runtime = await startServer({
  dataDir: process.env.VIVARIUM_HOME ?? join(process.cwd(), "data"),
  dbPath: process.env.VIVARIUM_DB_PATH ?? join(process.cwd(), "data", "vivarium.db"),
  port: Number(process.env.PORT ?? 8787),
  hostname: process.env.VIVARIUM_HOSTNAME ?? "127.0.0.1",
});
console.log(`Vivarium API listening on http://${process.env.VIVARIUM_HOSTNAME ?? "127.0.0.1"}:${Number(process.env.PORT ?? 8787)}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { void runtime.close().then(() => process.exit(0)); });
