import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

test("Expo config registers the Gradle Plugin Portal config plugin", async () => {
  const appConfig = JSON.parse(await readFile(new URL("app.json", root), "utf8"));
  assert.ok(appConfig.expo.plugins.includes("./plugins/with-gradle-plugin-portal"));
});

test("Gradle settings config plugin adds Plugin Portal only when missing", async () => {
  const source = await readFile(new URL("plugins/with-gradle-plugin-portal.js", root), "utf8");
  assert.match(source, /withSettingsGradle/);
  assert.match(source, /gradlePluginPortal\s*\(\)/);
  assert.match(source, /Unable to locate pluginManagement\.repositories/);
});
