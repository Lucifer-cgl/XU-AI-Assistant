import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLocalServer } from "../src/app.mjs";
import { startMockLocalTts } from "../test-support/mock-local-tts.mjs";
import { startMockOpenAI } from "../test-support/mock-openai.mjs";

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

test("local API configures a school provider, tests it, and dispatches chat without leaking the key", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-local-api-"));
  const mock = await startMockOpenAI();
  t.after(async () => {
    await mock.close();
    await rm(dataDir, { recursive: true, force: true });
  });

  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    logger: { error() {} }
  });
  t.after(() => local.close());

  const initialConfig = await jsonFetch(`${local.url}/api/config`);
  assert.equal(initialConfig.response.status, 200);
  assert.equal(initialConfig.payload.providers.length, 2);
  assert.equal(JSON.stringify(initialConfig.payload).includes("test-secret"), false);

  const initialHealth = await jsonFetch(`${local.url}/api/health`);
  assert.equal(initialHealth.payload.chatConfigured, false);
  assert.equal(initialHealth.payload.chatProviderId, "xmu-text");

  const noKeyTest = await jsonFetch(`${local.url}/api/providers/xmu-text/test`, { method: "POST" });
  assert.equal(noKeyTest.payload.ok, false);
  assert.equal(noKeyTest.payload.error.code, "API_KEY_MISSING");
  const noKeyModels = await jsonFetch(`${local.url}/api/providers/xmu-text/models`);
  assert.equal(noKeyModels.payload.ok, false);
  assert.equal(noKeyModels.payload.error.code, "API_KEY_MISSING");
  assert.equal(mock.requests.length, 0);

  const savedConnection = await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({
      baseUrl: `${mock.url}/v1`,
      apiKey: "test-secret"
    })
  });
  assert.equal(savedConnection.response.status, 200);
  assert.equal(savedConnection.payload.provider.apiKeyConfigured, true);
  assert.equal(savedConnection.payload.provider.apiKeySource, "local");
  assert.equal(savedConnection.payload.provider.model, "");
  assert.equal(JSON.stringify(savedConnection.payload).includes("test-secret"), false);

  const healthBeforeModelChoice = await jsonFetch(`${local.url}/api/health`);
  assert.equal(healthBeforeModelChoice.payload.chatConfigured, false);

  const modelsResult = await jsonFetch(`${local.url}/api/providers/xmu-text/models`);
  assert.equal(modelsResult.response.status, 200);
  assert.equal(modelsResult.payload.ok, true);
  assert.deepEqual(modelsResult.payload.models, ["mock-model", "mock-model-2"]);
  assert.equal(modelsResult.payload.currentModel, "");

  const saved = await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({ model: "deepseek-v4.1-flash" })
  });
  assert.equal(saved.response.status, 200);
  assert.equal(saved.payload.provider.model, "deepseek-v4.1-flash");

  const configAfterSave = await jsonFetch(`${local.url}/api/config`);
  assert.equal(JSON.stringify(configAfterSave.payload).includes("test-secret"), false);

  const healthAfterSave = await jsonFetch(`${local.url}/api/health`);
  assert.equal(healthAfterSave.payload.chatConfigured, true);
  assert.equal(healthAfterSave.payload.ttsConfigured, true);
  assert.equal(healthAfterSave.payload.ttsProviderId, "tts-local");

  const testResult = await jsonFetch(`${local.url}/api/providers/xmu-text/test`, { method: "POST" });
  assert.equal(testResult.payload.ok, true);
  assert.equal(testResult.payload.reply, "OK");
  assert.equal(testResult.payload.model, "deepseek-v4.1-flash");

  const chatResult = await jsonFetch(`${local.url}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      role: "chat",
      messages: [{ role: "user", content: "测试问答" }]
    })
  });
  assert.equal(chatResult.response.status, 200);
  assert.equal(chatResult.payload.ok, true);
  assert.equal(chatResult.payload.providerId, "xmu-text");
  assert.equal(chatResult.payload.content, "OK");
  assert.equal(JSON.stringify(chatResult.payload).includes("test-secret"), false);

  assert.equal(mock.requests.length, 3);
  const chatRequest = mock.requests.find((request) => request.body?.messages?.[0]?.content === "测试问答");
  assert.ok(chatRequest);
  assert.equal(chatRequest.headers.authorization, "Bearer test-secret");
  assert.equal(chatRequest.body.model, "deepseek-v4.1-flash");

  const roleSave = await jsonFetch(`${local.url}/api/roles`, {
    method: "PUT",
    body: JSON.stringify({ roles: { chat: "xmu-text" } })
  });
  assert.equal(roleSave.payload.ok, true);
  assert.equal(roleSave.payload.roles.chat, "xmu-text");

  const healthAfterRoleChange = await jsonFetch(`${local.url}/api/health`);
  assert.equal(healthAfterRoleChange.payload.chatProviderId, "xmu-text");
  assert.equal(healthAfterRoleChange.payload.chatConfigured, true);
});

test("local TTS provider checks health, generates test audio, and keeps the TTS role", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-tts-api-"));
  const tts = await startMockLocalTts();
  t.after(async () => {
    await tts.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    logger: { error() {} }
  });
  t.after(() => local.close());

  const saved = await jsonFetch(`${local.url}/api/providers/tts-local`, {
    method: "PATCH",
    body: JSON.stringify({ baseUrl: tts.url })
  });
  assert.equal(saved.response.status, 200);
  assert.equal(saved.payload.provider.kind, "tts");
  assert.equal(saved.payload.provider.adapter, "local-tts");
  assert.equal(saved.payload.provider.baseUrl, tts.url);
  assert.equal(saved.payload.provider.authRequired, false);

  const health = await jsonFetch(`${local.url}/api/health`);
  assert.equal(health.payload.ttsConfigured, true);
  assert.equal(health.payload.ttsProviderId, "tts-local");

  const testResult = await jsonFetch(`${local.url}/api/providers/tts-local/test`, { method: "POST" });
  assert.equal(testResult.payload.ok, true);
  assert.equal(testResult.payload.voice, "zf_001");
  assert.match(testResult.payload.reply, /本机 Kokoro 配音可用/);
  assert.ok(testResult.payload.audioBytes > 0);
  assert.deepEqual(tts.requests.map((request) => `${request.method} ${request.url}`), [
    "GET /health",
    "POST /v1/audio/speech"
  ]);
  assert.equal(tts.requests[1].body.input, "你好，这是本机配音测试。");

  const roleSave = await jsonFetch(`${local.url}/api/roles`, {
    method: "PUT",
    body: JSON.stringify({ roles: { tts: "tts-local" } })
  });
  assert.equal(roleSave.payload.ok, true);
  assert.equal(roleSave.payload.roles.tts, "tts-local");

  const wrongKind = await jsonFetch(`${local.url}/api/roles`, {
    method: "PUT",
    body: JSON.stringify({ roles: { tts: "xmu-text" } })
  });
  assert.equal(wrongKind.response.status, 400);
  assert.equal(wrongKind.payload.error.code, "INVALID_ROLES");

  const ttsChat = await jsonFetch(`${local.url}/api/chat`, {
    method: "POST",
    body: JSON.stringify({ role: "tts", messages: [{ role: "user", content: "测试" }] })
  });
  assert.equal(ttsChat.response.status, 400);
  assert.equal(ttsChat.payload.error.code, "UNSUPPORTED_PROVIDER_KIND");
});

test("local API rejects foreign origins, non-JSON bodies, and invalid messages", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-local-api-guards-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    logger: { error() {} }
  });
  t.after(() => local.close());

  const foreignOrigin = await jsonFetch(`${local.url}/api/config`, {
    headers: { Origin: "https://evil.example" }
  });
  assert.equal(foreignOrigin.response.status, 403);
  assert.equal(foreignOrigin.payload.error.code, "INVALID_ORIGIN");

  const wrongContentType = await fetch(`${local.url}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ messages: [{ role: "user", content: "x" }] })
  });
  assert.equal(wrongContentType.status, 415);

  const settingsResult = await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({
      baseUrl: "https://example.invalid/v1",
      model: "test-model",
      apiKey: "test-secret"
    })
  });
  assert.equal(settingsResult.payload.ok, true);

  const invalidMessages = await jsonFetch(`${local.url}/api/chat`, {
    method: "POST",
    body: JSON.stringify({ role: "chat", messages: [] })
  });
  assert.equal(invalidMessages.response.status, 400);
  assert.equal(invalidMessages.payload.error.code, "INVALID_MESSAGES");

  const extensionOrigin = await jsonFetch(`${local.url}/api/config`, {
    headers: { Origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" }
  });
  assert.equal(extensionOrigin.response.status, 200);
  assert.equal(extensionOrigin.response.headers.get("access-control-allow-origin"), "chrome-extension://abcdefghijklmnopabcdefghijklmnop");
});
