import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import * as paseo from "./paseo.js";

test("macOS uses Paseo Helper and the bundled CLI instead of Windows paths", () => {
  assert.equal(typeof paseo.resolvePaseoInstallation, "function");
  const result = paseo.resolvePaseoInstallation({}, "darwin");
  assert.equal(result.executable, join("/Applications/Paseo.app/Contents", "Frameworks", "Paseo Helper.app", "Contents", "MacOS", "Paseo Helper"));
  assert.equal(result.cliDist, join("/Applications/Paseo.app/Contents", "Resources", "app.asar", "node_modules", "@getpaseo", "cli", "dist"));
});

test("explicit runtime and client paths take precedence on every platform", () => {
  for (const platform of ["darwin", "win32", "linux"] as const) {
    assert.deepEqual(paseo.resolvePaseoInstallation({ VIVARIUM_PASEO_EXECUTABLE: "/custom/runtime", VIVARIUM_PASEO_CLIENT: "/custom/client" }, platform), {
      executable: "/custom/runtime", cliDist: "/custom/client",
    });
  }
});

test("Windows retains LOCALAPPDATA discovery; unsupported installs require configuration", () => {
  const result = paseo.resolvePaseoInstallation({ LOCALAPPDATA: "/local" }, "win32");
  assert.equal(result.executable, join("/local", "Programs", "Paseo", "Paseo.exe"));
  assert.equal(result.cliDist, join("/local", "Programs", "Paseo", "resources", "app.asar", "node_modules", "@getpaseo", "cli", "dist"));
  assert.deepEqual(paseo.resolvePaseoInstallation({}, "linux"), { executable: "", cliDist: "" });
});
