import { AppError, redactSecrets } from "../errors.mjs";
import { normalizeOpenAIBaseUrl } from "../openai-endpoints.mjs";

const SPEECH_TIMEOUT_MS = 120_000;

async function readError(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return payload?.error?.message || payload?.error || `上游返回 HTTP ${response.status}`;
}

export async function synthesize(provider, { input, voice, speed = 1 } = {}) {
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) {
    throw new AppError(400, "INVALID_TTS_INPUT", "配音文本不能为空。");
  }
  if (!provider.model) {
    throw new AppError(400, "MODEL_NOT_CONFIGURED", "文本模型语音合成缺少模型 ID。");
  }
  const baseUrl = normalizeOpenAIBaseUrl(provider.baseUrl, { appendV1: true });
  if (!baseUrl) {
    throw new AppError(400, "PROVIDER_NOT_CONFIGURED", "文本模型语音合成缺少接口地址。");
  }
  const selectedVoice = voice || provider.options?.voice || "alloy";
  const headers = { "Content-Type": "application/json" };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPEECH_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, "")}/audio/speech`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: provider.model,
        input: text,
        voice: selectedVoice,
        speed
      }),
      signal: controller.signal
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new AppError(504, "TEXT_MODEL_SPEECH_TIMEOUT", "文本模型语音合成超时。");
    }
    throw new AppError(502, "TEXT_MODEL_SPEECH_UNREACHABLE", "无法连接文本模型语音合成接口。", {
      cause: error?.cause?.code || error?.name || "network_error"
    });
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const message = redactSecrets(String(await readError(response)).slice(0, 500), [provider.apiKey]);
    throw new AppError(
      502,
      "TEXT_MODEL_SPEECH_FAILED",
      `文本模型 ${provider.model} 语音合成失败（HTTP ${response.status}）${message ? `：${message}` : "。"}`,
      { upstreamStatus: response.status }
    );
  }
  const contentType = response.headers.get("content-type") || "";
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length || !/^audio\//i.test(contentType)) {
    throw new AppError(502, "TEXT_MODEL_SPEECH_INVALID_AUDIO", "文本模型没有返回有效音频。");
  }
  return {
    audio,
    contentType,
    voice: selectedVoice,
    model: provider.model,
    latencyMs: Date.now() - startedAt
  };
}
