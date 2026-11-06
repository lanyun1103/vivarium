import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  emojiMapSlot,
  parsePluginManifest,
  pluginAssetPath,
  recommendedEmojiKeys,
  sceneWorldSlot,
  themeSlot,
} from "../packages/schema/dist/index.js";

const root = join(import.meta.dirname, "..");
const pluginsRoot = join(root, "plugins");

for (const dir of readdirSync(pluginsRoot, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const pluginRoot = resolve(pluginsRoot, dir.name);
  const assetPath = (relative: string): string => {
    pluginAssetPath.parse(relative);
    const path = resolve(pluginRoot, relative);
    if (!path.startsWith(pluginRoot + sep) || !statSync(path).isFile()) {
      throw new Error(`Plugin file must exist inside ${pluginRoot}: ${relative}`);
    }
    return path;
  };
  const manifestPath = join(pluginsRoot, dir.name, "manifest.json");
  const raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  const manifest = parsePluginManifest(raw);
  console.log("OK manifest:", manifestPath);
  for (const relative of Object.values(manifest.slots)) assetPath(relative);

  const themeRel = manifest.slots["theme.default"];
  if (themeRel) {
    const themePath = assetPath(themeRel);
    themeSlot.parse(JSON.parse(readFileSync(themePath, "utf8")));
    console.log("OK theme:", themePath);
  }

  const emojiRel = manifest.slots["emoji.map"];
  if (emojiRel) {
    const emojiPath = assetPath(emojiRel);
    const map = emojiMapSlot.parse(JSON.parse(readFileSync(emojiPath, "utf8")));
    for (const relative of new Set(Object.values(map))) {
      try { assetPath(relative); }
      catch { console.warn("WARN", dir.name, "missing optional emoji asset:", relative); }
    }
    const missing = recommendedEmojiKeys.filter((k) => !map[k]);
    if (missing.length) {
      console.warn("WARN", dir.name, "missing recommended emoji keys:", missing.join(", "));
    }
    console.log("OK emoji:", emojiPath);
  }

  const sceneRel = manifest.slots["scene.world"];
  if (sceneRel) {
    const scenePath = assetPath(sceneRel);
    const scene = sceneWorldSlot.parse(JSON.parse(readFileSync(scenePath, "utf8")));
    assetPath(scene.background);
    for (const character of scene.characters) assetPath(character.asset);
    if (scene.route) { assetPath(scene.route.start_asset); assetPath(scene.route.finish_asset); }
    console.log("OK scene:", scenePath, `(${scene.characters.length} characters)`);
  }
}
