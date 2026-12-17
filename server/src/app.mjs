import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { access, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, isLoopbackHost } from "./errors.mjs";
import { ConfigStore, LOCATION_FILE_NAME, resolveDataDir } from "./config-store.mjs";
import { RagService, resolveContentRoot } from "./rag/service.mjs";
import { AnimationService } from "./animation.mjs";
import { AnimationExporter } from "./animation-export.mjs";
import { LocalTtsManager } from "./local-tts-manager.mjs";
import { chatWithProvider, listProviderModels, streamChatWithProvider, testProviderConnection } from "./providers/index.mjs";
import { buildCitations, buildTutorMessages, contextCharCount } from "./tutor.mjs";
import { Workspace } from "./workspace.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(MODULE_DIR, "../public");
const PANEL_DIR = path.resolve(MODULE_DIR, "../../panel");
const BODY_LIMIT_BYTES = 1_000_000;
const PANEL_MIME_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".svg", "image/svg+xml"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".ttf", "font/ttf"]
]);
export const SERVICE_NAME = "xu-assistant-local";
export const SERVICE_VERSION = "1.0.0";

const LOCAL_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
const STATIC_FILES = new Map([
  ["/settings", ["settings.html", "text/html; charset=utf-8"]],
  ["/settings.css", ["settings.css", "text/css; charset=utf-8"]],
  ["/settings.js", ["settings.js", "text/javascript; charset=utf-8"]]
]);
const SETTINGS_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function isAllowedOrigin(origin) {
  return !origin || LOCAL_ORIGIN.test(origin) || EXTENSION_ORIGIN.test(origin);
}

function isProviderConfigured(provider) {
  return Boolean(
    provider?.enabled &&
    provider.baseUrl &&
    provider.model &&
    (!provider.authRequired || provider.apiKeyConfigured)
  );
}

function hostnameFromHostHeader(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    return new URL(`http://${value}`).hostname;
  } catch {
    return "";
  }
}

function setBaseHeaders(res, origin = null) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (origin) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
}

function sendJson(res, status, payload, origin = null) {
  const body = JSON.stringify(payload);
  setBaseHeaders(res, origin);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function beginNdjson(res, origin = null) {
  setBaseHeaders(res, origin);
  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders?.();
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function expandLocalPath(value) {
  let result = String(value || "").trim();
  if ((result.startsWith('"') && result.endsWith('"')) || (result.startsWith("'") && result.endsWith("'"))) {
    result = result.slice(1, -1).trim();
  }
  result = result.replace(/%([^%]+)%/g, (match, name) => process.env[name] ?? match);
  if (result === "~" || result.startsWith("~/") || result.startsWith("~\\")) {
    result = path.join(os.homedir(), result.slice(1));
  }
  return result;
}

function isPathInside(parent, child) {
  const relative = path.relative(parent, child);
  return Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function listFilesystemRoots() {
  if (process.platform !== "win32") {
    return [{ name: "/", path: "/" }];
  }
  const roots = [];
  for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    const root = `${letter}:\\`;
    try {
      await access(root);
      roots.push({ name: root, path: root });
    } catch {
      // 不存在的盘符不显示。
    }
  }
  return roots;
}

function sendError(res, error, origin = null, logger = console) {
  if (error instanceof AppError) {
    sendJson(res, error.status, {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      }
    }, origin);
    return;
  }

  logger.error?.("[local-server] 未预期的错误", error);
  sendJson(res, 500, {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "本地服务发生错误，请查看本地服务日志。" }
  }, origin);
}

function requireJsonContentType(req) {
  const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "请求必须使用 Content-Type: application/json。");
  }
}

async function readJsonBody(req) {
  requireJsonContentType(req);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT_BYTES) {
      throw new AppError(413, "BODY_TOO_LARGE", "请求内容过大。");
    }
    chunks.push(chunk);
  }
  const source = Buffer.concat(chunks).toString("utf8");
  if (!source.trim()) throw new AppError(400, "INVALID_JSON", "请求体不能为空。");
  let parsed;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new AppError(400, "INVALID_JSON", "请求体不是有效的 JSON。");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError(400, "INVALID_JSON", "请求体必须是 JSON 对象。");
  }
  return parsed;
}

function decodeProviderId(rawId) {
  let id;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    throw new AppError(400, "INVALID_PROVIDER_ID", "模型 id 无效。");
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new AppError(400, "INVALID_PROVIDER_ID", "模型 id 无效。");
  }
  return id;
}

function validatePatch(body) {
  const allowed = new Set(["baseUrl", "protocol", "model", "enabled", "apiKey", "clearApiKey"]);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) throw new AppError(400, "INVALID_PATCH", `不支持修改字段：${key}`);
  }
  if (body.apiKey !== undefined && body.clearApiKey === true) {
    throw new AppError(400, "INVALID_PATCH", "不能同时设置和清除 API Key。");
  }
  if (body.apiKey !== undefined && typeof body.apiKey !== "string") {
    throw new AppError(400, "INVALID_SECRET", "API Key 必须是字符串。");
  }
  if (body.clearApiKey !== undefined && typeof body.clearApiKey !== "boolean") {
    throw new AppError(400, "INVALID_PATCH", "clearApiKey 必须是布尔值。");
  }
  if (Object.keys(body).length === 0) {
    throw new AppError(400, "NO_CHANGES", "没有可保存的修改。");
  }
  return body;
}

function validateProviderCreate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "INVALID_PROVIDER", "请求体必须是对象。");
  }
  const allowed = new Set(["kind", "label", "baseUrl", "model", "apiKey", "description"]);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) throw new AppError(400, "INVALID_PROVIDER", `不支持的新增字段：${key}`);
  }
  const kind = typeof body.kind === "string" && body.kind ? body.kind : "text";
  if (kind !== "text") {
    throw new AppError(400, "UNSUPPORTED_PROVIDER_KIND", "当前只支持新增文本模型。");
  }
  for (const key of ["label", "baseUrl", "model", "apiKey", "description"]) {
    if (body[key] !== undefined && typeof body[key] !== "string") {
      throw new AppError(400, "INVALID_PROVIDER", `${key} 必须是字符串。`);
    }
  }
  return {
    kind,
    label: body.label || "",
    baseUrl: body.baseUrl || "",
    model: body.model || "",
    apiKey: body.apiKey || "",
    description: body.description || ""
  };
}

async function servePanelFile(res, pathname) {
  const relative = decodeURIComponent(pathname.slice("/panel/".length) || "index.html");
  const filePath = path.resolve(PANEL_DIR, relative);
  if (filePath !== PANEL_DIR && !filePath.startsWith(`${PANEL_DIR}${path.sep}`)) {
    throw new AppError(403, "INVALID_PANEL_PATH", "面板文件路径无效。");
  }
  let data;
  try {
    data = await readFile(filePath);
  } catch {
    throw new AppError(404, "PANEL_FILE_NOT_FOUND", "找不到面板文件。");
  }
  const contentType = PANEL_MIME_TYPES.get(path.extname(filePath).toLowerCase()) || "application/octet-stream";
  setBaseHeaders(res);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": data.length,
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; media-src 'self'; base-uri 'self'"
  });
  res.end(data);
}

async function serveSettingsFile(res, pathname) {
  const entry = STATIC_FILES.get(pathname);
  if (!entry) return false;
  const [fileName, contentType] = entry;
  const source = await readFile(path.join(PUBLIC_DIR, fileName), "utf8");
  setBaseHeaders(res);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(source),
    "Content-Security-Policy": SETTINGS_CSP,
    "X-Frame-Options": "DENY"
  });
  res.end(source);
  return true;
}

export async function createLocalServer({
  host = "127.0.0.1",
  port = 8787,
  dataDir = resolveDataDir(),
  bootstrapDir = dataDir,
  dataDirFromEnvironment = false,
  env = process.env,
  contentRoot = resolveContentRoot({ env }),
  logger = console
} = {}) {
  if (!isLoopbackHost(host)) {
    throw new Error("本地服务只允许监听回环地址（127.0.0.1、localhost 或 ::1）。");
  }

  const store = new ConfigStore({ dataDir, env });
  const rag = new RagService({ contentRoot, logger });
  const storedWorkspaceDir = await store.getWorkspaceDir();
  let workspace = new Workspace({ dataDir, root: storedWorkspaceDir });
  await workspace.ensure();
  let activeAsks = 0;
  const ttsManager = new LocalTtsManager({ logger });
  const animation = new AnimationService({
    getWorkspace: () => workspace,
    store,
    logger,
    ttsManager
  });
  try {
    await reconcileHistory();
  } catch (error) {
    logger.warn?.("[history] 清理历史关联文件失败", error);
  }
  let localOrigin = "http://127.0.0.1:8787";
  const exporter = new AnimationExporter({
    getWorkspace: () => workspace,
    getJob: (jobId) => animation.getJob(jobId),
    getOrigin: () => localOrigin,
    logger
  });

  async function reconcileHistory() {
    if (animation.hasActiveJobs()) {
      return {
        skipped: true,
        deletedJobs: 0,
        deletedAnswerCache: 0,
        deletedStoryboardCache: 0,
        deletedTtsCache: 0,
        deletedRequestLog: 0
      };
    }
    const orphaned = await animation.cleanupOrphanedJobs();
    const remainingJobs = await animation.listJobs({ limit: 1000 });
    const answerCache = await workspace.pruneAnswerCache();
    const storyboardCache = await animation.pruneStoryboardCache(remainingJobs);
    const ttsCache = await animation.pruneTtsCache(remainingJobs);
    const requestLog = await workspace.pruneRequestLog();
    return {
      skipped: false,
      deletedJobs: orphaned.deleted,
      deletedAnswerCache: answerCache.deleted,
      deletedStoryboardCache: storyboardCache.deleted,
      deletedTtsCache: ttsCache.deleted,
      deletedRequestLog: requestLog.deleted
    };
  }

  function storageInfo() {
    const resolvedBootstrap = path.resolve(bootstrapDir);
    return {
      ...workspace.info(),
      dataDir: store.dataDir,
      bootstrapDir: resolvedBootstrap,
      locationFile: path.join(resolvedBootstrap, LOCATION_FILE_NAME),
      dataDirCustom: path.resolve(store.dataDir) !== resolvedBootstrap,
      dataDirFromEnvironment
    };
  }

  function retrievalSummary(retrieval, retrievalMs) {
    return {
      courseId: retrieval.courseId,
      courseName: retrieval.courseName,
      noteId: retrieval.noteId,
      noteTitle: retrieval.noteTitle,
      scope: retrieval.scope,
      topK: retrieval.topK,
      indexSignature: retrieval.indexSignature || null,
      totalDocuments: retrieval.totalDocuments,
      totalChunks: retrieval.totalChunks,
      usedChunks: retrieval.chunks.length,
      contextChars: contextCharCount(retrieval),
      currentSection: {
        matched: retrieval.currentSection.matched,
        label: retrieval.currentSection.label
      },
      retrievalMs
    };
  }

  function askCacheKey({ messages, retrieval, provider }) {
    return sha256(JSON.stringify({
      version: 1,
      systemPromptHash: sha256(messages[0]?.content || ""),
      requestHash: sha256(messages[1]?.content || ""),
      indexSignature: retrieval.indexSignature || null,
      providerId: provider.id,
      model: provider.model,
      optionsHash: sha256(JSON.stringify(provider.options || {}))
    }));
  }

  function publicSession(session) {
    return {
      id: session.id,
      dir: session.dir,
      files: Array.isArray(session.files) ? [...session.files] : []
    };
  }

  async function executeAskInner({ body, onEvent, stream = false }) {
    const session = await workspace.createSession({
      request: {
        question: typeof body.question === "string" ? body.question : "",
        noteId: typeof body.noteId === "string" ? body.noteId : null,
        courseId: typeof body.courseId === "string" ? body.courseId : null,
        sectionTitle: typeof body.sectionTitle === "string" ? body.sectionTitle : null,
        sectionTitles: Array.isArray(body.sectionTitles) ? body.sectionTitles : null,
        noteTitle: typeof body.noteTitle === "string" ? body.noteTitle : null,
        scope: body.scope ?? null,
        topK: body.topK ?? null,
        providerId: typeof body.providerId === "string" ? body.providerId : null
      },
      question: typeof body.question === "string" ? body.question.trim() : "",
      noteId: typeof body.noteId === "string" ? body.noteId : ""
    });
    const startedAt = Date.now();
    let retrieval = null;
    let retrievalMs = null;
    let provider = null;

    const emit = async (event) => {
      const record = await workspace.appendEvent(session, event);
      if (typeof onEvent === "function") await onEvent(record);
      return record;
    };

    try {
      await emit({ type: "session", session: publicSession(session) });
      await emit({ type: "phase", phase: "retrieval", label: "正在检索本课程笔记…" });
      const retrievalStartedAt = Date.now();
      retrieval = await rag.retrieve({
        question: body.question,
        noteId: body.noteId,
        courseId: body.courseId,
        scope: body.scope,
        topK: body.topK,
        sectionTitle: body.sectionTitle,
        sectionTitles: body.sectionTitles,
        noteTitle: body.noteTitle
      });
      retrievalMs = Date.now() - retrievalStartedAt;
      await workspace.writeSessionJson(session, "retrieval.json", retrieval);
      const retrievalMeta = retrievalSummary(retrieval, retrievalMs);
      await emit({ type: "retrieval", retrieval: retrievalMeta });

      if (!retrieval.chunks.length) {
        const answer = "本课程笔记中没有检索到与该问题相关的资料。请换一个更具体的问法，或检查当前检索范围。";
        const timing = {
          retrievalMs,
          modelMs: 0,
          totalMs: Date.now() - startedAt
        };
        await workspace.writeSessionFile(session, "answer.md", answer + "\n");
        await workspace.writeSessionJson(session, "answer.meta.json", {
          citations: [],
          providerId: null,
          model: null,
          usage: null,
          finishReason: null,
          timing,
          cache: { hit: false, key: null, file: null }
        });
        const finished = await workspace.finishSession(session, {
          status: "done",
          courseId: retrieval.courseId,
          noteId: retrieval.noteId,
          cacheHit: false,
          answerPreview: answer.slice(0, 400),
          timing
        });
        const final = {
          ok: true,
          answer,
          citations: [],
          providerId: null,
          model: null,
          usage: null,
          finishReason: null,
          retrieval: retrievalMeta,
          timing,
          cache: { hit: false, key: null, file: null },
          session: publicSession(finished)
        };
        await emit({ type: "done", ...final });
        return final;
      }

      provider = await store.resolveChatProvider({
        providerId: typeof body.providerId === "string" && body.providerId ? body.providerId : null
      });
      const messages = await buildTutorMessages(retrieval, String(body.question).trim());
      await workspace.writeSessionJson(session, "prompt.json", messages);
      const cacheKey = askCacheKey({ messages, retrieval, provider });
      const cached = await workspace.getCachedAnswer(cacheKey);
      await emit({ type: "cache", hit: Boolean(cached), key: cacheKey, file: cached?.file || null });

      if (cached) {
        const cacheStartedAt = Date.now();
        const answer = cached.payload.answer.trim();
        const citations = buildCitations(retrieval.chunks, answer);
        const timing = {
          retrievalMs,
          modelMs: 0,
          cacheMs: Date.now() - cacheStartedAt,
          totalMs: Date.now() - startedAt
        };
        const cache = { hit: true, key: cacheKey, file: cached.file };
        await workspace.writeSessionFile(session, "answer.md", answer + "\n");
        await workspace.writeSessionJson(session, "answer.meta.json", {
          citations,
          providerId: provider.id,
          model: cached.payload.model || provider.model,
          usage: cached.payload.usage || null,
          finishReason: cached.payload.finishReason || null,
          timing,
          cache,
          cachedAt: cached.payload.createdAt || null
        });
        const finished = await workspace.finishSession(session, {
          status: "done",
          courseId: retrieval.courseId,
          noteId: retrieval.noteId,
          cacheHit: true,
          cacheKey,
          cacheFile: cached.file,
          model: cached.payload.model || provider.model,
          providerId: provider.id,
          answerPreview: answer.slice(0, 400),
          timing
        });
        const final = {
          ok: true,
          answer,
          citations,
          providerId: provider.id,
          model: cached.payload.model || provider.model,
          usage: cached.payload.usage || null,
          finishReason: cached.payload.finishReason || null,
          retrieval: retrievalMeta,
          timing,
          cache,
          session: publicSession(finished)
        };
        if (stream) await emit({ type: "delta", text: answer });
        await emit({ type: "done", ...final });
        return final;
      }

      await emit({ type: "phase", phase: "generation", label: `正在调用 ${provider.model}…`, providerId: provider.id, model: provider.model });
      const result = stream
        ? await streamChatWithProvider(provider, messages, {}, async (text) => {
          await emit({ type: "delta", text });
        })
        : await chatWithProvider(provider, messages);
      const answer = (result.content || "").trim();
      if (!answer) {
        throw new AppError(502, "EMPTY_ANSWER", "模型没有返回正文。请检查模型是否支持关闭思考模式，或适当提高 maxTokens 后重试。");
      }
      const citations = buildCitations(retrieval.chunks, answer);
      const timing = {
        retrievalMs,
        modelMs: result.latencyMs,
        totalMs: Date.now() - startedAt
      };
      const cacheEntry = {
        version: 1,
        createdAt: new Date().toISOString(),
        providerId: provider.id,
        model: result.model || provider.model,
        answer,
        citations,
        usage: result.usage || null,
        finishReason: result.finishReason || null,
        timing: { modelMs: result.latencyMs },
        retrieval: retrievalMeta
      };
      const cacheFile = await workspace.putCachedAnswer(cacheKey, cacheEntry);
      const cache = { hit: false, key: cacheKey, file: cacheFile };
      await workspace.writeSessionFile(session, "answer.md", answer + "\n");
      await workspace.writeSessionJson(session, "answer.meta.json", {
        citations,
        providerId: provider.id,
        model: result.model || provider.model,
        usage: result.usage || null,
        finishReason: result.finishReason || null,
        timing,
        cache,
        reasoning: result.reasoning || ""
      });
      const finished = await workspace.finishSession(session, {
        status: "done",
        courseId: retrieval.courseId,
        noteId: retrieval.noteId,
        cacheHit: false,
        cacheKey,
        cacheFile,
        model: result.model || provider.model,
        providerId: provider.id,
        answerPreview: answer.slice(0, 400),
        timing
      });
      const final = {
        ok: true,
        answer,
        citations,
        providerId: provider.id,
        model: result.model || provider.model,
        usage: result.usage || null,
        finishReason: result.finishReason || null,
        retrieval: retrievalMeta,
        timing,
        cache,
        session: publicSession(finished)
      };
      await emit({ type: "done", ...final });
      return final;
    } catch (error) {
      const appError = error instanceof AppError
        ? error
        : new AppError(500, "INTERNAL_ERROR", "本地服务发生错误，请查看本地服务日志。");
      const errorRecord = { code: appError.code, message: appError.message };
      try {
        await workspace.writeSessionJson(session, "error.json", {
          at: new Date().toISOString(),
          ...errorRecord,
          retrievalMs,
          totalMs: Date.now() - startedAt
        });
      } catch {
        // 记录失败不应覆盖原始错误。
      }
      let finished = session;
      try {
        finished = await workspace.finishSession(session, {
          status: "error",
          courseId: retrieval?.courseId,
          noteId: retrieval?.noteId || session.noteId,
          cacheHit: false,
          model: provider?.model || null,
          providerId: provider?.id || null,
          timing: {
            retrievalMs,
            modelMs: 0,
            totalMs: Date.now() - startedAt
          }
        });
      } catch {
        // 结束记录失败时仍然返回原始错误。
      }
      try {
        await emit({
          type: "error",
          error: errorRecord,
          session: publicSession(finished)
        });
      } catch {
        // 如果客户端已断开，错误事件可能无法写入。
      }
      if (error && typeof error === "object") error.session = publicSession(finished);
      throw error;
    }
  }

  async function executeAsk(args) {
    activeAsks += 1;
    try {
      return await executeAskInner(args);
    } finally {
      activeAsks -= 1;
    }
  }

  async function switchWorkspace({ path: requestedPath, migrate = false, reset = false } = {}) {
    const previous = workspace;
    const previousRoot = previous.root;
    const defaultRoot = previous.defaultRoot;
    let targetPath;

    if (reset) {
      targetPath = defaultRoot;
    } else {
      if (typeof requestedPath !== "string" || !requestedPath.trim()) {
        throw new AppError(400, "WORKSPACE_PATH_REQUIRED", "请填写工作区的绝对路径。");
      }
      targetPath = expandLocalPath(requestedPath);
      if (!targetPath || targetPath.includes("\0")) {
        throw new AppError(400, "WORKSPACE_PATH_INVALID", "工作区路径无效。");
      }
      if (!path.isAbsolute(targetPath)) {
        throw new AppError(400, "WORKSPACE_PATH_NOT_ABSOLUTE", "工作区必须使用绝对路径，例如 D:\\XU-AI-Workspace。");
      }
    }

    const targetRoot = path.resolve(targetPath);
    if (targetRoot === previousRoot) {
      await previous.ensure();
      return {
        migrated: false,
        previousRoot,
        storage: storageInfo()
      };
    }
    if (isPathInside(previousRoot, targetRoot) || isPathInside(targetRoot, previousRoot)) {
      throw new AppError(400, "WORKSPACE_PATH_NESTED", "新旧工作区不能互相包含，请选择独立的目录。");
    }

    const shouldMigrate = Boolean(migrate);
    let targetStats = null;
    try {
      targetStats = await stat(targetRoot);
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw new AppError(400, "WORKSPACE_TARGET_UNAVAILABLE", `无法访问目标目录：${error.message}`);
      }
    }
    if (targetStats && !targetStats.isDirectory()) {
      throw new AppError(400, "WORKSPACE_TARGET_NOT_DIRECTORY", "目标路径不是目录。");
    }

    if (shouldMigrate) {
      if (targetStats) {
        const entries = await readdir(targetRoot);
        if (entries.length) {
          throw new AppError(409, "WORKSPACE_TARGET_NOT_EMPTY", "目标目录不是空的。请选择空目录，或取消“复制现有记录”。");
        }
      } else {
        try {
          await mkdir(targetRoot, { recursive: true });
        } catch (error) {
          throw new AppError(400, "WORKSPACE_TARGET_UNAVAILABLE", `无法创建目标目录：${error.message}`);
        }
      }

      let currentEntries = [];
      try {
        currentEntries = await readdir(previousRoot);
      } catch (error) {
        if (error?.code !== "ENOENT") {
          throw new AppError(400, "WORKSPACE_SOURCE_UNAVAILABLE", `无法读取原工作区：${error.message}`);
        }
      }
      try {
        for (const entry of currentEntries) {
          await cp(
            path.join(previousRoot, entry),
            path.join(targetRoot, entry),
            { recursive: true, force: false, errorOnExist: true }
          );
        }
      } catch (error) {
        throw new AppError(500, "WORKSPACE_MIGRATION_FAILED", `复制现有记录失败：${error.message}`);
      }
    } else {
      try {
        await mkdir(targetRoot, { recursive: true });
      } catch (error) {
        throw new AppError(400, "WORKSPACE_TARGET_UNAVAILABLE", `无法创建目标目录：${error.message}`);
      }
    }

    const next = new Workspace({ dataDir, root: targetRoot });
    try {
      await next.ensure();
    } catch (error) {
      throw new AppError(400, "WORKSPACE_TARGET_UNAVAILABLE", `无法使用目标目录：${error.message}`);
    }

    try {
      await store.setWorkspaceDir(targetRoot === defaultRoot ? null : targetRoot);
    } catch (error) {
      throw new AppError(500, "WORKSPACE_SETTINGS_FAILED", `无法保存工作区位置：${error.message}`);
    }
    workspace = next;
    return {
      migrated: shouldMigrate,
      previousRoot,
      storage: storageInfo()
    };
  }

  async function browseDirectories(requestedPath) {
    const requested = typeof requestedPath === "string" && requestedPath.trim()
      ? requestedPath.trim()
      : workspace.root;
    const expanded = expandLocalPath(requested);
    if (!expanded || expanded.includes("\0")) {
      throw new AppError(400, "DIRECTORY_PATH_INVALID", "文件夹路径无效。");
    }
    if (!path.isAbsolute(expanded)) {
      throw new AppError(400, "DIRECTORY_PATH_NOT_ABSOLUTE", "浏览文件夹时必须使用绝对路径。");
    }
    const target = path.resolve(expanded);
    let targetStats;
    try {
      targetStats = await stat(target);
    } catch (error) {
      throw new AppError(404, "DIRECTORY_NOT_FOUND", `找不到文件夹：${target}`);
    }
    if (!targetStats.isDirectory()) {
      throw new AppError(400, "NOT_A_DIRECTORY", `这不是文件夹：${target}`);
    }

    let entries;
    try {
      entries = await readdir(target, { withFileTypes: true });
    } catch (error) {
      throw new AppError(403, "DIRECTORY_UNREADABLE", `无法读取文件夹：${target}（${error.code || error.message}）`);
    }

    const directories = [];
    const files = [];
    for (const entry of entries) {
      const entryPath = path.join(target, entry.name);
      if (entry.isDirectory()) {
        directories.push({ name: entry.name, path: entryPath });
      } else if (entry.isFile()) {
        files.push({ name: entry.name, path: entryPath });
      }
    }
    const sortByName = (left, right) => left.name.localeCompare(right.name, "zh-CN");
    directories.sort(sortByName);
    files.sort(sortByName);
    const maxDirectories = 300;
    const maxFiles = 60;
    const root = path.parse(target).root;
    return {
      path: target,
      parent: target === root ? null : path.dirname(target),
      roots: await listFilesystemRoots(),
      directories: directories.slice(0, maxDirectories),
      files: files.slice(0, maxFiles),
      directoryCount: directories.length,
      fileCount: files.length,
      truncated: directories.length > maxDirectories || files.length > maxFiles
    };
  }

  async function relocateDataDirectory({ path: requestedPath, reset = false } = {}) {
    if (activeAsks > 0) {
      throw new AppError(409, "ASK_IN_PROGRESS", "有回答正在生成，请完成后再移动数据目录。");
    }
    if (animation.hasActiveJobs()) {
      throw new AppError(409, "ANIMATION_IN_PROGRESS", "有微动画任务正在生成，请完成后再移动数据目录。");
    }
    if (dataDirFromEnvironment) {
      throw new AppError(409, "DATA_DIR_FROM_ENVIRONMENT", "当前由 XU_ASSISTANT_DATA_DIR 指定数据目录，不能在配置页移动。");
    }

    const currentDataDir = path.resolve(store.dataDir);
    const currentWorkspaceRoot = path.resolve(workspace.root);
    const bootstrapRoot = path.resolve(bootstrapDir);
    const pointerPath = path.join(bootstrapRoot, LOCATION_FILE_NAME);

    let targetPath;
    if (reset) {
      targetPath = bootstrapRoot;
    } else {
      if (typeof requestedPath !== "string" || !requestedPath.trim()) {
        throw new AppError(400, "DATA_DIRECTORY_REQUIRED", "请填写新的数据目录绝对路径。");
      }
      targetPath = expandLocalPath(requestedPath);
      if (!targetPath || targetPath.includes("\0")) {
        throw new AppError(400, "DATA_DIRECTORY_INVALID", "数据目录路径无效。");
      }
      if (!path.isAbsolute(targetPath)) {
        throw new AppError(400, "DATA_DIRECTORY_NOT_ABSOLUTE", "数据目录必须使用绝对路径。");
      }
    }
    const target = path.resolve(targetPath);
    if (target === currentDataDir) {
      return {
        moved: false,
        previousDataDir: currentDataDir,
        storage: storageInfo()
      };
    }
    if (isPathInside(currentDataDir, target) || isPathInside(target, currentDataDir)) {
      throw new AppError(400, "DATA_DIRECTORY_NESTED", "新旧数据目录不能互相包含，请选择独立的目录。");
    }
    if (
      target === currentWorkspaceRoot ||
      isPathInside(currentWorkspaceRoot, target) ||
      isPathInside(target, currentWorkspaceRoot)
    ) {
      throw new AppError(400, "DATA_DIRECTORY_WORKSPACE_CONFLICT", "新数据目录不能和工作区目录互相包含。");
    }

    let targetStats = null;
    try {
      targetStats = await stat(target);
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw new AppError(400, "DATA_DIRECTORY_UNAVAILABLE", `无法访问目标目录：${error.message}`);
      }
    }
    if (targetStats && !targetStats.isDirectory()) {
      throw new AppError(400, "DATA_DIRECTORY_NOT_DIRECTORY", "目标路径不是目录。");
    }

    if (target === bootstrapRoot) {
      if (targetStats) {
        const entries = await readdir(target);
        const otherEntries = entries.filter((entry) => entry !== LOCATION_FILE_NAME);
        if (otherEntries.length) {
          throw new AppError(409, "DATA_DIRECTORY_TARGET_NOT_EMPTY", "默认数据目录里还有除定位文件以外的内容，不能直接移入。请先处理旧内容。");
        }
      } else {
        try {
          await mkdir(target, { recursive: true });
        } catch (error) {
          throw new AppError(400, "DATA_DIRECTORY_UNAVAILABLE", `无法创建目标目录：${error.message}`);
        }
      }
    } else if (targetStats) {
      const entries = await readdir(target);
      if (entries.length) {
        throw new AppError(409, "DATA_DIRECTORY_TARGET_NOT_EMPTY", "目标目录不是空的。请选择一个空目录作为新的数据目录。");
      }
    } else {
      try {
        await mkdir(target, { recursive: true });
      } catch (error) {
        throw new AppError(400, "DATA_DIRECTORY_UNAVAILABLE", `无法创建目标目录：${error.message}`);
      }
    }

    try {
      const sourceEntries = await readdir(currentDataDir);
      for (const entry of sourceEntries) {
        if (entry === LOCATION_FILE_NAME || entry === "workspace") continue;
        await cp(
          path.join(currentDataDir, entry),
          path.join(target, entry),
          { recursive: true, force: false, errorOnExist: true }
        );
      }
    } catch (error) {
      throw new AppError(500, "DATA_DIRECTORY_MOVE_FAILED", `复制数据目录失败：${error.message}`);
    }

    const targetWorkspace = path.join(target, "workspace");
    try {
      await mkdir(targetWorkspace, { recursive: true });
      const workspaceEntries = await readdir(currentWorkspaceRoot);
      for (const entry of workspaceEntries) {
        await cp(
          path.join(currentWorkspaceRoot, entry),
          path.join(targetWorkspace, entry),
          { recursive: true, force: false, errorOnExist: true }
        );
      }
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw new AppError(500, "DATA_DIRECTORY_MOVE_FAILED", `复制工作区失败：${error.message}`);
      }
    }

    const nextWorkspace = new Workspace({ dataDir: target });
    try {
      await nextWorkspace.ensure();
    } catch (error) {
      throw new AppError(400, "DATA_DIRECTORY_UNAVAILABLE", `无法使用目标数据目录：${error.message}`);
    }

    try {
      if (target === bootstrapRoot) {
        await rm(pointerPath, { force: true });
      } else {
        await mkdir(bootstrapRoot, { recursive: true });
        await writeFile(
          pointerPath,
          `${JSON.stringify({ version: 1, dataDir: target }, null, 2)}\n`,
          "utf8"
        );
      }
    } catch (error) {
      throw new AppError(500, "DATA_DIRECTORY_POINTER_FAILED", `无法保存数据目录定位文件：${error.message}`);
    }

    store.relocateDataDir(target);
    workspace = nextWorkspace;
    try {
      await store.setWorkspaceDir(null);
    } catch {
      // 工作区已经移动，清理旧的单独工作区设置失败不影响本次切换。
    }

    let cleanupWarning = null;
    try {
      if (currentDataDir === bootstrapRoot) {
        const entries = await readdir(currentDataDir);
        for (const entry of entries) {
          if (entry === LOCATION_FILE_NAME) continue;
          await rm(path.join(currentDataDir, entry), { recursive: true, force: true });
        }
      } else {
        await rm(currentDataDir, { recursive: true, force: true });
      }
    } catch (error) {
      cleanupWarning = `旧数据目录没有完全清理：${error.message}`;
    }

    return {
      moved: true,
      previousDataDir: currentDataDir,
      previousWorkspaceRoot: currentWorkspaceRoot,
      storage: storageInfo(),
      ...(cleanupWarning ? { warning: cleanupWarning } : {})
    };
  }

  async function handleApi(req, res, pathname, origin) {
    const method = req.method || "GET";

    if (method === "GET" && pathname === "/api/fs") {
      const parsedUrl = new URL(req.url || "/", "http://localhost");
      const folder = await browseDirectories(parsedUrl.searchParams.get("path") || "");
      return sendJson(res, 200, { ok: true, ...folder }, origin);
    }

    if (method === "PUT" && pathname === "/api/data-directory") {
      const body = await readJsonBody(req);
      if (body.reset !== undefined && typeof body.reset !== "boolean") {
        throw new AppError(400, "INVALID_DATA_DIRECTORY_OPTIONS", "reset 必须是布尔值。");
      }
      const result = await relocateDataDirectory({
        path: body.path,
        reset: body.reset === true
      });
      return sendJson(res, 200, { ok: true, ...result }, origin);
    }

    if (method === "GET" && pathname === "/api/workspace") {
      return sendJson(res, 200, { ok: true, storage: storageInfo() }, origin);
    }

    if (method === "PUT" && pathname === "/api/workspace") {
      if (activeAsks > 0) {
        throw new AppError(409, "ASK_IN_PROGRESS", "有回答正在生成，请完成后再切换工作区。");
      }
      const body = await readJsonBody(req);
      if (body.migrate !== undefined && typeof body.migrate !== "boolean") {
        throw new AppError(400, "INVALID_WORKSPACE_OPTIONS", "migrate 必须是布尔值。");
      }
      if (body.reset !== undefined && typeof body.reset !== "boolean") {
        throw new AppError(400, "INVALID_WORKSPACE_OPTIONS", "reset 必须是布尔值。");
      }
      const result = await switchWorkspace({
        path: body.path,
        migrate: body.migrate === true,
        reset: body.reset === true
      });
      return sendJson(res, 200, { ok: true, ...result }, origin);
    }

    if (method === "GET" && pathname === "/api/sessions") {
      const parsedUrl = new URL(req.url || "/", "http://localhost");
      const limit = Number(parsedUrl.searchParams.get("limit") || 30);
      const sessions = await workspace.listSessions({ limit });
      const jobs = await animation.listJobs({ limit: 1000 });
      const sessionCounts = new Map();
      for (const job of jobs) {
        if (job.sessionId) sessionCounts.set(job.sessionId, (sessionCounts.get(job.sessionId) || 0) + 1);
      }
      const enriched = sessions.map((session) => ({
        ...session,
        animationCount: sessionCounts.get(session.id) || 0
      }));
      return sendJson(res, 200, { ok: true, sessions: enriched, storage: storageInfo() }, origin);
    }

    if (method === "DELETE" && pathname === "/api/sessions") {
      if (activeAsks > 0) {
        throw new AppError(409, "ASK_IN_PROGRESS", "有回答正在生成，请完成后再清空历史。");
      }
      if (animation.hasActiveJobs()) {
        throw new AppError(409, "ANIMATION_IN_PROGRESS", "有微动画正在生成，请完成后再清空历史。");
      }
      const cleared = await workspace.clearSessions();
      const jobs = await animation.clearJobs();
      const caches = await workspace.clearCaches();
      const requestLog = await workspace.clearRequestLog();
      return sendJson(res, 200, {
        ok: true,
        deletedSessions: cleared.deleted,
        deletedJobs: jobs.deleted,
        deletedCaches: caches.deleted,
        deletedRequestLog: requestLog.deleted
      }, origin);
    }

    const sessionDetailMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/);
    if (method === "GET" && sessionDetailMatch) {
      const detail = await workspace.getSession(decodeURIComponent(sessionDetailMatch[1]));
      const animations = await animation.findJobsForSession(detail.session, detail.answer);
      const meta = detail.answerMeta || {};
      let retrieval = null;
      if (detail.retrieval) {
        try {
          retrieval = retrievalSummary(detail.retrieval, meta.timing?.retrievalMs || 0);
        } catch {
          retrieval = null;
        }
      }
      return sendJson(res, 200, {
        ok: true,
        session: {
          id: detail.session.id,
          dir: detail.session.dir,
          files: detail.session.files || [],
          question: detail.session.question || "",
          noteId: detail.session.noteId || "",
          createdAt: detail.session.createdAt || "",
          completedAt: detail.session.completedAt || ""
        },
        request: detail.request || {},
        answer: String(detail.answer || "").trim(),
        citations: Array.isArray(meta.citations) ? meta.citations : [],
        providerId: meta.providerId || null,
        model: meta.model || null,
        usage: meta.usage || null,
        finishReason: meta.finishReason || null,
        timing: meta.timing || detail.session.timing || {},
        cache: meta.cache || { hit: Boolean(detail.session.cacheHit) },
        retrieval,
        animations
      }, origin);
    }

    if (method === "DELETE" && sessionDetailMatch) {
      if (activeAsks > 0) {
        throw new AppError(409, "ASK_IN_PROGRESS", "有回答正在生成，请完成后再删除历史。");
      }
      const sessionId = decodeURIComponent(sessionDetailMatch[1]);
      const detail = await workspace.getSession(sessionId);
      const jobs = await animation.findJobsForSession(detail.session, detail.answer);
      if (jobs.some((job) => animation.activeJobs.has(job.id))) {
        throw new AppError(409, "ANIMATION_IN_PROGRESS", "这次对话的微动画还在生成，请稍后再删除。");
      }
      await animation.deleteJobs(jobs.map((job) => job.id));
      await workspace.deleteSession(sessionId);
      const cleanup = await reconcileHistory();
      return sendJson(res, 200, {
        ok: true,
        deletedJobs: jobs.length,
        deletedSessions: 1,
        cleanup
      }, origin);
    }

    if (method === "GET" && pathname === "/api/health") {
      const config = await store.getPublicConfig();
      const providerById = new Map(config.providers.map((provider) => [provider.id, provider]));
      const chatProvider = providerById.get(config.roles.chat);
      const ttsProvider = config.roles.tts ? providerById.get(config.roles.tts) : null;
      return sendJson(res, 200, {
        ok: true,
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        chatConfigured: Boolean(chatProvider?.kind === "text" && isProviderConfigured(chatProvider)),
        ttsConfigured: Boolean(ttsProvider?.kind === "tts" && isProviderConfigured(ttsProvider)),
        chatProviderId: config.roles.chat,
        ttsProviderId: config.roles.tts || null,
        providers: config.providers.length,
        contentRoot: rag.contentRoot,
        storage: storageInfo()
      }, origin);
    }

    if (method === "GET" && pathname === "/api/courses") {
      const courses = await rag.listCourses();
      return sendJson(res, 200, { ok: true, courses }, origin);
    }

    if (method === "GET" && pathname === "/api/config") {
      const config = await store.getPublicConfig();
      return sendJson(res, 200, {
        ok: true,
        service: { name: SERVICE_NAME, version: SERVICE_VERSION },
        ...config
      }, origin);
    }

    const providerModelListMatch = pathname.match(/^\/api\/providers\/([^/]+)\/models$/);
    if (providerModelListMatch && method === "GET") {
      const providerId = decodeProviderId(providerModelListMatch[1]);
      const config = await store.loadEffective();
      const provider = store.findProvider(config, providerId);
      try {
        const result = await listProviderModels(provider);
        return sendJson(res, 200, result, origin);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return sendJson(res, 200, {
          ok: false,
          providerId,
          currentModel: provider.model,
          error: { code: error.code, message: error.message }
        }, origin);
      }
    }

    const providerTestMatch = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
    if (providerTestMatch && method === "POST") {
      const providerId = decodeProviderId(providerTestMatch[1]);
      const config = await store.loadEffective();
      const provider = store.findProvider(config, providerId);
      const startedAt = Date.now();
      try {
        const result = await testProviderConnection(provider);
        return sendJson(res, 200, result, origin);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return sendJson(res, 200, {
          ok: false,
          providerId,
          model: provider.model,
          latencyMs: Date.now() - startedAt,
          error: { code: error.code, message: error.message }
        }, origin);
      }
    }

    const providerMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
    if (method === "POST" && pathname === "/api/providers") {
      const body = await readJsonBody(req);
      const provider = await store.createProvider(validateProviderCreate(body));
      return sendJson(res, 201, { ok: true, provider }, origin);
    }
    if (providerMatch && method === "PATCH") {
      const providerId = decodeProviderId(providerMatch[1]);
      const body = await readJsonBody(req);
      const provider = await store.updateProvider(providerId, validatePatch(body));
      return sendJson(res, 200, { ok: true, provider }, origin);
    }
    if (providerMatch && method === "DELETE") {
      const providerId = decodeProviderId(providerMatch[1]);
      const result = await store.deleteProvider(providerId);
      return sendJson(res, 200, { ok: true, ...result }, origin);
    }

    if (method === "PUT" && pathname === "/api/roles") {
      const body = await readJsonBody(req);
      if (!body.roles || typeof body.roles !== "object" || Array.isArray(body.roles)) {
        throw new AppError(400, "INVALID_ROLES", "请求体需要 roles 对象。");
      }
      const roles = await store.updateRoles(body.roles);
      return sendJson(res, 200, { ok: true, roles }, origin);
    }

    if (method === "POST" && pathname === "/api/chat") {
      const body = await readJsonBody(req);
      const provider = await store.resolveChatProvider({
        role: typeof body.role === "string" ? body.role : "chat",
        providerId: typeof body.providerId === "string" && body.providerId ? body.providerId : null
      });
      if (body.options !== undefined && (typeof body.options !== "object" || body.options === null || Array.isArray(body.options))) {
        throw new AppError(400, "INVALID_OPTIONS", "options 必须是对象。");
      }
      const result = await chatWithProvider(provider, body.messages, body.options || {});
      return sendJson(res, 200, { ok: true, ...result }, origin);
    }

    if (method === "POST" && pathname === "/api/retrieve") {
      const body = await readJsonBody(req);
      const retrieval = await rag.retrieve(body);
      return sendJson(res, 200, { ok: true, ...retrieval }, origin);
    }

    const animationExportMatch = pathname.match(/^\/api\/animation\/([^/]+)\/export$/);
    if (animationExportMatch && method === "GET") {
      const status = await exporter.status(decodeURIComponent(animationExportMatch[1]));
      return sendJson(res, 200, status, origin);
    }
    if (animationExportMatch && method === "POST") {
      const status = await exporter.start(decodeURIComponent(animationExportMatch[1]));
      return sendJson(res, 202, status, origin);
    }

    const animationExportFileMatch = pathname.match(/^\/api\/animation\/([^/]+)\/export\/file$/);
    if (animationExportFileMatch && method === "GET") {
      const jobId = decodeURIComponent(animationExportFileMatch[1]);
      const file = await exporter.getFile(jobId);
      const data = await readFile(file.file);
      setBaseHeaders(res, origin);
      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Content-Length": data.length,
        "Content-Disposition": `attachment; filename="xu-animation-${jobId}.mp4"`
      });
      res.end(data);
      return;
    }

    const animationAudioMatch = pathname.match(/^\/api\/animation\/([^/]+)\/audio\/([^/]+)$/);
    if (method === "GET" && animationAudioMatch) {
      const jobId = decodeURIComponent(animationAudioMatch[1]);
      const sceneId = decodeURIComponent(animationAudioMatch[2]);
      const audio = await animation.readAudio(jobId, sceneId);
      setBaseHeaders(res, origin);
      res.writeHead(200, {
        "Content-Type": "audio/wav",
        "Content-Length": audio.length
      });
      res.end(audio);
      return;
    }

    const animationMatch = pathname.match(/^\/api\/animation\/([^/]+)$/);
    if (method === "GET" && animationMatch) {
      const job = await animation.getJob(decodeURIComponent(animationMatch[1]));
      return sendJson(res, 200, { ok: true, job }, origin);
    }

    if (method === "POST" && pathname === "/api/animation") {
      const body = await readJsonBody(req);
      const job = await animation.createJob({
        question: body.question,
        sessionId: body.sessionId,
        answer: body.answer,
        noteId: body.noteId,
        courseId: body.courseId,
        noteTitle: body.noteTitle,
        sectionTitle: body.sectionTitle,
        sectionTitles: body.sectionTitles,
        citations: body.citations
      });
      return sendJson(res, 202, { ok: true, job }, origin);
    }

    if (method === "POST" && pathname === "/api/ask/stream") {
      const body = await readJsonBody(req);
      beginNdjson(res, origin);
      let clientClosed = false;
      res.on("close", () => {
        if (!res.writableEnded) clientClosed = true;
      });
      const writeEvent = (event) => {
        if (clientClosed || res.writableEnded) return;
        res.write(JSON.stringify(event) + "\n");
      };
      try {
        await executeAsk({ body, onEvent: writeEvent, stream: true });
      } catch {
        // executeAsk 已把错误事件写给客户端；这里只负责结束响应。
      }
      if (!res.writableEnded) res.end();
      return;
    }

    if (method === "POST" && pathname === "/api/ask") {
      const body = await readJsonBody(req);
      const result = await executeAsk({ body, stream: false });
      return sendJson(res, 200, result, origin);
    }

    throw new AppError(404, "NOT_FOUND", "接口不存在。");
  }

  const server = createServer(async (req, res) => {
    const requestOrigin = req.headers.origin;
    const allowedOrigin = requestOrigin && isAllowedOrigin(requestOrigin) ? requestOrigin : null;

    try {
      if (!isLoopbackHost(hostnameFromHostHeader(req.headers.host))) {
        throw new AppError(403, "INVALID_HOST", "只允许通过本机回环地址访问本地服务。");
      }
      if (requestOrigin && !isAllowedOrigin(requestOrigin)) {
        throw new AppError(403, "INVALID_ORIGIN", "不允许当前来源访问本地服务。");
      }

      const url = new URL(req.url || "/", "http://localhost");
      const pathname = url.pathname;

      if (req.method === "OPTIONS") {
        setBaseHeaders(res, allowedOrigin);
        res.writeHead(204, {
          "Access-Control-Allow-Origin": allowedOrigin || "null",
          "Access-Control-Allow-Methods": "GET, POST, DELETE, PATCH, PUT, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
          "Vary": "Origin"
        });
        res.end();
        return;
      }

      if (pathname === "/" && req.method === "GET") {
        res.writeHead(302, { Location: "/settings", "Cache-Control": "no-store" });
        res.end();
        return;
      }

      if (STATIC_FILES.has(pathname) && req.method === "GET") {
        await serveSettingsFile(res, pathname);
        return;
      }

      if (pathname.startsWith("/panel/") && req.method === "GET") {
        await servePanelFile(res, pathname);
        return;
      }

      if (pathname.startsWith("/api/")) {
        await handleApi(req, res, pathname, allowedOrigin);
        return;
      }

      throw new AppError(404, "NOT_FOUND", "页面不存在。");
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (!(error instanceof AppError)) {
        logger.error?.("[local-server] 请求处理失败", error);
      }
      sendError(res, error, allowedOrigin, logger);
    }
  });

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const displayHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  localOrigin = `http://${displayHost}:${actualPort}`;

  return {
    server,
    store,
    host,
    port: actualPort,
    url: `http://${displayHost}:${actualPort}`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
  };
}
