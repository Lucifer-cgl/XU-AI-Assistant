import { test } from "node:test";
import assert from "node:assert/strict";
import { RagService } from "../src/rag/service.mjs";
import { createCourseFixture } from "../test-support/course-fixture.mjs";

test("course discovery groups nested homework and excludes management documents", async (t) => {
  const fixture = await createCourseFixture(t);
  const rag = new RagService({ contentRoot: fixture.root, logger: { error() {} } });

  const courses = await rag.listCourses();
  const testCourse = courses.find((course) => course.id === fixture.courseId);
  assert.ok(testCourse);
  assert.equal(testCourse.name, "测试课程");
  assert.equal(testCourse.documentCount, 3);

  const index = await rag.getCourseIndex(fixture.courseId);
  assert.equal(index.docs.length, 3);
  assert.ok(index.docs.some((document) => document.id.endsWith("/作业/第一次作业.md")));
  const serialized = JSON.stringify(index.chunks);
  assert.equal(serialized.includes("AGENTS_EXCLUSIVE_TOKEN"), false);
  assert.equal(serialized.includes("COURSE_INTRO_EXCLUSIVE_TOKEN"), false);
  assert.equal(serialized.includes("OTHER_COURSE_EXCLUSIVE_TOKEN"), false);
  assert.equal(index.docs.find((document) => document.id === fixture.noteId).sourceRef.includes("测试课件第 12—14 张"), true);
});

test("retrieval anchors the current section and searches the whole course", async (t) => {
  const fixture = await createCourseFixture(t);
  const rag = new RagService({ contentRoot: fixture.root, logger: { error() {} } });

  const result = await rag.retrieve({
    question: "为什么每笔业务都必须是有借必有贷？",
    noteId: fixture.noteId,
    sectionTitles: ["一、借贷规则", "1. 借方与贷方"],
    scope: "course"
  });

  assert.equal(result.courseId, fixture.courseId);
  assert.equal(result.currentSection.matched, true);
  assert.equal(result.chunks[0].isCurrentSection, true);
  assert.match(result.chunks[0].section, /借方与贷方/);
  assert.ok(result.chunks.some((chunk) => chunk.text.includes("有借必有贷")));
  assert.ok(result.chunks.every((chunk) => chunk.noteId.startsWith(`${fixture.courseId}/`)));

  const crossNote = await rag.retrieve({
    question: "权益结合法在企业合并中如何处理？",
    noteId: fixture.noteId,
    scope: "course"
  });
  assert.ok(crossNote.chunks.some((chunk) => chunk.noteId.endsWith("/第2章.md")));

  const noteOnly = await rag.retrieve({
    question: "为什么每笔业务都必须是有借必有贷？",
    noteId: fixture.noteId,
    sectionTitles: ["一、借贷规则", "1. 借方与贷方"],
    scope: "note"
  });
  assert.ok(noteOnly.chunks.length > 0);
  assert.ok(noteOnly.chunks.every((chunk) => chunk.noteId === fixture.noteId));

  const longSectionChunks = (await rag.getCourseIndex(fixture.courseId)).chunks.filter(
    (chunk) => chunk.sectionTitles.at(-1) === "三、长节"
  );
  assert.ok(longSectionChunks.length > 1);
  assert.ok(longSectionChunks.every((chunk) => chunk.text.length <= 950));
});

test("retrieval validates paths, course boundaries, and topK", async (t) => {
  const fixture = await createCourseFixture(t);
  const rag = new RagService({ contentRoot: fixture.root, logger: { error() {} } });

  await assert.rejects(
    () => rag.retrieve({ question: "测试", noteId: "../outside.md" }),
    (error) => error.code === "INVALID_PATH"
  );
  await assert.rejects(
    () => rag.retrieve({ question: "测试", noteId: fixture.noteId, courseId: fixture.otherCourseId }),
    (error) => error.code === "COURSE_MISMATCH"
  );
  await assert.rejects(
    () => rag.retrieve({ question: "测试", noteId: fixture.noteId, topK: 99 }),
    (error) => error.code === "INVALID_TOP_K"
  );

  const limited = await rag.retrieve({
    question: "复式记账与试算平衡",
    noteId: fixture.noteId,
    topK: 2
  });
  assert.ok(limited.chunks.length > 0);
  assert.ok(limited.chunks.length <= 2);
});
