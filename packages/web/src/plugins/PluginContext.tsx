import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SemanticEmojiKey } from "@vivarium/schema";
import {
  applyLoadedPlugin,
  loadPluginPack,
  PLUGIN_CATALOG,
  PLUGIN_STORAGE_KEY,
  INITIAL_PLUGIN_ID,
  type LoadedPlugin,
} from "./host";
import { defaultTheme } from "../theme/skin";
import { FALLBACK_GLYPH } from "./semantic";

type PluginContextValue = {
  activeId: string;
  setActiveId: (id: string) => void;
  loading: boolean;
  error: string | null;
  plugin: LoadedPlugin;
  resolveEmojiUrl: (key: SemanticEmojiKey) => string | null;
  resolveEmojiGlyph: (key: SemanticEmojiKey) => string;
  avatarUrl: string | null;
};

const PluginContext = createContext<PluginContextValue | null>(null);

const emptyPlugin: LoadedPlugin = {
  catalogId: "builtin:default",
  manifest: null,
  baseUrl: null,
  theme: defaultTheme,
  emojiUrls: {},
  avatarUrl: null,
  scene: null,
};

function initialPluginId(): string {
  const linked = new URLSearchParams(window.location.search).get("scene");
  if (linked && PLUGIN_CATALOG.some((entry) => entry.id === linked)) return linked;
  try { return localStorage.getItem(PLUGIN_STORAGE_KEY) ?? INITIAL_PLUGIN_ID; }
  catch { return INITIAL_PLUGIN_ID; }
}

function persistPluginId(id: string): void {
  try { localStorage.setItem(PLUGIN_STORAGE_KEY, id); }
  catch { /* The selected world still works when browser storage is unavailable. */ }
}

export function PluginProvider({ children }: { children: ReactNode }) {
  const [activeId, setActiveIdState] = useState(
    initialPluginId,
  );
  const [plugin, setPlugin] = useState<LoadedPlugin>(emptyPlugin);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const activate = useCallback(async (id: string) => {
    const currentRequest = ++request.current;
    setLoading(true);
    setError(null);
    const entry = PLUGIN_CATALOG.find((p) => p.id === id) ?? PLUGIN_CATALOG[0]!;
    try {
      const loaded = await loadPluginPack(entry);
      if (currentRequest !== request.current) return;
      applyLoadedPlugin(loaded);
      setPlugin(loaded);
      setActiveIdState(entry.id);
      persistPluginId(entry.id);
    } catch (e) {
      if (currentRequest !== request.current) return;
      setError(e instanceof Error ? e.message : String(e));
      applyLoadedPlugin(emptyPlugin);
      setPlugin(emptyPlugin);
      setActiveIdState("builtin:default");
      persistPluginId("builtin:default");
    } finally {
      if (currentRequest === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void activate(initialPluginId());
    return () => { ++request.current; };
  }, [activate]);

  const setActiveId = useCallback(
    (id: string) => {
      const url = new URL(window.location.href);
      if (url.searchParams.has("scene") && PLUGIN_CATALOG.some((entry) => entry.id === id)) {
        url.searchParams.set("scene", id);
        window.history.replaceState(null, "", url);
      }
      void activate(id);
    },
    [activate],
  );

  const value = useMemo<PluginContextValue>(
    () => ({
      activeId,
      setActiveId,
      loading,
      error,
      plugin,
      resolveEmojiUrl: (key) => plugin.emojiUrls[key] ?? null,
      resolveEmojiGlyph: (key) => FALLBACK_GLYPH[key] ?? "•",
      avatarUrl: plugin.avatarUrl,
    }),
    [activeId, setActiveId, loading, error, plugin],
  );

  return <PluginContext.Provider value={value}>{children}</PluginContext.Provider>;
}

export function usePlugins(): PluginContextValue {
  const ctx = useContext(PluginContext);
  if (!ctx) throw new Error("usePlugins outside PluginProvider");
  return ctx;
}
