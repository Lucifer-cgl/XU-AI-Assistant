import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, normalizeSecret, validateBaseUrl } from "./errors.mjs";
import { normalizeOpenAIBaseUrl } from "./openai-endpoints.mjs";
import { VIDEO_PROTOCOLS, normalizeVideoEndpoint } from "./video-endpoints.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CONFIG_PATH = path.resolve(MODULE_DIR, "../config/providers.default.json");
export const CONFIG_FILE_NAME = "providers.local.json";
export const SETTINGS_FILE_NAME = "settings.local.json";
export const LOCATION_FILE_NAME = "location.json";

const ENV_KEY_NAMES = {
  "xmu-text": "XMU_API_KEY"
};

const ADAPTERS_BY_KIND = {
  text: new Set(["openai-chat"]),
  video: new Set(["openai-models"]),
  tts: new Set(["openai-models", "local-tts"])
};

export function resolveDataDir({ env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  if (env.XU_ASSISTANT_DATA_DIR) return path.resolve(env.XU_ASSISTANT_DATA_DIR);
  if (platform === "win32") {
    return path.join(env.LOCALAPPDATA || path.join(homedir, "AppData", "Local"), "XU-AI-Assistant");
  }
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, "xu-ai-assistant");
  return path.join(homedir, ".config", "xu-ai-assistant");
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function isDirectory(target) {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

export async function resolveEffectiveDataDir({ env = process.env, platform = process.platform, homedir = os.homedir() } = {}) {
  const bootstrapDir = resolveDataDir({ env, platform, homedir });
  if (env.XU_ASSISTANT_DATA_DIR) {
    return {
      dataDir: bootstrapDir,
      bootstrapDir,
      custom: false,
      pointerPath: null,
      fromEnvironment: true
    };
  }
  const pointerPath = path.join(bootstrapDir, LOCATION_FILE_NAME);
  const pointer = await readJsonFile(pointerPath, { optional: true });
  if (isPlainObject(pointer) && typeof pointer.dataDir === "string" && path.isAbsolute(pointer.dataDir)) {
    const dataDir = path.resolve(pointer.dataDir);
    if (await isDirectory(dataDir)) {
      return {
        dataDir,
        bootstrapDir,
        custom: dataDir !== bootstrapDir,
        pointerPath,
        fromEnvironment: false
      };
    }
  }
  return {
    dataDir: bootstrapDir,
    bootstrapDir,
    custom: false,
    pointerPath,
    fromEnvironment: false
  };
}

function normalizeModel(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new AppError(400, "INVALID_MODEL", "模型 id 不能为空。");
  }
  if (value.trim().length > 200) {
    throw new AppError(400, "INVALID_MODEL", "模型 id 过长。");
  }
  return value.trim();
}

async function readJsonFile(filePath, { optional = false } = {}) {
  let source;
  try {
    source = await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT" && optional) return null;
    if (error?.code === "ENOENT") {
      throw new AppError(500, "CONFIG_MISSING", `找不到模型配置文件：${filePath}`);
    }
    throw new AppError(500, "CONFIG_READ_FAILED", `无法读取模型配置文件：${filePath}`);
  }

  try {
    return JSON.parse(source);
  } catch {
    throw new AppError(500, "CONFIG_INVALID", `模型配置文件不是有效的 JSON：${filePath}`);
  }
}

function validateDefaults(defaults) {
  if (!isPlainObject(defaults) || !Array.isArray(defaults.providers) || !isPlainObject(defaults.roles)) {
    throw new AppError(500, "CONFIG_INVALID", "模型默认配置缺少 providers 或 roles。");
  }
  const ids = new Set();
  for (const provider of defaults.providers) {
    if (!isPlainObject(provider) || typeof provider.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(provider.id)) {
      throw new AppError(500, "CONFIG_INVALID", "模型默认配置中存在无效的 provider id。");
    }
    if (ids.has(provider.id)) {
      throw new AppError(500, "CONFIG_INVALID", `模型默认配置中存在重复的 provider：${provider.id}`);
    }
    ids.add(provider.id);
    const supportedAdapters = ADAPTERS_BY_KIND[provider.kind];
    if (!supportedAdapters || !supportedAdapters.has(provider.adapter)) {
      throw new AppError(500, "CONFIG_INVALID", `当前版本尚不支持默认配置中的 provider 类型：${provider.id}`);
    }
    if (provider.kind === "video" && !VIDEO_PROTOCOLS.has(provider.protocol)) {
      throw new AppError(500, "CONFIG_INVALID", `视频 provider ${provider.id} 缺少有效的 protocol。`);
    }
    if (provider.baseUrl) validateBaseUrl(provider.baseUrl);
    if (provider.model) normalizeModel(provider.model);
  }
  if (!isPlainObject(defaults.roleKinds)) {
    throw new AppError(500, "CONFIG_INVALID", "模型默认配置缺少 roleKinds。");
  }
  for (const [role, providerId] of Object.entries(defaults.roles)) {
    if (!ids.has(providerId)) {
      throw new AppError(500, "CONFIG_INVALID", `默认角色 ${role} 指向了不存在的 provider：${providerId}`);
    }
    const expectedKind = defaults.roleKinds[role];
    const provider = defaults.providers.find((item) => item.id === providerId);
    if (!expectedKind || provider.kind !== expectedKind) {
      throw new AppError(500, "CONFIG_INVALID", `默认角色 ${role} 的 provider 类型不匹配。`);
    }
  }
  if (!isPlainObject(defaults.roleLabels)) {
    throw new AppError(500, "CONFIG_INVALID", "模型默认配置缺少 roleLabels。");
  }
}

function publicProvider(provider) {
  return {
    id: provider.id,
    label: provider.label,
    kind: provider.kind,
    adapter: provider.adapter,
    description: provider.description || "",
    enabled: Boolean(provider.enabled),
    protocol: provider.protocol || null,
    baseUrl: provider.baseUrl,
    model: provider.model,
    authRequired: Boolean(provider.authRequired),
    apiKeyConfigured: Boolean(provider.apiKey),
    apiKeySource: provider.apiKeySource || "none",
    apiKeyEnv: provider.apiKeyEnv || null,
    custom: Boolean(provider.custom)
  };
}

export class ConfigStore {
  constructor({ defaultsPath = DEFAULT_CONFIG_PATH, dataDir = resolveDataDir(), env = process.env } = {}) {
    this.defaultsPath = defaultsPath;
    this.dataDir = dataDir;
    this.configPath = path.join(dataDir, CONFIG_FILE_NAME);
    this.settingsPath = path.join(dataDir, SETTINGS_FILE_NAME);
    this.env = env;
  }

  async readSettings() {
    const settings = await readJsonFile(this.settingsPath, { optional: true });
    if (!settings) return {};
    if (!isPlainObject(settings)) {
      throw new AppError(500, "SETTINGS_INVALID", "本地设置文件结构不正确。");
    }
    return settings;
  }

  async writeSettings(settings) {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    const target = this.settingsPath;
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    const payload = `${JSON.stringify(settings, null, 2)}\n`;
    await writeFile(temporary, payload, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
    try {
      await chmod(target, 0o600);
    } catch {
      // Windows 上 chmod 不能表达权限；设置目录仍位于当前用户目录。
    }
  }

  async getWorkspaceDir() {
    const settings = await this.readSettings();
    return typeof settings.workspaceDir === "string" && settings.workspaceDir.trim()
      ? settings.workspaceDir.trim()
      : null;
  }

  async setWorkspaceDir(workspaceDir) {
    const settings = await this.readSettings();
    if (typeof workspaceDir === "string" && workspaceDir.trim()) {
      settings.workspaceDir = workspaceDir.trim();
    } else {
      delete settings.workspaceDir;
    }
    await this.writeSettings(settings);
    return this.getWorkspaceDir();
  }

  relocateDataDir(newDataDir) {
    this.dataDir = path.resolve(newDataDir);
    this.configPath = path.join(this.dataDir, CONFIG_FILE_NAME);
    this.settingsPath = path.join(this.dataDir, SETTINGS_FILE_NAME);
  }

  async loadDefaults() {
    if (!this._defaults) {
      const defaults = await readJsonFile(this.defaultsPath);
      validateDefaults(defaults);
      this._defaults = defaults;
    }
    return clone(this._defaults);
  }

  async readStore() {
    const stored = await readJsonFile(this.configPath, { optional: true });
    if (!stored) return { version: 1, providers: {}, roles: {} };
    if (!isPlainObject(stored)) {
      throw new AppError(500, "CONFIG_INVALID", "本地配置文件结构不正确。");
    }
    return {
      ...stored,
      providers: isPlainObject(stored.providers) ? stored.providers : {},
      roles: isPlainObject(stored.roles) ? stored.roles : {}
    };
  }

  async writeStore(store) {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    const target = this.configPath;
    const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
    const payload = `${JSON.stringify(store, null, 2)}\n`;
    await writeFile(temporary, payload, { encoding: "utf8", mode: 0o600 });
    await rename(temporary, target);
    try {
      await chmod(target, 0o600);
    } catch {
      // Windows 上 chmod 不能表达权限；配置目录仍位于当前用户目录。
    }
  }

  mergeProvider(base, override) {
    const merged = clone(base);
    const local = isPlainObject(override) ? override : {};
    if (typeof local.baseUrl === "string" && local.baseUrl.trim()) merged.baseUrl = local.baseUrl.trim();
    if (typeof local.protocol === "string" && local.protocol.trim()) merged.protocol = local.protocol.trim();
    if (typeof local.model === "string" && local.model.trim()) merged.model = local.model.trim();
    if (typeof local.enabled === "boolean") merged.enabled = local.enabled;
    if (isPlainObject(local.options)) {
      merged.options = {
        ...(merged.options || {}),
        ...local.options
      };
    }
    if (typeof local.apiKey === "string" && local.apiKey.trim()) merged.apiKey = local.apiKey.trim();

    if (merged.kind === "video" && merged.baseUrl) {
      const normalized = normalizeVideoEndpoint(merged.baseUrl);
      if (normalized) {
        merged.baseUrl = normalized.siteRoot;
        if (normalized.protocol) merged.protocol = normalized.protocol;
      }
    } else if (merged.baseUrl) {
      const normalized = normalizeOpenAIBaseUrl(merged.baseUrl, { appendV1: merged.kind === "tts" });
      if (normalized) merged.baseUrl = normalized;
    }

    const envName = ENV_KEY_NAMES[base.id];
    const environmentKey = envName && envName in this.env ? String(this.env[envName] || "").trim() : "";
    if (environmentKey) {
      merged.apiKey = environmentKey;
      merged.apiKeySource = "environment";
      merged.apiKeyEnv = envName;
    } else if (merged.apiKey) {
      merged.apiKeySource = "local";
      merged.apiKeyEnv = null;
    } else {
      delete merged.apiKey;
      merged.apiKeySource = "none";
      merged.apiKeyEnv = null;
    }
    return merged;
  }

  async loadEffective() {
    const defaults = await this.loadDefaults();
    const store = await this.readStore();
    const providerOverrides = isPlainObject(store.providers) ? store.providers : {};
    const defaultIds = new Set(defaults.providers.map((provider) => provider.id));
    const providers = defaults.providers.map((provider) => this.mergeProvider(provider, providerOverrides[provider.id]));
    for (const [providerId, override] of Object.entries(providerOverrides)) {
      if (defaultIds.has(providerId) || !isPlainObject(override) || override.kind !== "text") continue;
      const base = {
        id: providerId,
        label: override.label || "文本模型",
        kind: "text",
        adapter: "openai-chat",
        description: override.description || "",
        enabled: true,
        authRequired: true,
        baseUrl: "",
        model: "",
        options: {}
      };
      providers.push({ ...this.mergeProvider(base, override), custom: true });
    }

    const knownRoles = new Set(Object.keys(defaults.roles));
    const providerById = new Map(providers.map((provider) => [provider.id, provider]));
    const roles = { ...defaults.roles };
    for (const [role, providerId] of Object.entries(store.roles)) {
      const provider = providerById.get(providerId);
      if (knownRoles.has(role) && provider && provider.kind === defaults.roleKinds[role]) {
        roles[role] = providerId;
      }
    }

    return {
      version: defaults.version ?? 1,
      providers,
      roles,
      roleKinds: clone(defaults.roleKinds),
      roleLabels: clone(defaults.roleLabels)
    };
  }

  async getPublicConfig() {
    const config = await this.loadEffective();
    return {
      dataPath: this.configPath,
      providers: config.providers.map(publicProvider),
      roles: config.roles,
      roleKinds: config.roleKinds,
      roleLabels: config.roleLabels
    };
  }

  findProvider(config, providerId) {
    const provider = config.providers.find((item) => item.id === providerId);
    if (!provider) throw new AppError(404, "PROVIDER_NOT_FOUND", `找不到模型：${providerId}`);
    return provider;
  }

  async createProvider({ kind = "text", label = "", baseUrl = "", model = "", apiKey = "", description = "" } = {}) {
    if (kind !== "text") {
      throw new AppError(400, "UNSUPPORTED_PROVIDER_KIND", "当前只支持新增文本模型。");
    }
    const defaults = await this.loadDefaults();
    const store = await this.readStore();
    const defaultIds = new Set(defaults.providers.map((provider) => provider.id));
    const customCount = Object.entries(store.providers).filter(([providerId, provider]) => {
      return !defaultIds.has(providerId) && isPlainObject(provider) && provider.kind === "text";
    }).length;
    const nextLabel = String(label || "").trim() || `文本模型 ${customCount + 2}`;
    if (nextLabel.length > 60) {
      throw new AppError(400, "INVALID_LABEL", "模型名称过长。");
    }
    let providerId;
    do {
      providerId = `text-${randomUUID().slice(0, 8)}`;
    } while (defaultIds.has(providerId) || isPlainObject(store.providers[providerId]));
    const saved = {
      kind: "text",
      adapter: "openai-chat",
      label: nextLabel,
      description: description || "自定义文本模型。可以添加多个，并在任务分配中切换使用。",
      enabled: true,
      authRequired: true,
      baseUrl: baseUrl ? validateBaseUrl(baseUrl) : "",
      model: model ? normalizeModel(model) : "",
      options: {
        temperature: 0.2,
        maxTokens: 1600,
        extraBody: { thinking: { type: "disabled" } }
      }
    };
    if (apiKey) saved.apiKey = normalizeSecret(apiKey);
    await this.writeStore({
      ...store,
      providers: { ...store.providers, [providerId]: saved }
    });
    const updated = this.findProvider(await this.loadEffective(), providerId);
    return publicProvider(updated);
  }

  async deleteProvider(providerId) {
    const defaults = await this.loadDefaults();
    if (defaults.providers.some((provider) => provider.id === providerId)) {
      throw new AppError(400, "CANNOT_DELETE_DEFAULT_PROVIDER", "默认模型不能删除，只能停用或修改。");
    }
    const store = await this.readStore();
    const custom = store.providers[providerId];
    if (!isPlainObject(custom) || custom.kind !== "text") {
      throw new AppError(404, "PROVIDER_NOT_FOUND", `找不到自定义模型：${providerId}`);
    }
    const config = await this.loadEffective();
    const usedRoles = Object.entries(config.roles)
      .filter(([, selectedId]) => selectedId === providerId)
      .map(([role]) => config.roleLabels?.[role] || role);
    if (usedRoles.length) {
      throw new AppError(409, "PROVIDER_IN_USE", `请先在任务分配中切换以下角色，再删除这个模型：${usedRoles.join("、")}`);
    }
    const providers = { ...store.providers };
    delete providers[providerId];
    await this.writeStore({ ...store, providers });
    return { deletedId: providerId };
  }

  async updateProvider(providerId, patch = {}) {
    if ("apiKey" in patch && patch.clearApiKey === true) {
      throw new AppError(400, "INVALID_PATCH", "不能同时设置和清除 API Key。");
    }

    const current = this.findProvider(await this.loadEffective(), providerId);
    const store = await this.readStore();
    const providers = { ...store.providers };
    const next = { ...(isPlainObject(providers[providerId]) ? providers[providerId] : {}) };
    let changed = false;

    if ("baseUrl" in patch) {
      next.baseUrl = validateBaseUrl(patch.baseUrl);
      changed = true;
    }
    if ("model" in patch) {
      next.model = normalizeModel(patch.model);
      changed = true;
    }
    if ("enabled" in patch) {
      if (typeof patch.enabled !== "boolean") {
        throw new AppError(400, "INVALID_ENABLED", "enabled 必须是布尔值。");
      }
      next.enabled = patch.enabled;
      changed = true;
    }
    if ("protocol" in patch) {
      if (current.kind !== "video") {
        throw new AppError(400, "INVALID_PROTOCOL", "只有视频模型可以设置视频协议。");
      }
      if (typeof patch.protocol !== "string" || !VIDEO_PROTOCOLS.has(patch.protocol)) {
        throw new AppError(400, "INVALID_PROTOCOL", "视频协议只能是 generic、seedance 或 kling。");
      }
      next.protocol = patch.protocol;
      changed = true;
    }
    if ("apiKey" in patch) {
      if (current.apiKeySource === "environment") {
        throw new AppError(409, "API_KEY_MANAGED_BY_ENV", `API Key 由环境变量 ${current.apiKeyEnv} 提供，不能在界面修改。`);
      }
      next.apiKey = normalizeSecret(patch.apiKey);
      changed = true;
    }
    if (patch.clearApiKey === true) {
      if (current.apiKeySource === "environment") {
        throw new AppError(409, "API_KEY_MANAGED_BY_ENV", `API Key 由环境变量 ${current.apiKeyEnv} 提供，不能在界面清除。`);
      }
      delete next.apiKey;
      changed = true;
    }
    if (current.kind === "video" && (next.baseUrl || current.baseUrl)) {
      const normalized = normalizeVideoEndpoint(next.baseUrl || current.baseUrl);
      if (normalized) {
        if (next.baseUrl !== normalized.siteRoot) {
          next.baseUrl = normalized.siteRoot;
          changed = true;
        }
        if (normalized.protocol && next.protocol !== normalized.protocol) {
          next.protocol = normalized.protocol;
          changed = true;
        }
      }
    } else if (current.kind !== "video" && (next.baseUrl || current.baseUrl)) {
      const normalized = normalizeOpenAIBaseUrl(next.baseUrl || current.baseUrl, {
        appendV1: current.kind === "tts"
      });
      if (normalized && next.baseUrl !== normalized) {
        next.baseUrl = normalized;
        changed = true;
      }
    }

    if (!changed) {
      throw new AppError(400, "NO_CHANGES", "没有可保存的修改。");
    }

    if (Object.keys(next).length > 0) providers[providerId] = next;
    else delete providers[providerId];
    await this.writeStore({ ...store, providers });

    const updated = this.findProvider(await this.loadEffective(), providerId);
    return publicProvider(updated);
  }

  async updateRoles(roleUpdates) {
    if (!isPlainObject(roleUpdates)) {
      throw new AppError(400, "INVALID_ROLES", "roles 必须是对象。");
    }
    const defaults = await this.loadDefaults();
    const config = await this.loadEffective();
    const nextRoles = { ...config.roles };

    for (const [role, providerId] of Object.entries(roleUpdates)) {
      if (!(role in defaults.roles)) {
        throw new AppError(400, "INVALID_ROLES", `未知的任务角色：${role}`);
      }
      if (typeof providerId !== "string" || !providerId) {
        throw new AppError(400, "INVALID_ROLES", `角色 ${role} 的 provider 不能为空。`);
      }
      const provider = config.providers.find((item) => item.id === providerId);
      if (!provider) {
        throw new AppError(400, "INVALID_ROLES", `角色 ${role} 指向了不存在的 provider：${providerId}`);
      }
      const expectedKind = defaults.roleKinds[role] || "text";
      if (provider.kind !== expectedKind) {
        throw new AppError(400, "INVALID_ROLES", `角色 ${role} 需要 ${expectedKind} 模型。`);
      }
      if (!provider.enabled) {
        throw new AppError(400, "INVALID_ROLES", `模型 ${provider.label} 已被停用，不能分配给任务。`);
      }
      nextRoles[role] = providerId;
    }

    const store = await this.readStore();
    await this.writeStore({ ...store, roles: nextRoles });
    return nextRoles;
  }

  async resolveTtsProvider({ providerId = null } = {}) {
    const config = await this.loadEffective();
    const selectedId = providerId || config.roles.tts;
    const provider = this.findProvider(config, selectedId);
    if (provider.kind !== "tts") {
      throw new AppError(400, "UNSUPPORTED_PROVIDER_KIND", "语音角色需要 TTS 模型。");
    }
    if (!provider.enabled) {
      throw new AppError(409, "PROVIDER_DISABLED", `语音模型 ${provider.label} 已被停用。`);
    }
    if (!provider.baseUrl) {
      throw new AppError(400, "MODEL_NOT_CONFIGURED", "尚未填写语音合成服务地址。");
    }
    if (provider.authRequired && !provider.apiKey) {
      throw new AppError(400, "API_KEY_MISSING", "语音合成接口尚未配置 API Key。");
    }
    return provider;
  }

  async resolveChatProvider({ role = "chat", providerId = null } = {}) {
    const defaults = await this.loadDefaults();
    if (!(role in defaults.roles)) {
      throw new AppError(400, "INVALID_ROLE", `未知的任务角色：${role}`);
    }
    if ((defaults.roleKinds[role] || "text") !== "text") {
      throw new AppError(400, "UNSUPPORTED_PROVIDER_KIND", `聊天接口只接受文本角色，${role} 不是文本角色。`);
    }
    const config = await this.loadEffective();
    const selectedId = providerId || config.roles[role];
    const provider = this.findProvider(config, selectedId);
    if (provider.kind !== "text") {
      throw new AppError(400, "UNSUPPORTED_PROVIDER_KIND", `角色 ${role} 需要文本模型。`);
    }
    if (!provider.enabled) {
      throw new AppError(409, "PROVIDER_DISABLED", `模型 ${provider.label} 已被停用。`);
    }
    if (!provider.baseUrl) {
      throw new AppError(400, "MODEL_NOT_CONFIGURED", "尚未填写 Base URL，请先在模型配置页完成接口配置。");
    }
    if (!provider.model) {
      throw new AppError(400, "MODEL_NOT_CONFIGURED", "尚未选择模型，请先在模型配置页获取并选择可用模型。");
    }
    if (provider.authRequired && !provider.apiKey) {
      throw new AppError(400, "API_KEY_MISSING", "所选模型尚未配置 API Key，请先在模型配置页保存。");
    }
    return provider;
  }
}
