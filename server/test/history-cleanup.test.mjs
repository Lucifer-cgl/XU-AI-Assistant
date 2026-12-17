import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AnimationService } from "../src/animation.mjs";
import { Workspace } from "../src/workspace.mjs";

async function writeJob(workspace, jobId, job) {
  const dir = path.join(workspace.jobsDir, jobId);
  await mkdir(path.join(dir, "audio"), { recursive: true });
  await writeFile(path.join(dir, "job.json"), `${JSON.stringify(job, null, 2)}\n`, "utf8");
}

test("历史清理会同时删除关联任务、视频语音目录、答案/分镜/配音缓存和请求日志", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "xu-history-cleanup-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  const workspace = new Workspace({ dataDir });
  await workspace.ensure();
  const animation = new AnimationService({
    getWorkspace: () => workspace,
    store: {},
    logger: { warn() {}, error() {}, info() {} }
  });

  const retained = await workspace.createSession({
    request: { question: "保留的问题" },
    question: "保留的问题",
    noteId: "课程/保留.md"
  });
  const removed = await workspace.createSession({
    request: { question: "删除的问题" },
    question: "删除的问题",
    noteId: "课程/删除.md"
  });
  await writeFile(
    path.join(retained.dir, "answer.meta.json"),
    `${JSON.stringify({ cache: { key: "a".repeat(64) } })}\n`,
    "utf8"
  );
  await writeFile(
    path.join(removed.dir, "answer.meta.json"),
    `${JSON.stringify({ cache: { key: "b".repeat(64) } })}\n`,
    "utf8"
  );
  await writeFile(path.join(workspace.answerCacheDir, `${"a".repeat(64)}.json`), "{}\n", "utf8");
  await writeFile(path.join(workspace.answerCacheDir, `${"b".repeat(64)}.json`), "{}\n", "utf8");
  await workspace.deleteSession(removed.id);

  const retainedStoryboard = {
    meta: { title: "保留的分镜" },
    scenes: [{ id: "s1", template: "concept", narration: "保留", speechText: "保留", visual_event: "", params: {} }]
  };
  const removedStoryboard = {
    meta: { title: "删除的分镜" },
    scenes: [{ id: "s1", template: "concept", narration: "删除", speechText: "删除", visual_event: "", params: {} }]
  };
  await writeJob(workspace, "job-20260101-000001-aaaaaa", {
    id: "job-20260101-000001-aaaaaa",
    sessionId: retained.id,
    question: "保留的问题",
    storyboard: retainedStoryboard,
    timeline: { scenes: [{ id: "s1" }] }
  });
  await writeJob(workspace, "job-20260101-000002-bbbbbb", {
    id: "job-20260101-000002-bbbbbb",
    sessionId: removed.id,
    question: "删除的问题",
    storyboard: removedStoryboard,
    timeline: { scenes: [{ id: "s1" }] }
  });
  await writeFile(path.join(workspace.jobsDir, "job-20260101-000001-aaaaaa", "audio", "s1.wav"), "retained-audio");
  await writeFile(path.join(workspace.jobsDir, "job-20260101-000002-bbbbbb", "audio", "s1.wav"), "removed-audio");

  const storyboardCacheDir = path.join(workspace.cacheDir, "storyboards");
  const ttsCacheDir = path.join(workspace.cacheDir, "tts");
  await mkdir(storyboardCacheDir, { recursive: true });
  await mkdir(ttsCacheDir, { recursive: true });
  await writeFile(path.join(storyboardCacheDir, "keep.json"), JSON.stringify({ storyboard: retainedStoryboard }));
  await writeFile(path.join(storyboardCacheDir, "removed.json"), JSON.stringify({ storyboard: removedStoryboard }));
  await writeFile(path.join(storyboardCacheDir, "orphan.json"), JSON.stringify({ storyboard: removedStoryboard }));
  await writeFile(path.join(ttsCacheDir, "keep.wav"), "retained-audio");
  await writeFile(path.join(ttsCacheDir, "removed.wav"), "removed-audio");
  await writeFile(path.join(ttsCacheDir, "orphan.wav"), "orphan-audio");
  await writeFile(
    path.join(workspace.logsDir, "requests.ndjson"),
    [
      JSON.stringify({ sessionId: retained.id, question: "保留的问题" }),
      JSON.stringify({ sessionId: removed.id, question: "删除的问题" }),
      JSON.stringify({ sessionId: "20260101-000000-deadbeef", question: "更早删除的问题" }),
      JSON.stringify({ question: "没有 session 的日志" })
    ].join("\n") + "\n",
    "utf8"
  );

  assert.deepEqual(await animation.cleanupOrphanedJobs(), {
    deleted: 1,
    ids: ["job-20260101-000002-bbbbbb"]
  });
  assert.deepEqual(await workspace.pruneAnswerCache(), { deleted: 1 });

  const remainingJobs = await animation.listJobs({ limit: 1000 });
  assert.equal(remainingJobs.length, 1);
  assert.equal(remainingJobs[0].id, "job-20260101-000001-aaaaaa");
  assert.deepEqual(await animation.pruneStoryboardCache(remainingJobs), { deleted: 2 });
  assert.deepEqual(await animation.pruneTtsCache(remainingJobs), { deleted: 2 });
  assert.deepEqual(await workspace.pruneRequestLog(), { deleted: 2 });

  const keptLog = await import("node:fs/promises").then(({ readFile }) =>
    readFile(path.join(workspace.logsDir, "requests.ndjson"), "utf8")
  );
  assert.match(keptLog, new RegExp(retained.id));
  assert.doesNotMatch(keptLog, new RegExp(removed.id));
  assert.match(keptLog, /没有 session 的日志/);
});
