import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLocalServer } from "../src/app.mjs";
import { sendJson, startMockOpenAI } from "../test-support/mock-openai.mjs";
import { createCourseFixture } from "../test-support/course-fixture.mjs";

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

test("RAG ask uses retrieved note context, calls the selected provider, and returns citations", async (t) => {
  const fixture = await createCourseFixture(t);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-rag-api-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  const mock = await startMockOpenAI(({ request, response }) => {
    if (request.method === "GET" && request.url.endsWith("/models")) {
      sendJson(response, 200, { object: "list", data: [{ id: "mock-model" }] });
      return;
    }
    sendJson(response, 200, {
      model: "mock-model",
      choices: [{
        message: { role: "assistant", content: "有借必有贷、借贷必相等。[1]" },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 }
    });
  });
  t.after(() => mock.close());

  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    contentRoot: fixture.root,
    logger: { error() {} }
  });
  t.after(() => local.close());

  const courses = await jsonFetch(`${local.url}/api/courses`);
  assert.equal(courses.payload.ok, true);
  assert.ok(courses.payload.courses.some((course) => course.id === fixture.courseId));

  const saved = await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({
      baseUrl: `${mock.url}/v1`,
      model: "mock-model",
      apiKey: "rag-secret"
    })
  });
  assert.equal(saved.payload.ok, true);

  const ask = await jsonFetch(`${local.url}/api/ask`, {
    method: "POST",
    body: JSON.stringify({
      question: "为什么每笔业务都必须是有借必有贷？",
      noteId: fixture.noteId,
      sectionTitles: ["一、借贷规则", "1. 借方与贷方"],
      scope: "course"
    })
  });

  assert.equal(ask.response.status, 200);
  assert.equal(ask.payload.ok, true);
  assert.match(ask.payload.answer, /有借必有贷/);
  assert.equal(ask.payload.providerId, "xmu-text");
  assert.equal(ask.payload.retrieval.courseId, fixture.courseId);
  assert.equal(ask.payload.retrieval.currentSection.matched, true);
  assert.ok(ask.payload.citations.length > 0);
  assert.equal(ask.payload.citations[0].isCurrentSection, true);
  assert.equal(ask.payload.citations[0].used, true);
  assert.equal(JSON.stringify(ask.payload).includes("rag-secret"), false);

  assert.equal(mock.requests.length, 1);
  const request = mock.requests[0];
  assert.equal(request.url, "/v1/chat/completions");
  assert.equal(request.headers.authorization, "Bearer rag-secret");
  assert.equal(request.body.messages[0].role, "system");
  assert.match(request.body.messages[0].content, /只能依据【资料】回答/);
  assert.match(request.body.messages[1].content, /有借必有贷/);
  assert.match(request.body.messages[1].content, /【资料】/);
  assert.match(request.body.messages[1].content, /\[1\]/);
  assert.equal(request.body.model, "mock-model");
});

test("RAG stream emits phases and deltas, writes a multi-file session, and reuses the answer cache", async (t) => {
  const fixture = await createCourseFixture(t);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-rag-stream-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  const mock = await startMockOpenAI(({ request, response }) => {
    if (request.method === "GET" && request.url.endsWith("/models")) {
      sendJson(response, 200, { object: "list", data: [{ id: "mock-model" }] });
      return;
    }
    if (request.body?.stream) {
      response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
      for (const content of ["有借必有贷", "，借贷必相等。", "[1]"]) {
        response.write(`data: ${JSON.stringify({
          id: "chatcmpl-stream",
          model: "mock-model",
          choices: [{ index: 0, delta: { content } }]
        })}\n\n`);
      }
      response.write(`data: ${JSON.stringify({
        id: "chatcmpl-stream",
        model: "mock-model",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 100, completion_tokens: 9, total_tokens: 109 }
      })}\n\n`);
      response.write("data: [DONE]\n\n");
      response.end();
      return;
    }
    sendJson(response, 500, { error: { message: "非流式请求不应在本次测试中出现" } });
  });
  t.after(() => mock.close());

  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    contentRoot: fixture.root,
    logger: { error() {} }
  });
  t.after(() => local.close());

  await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({
      baseUrl: `${mock.url}/v1`,
      model: "mock-model",
      apiKey: "rag-stream-secret"
    })
  });

  const askBody = {
    question: "为什么每笔业务都必须是有借必有贷？",
    noteId: fixture.noteId,
    sectionTitles: ["一、借贷规则", "1. 借方与贷方"],
    scope: "course"
  };
  const streamResponse = await fetch(`${local.url}/api/ask/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(askBody)
  });
  assert.equal(streamResponse.status, 200);
  assert.match(streamResponse.headers.get("content-type") || "", /application\/x-ndjson/);
  const events = (await streamResponse.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const types = events.map((event) => event.type);
  assert.ok(types.includes("session"));
  assert.ok(types.includes("phase"));
  assert.ok(types.includes("retrieval"));
  assert.ok(types.includes("cache"));
  assert.ok(types.includes("delta"));
  assert.equal(types.at(-1), "done");
  assert.deepEqual(events.filter((event) => event.type === "delta").map((event) => event.text).join(""), "有借必有贷，借贷必相等。[1]");
  const done = events.at(-1);
  assert.equal(done.ok, true);
  assert.equal(done.cache.hit, false);
  assert.match(done.answer, /有借必有贷/);
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].body.stream, true);

  assert.equal(mock.requests.length, 1);
  const sessionFiles = ["request.json", "retrieval.json", "prompt.json", "answer.md", "answer.meta.json", "events.ndjson", "session.json"];
  for (const file of sessionFiles) {
    const info = await stat(path.join(done.session.dir, file));
    assert.ok(info.size > 0, `${file} should be non-empty`);
  }
  assert.equal((await readFile(path.join(done.session.dir, "answer.md"), "utf8")).trim(), done.answer);
  assert.equal(JSON.parse(await readFile(path.join(done.session.dir, "session.json"), "utf8")).status, "done");
  assert.ok(done.session.files.includes("answer.md"));
  const cachePayload = JSON.parse(await readFile(done.cache.file, "utf8"));
  assert.equal(cachePayload.answer, done.answer);

  const sessions = await jsonFetch(`${local.url}/api/sessions?limit=5`);
  assert.equal(sessions.payload.ok, true);
  assert.ok(sessions.payload.sessions.some((session) => session.id === done.session.id));

  const cached = await jsonFetch(`${local.url}/api/ask`, {
    method: "POST",
    body: JSON.stringify(askBody)
  });
  assert.equal(cached.payload.ok, true);
  assert.equal(cached.payload.cache.hit, true);
  assert.equal(cached.payload.answer, done.answer);
  assert.notEqual(cached.payload.session.id, done.session.id);
  assert.equal(mock.requests.length, 1);
});
