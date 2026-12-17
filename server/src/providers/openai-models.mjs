import { AppError } from "../errors.mjs";
import { normalizeOpenAIBaseUrl } from "../openai-endpoints.mjs";
import { videoSiteRoot } from "../video-endpoints.mjs";
import { listModels as listOpenAIModels } from "./openai-chat.mjs";

function providerKindNoun(provider) {
  if (provider.kind === "tts") return "语音";
  if (provider.kind === "video") return "视频";
  return "模型";
}

function modelListProvider(provider) {
  if (provider.kind === "video") {
    const siteRoot = videoSiteRoot(provider.baseUrl);
    if (!siteRoot) {
      throw new AppError(400, "PROVIDER_NOT_CONFIGURED", "视频接口尚未填写站点根地址。");
    }
    return { ...provider, baseUrl: `${siteRoot}/v1` };
  }
  if (!provider.baseUrl) {
    throw new AppError(400, "PROVIDER_NOT_CONFIGURED", `尚未填写${providerKindNoun(provider)}接口 Base URL。`);
  }
  const baseUrl = normalizeOpenAIBaseUrl(provider.baseUrl, { appendV1: provider.kind === "tts" });
  if (!baseUrl) {
    throw new AppError(400, "INVALID_BASE_URL", "接口 Base URL 无效。");
  }
  return { ...provider, baseUrl };
}

export async function listModels(provider) {
  return listOpenAIModels(modelListProvider(provider));
}

export async function test(provider) {
  const kindNoun = providerKindNoun(provider);
  if (!provider.model) {
    throw new AppError(400, "MODEL_NOT_CONFIGURED", `请先获取并选择${kindNoun}模型，或手动填写${kindNoun}模型 ID。`);
  }

  const result = await listModels(provider);
  const modelListed = result.models.includes(provider.model);
  const availableModels = result.models.length;

  if (!modelListed) {
    return {
      ok: true,
      providerId: provider.id,
      model: provider.model,
      latencyMs: result.latencyMs,
      availableModels,
      modelListed: false,
      reply: `接口可访问，但 /v1/models 返回的 ${availableModels} 个模型里没有 ${provider.model}。如果这是按文档填写的${kindNoun}模型 ID，可以先保存；该模型的调用权限需要在实际生成时验证。`,
      warning: `所选模型不在当前 Key 的 /v1/models 列表中；接口可访问，但无法在不发起${kindNoun}生成的情况下确认该模型权限。`
    };
  }

  return {
    ok: true,
    providerId: provider.id,
    model: provider.model,
    latencyMs: result.latencyMs,
    availableModels,
    modelListed: true,
    reply: `接口可访问，模型 ${provider.model} 在可用列表中`,
    warning: null
  };
}
