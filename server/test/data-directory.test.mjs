import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLocalServer } from "../src/app.mjs";
import { resolveEffectiveDataDir } from "../src/config-store.mjs";
import { Workspace } from "../src/workspace.mjs";

async function jsonFetch(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const payload = await response.json();
  return { response, payload };
}

async function exists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

test("the whole data directory can move with config and workspace, then start from its locator", async (t) => {
  const localAppData = await mkdtemp(path.join(os.tmpdir(), "xu-data-root-"));
  const target = path.join(localAppData, "moved-data");
  const env = { LOCALAPPDATA: localAppData };
  t.after(() => rm(localAppData, { recursive: true, force: true }));

  const initialLocation = await resolveEffectiveDataDir({
    env,
    platform: "win32",
    homedir: localAppData
  });
  const defaultDataDir = path.join(localAppData, "XU-AI-Assistant");
  assert.equal(initialLocation.dataDir, defaultDataDir);
  assert.equal(initialLocation.bootstrapDir, defaultDataDir);
  assert.equal(initialLocation.custom, false);

  const workspace = new Workspace({ dataDir: defaultDataDir });
  await workspace.ensure();
  const session = await workspace.createSession({
    request: { question: "移动数据目录前的会话" },
    question: "移动数据目录前的会话",
    noteId: "课程：测试/笔记.md"
  });
  await workspace.writeSessionFile(session, "answer.md", "会话内容\n");

  let local = await createLocalServer({
    port: 0,
    dataDir: defaultDataDir,
    bootstrapDir: defaultDataDir,
    env,
    logger: { error() {} }
  });
  try {
    const saved = await jsonFetch(`${local.url}/api/providers/xmu-text`, {
      method: "PATCH",
      body: JSON.stringify({
        baseUrl: "https://example.edu/v1",
        model: "data-dir-model",
        apiKey: "data-dir-secret"
      })
    });
    assert.equal(saved.response.status, 200);

    const moved = await jsonFetch(`${local.url}/api/data-directory`, {
      method: "PUT",
      body: JSON.stringify({ path: target })
    });
    assert.equal(moved.response.status, 200);
    assert.equal(moved.payload.ok, true);
    assert.equal(moved.payload.moved, true);
    assert.equal(moved.payload.storage.dataDir, path.resolve(target));
    assert.equal(moved.payload.storage.bootstrapDir, defaultDataDir);
    assert.equal(moved.payload.storage.root, path.join(path.resolve(target), "workspace"));
    assert.equal(moved.payload.storage.locationFile, path.join(defaultDataDir, "location.json"));

    assert.equal(await exists(path.join(defaultDataDir, "providers.local.json")), false);
    assert.equal(await exists(path.join(defaultDataDir, "workspace", "sessions", session.id)), false);
    assert.equal(await exists(path.join(defaultDataDir, "location.json")), true);
    assert.equal(
      await readFile(path.join(target, "workspace", "sessions", session.id, "answer.md"), "utf8"),
      "会话内容\n"
    );
    const providerFile = await readFile(path.join(target, "providers.local.json"), "utf8");
    assert.match(providerFile, /data-dir-secret/);
    assert.match(providerFile, /data-dir-model/);

    const pointer = JSON.parse(await readFile(path.join(defaultDataDir, "location.json"), "utf8"));
    assert.equal(pointer.dataDir, path.resolve(target));
    assert.equal(await exists(path.join(target, "location.json")), false);

    const located = await resolveEffectiveDataDir({
      env,
      platform: "win32",
      homedir: localAppData
    });
    assert.equal(located.dataDir, path.resolve(target));
    assert.equal(located.bootstrapDir, defaultDataDir);
    assert.equal(located.custom, true);
  } finally {
    await local.close();
  }

  const located = await resolveEffectiveDataDir({
    env,
    platform: "win32",
    homedir: localAppData
  });
  local = await createLocalServer({
    port: 0,
    dataDir: located.dataDir,
    bootstrapDir: located.bootstrapDir,
    env,
    logger: { error() {} }
  });
  t.after(() => local.close());

  const config = await jsonFetch(`${local.url}/api/config`);
  const provider = config.payload.providers.find((item) => item.id === "xmu-text");
  assert.equal(provider.apiKeyConfigured, true);
  assert.equal(provider.model, "data-dir-model");
  assert.equal(provider.baseUrl, "https://example.edu/v1");

  const sessions = await jsonFetch(`${local.url}/api/sessions?limit=10`);
  assert.ok(sessions.payload.sessions.some((item) => item.id === session.id));
  const reopened = await jsonFetch(`${local.url}/api/health`);
  assert.equal(reopened.payload.storage.dataDir, path.resolve(target));
});
