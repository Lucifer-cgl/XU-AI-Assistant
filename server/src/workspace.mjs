import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { AppError } from "./errors.mjs";

const WORKSPACE_README = `# XU 精读助手工作区

这个目录保存本机产生的问答记录、缓存和日志，默认位于：

\`%LOCALAPPDATA%\\XU-AI-Assistant\\workspace\`

## 目录

- \`sessions/<时间>-<短id>/\`：每次提问的完整记录
  - \`request.json\`：问题、当前笔记、小节和检索范围
  - \`retrieval.json\`：使用的检索片段和检索元数据
  - \`prompt.json\`：实际发送给文本模型的 system / user 消息（不含 API Key）
  - \`answer.md\`：最终回答的 Markdown 原文
  - \`answer.meta.json\`：引用、模型、用量、耗时和缓存信息
  - \`events.ndjson\`：阶段事件；流式请求时也记录增量事件
  - \`session.json\`：本次会话的摘要和文件清单
- \`cache/answers/<sha256>.json\`：相同问题、模型、提示词和课程版本的缓存回答
- \`logs/requests.ndjson\`：每次请求的摘要日志
- \`jobs/<jobId>/\`：微动画任务目录，包含分镜、旁白、时间线、字幕和逐字稿
- \`cache/storyboards/\` 和 \`cache/tts/\`：分镜与逐镜头旁白缓存

文件里的内容是普通本地文本，不要把它和 \`providers.local.json\` 一起发给别人。
`;

function pad2(value) {
  return String(value).padStart(2, "0");
}

function localStamp(date = new Date()) {
  return [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate())
  ].join("") + "-" + [
    pad2(date.getHours()),
    pad2(date.getMinutes()),
    pad2(date.getSeconds())
  ].join("");
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

const SESSION_ID_PATTERN = /^[0-9]{8}-[0-9]{6}-[a-f0-9]{8}$/;

export class Workspace {
  constructor({ dataDir, root = null }) {
    this.dataDir = path.resolve(dataDir);
    this.defaultRoot = path.join(this.dataDir, "workspace");
    this.root = root ? path.resolve(root) : this.defaultRoot;
    this.sessionsDir = path.join(this.root, "sessions");
    this.cacheDir = path.join(this.root, "cache");
    this.answerCacheDir = path.join(this.cacheDir, "answers");
    this.logsDir = path.join(this.root, "logs");
    this.jobsDir = path.join(this.root, "jobs");
  }

  async ensure() {
    for (const directory of [this.root, this.sessionsDir, this.answerCacheDir, this.logsDir, this.jobsDir]) {
      await mkdir(directory, { recursive: true });
    }
    const readmePath = path.join(this.root, "README.md");
    if (!(await exists(readmePath))) {
      await writeFile(readmePath, WORKSPACE_README, "utf8");
    }
  }

  info() {
    return {
      root: this.root,
      defaultRoot: this.defaultRoot,
      sessionsDir: this.sessionsDir,
      cacheDir: this.cacheDir,
      answersCacheDir: this.answerCacheDir,
      logsDir: this.logsDir,
      jobsDir: this.jobsDir
    };
  }

  async createSession({ request, question = "", noteId = "" } = {}) {
    await this.ensure();
    const id = `${localStamp()}-${randomBytes(4).toString("hex")}`;
    const dir = path.join(this.sessionsDir, id);
    await mkdir(dir, { recursive: true });
    const session = {
      id,
      dir,
      createdAt: new Date().toISOString(),
      status: "running",
      question,
      noteId,
      files: []
    };
    await this.writeSessionFile(session, "request.json", JSON.stringify(request ?? {}, null, 2) + "\n");
    await this.writeSessionFile(session, "events.ndjson", "");
    await this.writeSessionFile(session, "session.json", JSON.stringify(session, null, 2) + "\n");
    return session;
  }

  async writeSessionFile(session, name, content) {
    const fileName = path.basename(name);
    const filePath = path.join(session.dir, fileName);
    if (!isInside(session.dir, filePath)) {
      throw new AppError(400, "INVALID_SESSION_FILE", "会话文件名无效。");
    }
    await writeFile(filePath, content, "utf8");
    if (!session.files.includes(fileName)) session.files.push(fileName);
    return filePath;
  }

  async writeSessionJson(session, name, value) {
    return this.writeSessionFile(session, name, JSON.stringify(value, null, 2) + "\n");
  }

  async appendEvent(session, event) {
    const record = {
      at: new Date().toISOString(),
      ...event
    };
    const filePath = path.join(session.dir, "events.ndjson");
    await appendFile(filePath, JSON.stringify(record) + "\n", "utf8");
    if (!session.files.includes("events.ndjson")) session.files.push("events.ndjson");
    return record;
  }

  async finishSession(session, summary = {}) {
    const updated = {
      ...session,
      ...summary,
      status: summary.status || session.status || "done",
      completedAt: summary.completedAt || new Date().toISOString()
    };
    if (!updated.files.includes("session.json")) updated.files.push("session.json");
    await this.writeSessionFile(updated, "session.json", JSON.stringify(updated, null, 2) + "\n");
    await this.appendLog({
      at: updated.completedAt,
      sessionId: updated.id,
      courseId: summary.courseId || null,
      noteId: summary.noteId || updated.noteId || null,
      question: updated.question || "",
      status: updated.status,
      cacheHit: Boolean(summary.cacheHit),
      model: summary.model || null,
      totalMs: summary.timing?.totalMs ?? null
    });
    return updated;
  }

  async getCachedAnswer(key) {
    if (!/^[a-f0-9]{64}$/.test(String(key))) return null;
    const filePath = path.join(this.answerCacheDir, `${key}.json`);
    try {
      const source = await readFile(filePath, "utf8");
      const payload = JSON.parse(source);
      if (!payload || typeof payload.answer !== "string") return null;
      return { payload, file: filePath };
    } catch {
      return null;
    }
  }

  async putCachedAnswer(key, payload) {
    if (!/^[a-f0-9]{64}$/.test(String(key))) {
      throw new AppError(400, "INVALID_CACHE_KEY", "缓存键无效。");
    }
    await this.ensure();
    const filePath = path.join(this.answerCacheDir, `${key}.json`);
    await writeFile(filePath, JSON.stringify(payload, null, 2) + "\n", "utf8");
    return filePath;
  }

  async answerCacheKeys() {
    await this.ensure();
    const entries = await readdir(this.sessionsDir, { withFileTypes: true });
    const keys = new Set();
    for (const entry of entries) {
      if (!entry.isDirectory() || !SESSION_ID_PATTERN.test(entry.name)) continue;
      const meta = await readJsonIfExists(path.join(this.sessionsDir, entry.name, "answer.meta.json"));
      const key = meta?.cache?.key;
      if (/^[a-f0-9]{64}$/.test(String(key))) keys.add(key);
    }
    return keys;
  }

  async pruneAnswerCache() {
    await this.ensure();
    const keep = await this.answerCacheKeys();
    const entries = await readdir(this.answerCacheDir, { withFileTypes: true });
    let deleted = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const key = entry.name.slice(0, -5);
      if (keep.has(key)) continue;
      await rm(path.join(this.answerCacheDir, entry.name), { force: true });
      deleted += 1;
    }
    return { deleted };
  }

  async appendLog(entry) {
    await this.ensure();
    await appendFile(path.join(this.logsDir, "requests.ndjson"), JSON.stringify(entry) + "\n", "utf8");
  }

  async listSessionIds() {
    await this.ensure();
    const entries = await readdir(this.sessionsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && SESSION_ID_PATTERN.test(entry.name))
      .map((entry) => entry.name);
  }

  async listSessions({ limit = 30 } = {}) {
    await this.ensure();
    const entries = await readdir(this.sessionsDir, { withFileTypes: true });
    const sessions = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !SESSION_ID_PATTERN.test(entry.name)) continue;
      try {
        const dir = path.join(this.sessionsDir, entry.name);
        const source = await readFile(path.join(dir, "session.json"), "utf8");
        const session = JSON.parse(source);
        const request = await readJsonIfExists(path.join(dir, "request.json"));
        sessions.push({
          id: entry.name,
          dir,
          createdAt: session.createdAt || "",
          completedAt: session.completedAt || "",
          status: session.status || "unknown",
          question: session.question || "",
          noteId: session.noteId || "",
          noteTitle: request?.noteTitle || "",
          courseId: request?.courseId || "",
          cacheHit: Boolean(session.cacheHit),
          files: Array.isArray(session.files) ? session.files : [],
          answerPreview: session.answerPreview || ""
        });
      } catch {
        // 损坏或不完整的会话目录不应阻塞其他记录。
      }
    }
    sessions.sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
    return sessions.slice(0, Math.max(1, Math.min(500, Number(limit) || 30)));
  }

  async getSession(sessionId) {
    if (!SESSION_ID_PATTERN.test(String(sessionId))) {
      throw new AppError(400, "INVALID_SESSION_ID", "会话 id 无效。");
    }
    const dir = path.join(this.sessionsDir, sessionId);
    if (!(await exists(dir))) {
      throw new AppError(404, "SESSION_NOT_FOUND", "找不到这条历史对话。");
    }
    const session = await readJsonIfExists(path.join(dir, "session.json"));
    if (!session) {
      throw new AppError(404, "SESSION_NOT_FOUND", "会话记录不完整。");
    }
    const request = await readJsonIfExists(path.join(dir, "request.json")) || {};
    const answerMeta = await readJsonIfExists(path.join(dir, "answer.meta.json")) || {};
    const retrieval = await readJsonIfExists(path.join(dir, "retrieval.json")) || null;
    let answer = "";
    try {
      answer = await readFile(path.join(dir, "answer.md"), "utf8");
    } catch {
      answer = "";
    }
    return {
      session: {
        ...session,
        id: session.id || sessionId,
        dir,
        files: Array.isArray(session.files) ? session.files : []
      },
      request,
      answer,
      answerMeta,
      retrieval
    };
  }

  async deleteSession(sessionId) {
    if (!SESSION_ID_PATTERN.test(String(sessionId))) {
      throw new AppError(400, "INVALID_SESSION_ID", "会话 id 无效。");
    }
    const dir = path.join(this.sessionsDir, sessionId);
    if (!(await exists(dir))) {
      throw new AppError(404, "SESSION_NOT_FOUND", "找不到这条历史对话。");
    }
    await rm(dir, { recursive: true, force: true });
    return { id: sessionId };
  }

  async clearSessions() {
    await this.ensure();
    const entries = await readdir(this.sessionsDir, { withFileTypes: true });
    let deleted = 0;
    for (const entry of entries) {
      if (!entry.isDirectory() || !SESSION_ID_PATTERN.test(entry.name)) continue;
      await rm(path.join(this.sessionsDir, entry.name), { recursive: true, force: true });
      deleted += 1;
    }
    return { deleted };
  }

  async pruneRequestLog() {
    await this.ensure();
    const logPath = path.join(this.logsDir, "requests.ndjson");
    let source;
    try {
      source = await readFile(logPath, "utf8");
    } catch {
      return { deleted: 0 };
    }
    const sessionIds = await this.listSessionIds();
    const keep = new Set(sessionIds);
    const lines = source.split(/\r?\n/).filter((line) => line.trim());
    const kept = [];
    let deleted = 0;
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (entry?.sessionId && !keep.has(entry.sessionId)) {
          deleted += 1;
          continue;
        }
      } catch {
        // 保留无法解析的行，避免误删日志。
      }
      kept.push(line);
    }
    if (deleted > 0) {
      await writeFile(logPath, kept.length ? `${kept.join("\n")}\n` : "", "utf8");
    }
    return { deleted };
  }

  async clearCaches() {
    await this.ensure();
    let deleted = 0;
    const cacheDirectories = [
      this.answerCacheDir,
      path.join(this.cacheDir, "storyboards"),
      path.join(this.cacheDir, "tts")
    ];
    for (const directory of cacheDirectories) {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        await rm(path.join(directory, entry.name), { recursive: true, force: true });
        deleted += 1;
      }
    }
    return { deleted };
  }

  async clearRequestLog() {
    await this.ensure();
    const logPath = path.join(this.logsDir, "requests.ndjson");
    let deleted = 0;
    try {
      const source = await readFile(logPath, "utf8");
      deleted = source.split(/\r?\n/).filter((line) => line.trim()).length;
    } catch {
      return { deleted: 0 };
    }
    await rm(logPath, { force: true });
    return { deleted };
  }
}
