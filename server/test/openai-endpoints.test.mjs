import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeOpenAIBaseUrl } from "../src/openai-endpoints.mjs";

test("OpenAI base URL normalization extracts the /v1 prefix from full endpoint URLs", () => {
  assert.equal(
    normalizeOpenAIBaseUrl("https://token.xmu.edu.cn/v1/audio/speech"),
    "https://token.xmu.edu.cn/v1"
  );
  assert.equal(
    normalizeOpenAIBaseUrl("https://token.xmu.edu.cn/v1/chat/completions"),
    "https://token.xmu.edu.cn/v1"
  );
  assert.equal(
    normalizeOpenAIBaseUrl("https://token.xmu.edu.cn/v1"),
    "https://token.xmu.edu.cn/v1"
  );
  assert.equal(
    normalizeOpenAIBaseUrl("https://proxy.example/xmu/v1/images/generations"),
    "https://proxy.example/xmu/v1"
  );
});

test("OpenAI base URL normalization only appends /v1 when TTS asks for it", () => {
  assert.equal(
    normalizeOpenAIBaseUrl("https://token.xmu.edu.cn", { appendV1: true }),
    "https://token.xmu.edu.cn/v1"
  );
  assert.equal(
    normalizeOpenAIBaseUrl("https://token.xmu.edu.cn", { appendV1: false }),
    "https://token.xmu.edu.cn"
  );
  assert.equal(normalizeOpenAIBaseUrl(""), null);
  assert.equal(normalizeOpenAIBaseUrl("not a url"), null);
});
