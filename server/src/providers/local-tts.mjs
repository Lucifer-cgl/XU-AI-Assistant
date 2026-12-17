import { AppError } from "../errors.mjs";
import { normalizeOpenAIBaseUrl } from "../openai-endpoints.mjs";

const HEALTH_TIMEOUT_MS = 5_000;
const SPEECH_TIMEOUT_MS = 120_000;

function localEndpoints(provider) {
  const baseUrl = normalizeOpenAIBaseUrl(provider.baseUrl, { appendV1: true });
  if (!baseUrl) {
    throw new AppError(400, "PROVIDER_NOT_CONFIGURED", "本机配音服务地址无效。");
  }
  const origin = new URL(baseUrl).origin;
  return {
    baseUrl,
    healthUrl: `${origin}/health`,
    speechUrl: `${baseUrl}/audio/speech`
  };
}

async function readError(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return payload?.error?.message || payload?.error || `本机配音服务返回 HTTP ${response.status}。`;
}

async function fetchWithTimeout(url, init, timeoutMs, timeoutMessage) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AppError(504, "LOCAL_TTS_TIMEOUT", timeoutMessage);
    }
    throw new AppError(502, "LOCAL_TTS_UNREACHABLE", "无法连接本机 Kokoro 配音服务，请先启动 E:\\AI-Models 的“03 配音 Kokoro - 8092”快捷方式。");
  } finally {
    clearTimeout(timer);
  }
}

async function readHealth(provider) {
  const { healthUrl } = localEndpoints(provider);
  const response = await fetchWithTimeout(healthUrl, { method: "GET" }, HEALTH_TIMEOUT_MS, "本机 Kokoro 健康检查超时。");
  if (!response.ok) {
    throw new AppError(502, "LOCAL_TTS_UNAVAILABLE", `本机配音健康检查失败：${await readError(response)}`);
  }
  let health;
  try {
    health = await response.json();
  } catch {
    throw new AppError(502, "LOCAL_TTS_INVALID_RESPONSE", "本机配音服务返回的不是有效 JSON。");
  }
  if (!health?.ok || health.mode !== "tts") {
    throw new AppError(502, "LOCAL_TTS_UNAVAILABLE", "当前端口上的服务不是 Kokoro 配音服务。");
  }
  return health;
}

export async function synthesize(provider, { input, voice = provider.options?.voice, speed = 1 } = {}) {
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) {
    throw new AppError(400, "INVALID_TTS_INPUT", "配音文本不能为空。");
  }

  const health = await readHealth(provider);
  const selectedVoice = voice || health.voices?.[0] || "zf_001";
  const { speechUrl } = localEndpoints(provider);
  const startedAt = Date.now();
  const response = await fetchWithTimeout(speechUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: provider.model || "kokoro",
      input: text,
      voice: selectedVoice,
      speed
    })
  }, SPEECH_TIMEOUT_MS, "本机 Kokoro 生成语音超时。");
  if (!response.ok) {
    throw new AppError(502, "LOCAL_TTS_FAILED", `本机配音生成失败：${await readError(response)}`);
  }
  const contentType = response.headers.get("content-type") || "";
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length || !/^audio\//i.test(contentType)) {
    throw new AppError(502, "LOCAL_TTS_INVALID_AUDIO", "本机配音服务没有返回音频。");
  }
  return {
    audio,
    contentType,
    voice: selectedVoice,
    model: provider.model || "kokoro",
    latencyMs: Date.now() - startedAt,
    voices: Array.isArray(health.voices) ? health.voices : []
  };
}

export async function test(provider) {
  const result = await synthesize(provider, {
    input: "你好，这是本机配音测试。",
    voice: provider.options?.voice
  });
  return {
    ok: true,
    providerId: provider.id,
    model: result.model,
    latencyMs: result.latencyMs,
    reply: `本机 Kokoro 配音可用，已生成测试音频（音色 ${result.voice}）`,
    voice: result.voice,
    voices: result.voices,
    audioBytes: result.audio.length
  };
}
