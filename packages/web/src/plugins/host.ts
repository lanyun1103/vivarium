import {
  emojiMapSlot,
  parsePluginManifest,
  pluginAssetPath,
  sceneWorldSlot,
  themeSlot,
  type PluginManifest,
  type SceneWorldSlot,
  type SemanticEmojiKey,
} from "@vivarium/schema";
import { applyThemeVariables, defaultTheme, type VivariumTheme } from "../theme/skin";

export type PluginCatalogEntry = {
  id: string;
  label: string;
  /** Empty = built-in default theme (no pack). */
  baseUrl?: string;
};

export const PLUGIN_CATALOG: PluginCatalogEntry[] = [
  { id: "builtin:default", label: "Vivarium Default" },
  { id: "org.vivarium.zoo-world", label: "动物园", baseUrl: "/plugins/zoo-world" },
  { id: "org.vivarium.example-skin", label: "Example Pastel", baseUrl: "/plugins/example-skin" },
  { id: "org.vivarium.mint-skin", label: "Mint Pop", baseUrl: "/plugins/mint-skin" },
];

export const PLUGIN_STORAGE_KEY = "vivarium.activePluginId";
export const INITIAL_PLUGIN_ID = "org.vivarium.zoo-world";

export type LoadedPlugin = {
  catalogId: string;
  manifest: PluginManifest | null;
  baseUrl: string | null;
  theme: VivariumTheme;
  emojiUrls: Partial<Record<SemanticEmojiKey, string>>;
  avatarUrl: string | null;
  scene: SceneWorldSlot | null;
};

function themeFromSlot(slot: ReturnType<typeof themeSlot.parse>): VivariumTheme {
  return {
    id: slot.id,
    colors: {
      bg: slot.colors.bg,
      card: slot.colors.card,
      accent: slot.colors.accent,
      accentSoft: slot.colors.accentSoft,
      text: slot.colors.text,
      muted: slot.colors.muted,
      ok: slot.colors.ok ?? defaultTheme.colors.ok,
      warn: slot.colors.warn ?? defaultTheme.colors.warn,
    },
    radius: {
      card: slot.radius?.card ?? defaultTheme.radius.card,
      chip: slot.radius?.chip ?? defaultTheme.radius.chip,
    },
  };
}

function resolveAsset(baseUrl: string, rel: string): string {
  const path = pluginAssetPath.parse(rel).replace(/^\.\//, "");
  return `${baseUrl.replace(/\/$/, "")}/${path}`;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`plugin file ${url}: ${response.status}`);
  return response.json();
}

async function checkSceneAsset(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`scene asset ${url}: ${response.status}`);
  const type = response.headers.get("content-type");
  if (!type?.startsWith("image/")) throw new Error(`scene asset must be an image: ${url}`);
}

export async function loadPluginPack(entry: PluginCatalogEntry): Promise<LoadedPlugin> {
  if (!entry.baseUrl) {
    return {
      catalogId: entry.id,
      manifest: null,
      baseUrl: null,
      theme: defaultTheme,
      emojiUrls: {},
      avatarUrl: null,
      scene: null,
    };
  }

  const baseUrl = entry.baseUrl;
  const manifestRaw = await fetchJson(`${baseUrl}/manifest.json`);
  const manifest = parsePluginManifest(manifestRaw);

  const themeRel = manifest.slots["theme.default"];
  if (!themeRel) throw new Error("missing theme.default slot");
  const themeJson = await fetchJson(resolveAsset(baseUrl, themeRel));
  const theme = themeFromSlot(themeSlot.parse(themeJson));

  const emojiUrls: Partial<Record<SemanticEmojiKey, string>> = {};
  const emojiRel = manifest.slots["emoji.map"];
  if (emojiRel) {
    const mapRaw = await fetchJson(resolveAsset(baseUrl, emojiRel));
    const map = emojiMapSlot.parse(mapRaw);
    for (const [key, rel] of Object.entries(map)) {
      emojiUrls[key as SemanticEmojiKey] = resolveAsset(baseUrl, rel);
    }
  }

  let avatarUrl: string | null = null;
  const avatarRel = manifest.slots["avatar.default"];
  if (avatarRel) avatarUrl = resolveAsset(baseUrl, avatarRel);

  let scene: SceneWorldSlot | null = null;
  const sceneRel = manifest.slots["scene.world"];
  if (sceneRel) {
    const slot = sceneWorldSlot.parse(await fetchJson(resolveAsset(baseUrl, sceneRel)));
    scene = {
      ...slot,
      background: resolveAsset(baseUrl, slot.background),
      characters: slot.characters.map((character) => ({
        ...character,
        asset: resolveAsset(baseUrl, character.asset),
      })),
      ...(slot.route ? { route: {
        ...slot.route,
        start_asset: resolveAsset(baseUrl, slot.route.start_asset),
        finish_asset: resolveAsset(baseUrl, slot.route.finish_asset),
      } } : {}),
    };
    await Promise.all([...new Set([scene.background, ...scene.characters.map((character) => character.asset), ...(scene.route ? [scene.route.start_asset, scene.route.finish_asset] : [])])].map(checkSceneAsset));
  }

  return {
    catalogId: entry.id,
    manifest,
    baseUrl,
    theme,
    emojiUrls,
    avatarUrl,
    scene,
  };
}

export function applyLoadedPlugin(plugin: LoadedPlugin): void {
  applyThemeVariables(plugin.theme);
}
