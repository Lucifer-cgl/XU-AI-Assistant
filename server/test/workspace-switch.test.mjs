import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLocalServer } from "../src/app.mjs";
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

test("workspace location can be customized, copied, and persists across restarts", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-workspace-switch-"));
  const customParent = await mkdtemp(path.join(os.tmpdir(), "xu-workspace-custom-"));
  const customRoot = path.join(customParent, "workspace");
  const nonEmptyRoot = await mkdtemp(path.join(os.tmpdir(), "xu-workspace-nonempty-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  t.after(() => rm(customParent, { recursive: true, force: true }));
  t.after(() => rm(nonEmptyRoot, { recursive: true, force: true }));

  const base = new Workspace({ dataDir });
  await base.ensure();
  const session = await base.createSession({
    request: { question: "迁移前的测试问题" },
    question: "迁移前的测试问题",
    noteId: "课程：测试/笔记.md"
  });
  await base.writeSessionFile(session, "answer.md", "迁移前的回答\n");

  let local = await createLocalServer({ port: 0, dataDir, env: {}, logger: { error() {} } });
  try {
    const initialHealth = await jsonFetch(`${local.url}/api/health`);
    assert.equal(initialHealth.payload.storage.root, path.join(dataDir, "workspace"));
    assert.equal(initialHealth.payload.storage.defaultRoot, path.join(dataDir, "workspace"));

    const switched = await jsonFetch(`${local.url}/api/workspace`, {
      method: "PUT",
      body: JSON.stringify({ path: customRoot, migrate: true })
    });
    assert.equal(switched.response.status, 200);
    assert.equal(switched.payload.ok, true);
    assert.equal(switched.payload.migrated, true);
    assert.equal(switched.payload.storage.root, path.resolve(customRoot));
    assert.equal(switched.payload.previousRoot, path.join(dataDir, "workspace"));

    assert.equal(
      await readFile(path.join(customRoot, "sessions", session.id, "answer.md"), "utf8"),
      "迁移前的回答\n"
    );
    assert.ok((await readdir(customRoot)).includes("README.md"));
    assert.ok((await stat(path.join(dataDir, "workspace", "sessions", session.id, "session.json"))).isFile());

    const settings = JSON.parse(await readFile(path.join(dataDir, "settings.local.json"), "utf8"));
    assert.equal(settings.workspaceDir, path.resolve(customRoot));

    const listed = await jsonFetch(`${local.url}/api/sessions?limit=10`);
    assert.ok(listed.payload.sessions.some((item) => item.id === session.id));
    assert.equal(listed.payload.storage.root, path.resolve(customRoot));

    const relative = await jsonFetch(`${local.url}/api/workspace`, {
      method: "PUT",
      body: JSON.stringify({ path: "relative\\workspace", migrate: false })
    });
    assert.equal(relative.response.status, 400);
    assert.equal(relative.payload.error.code, "WORKSPACE_PATH_NOT_ABSOLUTE");

    await writeFile(path.join(nonEmptyRoot, "occupied.txt"), "occupied", "utf8");
    await mkdir(path.join(nonEmptyRoot, "subfolder"), { recursive: true });
    const listing = await jsonFetch(`${local.url}/api/fs?path=${encodeURIComponent(nonEmptyRoot)}`);
    assert.equal(listing.response.status, 200);
    assert.equal(listing.payload.path, path.resolve(nonEmptyRoot));
    assert.equal(listing.payload.parent, path.dirname(path.resolve(nonEmptyRoot)));
    assert.ok(Array.isArray(listing.payload.roots));
    assert.ok(listing.payload.directories.some((item) => item.name === "subfolder"));
    assert.ok(listing.payload.files.some((item) => item.name === "occupied.txt"));
    assert.equal(listing.payload.directoryCount, 1);
    assert.equal(listing.payload.fileCount, 1);

    const notDirectory = await jsonFetch(`${local.url}/api/fs?path=${encodeURIComponent(path.join(nonEmptyRoot, "occupied.txt"))}`);
    assert.equal(notDirectory.response.status, 400);
    assert.equal(notDirectory.payload.error.code, "NOT_A_DIRECTORY");

    const notEmpty = await jsonFetch(`${local.url}/api/workspace`, {
      method: "PUT",
      body: JSON.stringify({ path: nonEmptyRoot, migrate: true })
    });
    assert.equal(notEmpty.response.status, 409);
    assert.equal(notEmpty.payload.error.code, "WORKSPACE_TARGET_NOT_EMPTY");
  } finally {
    await local.close();
  }

  local = await createLocalServer({ port: 0, dataDir, env: {}, logger: { error() {} } });
  t.after(() => local.close());
  const persisted = await jsonFetch(`${local.url}/api/health`);
  assert.equal(persisted.payload.storage.root, path.resolve(customRoot));

  const reset = await jsonFetch(`${local.url}/api/workspace`, {
    method: "PUT",
    body: JSON.stringify({ reset: true })
  });
  assert.equal(reset.response.status, 200);
  assert.equal(reset.payload.storage.root, path.join(dataDir, "workspace"));
  const settingsAfterReset = JSON.parse(await readFile(path.join(dataDir, "settings.local.json"), "utf8"));
  assert.equal(Object.hasOwn(settingsAfterReset, "workspaceDir"), false);
});
