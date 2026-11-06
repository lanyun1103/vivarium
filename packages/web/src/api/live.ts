type LiveOptions = {
  url: string;
  headers: () => HeadersInit;
  fetchImpl?: typeof fetch;
  retryMs?: number;
  timeoutMs?: number;
};

/** One authenticated, disposable stream per page. Notifications invalidate REST reads. */
export function createLiveUpdates(options: LiveOptions) {
  const listeners = new Set<(connected: boolean) => void>();
  const fetchImpl = options.fetchImpl ?? fetch;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let connected = false;
  let failures = 0;

  function notify(value: boolean) {
    connected = value;
    for (const listener of listeners) {
      try { listener(value); } catch { /* One view must not disconnect other views. */ }
    }
  }

  async function connect() {
    const current = new AbortController();
    controller = current;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const touch = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => current.abort(), options.timeoutMs ?? 45000);
    };
    touch();
    try {
      const headers = new Headers(options.headers());
      headers.set("Accept", "text/event-stream");
      const response = await fetchImpl(options.url, { headers, signal: current.signal, cache: "no-store" });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream") || !response.body) {
        throw new Error("Live stream unavailable");
      }
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let event = "";
      let hasData = false;
      while (!current.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        if (controller !== current || current.signal.aborted) break;
        touch();
        buffer += decoder.decode(value, { stream: true });
        if (buffer.length > 65536) throw new Error("Live frame too large");
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).replace(/\r$/, "");
          buffer = buffer.slice(newline + 1);
          if (!line) {
            if (hasData && (event === "ready" || (event === "change" && connected))) {
              failures = 0; notify(true);
            }
            event = ""; hasData = false;
          } else if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) hasData = true;
        }
      }
    } catch { /* REST polling remains available while the stream reconnects. */ }
    finally {
      clearTimeout(watchdog);
      current.abort();
      await reader?.cancel().catch(() => {});
      if (controller === current) {
        controller = null;
        if (connected) notify(false);
        if (listeners.size) {
          const delay = Math.min((options.retryMs ?? 1000) * 2 ** Math.min(failures++, 5), 30000);
          retryTimer = setTimeout(() => { retryTimer = undefined; void connect(); }, delay);
        }
      }
    }
  }

  return {
    subscribe(listener: (connected: boolean) => void): () => void {
      listeners.add(listener);
      if (connected) listener(true);
      if (!controller && !retryTimer) void connect();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          clearTimeout(retryTimer); retryTimer = undefined;
          const previous = controller;
          controller = null; connected = false; failures = 0;
          previous?.abort();
        }
      };
    },
  };
}
