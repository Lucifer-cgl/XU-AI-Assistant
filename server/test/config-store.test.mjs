import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConfigStore } from "../src/config-store.mjs";

async function createStore(t, env = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "xu-config-store-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: new ConfigStore({ dataDir: dir, env }) };
}

test("public config never exposes API keys and saved keys persist locally", async (t) => {
  const { store } = await createStore(t);

  const initial = await store.getPublicConfig();
  assert.equal(initial.providers.length, 2);
  for (const provider of initial.providers) {
    assert.equal(Object.hasOwn(provider, "apiKey"), false);
    assert.equal(provider.apiKeyConfigured, false);
  }
  const textProvider = initial.providers.find((provider) => provider.id === "xmu-text");
  assert.equal(textProvider.baseUrl, "");
  assert.equal(textProvider.model, "");
  const ttsProvider = initial.providers.find((provider) => provider.id === "tts-local");
  assert.equal(ttsProvider.adapter, "local-tts");
  assert.equal(ttsProvider.authRequired, false);
  assert.equal(ttsProvider.baseUrl, "http://127.0.0.1:8092/v1");
  assert.equal(ttsProvider.model, "kokoro-82m-v1.1-zh");
  assert.equal(initial.roleKinds.video, undefined);
  assert.equal(initial.roleKinds.tts, "tts");
  assert.equal(initial.roles.tts, "tts-local");

  await assert.rejects(
    () => store.resolveChatProvider({ role: "chat" }),
    (error) => error.code === "MODEL_NOT_CONFIGURED"
  );

  const saved = await store.updateProvider("xmu-text", {
    apiKey: "unit-test-secret-key",
    baseUrl: "https://token.xmu.edu.cn/v1/"
  });
  assert.equal(saved.apiKeyConfigured, true);
  assert.equal(saved.apiKeySource, "local");
  assert.equal(saved.baseUrl, "https://token.xmu.edu.cn/v1");
  assert.equal(Object.hasOwn(saved, "apiKey"), false);

  const raw = await readFile(store.configPath, "utf8");
  assert.equal(raw.includes("unit-test-secret-key"), true);

  const reloaded = new ConfigStore({ dataDir: store.dataDir, env: {} });
  const reloadedConfig = await reloaded.getPublicConfig();
  assert.equal(JSON.stringify(reloadedConfig).includes("unit-test-secret-key"), false);
  assert.equal(reloadedConfig.providers.find((provider) => provider.id === "xmu-text").apiKeyConfigured, true);

  const cleared = await reloaded.updateProvider("xmu-text", { clearApiKey: true });
  assert.equal(cleared.apiKeyConfigured, false);
  assert.equal((await readFile(store.configPath, "utf8")).includes("unit-test-secret-key"), false);
});

test("custom text models can be added, assigned, updated, and deleted", async (t) => {
  const { store } = await createStore(t);
  const created = await store.createProvider({ kind: "text" });
  assert.equal(created.kind, "text");
  assert.equal(created.label, "文本模型 2");
  assert.equal(created.custom, true);
  assert.equal(Object.hasOwn(created, "apiKey"), false);

  const updated = await store.updateProvider(created.id, {
    baseUrl: "https://example.edu/v1",
    model: "custom-model",
    apiKey: "custom-secret-key"
  });
  assert.equal(updated.baseUrl, "https://example.edu/v1");
  assert.equal(updated.model, "custom-model");
  assert.equal(updated.apiKeyConfigured, true);
  assert.equal(JSON.stringify(updated).includes("custom-secret-key"), false);

  await store.updateRoles({ chat: created.id, storyboard: created.id });
  const provider = await store.resolveChatProvider({ role: "chat" });
  assert.equal(provider.id, created.id);
  assert.equal(provider.model, "custom-model");

  await assert.rejects(
    () => store.deleteProvider(created.id),
    (error) => error.code === "PROVIDER_IN_USE"
  );
  await store.updateRoles({ chat: "xmu-text", storyboard: "xmu-text" });
  await store.deleteProvider(created.id);
  const config = await store.getPublicConfig();
  assert.equal(config.providers.some((item) => item.id === created.id), false);
});

test("environment API key overrides local storage and is not writable from the UI", async (t) => {
  const { store } = await createStore(t, { XMU_API_KEY: "environment-secret-key" });

  const config = await store.getPublicConfig();
  const provider = config.providers.find((item) => item.id === "xmu-text");
  assert.equal(provider.apiKeySource, "environment");
  assert.equal(provider.apiKeyEnv, "XMU_API_KEY");
  assert.equal(provider.apiKeyConfigured, true);
  assert.equal(JSON.stringify(config).includes("environment-secret-key"), false);

  await assert.rejects(
    () => store.updateProvider("xmu-text", { apiKey: "new-secret" }),
    (error) => error.code === "API_KEY_MANAGED_BY_ENV"
  );

  const updated = await store.updateProvider("xmu-text", { baseUrl: "https://example.edu/v1" });
  assert.equal(updated.baseUrl, "https://example.edu/v1");
  assert.equal(updated.apiKeySource, "environment");
  assert.equal(updated.model, "");
});

test("base URL validation and task role assignment reject unsafe or invalid values", async (t) => {
  const { store } = await createStore(t);

  await assert.rejects(
    () => store.updateProvider("xmu-text", { baseUrl: "http://remote.example/v1" }),
    (error) => error.code === "INSECURE_BASE_URL"
  );
  await assert.rejects(
    () => store.updateProvider("xmu-text", { baseUrl: "file:///C:/models" }),
    (error) => error.code === "INVALID_BASE_URL"
  );

  const local = await store.updateProvider("xmu-text", { baseUrl: "http://127.0.0.1:8080/v1" });
  assert.equal(local.baseUrl, "http://127.0.0.1:8080/v1");

  const roles = await store.updateRoles({ chat: "xmu-text", tts: "tts-local" });
  assert.equal(roles.chat, "xmu-text");
  assert.equal(roles.tts, "tts-local");

  await assert.rejects(
    () => store.updateRoles({ tts: "xmu-text" }),
    (error) => error.code === "INVALID_ROLES"
  );
  await assert.rejects(
    () => store.updateRoles({ chat: "tts-local" }),
    (error) => error.code === "INVALID_ROLES"
  );

  await store.updateProvider("xmu-text", { enabled: false });
  await assert.rejects(
    () => store.updateRoles({ chat: "xmu-text" }),
    (error) => error.code === "INVALID_ROLES"
  );
  await assert.rejects(
    () => store.updateRoles({ chat: "missing-provider" }),
    (error) => error.code === "INVALID_ROLES"
  );
});
