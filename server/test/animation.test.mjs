import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createLocalServer } from "../src/app.mjs";
import { buildSpeechText } from "../src/animation.mjs";
import { Workspace } from "../src/workspace.mjs";
import { startMockLocalTts, WAV_BYTES } from "../test-support/mock-local-tts.mjs";
import { sendJson, startMockOpenAI } from "../test-support/mock-openai.mjs";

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

const STORYBOARD = {
  meta: { title: "借贷规则三句话", duration_sec: 24, style: "xu-whiteboard" },
  scenes: [
    {
      id: "s1",
      template: "concept",
      duration_sec: 6,
      narration: "每笔业务都至少影响两个账户。",
      visual_event: "中心概念展开成两个账户。",
      params: {
        heading: "一笔业务，两个账户",
        items: [
          { label: "借方", detail: "记录增加或减少" },
          { label: "贷方", detail: "与借方对应" }
        ]
      }
    },
    {
      id: "s2",
      template: "flow",
      duration_sec: 6,
      narration: "先判断账户性质，再判断增减方向，最后写成借贷分录。",
      visual_event: "三个步骤由箭头依次推进。",
      params: {
        heading: "判断三步",
        items: [{ label: "性质" }, { label: "增减" }, { label: "分录" }]
      }
    },
    {
      id: "s3",
      template: "formula",
      duration_sec: 6,
      narration: "全部账户的借方发生额合计等于贷方发生额合计。",
      visual_event: "公式出现，两侧合计对齐。",
      params: {
        heading: "借贷平衡",
        formula: "\\sum D=\\sum C",
        steps: [{ label: "\\sum D", formula: "借方合计" }, { label: "贷方合计", formula: "\\sum C" }]
      }
    },
    {
      id: "s4",
      template: "graph",
      duration_sec: 6,
      narration: "两条线相交处满足 Y=PE。",
      visual_event: "坐标图上画出两条线，并在交点处标出均衡点。",
      params: {
        heading: "坐标图",
        xLabel: "收入 Y",
        yLabel: "支出 E",
        lines: [
          { label: "E=Y", points: [[0, 0], [100, 100]], style: "dashed", color: "muted" },
          { label: "PE", points: [[0, 20], [100, 80]], style: "solid", color: "accent" }
        ],
        points: [{ x: 50, y: 50, label: "均衡点", highlight: true }],
        projections: [{ x: 50, y: 50, axis: "x", label: "Y*" }]
      }
    }
  ]
};

test("animation uses the text model for narration when TTS is disabled", async (t) => {
  const fixture = await mkdtemp(path.join(os.tmpdir(), "xu-animation-text-speech-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const dataDir = path.join(fixture, "data");
  const mockText = await startMockOpenAI(({ request, response }) => {
    if (request.method === "POST" && request.url.endsWith("/audio/speech")) {
      response.writeHead(200, { "Content-Type": "audio/wav" });
      response.end(WAV_BYTES);
      return;
    }
    sendJson(response, 200, {
      model: "mock-model",
      choices: [{
        message: { role: "assistant", content: JSON.stringify(STORYBOARD) },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 200, completion_tokens: 200, total_tokens: 400 }
    });
  });
  t.after(() => mockText.close());
  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    logger: { error() {} }
  });
  t.after(() => local.close());
  await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({ baseUrl: `${mockText.url}/v1`, model: "mock-model", apiKey: "speech-test-key" })
  });
  await jsonFetch(`${local.url}/api/providers/tts-local`, {
    method: "PATCH",
    body: JSON.stringify({ enabled: false })
  });
  const created = await jsonFetch(`${local.url}/api/animation`, {
    method: "POST",
    body: JSON.stringify({
      question: "为什么每笔业务都必须是有借必有贷？",
      answer: "每笔业务必须至少影响两个账户，借贷金额相等。",
      noteId: "课程：会计学原理/笔记.md",
      noteTitle: "会计学原理",
      sectionTitle: "借贷记账法"
    })
  });
  let job = created.payload.job;
  for (let index = 0; index < 120; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    job = (await jsonFetch(`${local.url}/api/animation/${job.id}`)).payload.job;
    if (job.status === "done" || job.status === "error") break;
  }
  assert.equal(job.status, "done");
  assert.equal(job.audioAvailable, true);
  assert.equal(job.timeline.scenes.every((scene) => Boolean(scene.audioUrl)), true);
  assert.match(job.warnings.join(" "), /文本模型 mock-model 合成旁白/);
  const speechRequests = mockText.requests.filter((request) => request.url.endsWith("/audio/speech"));
  assert.equal(speechRequests.length, 4);
  assert.ok(speechRequests.every((request) => request.body.voice === "alloy"));
  assert.ok(speechRequests.some((request) => /歪.*批/.test(request.body.input)));
});

test("math narration keeps variables and operators speakable", () => {
  assert.equal(buildSpeechText("也就是Y等于PE。"), "也就是歪等于批 伊。");
  assert.match(buildSpeechText("E=Y"), /伊\s+等于\s+歪/);
  assert.match(buildSpeechText("45°线"), /45度线/);
  assert.match(buildSpeechText("r1与Y1"), /阿尔\s+1/);
  assert.match(buildSpeechText("Y=PE"), /歪\s+等于\s+批\s+伊/);
});

test("animation job generates a constrained storyboard, local narration files and reusable caches", async (t) => {
  const fixture = await mkdtemp(path.join(os.tmpdir(), "xu-animation-"));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const dataDir = path.join(fixture, "data");

  const mockText = await startMockOpenAI(({ request, response }) => {
    if (request.method === "GET" && request.url.endsWith("/models")) {
      sendJson(response, 200, { object: "list", data: [{ id: "mock-model" }] });
      return;
    }
    sendJson(response, 200, {
      model: "mock-model",
      choices: [{
        message: { role: "assistant", content: JSON.stringify(STORYBOARD) },
        finish_reason: "stop"
      }],
      usage: { prompt_tokens: 200, completion_tokens: 200, total_tokens: 400 }
    });
  });
  t.after(() => mockText.close());
  const mockTts = await startMockLocalTts();
  t.after(() => mockTts.close());

  const local = await createLocalServer({
    port: 0,
    dataDir,
    env: {},
    logger: { error() {} }
  });
  t.after(() => local.close());

  await jsonFetch(`${local.url}/api/providers/xmu-text`, {
    method: "PATCH",
    body: JSON.stringify({
      baseUrl: `${mockText.url}/v1`,
      model: "mock-model",
      apiKey: "animation-text-secret"
    })
  });
  await jsonFetch(`${local.url}/api/providers/tts-local`, {
    method: "PATCH",
    body: JSON.stringify({ baseUrl: mockTts.url })
  });

  const requestBody = {
    question: "为什么每笔业务都必须是有借必有贷？",
    answer: "每笔业务必须至少影响两个账户，借贷金额相等，全部账户借方发生额合计等于贷方发生额合计。[1]",
    noteId: "课程：会计学原理/笔记.md",
    noteTitle: "会计学原理",
    sectionTitle: "借贷记账法"
  };
  const created = await jsonFetch(`${local.url}/api/animation`, {
    method: "POST",
    body: JSON.stringify(requestBody)
  });
  assert.equal(created.response.status, 202);
  assert.equal(created.payload.ok, true);
  assert.match(created.payload.job.id, /^job-/);

  let job = created.payload.job;
  const jobId = job.id;
  for (let index = 0; index < 120; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const polled = await jsonFetch(`${local.url}/api/animation/${jobId}`);
    job = polled.payload.job;
    if (job.status === "done" || job.status === "error") break;
  }
  assert.equal(job.status, "done");
  assert.equal(job.storyboard.scenes[2].params.steps[0].label, "借方合计");
  assert.equal(job.storyboard.scenes[2].params.steps[0].latex, "\\sum D");
  assert.equal(job.storyboard.scenes.length, 4);
  assert.equal(job.timeline.scenes.length, 4);
  assert.equal(job.storyboard.scenes[3].template, "graph");
  assert.equal(job.storyboard.scenes[3].params.lines.length, 2);
  assert.equal(job.storyboard.scenes[3].params.lines[0].style, "dashed");
  assert.equal(job.storyboard.scenes[3].params.points[0].label, "均衡点");
  assert.equal(job.storyboard.scenes[3].params.projections[0].label, "Y*");
  assert.match(job.storyboard.scenes[3].speechText, /歪.*批/);
  assert.equal(job.audioAvailable, true);
  assert.equal(job.storyboardCacheHit, false);
  assert.equal(job.audioCacheHits.every((hit) => hit === false), true);
  assert.match(job.timeline.scenes[0].audioUrl, /^\/api\/animation\/.+\/audio\/s1\.wav$/);
  assert.ok(job.files.includes("storyboard.json"));
  assert.ok(job.files.includes("timeline.json"));
  assert.ok(job.files.includes("subtitles.srt"));
  assert.ok(job.files.includes("audio/s1.wav"));
  assert.equal(job.dir, path.join(dataDir, "workspace", "jobs", jobId));
  for (const file of ["request.json", "storyboard.json", "timeline.json", "subtitles.srt", "narration.md", "audio/s1.wav", "audio/s2.wav", "audio/s3.wav", "audio/s4.wav"]) {
    await access(path.join(job.dir, file));
  }
  const audio = await fetch(`${local.url}${job.timeline.scenes[0].audioUrl}`);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get("content-type"), "audio/wav");
  assert.ok((await audio.arrayBuffer()).byteLength > 0);
  assert.equal(mockText.requests.length, 1);
  assert.equal(mockTts.requests.filter((request) => request.url === "/v1/audio/speech").length, 4);
  const graphSpeech = mockTts.requests.find((request) => request.url === "/v1/audio/speech" && request.body?.input?.includes("歪"));
  assert.ok(graphSpeech);
  assert.match(graphSpeech.body.input, /批/);

  const second = await jsonFetch(`${local.url}/api/animation`, {
    method: "POST",
    body: JSON.stringify(requestBody)
  });
  const secondJobId = second.payload.job.id;
  let secondJob = second.payload.job;
  for (let index = 0; index < 120; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const polled = await jsonFetch(`${local.url}/api/animation/${secondJobId}`);
    secondJob = polled.payload.job;
    if (secondJob.status === "done" || secondJob.status === "error") break;
  }
  assert.equal(secondJob.status, "done");
  assert.equal(secondJob.storyboardCacheHit, true);
  assert.equal(secondJob.audioCacheHits.every((hit) => hit === true), true);
  assert.equal(mockText.requests.length, 1);
  assert.equal(mockTts.requests.filter((request) => request.url === "/v1/audio/speech").length, 4);
  const secondAudio = await readFile(path.join(secondJob.dir, "audio", "s1.wav"));
  assert.ok(secondAudio.length > 0);

  const workspace = new Workspace({ dataDir });
  const historyQuestion = "为什么借贷记账法需要保持借贷平衡？";
  const session = await workspace.createSession({
    request: { question: historyQuestion, noteTitle: requestBody.noteTitle },
    question: historyQuestion,
    noteId: requestBody.noteId
  });
  await workspace.writeSessionFile(session, "answer.md", `${requestBody.answer}\n`);
  await workspace.writeSessionJson(session, "answer.meta.json", {
    citations: [],
    providerId: "xmu-text",
    model: "mock-model",
    usage: null,
    finishReason: "stop",
    timing: { retrievalMs: 1, modelMs: 2, totalMs: 3 },
    cache: { hit: false }
  });
  await workspace.finishSession(session, {
    status: "done",
    courseId: null,
    noteId: requestBody.noteId,
    cacheHit: false,
    answerPreview: requestBody.answer.slice(0, 400),
    timing: { retrievalMs: 1, modelMs: 2, totalMs: 3 }
  });

  const linked = await jsonFetch(`${local.url}/api/animation`, {
    method: "POST",
    body: JSON.stringify({ ...requestBody, question: historyQuestion, sessionId: session.id })
  });
  let linkedJob = linked.payload.job;
  for (let index = 0; index < 120; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    linkedJob = (await jsonFetch(`${local.url}/api/animation/${linkedJob.id}`)).payload.job;
    if (linkedJob.status === "done" || linkedJob.status === "error") break;
  }
  assert.equal(linkedJob.status, "done");
  assert.equal(linkedJob.sessionId, session.id);

  const listed = await jsonFetch(`${local.url}/api/sessions?limit=10`);
  const listedSession = listed.payload.sessions.find((item) => item.id === session.id);
  assert.equal(listedSession.animationCount, 1);
  const detail = await jsonFetch(`${local.url}/api/sessions/${session.id}`);
  assert.equal(detail.payload.answer, requestBody.answer);
  assert.equal(detail.payload.animations.length, 1);
  assert.equal(detail.payload.animations[0].sessionId, session.id);

  const removed = await jsonFetch(`${local.url}/api/sessions/${session.id}`, { method: "DELETE" });
  assert.equal(removed.response.status, 200);
  assert.equal(removed.payload.deletedJobs, 1);
  await assert.rejects(access(path.join(dataDir, "workspace", "sessions", session.id)));
  await assert.rejects(access(path.join(dataDir, "workspace", "jobs", linkedJob.id)));
  const after = await jsonFetch(`${local.url}/api/sessions?limit=10`);
  assert.equal(after.payload.sessions.some((item) => item.id === session.id), false);
});
