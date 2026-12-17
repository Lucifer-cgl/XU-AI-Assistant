import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeVideoEndpoint } from "../src/video-endpoints.mjs";

test("video endpoint normalization extracts the site root for documented protocol URLs", () => {
  assert.deepEqual(
    normalizeVideoEndpoint("https://token.xmu.edu.cn"),
    { siteRoot: "https://token.xmu.edu.cn", protocol: null }
  );
  assert.deepEqual(
    normalizeVideoEndpoint("https://token.xmu.edu.cn/v1"),
    { siteRoot: "https://token.xmu.edu.cn", protocol: null }
  );
  assert.deepEqual(
    normalizeVideoEndpoint("https://token.xmu.edu.cn/v1/videos/generations"),
    { siteRoot: "https://token.xmu.edu.cn", protocol: "generic" }
  );
  assert.deepEqual(
    normalizeVideoEndpoint("https://token.xmu.edu.cn/api/v3/contents/generations/tasks"),
    { siteRoot: "https://token.xmu.edu.cn", protocol: "seedance" }
  );
  assert.deepEqual(
    normalizeVideoEndpoint("https://token.xmu.edu.cn/kling/v1/videos/text2video"),
    { siteRoot: "https://token.xmu.edu.cn", protocol: "kling" }
  );
  assert.deepEqual(
    normalizeVideoEndpoint("https://proxy.example/xmu/kling/text-to-video/model"),
    { siteRoot: "https://proxy.example/xmu", protocol: "kling" }
  );
});

test("video endpoint normalization leaves unknown or invalid URLs unchanged or empty", () => {
  assert.deepEqual(
    normalizeVideoEndpoint("https://example.edu/api/v1"),
    { siteRoot: "https://example.edu/api", protocol: null }
  );
  assert.deepEqual(
    normalizeVideoEndpoint("https://example.edu/models"),
    { siteRoot: "https://example.edu/models", protocol: null }
  );
  assert.equal(normalizeVideoEndpoint("not a url"), null);
  assert.equal(normalizeVideoEndpoint(""), null);
});
