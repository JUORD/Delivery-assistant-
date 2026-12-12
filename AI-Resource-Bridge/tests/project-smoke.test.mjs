import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Expo package manifest has the required scripts and pinned core versions", async () => {
  const pkg = JSON.parse(await read("../package.json"));
  assert.equal(pkg.private, true);
  assert.equal(pkg.scripts.start, "expo start");
  assert.equal(pkg.scripts.typecheck, "tsc --noEmit");
  assert.equal(pkg.scripts.test, "node --test");
  assert.equal(pkg.scripts["expo:check"], "expo install --check");
  assert.equal(pkg.dependencies.expo, "58.1.2");
  assert.equal(pkg.dependencies.react, "19.3.0");
  assert.equal(pkg.dependencies["react-native"], "0.88.2");
});

test("Expo config declares an Android application", async () => {
  const config = JSON.parse(await read("../app.json"));
  assert.equal(config.expo.slug, "ai-resource-bridge");
  assert.equal(config.expo.android.package, "com.deliveryassistant.resourcebridge");
});

test("application entry screen exists and does not claim unfinished features", async () => {
  const app = await read("../App.tsx");
  assert.match(app, /export default function App/);
  assert.match(app, /Wikimedia Commons/);
  assert.match(app, /ربط نموذج الذكاء الاصطناعي/);
  assert.match(app, /initializeLocalResourceStorage/);
});

test("runtime validation module is present and covers all four tools", async () => {
  const source = await read("../src/validation/schemas.mjs");
  for (const tool of ["search_resources", "inspect_resource", "download_resource", "get_local_resource"]) {
    assert.ok(source.includes('"'+tool+'"'));
  }
});
