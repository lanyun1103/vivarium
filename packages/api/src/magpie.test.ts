import assert from "node:assert/strict";
import { test } from "node:test";
import { readMagpieUsage } from "./magpie.js";

test("Magpie adapter returns only aggregate metadata, never raw records or accounts", async () => {
  const paths: string[] = [];
  const fake: typeof fetch = async input => {
    const url = String(input); paths.push(url);
    return Response.json(url.endsWith("/api/hello") ? { name: "magpie", version: "fixture" } : { period: "day", calls: 3, errors: 1, input: 40, output: 20, cost: 0.02, accounts: [{ secret: "private" }], sessions: [{ id: "do-not-return" }], path: "/private/path" });
  };
  const usage = await readMagpieUsage(fake, 3425);
  assert.deepEqual(usage, { available: true, version: "fixture", period: "day", calls: 3, errors: 1, input: 40, output: 20, cost: 0.02 });
  assert.deepEqual(paths, ["http://127.0.0.1:3425/api/hello", "http://127.0.0.1:3425/v1/magpie/usage"]);
});
test("absent, incompatible or redirecting gateway fails without creating lifecycle state", async () => {
  for (const fake of [async () => { throw new Error("offline"); }, async () => Response.json({ name: "other" }), async (input: unknown) => Response.json(String(input).endsWith("hello") ? { name: "magpie", version: "x" } : { calls: "invalid" })]) {
    assert.equal((await readMagpieUsage(fake as typeof fetch, 3425)).available, false);
  }
});
