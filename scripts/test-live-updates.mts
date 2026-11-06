import assert from "node:assert/strict";
import { test } from "node:test";
import { createLiveUpdates } from "../packages/web/src/api/live.ts";

const pause = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms));
const encoder = new TextEncoder();
function transport() {
  const calls: Array<{ url: string; init?: RequestInit; stream: ReadableStreamDefaultController<Uint8Array> }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({ start(stream) {
      calls.push({ url: String(url), init, stream });
      init?.signal?.addEventListener("abort", () => { try { stream.error(new Error("aborted")); } catch {} }, { once: true });
    } });
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
  return { calls, fetchImpl, send: (index: number, text: string) => calls[index]!.stream.enqueue(encoder.encode(text)) };
}

test("one authenticated stream is shared; split CRLF frames refresh only on ready/change", async () => {
  const t = transport();
  const live = createLiveUpdates({ url: "/v1/live", headers: () => ({ Authorization: "Bearer fixture" }), fetchImpl: t.fetchImpl });
  const first: boolean[] = [], second: boolean[] = [];
  const off1 = live.subscribe(value => first.push(value));
  const off2 = live.subscribe(value => second.push(value));
  try {
    assert.equal(t.calls.length, 1);
    assert.equal(t.calls[0]!.url, "/v1/live");
    assert.equal(new Headers(t.calls[0]!.init?.headers).get("Authorization"), "Bearer fixture");
    t.send(0, "event: rea"); t.send(0, "dy\r"); t.send(0, "\ndata: {}\r\n\r\n");
    await pause(); assert.deepEqual(first, [true]); assert.deepEqual(second, [true]);
    t.send(0, "event: heartbeat\ndata: {}\n\nevent: ignored\ndata: {}\n\n");
    await pause(); assert.equal(first.length, 1);
    off1();
    t.send(0, "event: change\ndata: {}\n\n");
    await pause(); assert.equal(first.length, 1); assert.deepEqual(second, [true, true]);
  } finally { off1(); off2(); }
  assert.equal(t.calls[0]!.init?.signal?.aborted, true);
});

test("disconnect returns to fallback and reconnect ready refreshes missed changes", async () => {
  const t = transport(); const states: boolean[] = [];
  const live = createLiveUpdates({ url: "/v1/live", headers: () => ({}), fetchImpl: t.fetchImpl, retryMs: 5 });
  const off = live.subscribe(value => states.push(value));
  try {
    t.send(0, "event: ready\ndata: {}\n\n"); await pause();
    t.calls[0]!.stream.close(); await pause(25);
    assert.deepEqual(states, [true, false]); assert.equal(t.calls.length, 2);
    t.send(1, "event: ready\ndata: {}\n\n"); await pause();
    assert.deepEqual(states, [true, false, true]);
  } finally { off(); }
});

test("unmount cancels reconnect; StrictMode-style resubscription is independent", async () => {
  const t = transport(); const states: boolean[] = [];
  const live = createLiveUpdates({ url: "/v1/live", headers: () => ({}), fetchImpl: t.fetchImpl, retryMs: 5 });
  const off1 = live.subscribe(() => assert.fail("disposed listener")); off1();
  const off2 = live.subscribe(value => states.push(value));
  t.send(1, "event: ready\ndata: {}\n\n"); await pause();
  assert.deepEqual(states, [true]);
  t.calls[1]!.stream.close(); off2(); await pause(25);
  assert.equal(t.calls.length, 2);
});

test("silent transport times out and reconnects instead of disabling polling indefinitely", async () => {
  const t = transport(); const states: boolean[] = [];
  const live = createLiveUpdates({ url: "/v1/live", headers: () => ({}), fetchImpl: t.fetchImpl, retryMs: 5, timeoutMs: 25 });
  const off = live.subscribe(value => states.push(value));
  try {
    t.send(0, "event: ready\ndata: {}\n\n"); await pause(45);
    assert.deepEqual(states, [true, false]); assert.ok(t.calls.length >= 2);
    assert.equal(t.calls[0]!.init?.signal?.aborted, true);
  } finally { off(); }
});

test("non-SSE responses never claim live connectivity", async () => {
  const states: boolean[] = [];
  const live = createLiveUpdates({ url: "/v1/live", headers: () => ({}), fetchImpl: async () => new Response("unauthorized", { status: 401 }), retryMs: 1000 });
  const off = live.subscribe(value => states.push(value));
  await pause(); off();
  assert.deepEqual(states, []);
});
