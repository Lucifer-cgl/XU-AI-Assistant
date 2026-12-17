import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function createCourseFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "xu-course-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const testCourseRelative = "xmu/课程：测试课程";
  const testCourseAbsolute = path.join(root, "xmu", "课程：测试课程");
  await mkdir(path.join(testCourseAbsolute, "作业"), { recursive: true });
  await mkdir(path.join(root, "xmu", "课程：其他课程"), { recursive: true });

  const longParagraphs = Array.from({ length: 28 }, (_value, index) =>
    `第 ${String(index + 1).padStart(2, "0")} 段：长期股权投资的后续计量需要结合控制关系、持股比例和交易实质判断，这一段用于验证长小节会被切成多个检索块。`
  ).join("\n\n");

  await writeFile(path.join(testCourseAbsolute, "第1章.md"), `---
title: 测试会计笔记
description: 测试课程级检索
order: 10
---

# 测试会计笔记

> [!summary] 来源
> 来源：测试课件第 12—14 张。

## 一、借贷规则

有借必有贷，借贷必相等。这是复式记账的基本规则。

### 1. 借方与贷方

借方在左，贷方在右。借方登记资产增加，贷方登记资产减少。

### 2. 试算平衡

全部账户借方余额合计等于贷方余额合计。

## 二、例题

例：向银行借入款项并存入银行，资产和负债同时增加。

## 三、长节

${longParagraphs}
`, "utf8");

  await writeFile(path.join(testCourseAbsolute, "第2章.md"), `---
title: 第二章 权益
order: 20
---

# 第二章 权益

## 一、权益结合法

权益结合法用于说明企业合并中的权益处理，权益结合法不确认新的商誉。
`, "utf8");

  await writeFile(path.join(testCourseAbsolute, "作业", "第一次作业.md"), `---
title: 第一次作业
order: 30
---

# 第一次作业

## 一、作业题

题目：请说明复式记账与试算平衡的关系。作业专属概念：长期股权投资。
`, "utf8");

  await writeFile(path.join(testCourseAbsolute, "AGENTS.md"), "# AGENTS\n\nAGENTS_EXCLUSIVE_TOKEN\n", "utf8");
  await writeFile(path.join(testCourseAbsolute, "测试课程 课程说明.md"), "# 课程说明\n\nCOURSE_INTRO_EXCLUSIVE_TOKEN\n", "utf8");
  await writeFile(path.join(root, "xmu", "课程：其他课程", "其他.md"), "# 其他课程\n\nOTHER_COURSE_EXCLUSIVE_TOKEN\n", "utf8");

  return {
    root,
    courseId: testCourseRelative,
    noteId: `${testCourseRelative}/第1章.md`,
    otherCourseId: "xmu/课程：其他课程"
  };
}
