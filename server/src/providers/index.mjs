import { AppError } from "../errors.mjs";
import * as localTts from "./local-tts.mjs";
import * as openaiChat from "./openai-chat.mjs";
import * as openaiModels from "./openai-models.mjs";
import * as openaiSpeech from "./openai-speech.mjs";

const adapters = new Map([
  ["openai-chat", openaiChat],
  ["openai-models", openaiModels],
  ["openai-speech", openaiSpeech],
  ["local-tts", localTts]
]);

export const supportedAdapterNames = [...adapters.keys()];

function getAdapter(provider) {
  const adapter = adapters.get(provider.adapter);
  if (!adapter) {
    throw new AppError(500, "ADAPTER_NOT_FOUND", `找不到模型适配器：${provider.adapter || "未设置"}`);
  }
  return adapter;
}

export async function chatWithProvider(provider, messages, options = {}) {
  const adapter = getAdapter(provider);
  if (typeof adapter.chat !== "function") {
    throw new AppError(400, "CHAT_UNSUPPORTED", `适配器 ${provider.adapter} 不支持聊天调用。`);
  }
  return adapter.chat(provider, messages, options);
}

export async function synthesizeWithProvider(provider, options = {}) {
  const adapter = getAdapter(provider);
  if (typeof adapter.synthesize !== "function") {
    throw new AppError(400, "TTS_UNSUPPORTED", `适配器 ${provider.adapter} 不支持语音合成。`);
  }
  return adapter.synthesize(provider, options);
}

export async function streamChatWithProvider(provider, messages, options = {}, onDelta) {
  const adapter = getAdapter(provider);
  if (typeof adapter.streamChat !== "function") {
    throw new AppError(400, "STREAM_UNSUPPORTED", `适配器 ${provider.adapter} 不支持流式聊天。`);
  }
  return adapter.streamChat(provider, messages, options, onDelta);
}

export async function testProviderConnection(provider) {
  return getAdapter(provider).test(provider);
}

export async function listProviderModels(provider) {
  const adapter = getAdapter(provider);
  if (typeof adapter.listModels !== "function") {
    throw new AppError(400, "MODEL_LIST_UNSUPPORTED", `适配器 ${provider.adapter} 不支持获取模型列表。`);
  }
  return adapter.listModels(provider);
}
