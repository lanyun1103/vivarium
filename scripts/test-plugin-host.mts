import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { pluginAssetPath, parsePluginManifest, sceneWorldSlot } from "../packages/schema/dist/index.js";
import { loadPluginPack } from "../packages/web/src/plugins/host.ts";

const scene = {
  version: 1,
  name: "Test world",
  background: "./assets/background.svg",
  characters: [{ id: "panda", name: "Panda", asset: "./assets/panda.svg" }],
  placements: [{ x: 40, y: 60 }],
  motions: { running: "walk", idle: "none" },
  copy: { overview_label: "办公总览", note_label: "经理手记" },
};
const theme = JSON.parse(readFileSync(new URL("../plugins/example-skin/theme.json", import.meta.url), "utf8"));
const manifest = {
  id: "test.world",
  version: "1.0.0",
  provides: ["theme", "scene"],
  slots: { "theme.default": "./theme.json", "scene.world": "./scene.json" },
};

function mockPack(t: TestContext, overrides: Record<string, Response> = {}) {
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const files: Record<string, unknown> = {
      "/test/manifest.json": manifest,
      "/test/theme.json": theme,
      "/test/scene.json": scene,
    };
    if (input in overrides) return overrides[input];
    if (input in files) return Response.json(files[input]);
    return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
  });
}

test("scene schema rejects invalid coordinates, empty scenes and duplicate characters", () => {
  assert.equal(sceneWorldSlot.safeParse(scene).success, true);
  assert.equal(sceneWorldSlot.safeParse({ ...scene, placements: [{ x: 101, y: 0 }] }).success, false);
  assert.equal(sceneWorldSlot.safeParse({ ...scene, characters: [] }).success, false);
  assert.equal(sceneWorldSlot.safeParse({ ...scene, characters: [...scene.characters, ...scene.characters] }).success, false);
});

test("scene paths cannot escape the plugin directory", () => {
  for (const path of ["../outside.svg", "./%2e%2e/outside.svg", "/outside.svg", "https://example.com/x.svg", "assets\\x.svg", "./x.svg?query=1"]) {
    assert.equal(pluginAssetPath.safeParse(path).success, false, path);
  }
});

test("scene declaration requires the matching slot without breaking old packs", () => {
  assert.throws(() => parsePluginManifest({ ...manifest, slots: { "theme.default": "./theme.json" } }));
  assert.throws(() => parsePluginManifest({ ...manifest, provides: ["theme"] }));
  assert.doesNotThrow(() => parsePluginManifest({ ...manifest, provides: ["theme"], slots: { "theme.default": "./theme.json" } }));
});

test("loader resolves scene images and has no DOM/theme side effects", async (t) => {
  mockPack(t);
  const loaded = await loadPluginPack({ id: "test.world", label: "Test", baseUrl: "/test" });
  assert.equal(loaded.scene?.background, "/test/assets/background.svg");
  assert.equal(loaded.scene?.characters[0]?.asset, "/test/assets/panda.svg");
  assert.equal(loaded.theme.id, theme.id);
  assert.equal(loaded.scene?.copy?.overview_label, "办公总览");
});

test("loader rejects a missing scene image", async (t) => {
  mockPack(t, { "/test/assets/panda.svg": new Response("missing", { status: 404 }) });
  await assert.rejects(loadPluginPack({ id: "test.world", label: "Test", baseUrl: "/test" }), /scene asset.*404/);
});

test("lane scenes require and resolve both route endpoints", async (t) => {
  assert.equal(sceneWorldSlot.safeParse({ ...scene, layout: "lanes" }).success, false);
  const lanes = { ...scene, layout: "lanes", route: { start_asset: "./assets/house.svg", finish_asset: "./assets/warehouse.svg" } };
  assert.equal(sceneWorldSlot.safeParse(lanes).success, true);
  mockPack(t, { "/test/scene.json": Response.json(lanes) });
  const loaded = await loadPluginPack({ id: "test.world", label: "Test", baseUrl: "/test" });
  assert.equal(loaded.scene?.route?.start_asset, "/test/assets/house.svg");
  assert.equal(loaded.scene?.route?.finish_asset, "/test/assets/warehouse.svg");
});

test("loader rejects an HTML fallback posing as a scene image", async (t) => {
  mockPack(t, { "/test/assets/panda.svg": new Response("app", { headers: { "content-type": "text/html" } }) });
  await assert.rejects(loadPluginPack({ id: "test.world", label: "Test", baseUrl: "/test" }), /must be an image/);
});

test("theme-only and built-in packs keep a null scene", async (t) => {
  mockPack(t, { "/test/manifest.json": Response.json({ ...manifest, provides: ["theme"], slots: { "theme.default": "./theme.json" } }) });
  assert.equal((await loadPluginPack({ id: "test.theme", label: "Test", baseUrl: "/test" })).scene, null);
  assert.equal((await loadPluginPack({ id: "builtin:default", label: "Default" })).scene, null);
});
