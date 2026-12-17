const state = {
  config: null,
  providers: new Map(),
  modelLists: new Map(),
  health: null
};

const elements = {
  serviceState: document.querySelector("#service-state"),
  dataPath: document.querySelector("#data-path"),
  providerList: document.querySelector("#provider-list"),
  addTextProvider: document.querySelector("#add-text-provider"),
  providerTemplate: document.querySelector("#provider-template"),
  roleList: document.querySelector("#role-list"),
  saveRoles: document.querySelector("#save-roles"),
  rolesResult: document.querySelector("#roles-result"),
  workspaceDirInput: document.querySelector("#workspace-dir-input"),
  browseWorkspace: document.querySelector("#browse-workspace"),
  saveWorkspace: document.querySelector("#save-workspace"),
  resetWorkspace: document.querySelector("#reset-workspace"),
  workspaceResult: document.querySelector("#workspace-result"),
  folderDialog: document.querySelector("#folder-dialog"),
  folderCurrentPath: document.querySelector("#folder-current-path"),
  folderUp: document.querySelector("#folder-up"),
  folderRoots: document.querySelector("#folder-roots"),
  folderSummary: document.querySelector("#folder-summary"),
  folderList: document.querySelector("#folder-list"),
  folderSelection: document.querySelector("#folder-selection"),
  folderChoose: document.querySelector("#folder-choose"),
  folderCancel: document.querySelector("#folder-cancel"),
  closeFolderDialog: document.querySelector("#close-folder-dialog"),
  workspaceRoot: document.querySelector("#workspace-root"),
  workspaceSessions: document.querySelector("#workspace-sessions"),
  workspaceCache: document.querySelector("#workspace-cache"),
  workspaceLogs: document.querySelector("#workspace-logs"),
  workspaceRecent: document.querySelector("#workspace-recent"),
  toast: document.querySelector("#toast")
};

let toastTimer = null;

init();

async function init() {
  try {
    const [config, health] = await Promise.all([api("/api/config"), api("/api/health")]);
    state.config = config;
    state.health = health;
    state.providers = new Map(config.providers.map((provider) => [provider.id, provider]));
    elements.dataPath.textContent = config.dataPath;
    renderProviders();
    renderRoles();
    applyHealth(health);

    let sessions = [];
    try {
      const result = await api("/api/sessions?limit=8");
      sessions = Array.isArray(result.sessions) ? result.sessions : [];
    } catch {
      sessions = [];
    }
    renderWorkspace(health.storage, sessions);
  } catch (error) {
    elements.serviceState.textContent = "无法连接本地服务";
    elements.serviceState.dataset.state = "offline";
    elements.providerList.replaceChildren(createMessage(`读取模型配置失败：${error.message}。请确认本地服务窗口仍在运行。`));
    elements.saveRoles.disabled = true;
  }
}

async function refreshConfig() {
  const config = await api("/api/config");
  state.config = config;
  state.providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  renderProviders();
  renderRoles();
}

async function addTextProvider() {
  elements.addTextProvider.disabled = true;
  try {
    const result = await api("/api/providers", {
      method: "POST",
      body: { kind: "text" }
    });
    await refreshConfig();
    const card = elements.providerList.querySelector(`[data-provider-id="${result.provider.id}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    showToast(`已添加 ${result.provider.label}，填写 Base URL、API Key 和模型后保存`);
  } catch (error) {
    showToast(`添加失败：${error.message}`, "error");
  } finally {
    elements.addTextProvider.disabled = false;
  }
}

async function deleteProvider(provider) {
  const confirmed = window.confirm(`删除自定义模型“${provider.label}”？已保存的 API Key 也会从本机配置中移除。`);
  if (!confirmed) return;
  try {
    await api(`/api/providers/${encodeURIComponent(provider.id)}`, { method: "DELETE" });
    state.modelLists.delete(provider.id);
    await refreshConfig();
    showToast(`已删除 ${provider.label}`);
  } catch (error) {
    showToast(`删除失败：${error.message}`, "error");
  }
}

async function api(path, { method = "GET", body, allowFailure = false } = {}) {
  const hasBody = body !== undefined;
  const response = await fetch(path, {
    method,
    headers: hasBody ? { "Content-Type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(body) : undefined
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = new Error(payload?.error?.message || `请求失败（HTTP ${response.status}）`);
    error.code = payload?.error?.code;
    error.status = response.status;
    throw error;
  }
  if (payload?.ok === false && !allowFailure) {
    const error = new Error(payload?.error?.message || "请求失败");
    error.code = payload?.error?.code;
    error.status = response.status;
    throw error;
  }
  return payload ?? {};
}

function createMessage(text, className = "loading") {
  const message = document.createElement("p");
  message.className = className;
  message.textContent = text;
  return message;
}

function saveActionLabel(provider) {
  if (provider.adapter === "local-tts") return "检查本机配音";
  return provider.kind === "text" ? "保存并测试" : "保存并检查";
}

function providerStateLabel(provider) {
  if (!provider.enabled) return { text: "已停用", state: "disabled" };
  if (!provider.baseUrl) return { text: "未填地址", state: "missing" };
  if (provider.authRequired && !provider.apiKeyConfigured) return { text: "未填 Key", state: "missing" };
  if (!provider.model) return { text: provider.kind === "text" ? "未选模型" : "未填模型 ID", state: "missing" };
  return { text: "已配置", state: "ready" };
}

function kindLabel(kind) {
  return { text: "文本", video: "视频", image: "图片", tts: "语音" }[kind] || kind || "模型";
}

function usesManualModel(provider) {
  return provider.kind !== "text";
}

function providerKindNoun(provider) {
  return { video: "视频", tts: "语音", image: "图片" }[provider.kind] || "模型";
}

function textModelIds() {
  return new Set((state.config?.providers || [])
    .filter((provider) => provider.kind === "text" && provider.model)
    .map((provider) => provider.model));
}

function modelTypeConflict(provider) {
  return provider.kind !== "text" && Boolean(provider.model) && textModelIds().has(provider.model);
}

function renderProviders() {
  const providers = state.config?.providers || [];
  if (!providers.length) {
    elements.providerList.replaceChildren(createMessage("没有可配置的模型。", "empty"));
    return;
  }

  elements.providerList.replaceChildren(...providers.map((provider) => {
    const card = elements.providerTemplate.content.firstElementChild.cloneNode(true);
    fillProviderCard(card, provider);

    card.querySelector("[data-save-test]").addEventListener("click", () => saveProvider(card, provider, { test: true }));
    card.querySelector("[data-save]").addEventListener("click", () => saveProvider(card, provider, { test: false }));
    card.querySelector("[data-fetch-models]").addEventListener("click", () => fetchProviderModels(card, provider));
    card.querySelector("[data-clear]").addEventListener("click", () => clearProviderKey(card, provider));
    card.querySelector("[data-delete]").addEventListener("click", () => deleteProvider(provider));
    return card;
  }));
}

function fillProviderCard(card, provider) {
  const isVideo = provider.kind === "video";
  const isLocalTts = provider.adapter === "local-tts";
  const isManual = usesManualModel(provider);
  const kindNoun = providerKindNoun(provider);
  card.dataset.providerId = provider.id;
  card.querySelector("[data-kind]").textContent = provider.kind.toUpperCase();
  card.querySelector("[data-label]").textContent = provider.label;
  card.querySelector("[data-description]").textContent = provider.description || "";

  const baseUrlInput = card.querySelector("[data-base-url]");
  card.querySelector("[data-base-url-label]").textContent = isVideo ? "站点根地址" : isLocalTts ? "配音服务地址" : "Base URL";
  baseUrlInput.placeholder = isVideo ? "https://token.xmu.edu.cn" : isLocalTts ? "http://127.0.0.1:8092/v1" : "https://token.xmu.edu.cn/v1";
  card.querySelector("[data-base-url-hint]").textContent = isVideo
    ? "填视频平台站点根地址，例如 https://token.xmu.edu.cn。也可以直接粘贴视频文档里的完整接口地址，系统会自动提取站点根并识别协议。"
    : isLocalTts
      ? "本机 Kokoro 默认地址 http://127.0.0.1:8092/v1；先启动 E:\\AI-Models 的“03 配音 Kokoro - 8092”快捷方式，再点“检查本机配音”。"
      : provider.kind === "tts"
        ? "填写 OpenAI 兼容语音接口 Base URL，例如 https://token.xmu.edu.cn/v1；也可以粘贴 /v1/audio/speech 完整地址，系统会自动取到 /v1。"
        : "填写 OpenAI 兼容接口的 Base URL，通常以 /v1 结尾。";
  baseUrlInput.value = provider.baseUrl || "";

  const protocolField = card.querySelector("[data-protocol-field]");
  protocolField.hidden = !isVideo;
  if (isVideo) {
    card.querySelector("[data-protocol]").value = provider.protocol || "seedance";
  }

  card.querySelector("[data-model-label]").textContent = isManual ? "模型 ID" : "模型";
  const modelSelect = card.querySelector("[data-model]");
  const manualModel = card.querySelector("[data-model-manual]");
  const modelOptions = card.querySelector("[data-model-options]");
  modelSelect.hidden = isManual;
  manualModel.hidden = !isManual;
  if (isManual) {
    manualModel.value = provider.model || "";
    manualModel.placeholder = `填写${kindNoun}模型 ID`;
  }
  modelOptions.id = `model-options-${provider.id}`;
  manualModel.setAttribute("list", modelOptions.id);

  card.querySelector("[data-save-test]").textContent = saveActionLabel(provider);
  card.querySelector("[data-fetch-models]").textContent = isManual ? "查看可见模型" : "获取可用模型";
  if (isLocalTts) {
    card.querySelector(".field-grid").classList.add("single-field");
    card.querySelector("[data-api-key]").closest(".field").hidden = true;
    card.querySelector(".model-field").hidden = true;
  }
  populateModelSelect(card, provider);
  card.querySelector("[data-enabled]").checked = Boolean(provider.enabled);

  const keyInput = card.querySelector("[data-api-key]");
  const clearButton = card.querySelector("[data-clear]");
  const keyHint = card.querySelector("[data-key-hint]");
  const fromEnvironment = provider.apiKeySource === "environment";

  keyInput.disabled = fromEnvironment;
  keyInput.value = "";
  clearButton.hidden = provider.apiKeySource !== "local";
  card.querySelector("[data-delete]").hidden = !provider.custom;

  if (fromEnvironment) {
    keyInput.placeholder = "由环境变量提供";
    keyHint.textContent = `API Key 由环境变量 ${provider.apiKeyEnv || ""} 提供，界面不可修改。`;
  } else if (provider.apiKeyConfigured) {
    keyInput.placeholder = "••••••••（已保存，留空保持）";
    keyHint.textContent = "已保存在本机。留空则保持不变；输入新 Key 会覆盖原值。";
  } else {
    keyInput.placeholder = provider.authRequired ? "粘贴 API Key" : "API Key（可选）";
    keyHint.textContent = provider.authRequired
      ? "尚未配置。保存后不会回显，只显示是否已配置。"
      : "可选。当前接口不要求 API Key。";
  }

  const badge = card.querySelector("[data-state]");
  const badgeState = providerStateLabel(provider);
  badge.textContent = badgeState.text;
  badge.dataset.state = badgeState.state;
  if (modelTypeConflict(provider)) {
    badge.textContent = "模型需确认";
    badge.dataset.state = "missing";
    setResult(card, `模型 ID「${provider.model}」同时也被文本模型使用。请确认它是否真的支持${kindNoun}生成。`, "warn");
  }
}

function populateModelSelect(card, provider, preferredModel = provider.model) {
  const isManual = usesManualModel(provider);
  const kindNoun = providerKindNoun(provider);
  const select = card.querySelector("[data-model]");
  const dataOptions = card.querySelector("[data-model-options]");
  const hint = card.querySelector("[data-model-hint]");
  const fetchedModels = state.modelLists.get(provider.id) || [];
  const optionIds = [...fetchedModels];
  if (!isManual && provider.model && !optionIds.includes(provider.model)) optionIds.unshift(provider.model);

  const options = optionIds.map((modelId) => {
    const option = document.createElement("option");
    option.value = modelId;
    option.textContent = modelId === provider.model && !fetchedModels.includes(modelId)
      ? `${modelId}（当前配置）`
      : modelId;
    return option;
  });

  if (!options.length) {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "请先获取可用模型";
    placeholder.disabled = true;
    options.push(placeholder);
  }

  select.replaceChildren(...options);
  dataOptions.replaceChildren(...optionIds.map((modelId) => {
    const option = document.createElement("option");
    option.value = modelId;
    option.label = modelId;
    return option;
  }));

  if (!isManual) {
    const selected = optionIds.includes(preferredModel)
      ? preferredModel
      : optionIds.includes(provider.model)
        ? provider.model
        : optionIds[0] || "";
    select.value = selected;

    hint.textContent = fetchedModels.length
      ? `已从接口获取 ${fetchedModels.length} 个可用模型；选择后点击“${saveActionLabel(provider)}”生效。`
      : "使用当前 Base URL 和 API Key 从接口读取模型列表；列表只包含这枚 Key 有权限调用的模型。";
    return;
  }

  hint.textContent = fetchedModels.length
    ? `已从接口读取 ${fetchedModels.length} 个当前 Key 可见的模型；列表不保证包含${kindNoun}模型。${kindNoun}模型 ID 请按文档或平台模型展厅填写，也可从候选中选择。`
    : `可点击“查看可见模型”查看当前 Key 可见的模型；${kindNoun}模型 ID 也可以按文档或平台模型展厅直接填写。`;
}

async function saveProvider(card, provider, { test = false } = {}) {
  const previousBaseUrl = provider.baseUrl;
  const isVideo = provider.kind === "video";
  const isLocalTts = provider.adapter === "local-tts";
  const isManual = usesManualModel(provider);
  const kindNoun = providerKindNoun(provider);
  const isTextProvider = provider.kind === "text";
  const patch = {
    baseUrl: card.querySelector("[data-base-url]").value.trim(),
    enabled: card.querySelector("[data-enabled]").checked
  };
  if (isVideo) patch.protocol = card.querySelector("[data-protocol]").value;
  const modelControl = isManual ? card.querySelector("[data-model-manual]") : card.querySelector("[data-model]");
  const model = modelControl.value.trim();
  if (model) patch.model = model;
  const key = card.querySelector("[data-api-key]").value.trim();
  if (!patch.baseUrl) {
    setResult(card, isVideo ? "请先填写站点根地址。" : isLocalTts ? "请先填写配音服务地址。" : "请先填写 Base URL。", "error");
    card.querySelector("[data-base-url]").focus();
    return;
  }
  if (!model) {
    setResult(card, isManual ? `请填写${kindNoun}模型 ID；也可以先获取可用模型。` : "请先获取并选择一个模型。", "error");
    modelControl.focus();
    return;
  }
  if (provider.authRequired && !provider.apiKeyConfigured && !key) {
    setResult(card, "请先填写 API Key。", "error");
    card.querySelector("[data-api-key]").focus();
    return;
  }
  if (key) patch.apiKey = key;

  setBusy(card, true);
  setResult(card, "正在保存…", "busy");

  try {
    const saved = await api(`/api/providers/${encodeURIComponent(provider.id)}`, { method: "PATCH", body: patch });
    if (saved.provider.baseUrl !== previousBaseUrl || patch.apiKey) {
      state.modelLists.delete(provider.id);
    }
    Object.assign(provider, saved.provider);
    card.querySelector("[data-api-key]").value = "";
    fillProviderCard(card, provider);
    renderRoles();
    await refreshHealth();
    const modelConflict = modelTypeConflict(provider);

    if (!test) {
      if (modelConflict) {
        setResult(card, `已保存，但模型「${provider.model}」同时也被文本模型使用；请确认它是否支持${kindNoun}生成。`, "warn");
        showToast("已保存，请确认模型类型", "warn");
        return;
      }
      setResult(card, `已保存 · ${provider.label}`, "ok");
      showToast("模型配置已保存（API Key 不会回显）");
      return;
    }

    setResult(card, isLocalTts ? "已保存，正在检查本机配音…" : isTextProvider ? "已保存，正在测试连接…" : "已保存，正在检查接口…", "busy");
    const result = await api(`/api/providers/${encodeURIComponent(provider.id)}/test`, {
      method: "POST",
      allowFailure: true
    });
    if (result.ok) {
      if (isLocalTts) {
        setResult(card, `本机配音可用 · ${result.model} · ${result.latencyMs} ms · ${result.reply}`, "ok");
        showToast("本机配音检查成功");
      } else if (modelConflict) {
        setResult(
          card,
          `接口可访问 · ${result.model} · ${result.latencyMs} ms · 该模型同时也被文本模型使用；请确认它是否支持${kindNoun}生成。`,
          "warn"
        );
        showToast("接口可访问，请确认模型类型", "warn");
      } else if (!isTextProvider && result.modelListed === false) {
        setResult(
          card,
          `接口可访问 · ${result.model} · ${result.latencyMs} ms · /v1/models 返回 ${result.availableModels ?? "?"} 个模型，但未列出该模型；实际${kindNoun}权限需在生成时验证。`,
          "warn"
        );
        showToast("接口可访问，但所选模型未出现在 /v1/models 中", "warn");
      } else {
        const detail = isTextProvider
          ? `回复：${result.reply}`
          : `可用模型 ${result.availableModels ?? "?"} 个`;
        setResult(card, `${isTextProvider ? "连接成功" : "接口检查成功"} · ${result.model} · ${result.latencyMs} ms · ${detail}`, "ok");
        showToast(isTextProvider ? "模型连接测试成功" : "模型接口检查成功");
      }
    } else {
      const failedLabel = isLocalTts ? "本机配音检查失败" : isTextProvider ? "连接失败" : "接口检查失败";
      setResult(card, `${failedLabel}：${result.error?.message || "未知错误"}`, "error");
      showToast(isLocalTts ? "本机配音检查失败" : isTextProvider ? "模型连接测试失败" : "模型接口检查失败", "error");
    }
  } catch (error) {
    setResult(card, `保存失败：${error.message}`, "error");
    showToast(error.message, "error");
  } finally {
    setBusy(card, false);
  }
}

async function fetchProviderModels(card, provider) {
  const isVideo = provider.kind === "video";
  const isManual = usesManualModel(provider);
  const kindNoun = providerKindNoun(provider);
  const previousBaseUrl = provider.baseUrl;
  const manualModelBefore = isManual ? card.querySelector("[data-model-manual]").value.trim() : "";
  const patch = {
    baseUrl: card.querySelector("[data-base-url]").value.trim(),
    enabled: card.querySelector("[data-enabled]").checked
  };
  if (isVideo) patch.protocol = card.querySelector("[data-protocol]").value;
  const key = card.querySelector("[data-api-key]").value.trim();
  if (!patch.baseUrl) {
    setResult(card, isVideo ? "请先填写站点根地址。" : "请先填写 Base URL。", "error");
    card.querySelector("[data-base-url]").focus();
    return;
  }
  if (provider.authRequired && !provider.apiKeyConfigured && !key) {
    setResult(card, isManual ? "请先填写 API Key，再查看可见模型。" : "请先填写 API Key，再获取可用模型。", "error");
    card.querySelector("[data-api-key]").focus();
    return;
  }
  if (key) patch.apiKey = key;

  setBusy(card, true);
  setResult(card, "正在保存连接信息…", "busy");

  try {
    const saved = await api(`/api/providers/${encodeURIComponent(provider.id)}`, { method: "PATCH", body: patch });
    if (saved.provider.baseUrl !== previousBaseUrl || patch.apiKey) {
      state.modelLists.delete(provider.id);
    }
    Object.assign(provider, saved.provider);
    card.querySelector("[data-api-key]").value = "";
    fillProviderCard(card, provider);
    if (isManual && manualModelBefore) card.querySelector("[data-model-manual]").value = manualModelBefore;
    renderRoles();
    await refreshHealth();

    setResult(card, "正在从接口读取可见模型…", "busy");
    const result = await api(`/api/providers/${encodeURIComponent(provider.id)}/models`, {
      method: "GET",
      allowFailure: true
    });
    if (!result.ok) {
      setResult(card, `获取模型失败：${result.error?.message || "未知错误"}`, "error");
      showToast(isManual ? "读取可见模型失败" : "获取可用模型失败", "error");
      return;
    }

    const models = Array.isArray(result.models) ? result.models : [];
    state.modelLists.set(provider.id, models);
    if (isManual) {
      populateModelSelect(card, provider);
      setResult(
        card,
        `已从接口读取 ${models.length} 个当前 Key 可见的模型；不保证其中包含${kindNoun}模型。可以在“模型 ID”里按接口文档或平台模型展厅填写，也可以从候选里选择，点击“${saveActionLabel(provider)}”生效。`,
        "ok"
      );
      showToast(`已读取 ${models.length} 个当前 Key 可见的模型`);
      return;
    }
    const previousModel = provider.model;
    const selected = models.includes(previousModel) ? previousModel : models[0] || previousModel || "";
    populateModelSelect(card, provider, selected);
    const switched = selected && previousModel && selected !== previousModel;
    setResult(
      card,
      `已获取 ${models.length} 个可用模型，当前选择 ${selected}。${switched ? "原模型不在列表中，已改为选择第一个可用模型；保存后生效。" : `选择后点击“${saveActionLabel(provider)}”生效。`}`,
      "ok"
    );
    showToast(`已获取 ${models.length} 个可用模型`);
  } catch (error) {
    setResult(card, `获取模型失败：${error.message}`, "error");
    showToast(error.message, "error");
  } finally {
    setBusy(card, false);
  }
}

async function clearProviderKey(card, provider) {
  if (!window.confirm(`清除 ${provider.label} 已保存的 API Key？`)) return;
  setBusy(card, true);
  setResult(card, "正在清除 Key…", "busy");
  try {
    const saved = await api(`/api/providers/${encodeURIComponent(provider.id)}`, {
      method: "PATCH",
      body: { clearApiKey: true }
    });
    state.modelLists.delete(provider.id);
    Object.assign(provider, saved.provider);
    card.querySelector("[data-api-key]").value = "";
    fillProviderCard(card, provider);
    renderRoles();
    await refreshHealth();
    setResult(card, "已清除保存在本机的 API Key。", "ok");
    showToast("API Key 已清除");
  } catch (error) {
    setResult(card, `清除失败：${error.message}`, "error");
    showToast(error.message, "error");
  } finally {
    setBusy(card, false);
  }
}

function setBusy(card, busy) {
  card.querySelectorAll("button, input, select").forEach((control) => {
    if (busy) {
      if (control.dataset.managedBusy === "true") return;
      control.dataset.managedBusy = "true";
      control.dataset.wasDisabled = String(control.disabled);
      control.disabled = true;
    } else if (control.dataset.managedBusy === "true") {
      control.disabled = control.dataset.wasDisabled === "true";
      delete control.dataset.managedBusy;
      delete control.dataset.wasDisabled;
    }
  });
  if (!busy) {
    const keyInput = card.querySelector("[data-api-key]");
    const provider = state.providers.get(card.dataset.providerId);
    if (provider) keyInput.disabled = provider.apiKeySource === "environment";
  }
}

function setResult(card, text, tone) {
  const result = card.querySelector("[data-result]");
  result.textContent = text;
  result.dataset.tone = tone;
}

function renderRoles() {
  const config = state.config;
  if (!config) return;
  if (!config.providers?.length) {
    elements.roleList.replaceChildren(createMessage("暂无可分配的模型。", "empty"));
    elements.saveRoles.disabled = true;
    return;
  }

  const roleKinds = config.roleKinds || {};
  const roleEntries = Object.entries(config.roleLabels || {});
  if (!roleEntries.length) {
    elements.roleList.replaceChildren(createMessage("暂无可分配的任务角色。", "empty"));
    elements.saveRoles.disabled = true;
    return;
  }

  elements.saveRoles.disabled = false;
  elements.roleList.replaceChildren(...roleEntries.map(([role, label]) => {
    const expectedKind = roleKinds[role] || "text";
    const providers = config.providers.filter((provider) => provider.kind === expectedKind);
    const row = document.createElement("label");
    row.className = "role-row";

    const copy = document.createElement("span");
    copy.className = "role-label";
    const strong = document.createElement("strong");
    strong.textContent = label;
    const small = document.createElement("small");
    small.textContent = `role: ${role} · ${kindLabel(expectedKind)}`;
    copy.append(strong, small);

    const select = document.createElement("select");
    select.dataset.roleSelect = role;
    select.setAttribute("aria-label", `${label} 使用的模型`);
    if (!providers.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = `没有可用的${kindLabel(expectedKind)}模型`;
      option.disabled = true;
      select.append(option);
    } else {
      for (const provider of providers) {
        const option = document.createElement("option");
        option.value = provider.id;
        option.textContent = `${provider.label}${provider.model ? ` · ${provider.model}` : ""}${provider.enabled ? "" : "（已停用）"}`;
        select.append(option);
      }
      select.value = providers.some((provider) => provider.id === config.roles[role])
        ? config.roles[role]
        : providers[0].id;
    }

    row.append(copy, select);
    return row;
  }));
}

async function saveRoles() {
  const updates = {};
  for (const select of elements.roleList.querySelectorAll("[data-role-select]")) {
    updates[select.dataset.roleSelect] = select.value;
  }

  elements.saveRoles.disabled = true;
  elements.rolesResult.textContent = "正在保存…";
  elements.rolesResult.dataset.tone = "busy";

  try {
    const result = await api("/api/roles", { method: "PUT", body: { roles: updates } });
    state.config.roles = result.roles;
    elements.rolesResult.textContent = "任务分配已保存";
    elements.rolesResult.dataset.tone = "ok";
    await refreshHealth();
    showToast("任务分配已保存");
  } catch (error) {
    elements.rolesResult.textContent = `保存失败：${error.message}`;
    elements.rolesResult.dataset.tone = "error";
    showToast(error.message, "error");
  } finally {
    renderRoles();
    elements.saveRoles.disabled = false;
  }
}

async function refreshHealth() {
  try {
    const health = await api("/api/health");
    state.health = health;
    applyHealth(health);
  } catch {
    elements.serviceState.textContent = "本地服务连接中断";
    elements.serviceState.dataset.state = "offline";
  }
}

function renderWorkspace(storage, sessions) {
  elements.workspaceRoot.textContent = storage?.root || "—";
  elements.workspaceDirInput.value = storage?.dataDir || storage?.root || "";
  elements.workspaceSessions.textContent = storage?.sessionsDir || "—";
  elements.workspaceCache.textContent = storage?.answersCacheDir || storage?.cacheDir || "—";
  elements.workspaceLogs.textContent = storage?.logsDir || "—";

  if (!sessions.length) {
    elements.workspaceRecent.replaceChildren(createMessage("还没有问答记录。在 XU 笔记页提问后会出现在这里。", "empty"));
    return;
  }

  elements.workspaceRecent.replaceChildren(...sessions.map((session) => {
    const item = document.createElement("li");
    item.className = "session-item";
    item.title = session.dir || session.id || "";

    const head = document.createElement("div");
    head.className = "session-item-head";
    const question = document.createElement("strong");
    question.textContent = session.question || "（没有记录问题）";
    const status = document.createElement("span");
    status.className = "session-status";
    status.dataset.state = session.status === "done" ? "ok" : "warn";
    status.textContent = session.status === "done" ? (session.cacheHit ? "缓存命中" : "完成") : "失败/未完成";
    head.append(question, status);

    const meta = document.createElement("small");
    meta.className = "session-meta";
    const when = session.createdAt ? new Date(session.createdAt).toLocaleString("zh-CN") : "时间未知";
    meta.textContent = `${when} · ${session.files?.length || 0} 个文件 · ${session.id}`;

    item.append(head, meta);
    return item;
  }));
}

function applyHealth(health) {
  const providerById = new Map((state.config?.providers || []).map((provider) => [provider.id, provider]));
  const ttsProvider = providerById.get(health.ttsProviderId);
  const ttsConflict = Boolean(ttsProvider && modelTypeConflict(ttsProvider));
  const parts = [
    { ready: Boolean(health.chatConfigured), label: "文本", pendingLabel: "文本待配置" },
    {
      ready: Boolean(health.ttsConfigured) && !ttsConflict,
      label: "语音",
      pendingLabel: ttsConflict ? "语音模型需确认" : "语音待配置"
    }
  ];
  const ready = parts.filter((part) => part.ready).map((part) => part.label);
  const pending = parts.filter((part) => !part.ready).map((part) => part.pendingLabel);

  if (!pending.length) {
    elements.serviceState.textContent = "本地服务已连接 · 配置就绪";
    elements.serviceState.dataset.state = "ok";
    return;
  }
  elements.serviceState.textContent = ready.length
    ? `本地服务已连接 · ${ready.join("、")}就绪；${pending.join("、")}`
    : "本地服务已连接 · 待完成配置";
  elements.serviceState.dataset.state = "warn";
}

elements.addTextProvider.addEventListener("click", () => {
  void addTextProvider();
});
elements.saveRoles.addEventListener("click", saveRoles);
elements.saveWorkspace.addEventListener("click", () => changeDataDirectory({ reset: false }));
elements.resetWorkspace.addEventListener("click", () => changeDataDirectory({ reset: true }));
elements.browseWorkspace.addEventListener("click", openFolderBrowser);
elements.closeFolderDialog.addEventListener("click", () => elements.folderDialog.close());
elements.folderCancel.addEventListener("click", () => elements.folderDialog.close());
elements.folderChoose.addEventListener("click", chooseBrowsedFolder);

let folderBrowsePath = "";
let folderRequestId = 0;

function openFolderBrowser() {
  const inputPath = elements.workspaceDirInput.value.trim();
  elements.folderDialog.showModal();
  void loadFolder(inputPath || state.health?.storage?.root || "");
}

async function loadFolder(targetPath, { fallback = true } = {}) {
  const requestId = ++folderRequestId;
  elements.folderList.replaceChildren(createMessage("正在读取文件夹…", "loading"));
  elements.folderSummary.textContent = "";
  elements.folderSelection.textContent = "";
  elements.folderRoots.replaceChildren();
  elements.folderUp.disabled = true;
  const query = targetPath ? `?path=${encodeURIComponent(targetPath)}` : "";
  try {
    const result = await api(`/api/fs${query}`);
    if (requestId !== folderRequestId) return;
    renderFolderBrowser(result);
  } catch (error) {
    if (requestId !== folderRequestId) return;
    const fallbackPath = state.health?.storage?.root || "";
    if (fallback && fallbackPath) {
      await loadFolder(fallbackPath, { fallback: false });
      return;
    }
    elements.folderList.replaceChildren(createMessage(`无法读取文件夹：${error.message}`, "empty"));
    elements.folderSelection.textContent = error.message;
  }
}

function renderFolderBrowser(result) {
  folderBrowsePath = result.path || "";
  elements.folderCurrentPath.value = folderBrowsePath;
  elements.folderUp.disabled = !result.parent;
  elements.folderUp.dataset.parent = result.parent || "";
  elements.folderRoots.replaceChildren(...(result.roots || []).map((root) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "folder-root";
    button.textContent = root.name;
    button.title = root.path;
    button.addEventListener("click", () => void loadFolder(root.path, { fallback: false }));
    return button;
  }));
  const directoryCount = Number.isInteger(result.directoryCount) ? result.directoryCount : (result.directories || []).length;
  const fileCount = Number.isInteger(result.fileCount) ? result.fileCount : (result.files || []).length;
  elements.folderSummary.textContent = `包含 ${directoryCount} 个文件夹、${fileCount} 个文件${result.truncated ? "；列表只显示一部分" : ""}`;
  const entries = [];
  for (const directory of result.directories || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "folder-entry folder-entry-directory";
    button.title = directory.path;
    button.textContent = `文件夹  ${directory.name}`;
    button.addEventListener("click", () => void loadFolder(directory.path, { fallback: false }));
    entries.push(button);
  }
  for (const file of result.files || []) {
    const item = document.createElement("div");
    item.className = "folder-entry folder-entry-file";
    item.title = file.path;
    item.textContent = `文件    ${file.name}`;
    entries.push(item);
  }
  elements.folderList.replaceChildren(...(entries.length ? entries : [createMessage("这个文件夹里没有可显示的文件夹或文件。", "empty")]));
  elements.folderSelection.textContent = `将选择：${folderBrowsePath}`;
}

function chooseBrowsedFolder() {
  if (!folderBrowsePath) {
    elements.folderSelection.textContent = "请先选中一个文件夹。";
    return;
  }
  elements.workspaceDirInput.value = folderBrowsePath;
  elements.folderDialog.close();
  elements.workspaceDirInput.focus();
}

elements.folderUp.addEventListener("click", () => {
  const parent = elements.folderUp.dataset.parent;
  if (parent) void loadFolder(parent, { fallback: false });
});

async function changeDataDirectory({ reset = false } = {}) {
  const requestedPath = elements.workspaceDirInput.value.trim();
  if (!reset && !requestedPath) {
    elements.workspaceResult.textContent = "请先填写数据目录的绝对路径。";
    elements.workspaceResult.dataset.tone = "error";
    elements.workspaceDirInput.focus();
    return;
  }
  elements.saveWorkspace.disabled = true;
  elements.resetWorkspace.disabled = true;
  elements.workspaceResult.dataset.tone = "";
  elements.workspaceResult.textContent = reset ? "正在恢复默认数据目录…" : "正在移动整个数据目录（包含配置和 workspace）…";

  try {
    const result = await api("/api/data-directory", {
      method: "PUT",
      body: reset ? { reset: true } : { path: requestedPath }
    });
    if (state.health) state.health.storage = result.storage;
    let sessions = [];
    try {
      const listed = await api("/api/sessions?limit=8");
      sessions = Array.isArray(listed.sessions) ? listed.sessions : [];
    } catch {
      sessions = [];
    }
    renderWorkspace(result.storage, sessions);
    elements.workspaceResult.dataset.tone = "ok";
    elements.workspaceResult.textContent = reset
      ? "已恢复默认数据目录。"
      : result.moved
        ? `已移动。配置和 workspace 已到新位置；默认目录保留定位文件。${result.warning ? ` ${result.warning}` : ""}`
        : "数据目录没有变化。";
    showToast(reset ? "已恢复默认数据目录" : "数据目录已移动");
  } catch (error) {
    elements.workspaceResult.dataset.tone = "error";
    elements.workspaceResult.textContent = `移动失败：${error.message}`;
    showToast("数据目录移动失败", "error");
  } finally {
    elements.saveWorkspace.disabled = false;
    elements.resetWorkspace.disabled = false;
  }
}

function showToast(message, tone = "ok") {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.dataset.tone = tone;
  elements.toast.classList.add("visible");
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("visible"), 3200);
}
