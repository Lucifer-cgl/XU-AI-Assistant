import { test } from "node:test";
import assert from "node:assert/strict";
import { chat, listModels, test as testConnection } from "../src/providers/openai-chat.mjs";
import { sendJson, startMockOpenAI } from "../test-support/mock-openai.mjs";

function createProvider(overrides = {}) {
  return {
    id: "mock-text",
    kind: "text",
    adapter: "openai-chat",
    enabled: true,
    baseUrl: "http://127.0.0.1:1/v1",
    model: "mock-model",
    authRequired: true,
    apiKey: "test-secret",
    options: {
      temperature: 0.2,
      maxTokens: 128,
      extraBody: { thinking: { type: "disabled" } }
    },
    ...overrides
  };
}

test("chat sends the configured key, model, messages and thinking option", async (t) => {
  const mock = await startMockOpenAI(({ response }) => {
    sendJson(response, 200, {
      model: "mock-model",
      choices: [{
        message: { role: "assistant", content: "连接成功", reasoning_content: "内部推理" },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 4, completion_tokens: 5, total_tokens: 9 }
    });
  });
  t.after(() => mock.close());

  const provider = createProvider({
    baseUrl: `${mock.url}/v1`,
    options: {
      temperature: 0.2,
      maxTokens: 128,
      extraBody: { thinking: { type: "disabled" } }
    }
  });
  const result = await chat(provider, [{ role: "user", content: "测试" }], { maxTokens: 64, temperature: 0.1 });

  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].url, "/v1/chat/completions");
  assert.equal(mock.requests[0].headers.authorization, "Bearer test-secret");
  assert.equal(mock.requests[0].body.model, "mock-model");
  assert.equal(mock.requests[0].body.messages[0].content, "测试");
  assert.equal(mock.requests[0].body.max_tokens, 64);
  assert.equal(mock.requests[0].body.temperature, 0.1);
  assert.deepEqual(mock.requests[0].body.thinking, { type: "disabled" });
  assert.equal(result.content, "连接成功");
  assert.equal(result.reasoning, "内部推理");
  assert.equal(result.finishReason, "stop");
  assert.equal(result.model, "mock-model");
  assert.equal(result.usage.total_tokens, 9);
});

test("listModels reads the provider model list with the configured key", async (t) => {
  const mock = await startMockOpenAI();
  t.after(() => mock.close());

  const result = await listModels(createProvider({ baseUrl: `${mock.url}/v1` }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.models, ["mock-model", "mock-model-2"]);
  assert.equal(result.currentModel, "mock-model");
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].method, "GET");
  assert.equal(mock.requests[0].url, "/v1/models");
  assert.equal(mock.requests[0].headers.authorization, "Bearer test-secret");
});

test("connection test returns a small successful response", async (t) => {
  const mock = await startMockOpenAI();
  t.after(() => mock.close());

  const result = await testConnection(createProvider({ baseUrl: `${mock.url}/v1` }));
  assert.equal(result.ok, true);
  assert.equal(result.reply, "OK");
  assert.equal(result.model, "mock-model");
  assert.equal(typeof result.latencyMs, "number");
  assert.equal(mock.requests.length, 1);
});

test("missing API key is rejected before any network request", async (t) => {
  const mock = await startMockOpenAI();
  t.after(() => mock.close());

  await assert.rejects(
    () => chat(createProvider({ baseUrl: `${mock.url}/v1`, apiKey: "" }), [{ role: "user", content: "测试" }]),
    (error) => error.code === "API_KEY_MISSING"
  );
  assert.equal(mock.requests.length, 0);
});

test("upstream authentication errors are readable but never echo the API key", async (t) => {
  const mock = await startMockOpenAI(({ request, response }) => {
    sendJson(response, 401, {
      error: { message: `invalid credential: ${request.headers.authorization}` }
    });
  });
  t.after(() => mock.close());

  await assert.rejects(
    () => chat(createProvider({ baseUrl: `${mock.url}/v1` }), [{ role: "user", content: "测试" }]),
    (error) => {
      assert.equal(error.code, "UPSTREAM_AUTH_FAILED");
      assert.equal(error.message.includes("test-secret"), false);
      assert.equal(error.message.includes("HTTP 401"), true);
      return true;
    }
  );
});

test("messages are validated before the request is sent", async () => {
  await assert.rejects(
    () => chat(createProvider(), []),
    (error) => error.code === "INVALID_MESSAGES"
  );
  await assert.rejects(
    () => chat(createProvider(), [{ role: "tool", content: "x" }]),
    (error) => error.code === "INVALID_MESSAGES"
  );
});
