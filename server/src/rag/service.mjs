import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../errors.mjs";
import { Bm25Index, tokenize } from "./bm25.mjs";
import { chunkMarkdown, normalizeHeading, plainInline } from "./markdown.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CONTENT_ROOT = path.resolve(MODULE_DIR, "../../../../XU/content");
export const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 8;
const MAX_QUESTION_LENGTH = 4000;
const MAX_CURRENT_SECTION_CHUNKS = 2;
const CURRENT_NOTE_BOOST = 1.15;

export function resolveContentRoot({ env = process.env } = {}) {
  return env.XU_CONTENT_ROOT ? path.resolve(env.XU_CONTENT_ROOT) : DEFAULT_CONTENT_ROOT;
}

export function normalizeRelativePath(value, field = "路径") {
  if (typeof value !== "string") {
    throw new AppError(400, "INVALID_PATH", `${field} 必须是字符串。`);
  }
  const raw = value.trim().replace(/\\/g, "/");
  if (!raw || raw.includes("\0") || raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) {
    throw new AppError(400, "INVALID_PATH", `${field} 不是有效的内容相对路径。`);
  }
  const normalized = path.posix.normalize(raw);
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    throw new AppError(400, "INVALID_PATH", `${field} 不是有效的内容相对路径。`);
  }
  return normalized;
}

export function isRetrievalDocument(relativePath) {
  const fileName = path.posix.basename(relativePath).toLowerCase();
  if (!fileName.endsWith(".md")) return false;
  if (fileName === "agents.md" || fileName === "readme.md") return false;
  if (fileName.includes("课程说明")) return false;
  return true;
}

export function courseRootForRelative(relativePath) {
  const segments = relativePath.split("/");
  const courseIndex = segments.findIndex((segment) => /^课程[:：]/.test(segment));
  if (courseIndex >= 0) return segments.slice(0, courseIndex + 1).join("/");
  return segments.length > 1 ? segments[0] : null;
}

export function courseNameForRoot(courseRoot) {
  return courseRoot.split("/").at(-1).replace(/^课程[:：]\s*/, "");
}

function resolveInsideContentRoot(contentRoot, relativePath) {
  const root = path.resolve(contentRoot);
  const normalized = normalizeRelativePath(relativePath);
  const absolute = path.resolve(root, ...normalized.split("/"));
  const relativeToRoot = path.relative(root, absolute);
  if (!relativeToRoot || relativeToRoot === ".." || relativeToRoot.startsWith(`..${path.sep}`) || path.isAbsolute(relativeToRoot)) {
    throw new AppError(400, "INVALID_PATH", "内容路径超出了 XU 内容目录。");
  }
  return absolute;
}

async function ensureContentRoot(contentRoot) {
  try {
    const info = await stat(contentRoot);
    if (!info.isDirectory()) throw new Error("not a directory");
  } catch {
    throw new AppError(503, "CONTENT_UNAVAILABLE", `无法读取 XU 内容目录：${contentRoot}。请设置 XU_CONTENT_ROOT 或在同级的 XU/content 中准备课程笔记。`);
  }
}

async function walkMarkdownFiles(contentRoot, relativeStart = "") {
  await ensureContentRoot(contentRoot);
  const root = path.resolve(contentRoot);
  const absoluteStart = relativeStart ? path.resolve(root, ...normalizeRelativePath(relativeStart).split("/")) : root;
  const files = [];

  async function walk(absoluteDirectory, relativeDirectory) {
    let entries;
    try {
      entries = await readdir(absoluteDirectory, { withFileTypes: true });
    } catch {
      throw new AppError(404, "CONTENT_DIRECTORY_NOT_FOUND", `无法读取内容目录：${relativeDirectory || "内容根目录"}`);
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".")) continue;
        await walk(path.join(absoluteDirectory, entry.name), relativePath);
      } else if (entry.isFile() && isRetrievalDocument(relativePath)) {
        files.push(relativePath);
      }
    }
  }

  await walk(absoluteStart, relativeStart);
  files.sort();
  return files;
}

function validateTopK(value) {
  if (value === undefined || value === null) return DEFAULT_TOP_K;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > MAX_TOP_K) {
    throw new AppError(400, "INVALID_TOP_K", `topK 必须是 1 到 ${MAX_TOP_K} 之间的整数。`);
  }
  return number;
}

function validateRetrievalInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new AppError(400, "INVALID_REQUEST", "检索请求必须是 JSON 对象。");
  }

  const question = typeof input.question === "string" ? input.question.trim() : "";
  if (!question) throw new AppError(400, "QUESTION_REQUIRED", "请先输入问题。");
  if (question.length > MAX_QUESTION_LENGTH) {
    throw new AppError(400, "QUESTION_TOO_LONG", `问题不能超过 ${MAX_QUESTION_LENGTH} 个字符。`);
  }

  const noteId = input.noteId ? normalizeRelativePath(input.noteId, "noteId") : null;
  const explicitCourseId = input.courseId ? normalizeRelativePath(input.courseId, "courseId") : null;
  const derivedCourseId = noteId ? courseRootForRelative(noteId) : null;
  if (noteId && !derivedCourseId) {
    throw new AppError(400, "COURSE_REQUIRED", "当前笔记不在课程目录中，请提供 courseId。");
  }
  if (explicitCourseId && derivedCourseId && explicitCourseId !== derivedCourseId) {
    throw new AppError(400, "COURSE_MISMATCH", "当前笔记不属于指定的 courseId。");
  }
  const courseId = explicitCourseId || derivedCourseId;
  if (!courseId) throw new AppError(400, "COURSE_REQUIRED", "请提供 noteId 或 courseId。");

  const scope = input.scope === undefined ? "course" : input.scope;
  if (scope !== "course" && scope !== "note") {
    throw new AppError(400, "INVALID_SCOPE", "scope 只能是 course 或 note。");
  }
  if (scope === "note" && !noteId) {
    throw new AppError(400, "NOTE_REQUIRED", "scope=note 时必须提供 noteId。");
  }

  const sectionTitles = Array.isArray(input.sectionTitles)
    ? input.sectionTitles.map((value) => plainInline(value)).filter(Boolean).slice(0, 8)
    : null;
  const sectionTitle = input.sectionTitle ? plainInline(input.sectionTitle) : sectionTitles?.at(-1) || "";
  const noteTitle = input.noteTitle ? plainInline(input.noteTitle) : "";

  return {
    question,
    noteId,
    courseId,
    scope,
    topK: validateTopK(input.topK),
    sectionTitle,
    sectionTitles: sectionTitles?.length ? sectionTitles : null,
    noteTitle
  };
}

function findCurrentSectionChunks(chunks, noteId, { sectionTitles, sectionTitle }) {
  if (!noteId) return [];
  const noteChunks = chunks.filter((chunk) => chunk.noteId === noteId);
  if (!noteChunks.length) return [];

  if (sectionTitles?.length) {
    const wanted = sectionTitles.map(normalizeHeading);
    const exact = noteChunks.filter((chunk) => {
      if (chunk.sectionTitles.length !== wanted.length) return false;
      return chunk.sectionTitles.every((title, index) => normalizeHeading(title) === wanted[index]);
    });
    if (exact.length) return exact;
  }

  if (sectionTitle) {
    const wanted = normalizeHeading(sectionTitle);
    const exact = noteChunks.filter((chunk) => normalizeHeading(chunk.sectionTitles.at(-1)) === wanted);
    if (exact.length) return exact;
    const partial = noteChunks.filter((chunk) => normalizeHeading(chunk.section).includes(wanted));
    if (partial.length) return partial;
  }

  return [];
}

function createChunkSignature(files, statsByFile) {
  const parts = files.map((file) => {
    const stats = statsByFile.get(file);
    return `${file}:${stats.size}:${Math.round(stats.mtimeMs)}`;
  });
  return createHash("sha1").update(parts.join("\n")).digest("hex");
}

export class RagService {
  constructor({ contentRoot = resolveContentRoot(), logger = console } = {}) {
    this.contentRoot = path.resolve(contentRoot);
    this.logger = logger;
    this.cache = new Map();
  }

  async listCourses() {
    const files = await walkMarkdownFiles(this.contentRoot);
    const groups = new Map();
    for (const file of files) {
      const root = courseRootForRelative(file);
      if (!root) continue;
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(file);
    }
    return [...groups.entries()]
      .map(([id, courseFiles]) => ({
        id,
        name: courseNameForRoot(id),
        documentCount: courseFiles.length
      }))
      .sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
  }

  async getCourseIndex(courseRoot, { force = false } = {}) {
    const normalizedRoot = normalizeRelativePath(courseRoot, "courseId");
    const absoluteRoot = resolveInsideContentRoot(this.contentRoot, normalizedRoot);
    let rootStats;
    try {
      rootStats = await stat(absoluteRoot);
    } catch {
      throw new AppError(404, "COURSE_NOT_FOUND", `找不到课程目录：${normalizedRoot}`);
    }
    if (!rootStats.isDirectory()) {
      throw new AppError(404, "COURSE_NOT_FOUND", `找不到课程目录：${normalizedRoot}`);
    }

    const files = await walkMarkdownFiles(this.contentRoot, normalizedRoot);
    if (!files.length) {
      throw new AppError(404, "COURSE_EMPTY", "该课程目录下没有可检索的 Markdown 笔记。");
    }

    const statsByFile = new Map();
    await Promise.all(files.map(async (file) => {
      statsByFile.set(file, await stat(path.join(this.contentRoot, ...file.split("/"))));
    }));
    const signature = createChunkSignature(files, statsByFile);
    const cached = this.cache.get(normalizedRoot);
    if (!force && cached?.signature === signature) return cached.index;

    const parsedDocuments = await Promise.all(files.map(async (file) => {
      const source = await readFile(path.join(this.contentRoot, ...file.split("/")), "utf8");
      return { file, parsed: chunkMarkdown(source, { fileName: file }) };
    }));

    const documents = [];
    const chunks = [];
    for (const { file, parsed } of parsedDocuments) {
      documents.push({
        id: file,
        title: parsed.title,
        description: parsed.description,
        order: parsed.order,
        sourceRef: parsed.sourceRef,
        chunkCount: parsed.chunks.length
      });
      parsed.chunks.forEach((chunk, chunkIndex) => {
        chunks.push({
          id: `${file}#${chunkIndex + 1}`,
          noteId: file,
          noteTitle: parsed.title,
          sectionTitles: chunk.sectionTitles,
          section: chunk.section,
          text: chunk.text,
          sourceRef: chunk.sourceRef,
          order: chunks.length
        });
      });
    }

    const index = {
      courseRoot: normalizedRoot,
      courseName: courseNameForRoot(normalizedRoot),
      signature,
      docs: documents,
      chunks,
      bm25: new Bm25Index(chunks),
      builtAt: new Date().toISOString()
    };
    this.cache.set(normalizedRoot, { signature, index });
    return index;
  }

  async retrieve(input) {
    const request = validateRetrievalInput(input);
    if (request.noteId) {
      const noteAbsolute = resolveInsideContentRoot(this.contentRoot, request.noteId);
      try {
        const noteStats = await stat(noteAbsolute);
        if (!noteStats.isFile()) throw new Error("not a file");
      } catch {
        throw new AppError(404, "NOTE_NOT_FOUND", `找不到当前笔记：${request.noteId}`);
      }
    }

    const index = await this.getCourseIndex(request.courseId);
    const noteDocument = request.noteId ? index.docs.find((document) => document.id === request.noteId) : null;
    const noteTitle = noteDocument?.title || request.noteTitle || (request.noteId ? path.posix.basename(request.noteId, path.posix.extname(request.noteId)) : "");

    const currentSectionChunks = findCurrentSectionChunks(index.chunks, request.noteId, {
      sectionTitles: request.sectionTitles,
      sectionTitle: request.sectionTitle
    });
    const currentSectionIds = new Set(currentSectionChunks.map((chunk) => chunk.id));

    const queryText = [
      request.question,
      request.sectionTitles?.at(-1) || request.sectionTitle,
      noteTitle,
      index.courseName
    ].filter(Boolean).join("\n");
    const queryTokens = tokenize(queryText);
    const scopeFilter = request.scope === "note"
      ? (chunk) => chunk.noteId === request.noteId
      : null;
    const ranked = index.bm25.search(queryTokens, {
      limit: index.chunks.length,
      filter: scopeFilter
    }).map((item) => {
      let score = item.score;
      if (request.noteId && item.chunk.noteId === request.noteId) score *= CURRENT_NOTE_BOOST;
      return { chunk: item.chunk, score };
    });
    ranked.sort((left, right) => right.score - left.score);

    const selected = [];
    const seen = new Set();
    for (const chunk of currentSectionChunks.slice(0, Math.min(MAX_CURRENT_SECTION_CHUNKS, request.topK))) {
      selected.push({ ...chunk, score: null, isCurrentSection: true });
      seen.add(chunk.id);
    }
    for (const item of ranked) {
      if (selected.length >= request.topK) break;
      if (seen.has(item.chunk.id)) continue;
      selected.push({ ...item.chunk, score: item.score, isCurrentSection: currentSectionIds.has(item.chunk.id) });
      seen.add(item.chunk.id);
    }

    return {
      courseId: index.courseRoot,
      courseName: index.courseName,
      noteId: request.noteId,
      noteTitle,
      scope: request.scope,
      topK: request.topK,
      indexSignature: index.signature,
      totalDocuments: index.docs.length,
      totalChunks: index.chunks.length,
      queryTokens: [...new Set(queryTokens)],
      currentSection: {
        requested: request.sectionTitle || null,
        requestedTitles: request.sectionTitles,
        matched: currentSectionChunks.length > 0,
        titles: currentSectionChunks[0]?.sectionTitles || null,
        label: currentSectionChunks[0]?.section || request.sectionTitles?.join(" / ") || request.sectionTitle || null
      },
      chunks: selected
    };
  }
}
