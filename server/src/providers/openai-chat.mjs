import { AppError, redactSecrets } from "../errors.mjs";

const DEFAULT_CHAT_TIMEOUT_MS = 60_000;
const DEFAULT_STREAM_TIMEOUT_MS = 90_000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 20_000;
const DEFAULT_TEST_TIMEOUT_MS = 30_000;

export function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new AppError(400, "INVALID_MESSAGES", "messages 必须是非空数组。");
  }
  return messages.map((message, index) => {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      throw new AppError(400, "INVALID_MESSAGES", `messages[${index}] 必须是对象。`);
    }
    if (!["system", "user", "assistant"].includes(message.role)) {
      throw new AppError(400, "INVALID_MESSAGES", `messages[${index}].role 只能是 system、user 或 assistant。`);
    }
    if (typeof message.content !== "string" || !message.content.trim()) {
      throw new AppError(400, "INVALID_MESSAGES", `messages[${index}].content 必须是非空字符串。`);
    }
    return { role: message.role, content: message.content };
  });
}

function endpointFor(provider, suffix) {
  if (!provider.baseUrl) {
    throw new AppError(400, "PROVIDER_NOT_CONFIGURED", "模型尚未配置 Base URL。");
  }
  return `${provider.baseUrl.replace(/\/+$/, "")}/${suffix}`;
}

function authHeaders(provider) {
  const headers = { "Content-Type": "application/json" };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  return headers;
}

function buildBody(provider, messages, options = {}) {
  const providerOptions = provider.options || {};
  const extraBody = {
    ...(providerOptions.extraBody && typeof providerOptions.extraBody === "object" ? providerOptions.extraBody : {}),
    ...(options.extraBody && typeof options.extraBody === "object" ? options.extraBody : {})
  };

  const body = {
    ...extraBody,
    model: provider.model,
    messages,
    stream: Boolean(options.stream)
  };

  const temperature = options.temperature ?? providerOptions.temperature;
  if (Number.isFinite(temperature)) body.temperature = temperature;

  const maxTokens = options.maxTokens ?? providerOptions.maxTokens;
  if (Number.isInteger(maxTokens) && maxTokens > 0) body.max_tokens = maxTokens;

  return body;
}

function extractMessageText(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
    .join("");
}

function extractUpstreamError(text) {
  try {
    const parsed = JSON.parse(text);
    return parsed?.error?.message || parsed?.message || parsed?.error || text;
  } catch {
    return text;
  }
}

async function requestJson(url, init, { timeoutMs, apiKey, purpose }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let responseText = "";

  try {
    response = await fetch(url, { ...init, signal: controller.signal });
    responseText = await response.text();
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AppError(504, "UPSTREAM_TIMEOUT", purpose === "test" || purpose === "models"
        ? "连接超时，请确认网络、接口地址或模型服务是否可用。"
        : "模型响应超时，请稍后重试。");
    }
    throw new AppError(502, "UPSTREAM_UNREACHABLE", purpose === "test" || purpose === "models"
      ? "无法连接模型接口，请确认网络、接口地址或模型服务是否可用。"
      : "无法连接模型接口，请稍后重试。", { cause: error?.cause?.code || error?.name || "network_error" });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const message = redactSecrets(String(extractUpstreamError(responseText)).slice(0, 500), [apiKey]);
    const errorCode = response.status === 401 || response.status === 403
      ? "UPSTREAM_AUTH_FAILED"
      : "UPSTREAM_HTTP_ERROR";
    throw new AppError(
      errorCode === "UPSTREAM_AUTH_FAILED" ? 401 : 502,
      errorCode,
      response.status === 401 || response.status === 403
        ? `模型接口拒绝了请求（HTTP ${response.status}），请检查 API Key 和模型权限。${message ? ` ${message}` : ""}`.trim()
        : `模型接口返回 HTTP ${response.status}。${message ? ` ${message}` : ""}`.trim(),
      { upstreamStatus: response.status }
    );
  }

  try {
    return { json: JSON.parse(responseText), responseText };
  } catch {
    throw new AppError(502, "UPSTREAM_INVALID_RESPONSE", "模型接口返回的不是有效 JSON。");
  }
}

function normalizeCompletion(json, provider) {
  const choice = Array.isArray(json?.choices) ? json.choices[0] : null;
  if (!choice?.message) {
    throw new AppError(502, "UPSTREAM_INVALID_RESPONSE", "模型接口返回中缺少 choices[0].message。");
  }
  return {
    providerId: provider.id,
    model: json.model || provider.model,
    content: extractMessageText(choice.message.content),
    reasoning: extractMessageText(choice.message.reasoning_content),
    finishReason: choice.finish_reason ?? null,
    usage: json.usage ?? null
  };
}

export async function chat(provider, messages, options = {}) {
  if (!provider.model) {
    throw new AppError(400, "MODEL_NOT_CONFIGURED", "模型尚未配置 model id。");
  }
  if (provider.authRequired && !provider.apiKey) {
    throw new AppError(400, "API_KEY_MISSING", "尚未配置 API Key，请先在模型配置页保存。");
  }

  const normalizedMessages = validateMessages(messages);
  const url = endpointFor(provider, "chat/completions");
  const startedAt = Date.now();
  const { json } = await requestJson(url, {
    method: "POST",
    headers: authHeaders(provider),
    body: JSON.stringify(buildBody(provider, normalizedMessages, options))
  }, {
    timeoutMs: options.timeoutMs ?? provider.options?.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS,
    apiKey: provider.apiKey,
    purpose: "chat"
  });

  return {
    ...normalizeCompletion(json, provider),
    latencyMs: Date.now() - startedAt
  };
}

export async function streamChat(provider, messages, options = {}, onDelta) {
  if (!provider.model) {
    throw new AppError(400, "MODEL_NOT_CONFIGURED", "模型尚未配置 model id。");
  }
  if (provider.authRequired && !provider.apiKey) {
    throw new AppError(400, "API_KEY_MISSING", "尚未配置 API Key，请先在模型配置页保存。");
  }

  const normalizedMessages = validateMessages(messages);
  const url = endpointFor(provider, "chat/completions");
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? provider.options?.timeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  const controller = new AbortController();
  let totalTimedOut = false;
  let idleTimedOut = false;
  const totalTimer = setTimeout(() => {
    totalTimedOut = true;
    controller.abort();
  }, timeoutMs);
  let idleTimer = null;
  const armIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleTimedOut = true;
      controller.abort();
    }, idleTimeoutMs);
  };
  const cleanup = () => {
    clearTimeout(totalTimer);
    if (idleTimer) clearTimeout(idleTimer);
  };

  let response;
  try {
    armIdleTimer();
    response = await fetch(url, {
      method: "POST",
      headers: { ...authHeaders(provider), Accept: "text/event-stream" },
      body: JSON.stringify(buildBody(provider, normalizedMessages, { ...options, stream: true })),
      signal: controller.signal
    });
  } catch (error) {
    cleanup();
    if (totalTimedOut) throw new AppError(504, "UPSTREAM_TIMEOUT", "模型响应超时，已中止本次生成。");
    if (idleTimedOut) throw new AppError(504, "UPSTREAM_TIMEOUT", "模型长时间没有返回内容，已中止本次生成。");
    throw new AppError(502, "UPSTREAM_UNREACHABLE", "无法连接模型接口，请稍后重试。", { cause: error?.cause?.code || error?.name || "network_error" });
  }

  if (!response.ok) {
    let bodyText = "";
    try {
      bodyText = await response.text();
    } catch {
      bodyText = "";
    }
    cleanup();
    const message = redactSecrets(String(extractUpstreamError(bodyText)).slice(0, 500), [provider.apiKey]);
    const authFailed = response.status === 401 || response.status === 403;
    throw new AppError(
      authFailed ? 401 : 502,
      authFailed ? "UPSTREAM_AUTH_FAILED" : "UPSTREAM_HTTP_ERROR",
      authFailed
        ? `模型接口拒绝了请求（HTTP ${response.status}），请检查 API Key 和模型权限。${message ? ` ${message}` : ""}`.trim()
        : `模型接口返回 HTTP ${response.status}。${message ? ` ${message}` : ""}`.trim(),
      { upstreamStatus: response.status }
    );
  }

  const contentType = response.headers.get("content-type") || "";
  if (!/text\/event-stream/i.test(contentType)) {
    const text = await response.text();
    cleanup();
    try {
      const json = JSON.parse(text);
      return {
        ...normalizeCompletion(json, provider),
        latencyMs: Date.now() - startedAt
      };
    } catch {
      throw new AppError(502, "UPSTREAM_INVALID_RESPONSE", "模型接口没有返回有效的事件流或 JSON。");
    }
  }

  if (!response.body) {
    cleanup();
    throw new AppError(502, "UPSTREAM_INVALID_RESPONSE", "模型接口没有返回可读取的事件流。");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let reasoning = "";
  let model = provider.model;
  let finishReason = null;
  let usage = null;
  let streamDone = false;

  const consumeData = async (rawData) => {
    const data = rawData.trim();
    if (!data) return;
    if (data === "[DONE]") {
      streamDone = true;
      return;
    }
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    if (json.model) model = json.model;
    if (json.usage) usage = json.usage;
    const choice = Array.isArray(json.choices) ? json.choices[0] : null;
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || choice.message;
    if (!delta) return;
    const piece = extractMessageText(delta.content);
    if (piece) {
      content += piece;
      if (typeof onDelta === "function") await onDelta(piece);
    }
    const reasoningPiece = extractMessageText(delta.reasoning_content);
    if (reasoningPiece) reasoning += reasoningPiece;
  };

  try {
    while (!streamDone) {
      const { value, done } = await reader.read();
      if (done) break;
      armIdleTimer();
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
        buffer = buffer.slice(newlineIndex + 1);
        if (line.startsWith("data:")) {
          await consumeData(line.slice(5));
          if (streamDone) break;
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }
    if (!streamDone && buffer.trim().startsWith("data:")) {
      await consumeData(buffer.trim().slice(5));
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (totalTimedOut) throw new AppError(504, "UPSTREAM_TIMEOUT", "模型响应超时，已中止本次生成。");
    if (idleTimedOut) throw new AppError(504, "UPSTREAM_TIMEOUT", "模型长时间没有输出，已中止本次生成。");
    throw new AppError(502, "UPSTREAM_UNREACHABLE", "模型接口连接中断，请稍后重试。");
  } finally {
    cleanup();
    try {
      await reader.cancel();
    } catch {
      // 已关闭的流无需再次取消。
    }
  }

  return {
    providerId: provider.id,
    model,
    content,
    reasoning,
    finishReason,
    usage,
    latencyMs: Date.now() - startedAt
  };
}

export async function listModels(provider) {
  if (provider.authRequired && !provider.apiKey) {
    throw new AppError(400, "API_KEY_MISSING", "尚未配置 API Key，请先保存 Key 再获取可用模型。");
  }

  const startedAt = Date.now();
  const { json } = await requestJson(endpointFor(provider, "models"), {
    method: "GET",
    headers: authHeaders(provider)
  }, {
    timeoutMs: DEFAULT_TEST_TIMEOUT_MS,
    apiKey: provider.apiKey,
    purpose: "models"
  });

  const rawModels = Array.isArray(json)
    ? json
    : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.models)
        ? json.models
        : [];
  const models = [];
  const seen = new Set();
  for (const item of rawModels) {
    const id = typeof item === "string"
      ? item
      : typeof item?.id === "string"
        ? item.id
        : typeof item?.model_id === "string"
          ? item.model_id
          : typeof item?.model === "string"
            ? item.model
            : typeof item?.name === "string"
              ? item.name
              : "";
    const normalized = id.trim();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    models.push(normalized);
  }
  if (!models.length) {
    throw new AppError(502, "NO_MODELS", "模型接口已响应，但没有返回可用的模型列表。");
  }

  return {
    ok: true,
    providerId: provider.id,
    currentModel: provider.model,
    models,
    latencyMs: Date.now() - startedAt
  };
}

export async function test(provider) {
  if (provider.authRequired && !provider.apiKey) {
    throw new AppError(400, "API_KEY_MISSING", "尚未配置 API Key，请先在模型配置页保存。");
  }

  const startedAt = Date.now();
  const result = await chat(provider, [
    { role: "user", content: "请只回复两个字母：OK" }
  ], {
    temperature: 0,
    maxTokens: 64,
    timeoutMs: DEFAULT_TEST_TIMEOUT_MS
  });
  const reply = result.content.trim().slice(0, 160);

  return {
    ok: true,
    providerId: provider.id,
    model: result.model,
    latencyMs: Date.now() - startedAt,
    reply: reply || (result.reasoning ? "（连接成功，模型返回了思考内容，未返回正文）" : "（连接成功，但返回内容为空）"),
    finishReason: result.finishReason,
    usage: result.usage
  };
}
