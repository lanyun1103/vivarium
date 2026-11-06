import { useCallback, useEffect, useRef, useState } from "react";
import { liveUpdates } from "../api/client";

export function usePoll<T>(loader: () => Promise<T>, intervalMs: number, enabled = true) {
  const [state, setState] = useState<{
    loader: typeof loader;
    enabled: boolean;
    data: T | null;
    error: string | null;
    loading: boolean;
  }>({ loader, enabled, data: null, error: null, loading: enabled });
  const runnerRef = useRef<{ loader: typeof loader; refresh: () => Promise<void> } | null>(null);

  const refresh = useCallback(async () => {
    const runner = runnerRef.current;
    if (enabled && runner?.loader === loader) await runner.refresh();
  }, [loader, enabled]);

  useEffect(() => {
    let cancelled = false;
    let inFlight: Promise<void> | null = null;
    let invalidated = false;
    setState({ loader, enabled, data: null, error: null, loading: enabled });
    if (!enabled) return;

    const runner = {
      loader,
      refresh: () => {
        if (cancelled) return Promise.resolve();
        if (inFlight) return inFlight;
        // Defer invocation so even a synchronous throw releases the assigned request lock.
        inFlight = Promise.resolve().then(async () => {
          if (cancelled) return;
          setState((previous) => ({ ...previous, error: null }));
          try {
            const data = await loader();
            if (!cancelled) setState({ loader, enabled, data, error: null, loading: false });
          } catch (error) {
            if (!cancelled) {
              setState((previous) => ({
                ...previous,
                error: error instanceof Error ? error.message : String(error),
                loading: false,
              }));
            }
          } finally {
            inFlight = null;
            if (invalidated && !cancelled) {
              invalidated = false;
              void runner.refresh();
            }
          }
        });
        return inFlight;
      },
    };
    runnerRef.current = runner;
    void runner.refresh();
    let id = window.setInterval(() => void runner.refresh(), intervalMs);
    const unsubscribe = liveUpdates.subscribe(connected => {
      window.clearInterval(id);
      // Keep a slow reconciliation read for time-derived status and missed notifications.
      id = window.setInterval(() => void runner.refresh(), connected ? Math.max(60000, intervalMs) : intervalMs);
      if (connected) {
        if (inFlight) invalidated = true;
        else void runner.refresh();
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
      window.clearInterval(id);
      if (runnerRef.current === runner) runnerRef.current = null;
    };
  }, [loader, intervalMs, enabled]);

  // Hide the previous source immediately, before the new effect starts its request.
  const current = state.loader === loader && state.enabled === enabled;
  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: current ? state.loading : enabled,
    refresh,
  };
}
