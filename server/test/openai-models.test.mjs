import { test } from "node:test";
import assert from "node:assert/strict";
import { listModels, test as testModelAccess } from "../src/providers/openai-models.mjs";
import { startMockOpenAI } from "../test-support/mock-openai.mjs";

function createVideoProvider(overrides = {}) {
  return {
    id: "video-main",
    kind: "video",
    adapter: "openai-models",
    enabled: true,
    baseUrl: "http://127.0.0.1:1/v1",
    model: "mock-model",
    authRequired: true,
    apiKey: "video-test-secret",
    options: {},
    ...overrides
  };
}

test("video model adapter checks access through the site root's /v1/models", async (t) => {
  const mock = await startMockOpenAI();
  t.after(() => mock.close());

  const provider = createVideoProvider({ baseUrl: mock.url });
  const models = await listModels(provider);
  assert.deepEqual(models.models, ["mock-model", "mock-model-2"]);

  const result = await testModelAccess(provider);
  assert.equal(result.ok, true);
  assert.equal(result.model, "mock-model");
  assert.equal(result.availableModels, 2);
  assert.equal(result.modelListed, true);
  assert.equal(mock.requests.every((request) => request.method === "GET" && request.url === "/v1/models"), true);
  assert.equal(mock.requests.length, 2);
});

test("video model adapter accepts a /v1 base URL and warns when a manual model is not listed", async (t) => {
  const mock = await startMockOpenAI();
  t.after(() => mock.close());

  const result = await testModelAccess(createVideoProvider({
    baseUrl: `${mock.url}/v1`,
    model: "manual-video-model"
  }));
  assert.equal(result.ok, true);
  assert.equal(result.modelListed, false);
  assert.equal(result.availableModels, 2);
  assert.match(result.reply, /没有 manual-video-model/);
  assert.match(result.warning, /未列出|不在/);
  assert.equal(mock.requests.every((request) => request.method === "GET" && request.url === "/v1/models"), true);
});
