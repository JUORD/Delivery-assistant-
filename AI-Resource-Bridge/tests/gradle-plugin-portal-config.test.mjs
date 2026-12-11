import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import plugin from "../plugins/with-gradle-plugin-portal.js";

const root = new URL("../", import.meta.url);

test("Expo config registers the Gradle Plugin Portal config plugin", async () => {
  const appConfig = JSON.parse(await readFile(new URL("app.json", root), "utf8"));
  assert.ok(appConfig.expo.plugins.includes("./plugins/with-gradle-plugin-portal"));
});

test("adds Plugin Portal when pluginManagement has no repositories block", () => {
  const result = plugin.withPluginPortal("pluginManagement {\n    includeBuild(\"../node_modules/@react-native/gradle-plugin\")\n}\n");
  assert.match(result, /pluginManagement\\s*\\{[\\s\\S]*?repositories\\s*\\{[\\s\\S]*?gradlePluginPortal\\s*\\(\\)/);
  assert.match(result, /includeBuild/);
});

test("adds Plugin Portal to an existing repository block without duplicates", () => {
  const source = "pluginManagement { repositories { google(); mavenCentral() } }";
  const once = plugin.withPluginPortal(source);
  const twice = plugin.withPluginPortal(once);
  assert.equal((twice.match(/gradlePluginPortal\\s*\\(/g) ?? []).length, 1);
  assert.match(twice, /google\\(\\)/);
  assert.match(twice, /mavenCentral\\(\\)/);
});

test("creates pluginManagement when settings do not define it", () => {
  const result = plugin.withPluginPortal("rootProject.name = \"Example\"\n");
  assert.match(result, /^pluginManagement\\s*\\{/);
  assert.match(result, /gradlePluginPortal\\s*\\(/);
});
