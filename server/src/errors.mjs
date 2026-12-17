export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isLoopbackHost(hostname = "") {
  return new Set(["localhost", "127.0.0.1", "::1", "[::1]"]).has(String(hostname).toLowerCase());
}

export function validateBaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new AppError(400, "INVALID_BASE_URL", "Base URL 不能为空。");
  }

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new AppError(400, "INVALID_BASE_URL", "Base URL 不是有效的 URL。");
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new AppError(400, "INVALID_BASE_URL", "Base URL 只支持 http 或 https。");
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    throw new AppError(400, "INSECURE_BASE_URL", "只有本机地址可以使用 http，其他地址必须使用 https。");
  }
  if (url.username || url.password) {
    throw new AppError(400, "INVALID_BASE_URL", "请把 API Key 放在 Key 字段里，不要写在 Base URL 中。");
  }
  if (url.search || url.hash) {
    throw new AppError(400, "INVALID_BASE_URL", "Base URL 不能包含查询参数或锚点。");
  }

  return url.toString().replace(/\/+$/, "");
}

export function normalizeSecret(value, { field = "API Key", maxLength = 4096 } = {}) {
  if (typeof value !== "string") {
    throw new AppError(400, "INVALID_SECRET", `${field} 必须是字符串。`);
  }
  const normalized = value.trim();
  if (!normalized) {
    throw new AppError(400, "INVALID_SECRET", `${field} 不能为空。`);
  }
  if (normalized.length > maxLength) {
    throw new AppError(400, "INVALID_SECRET", `${field} 过长。`);
  }
  return normalized;
}

export function redactSecrets(text, secrets = []) {
  let output = String(text ?? "");
  for (const secret of secrets) {
    if (typeof secret === "string" && secret.length >= 4) {
      output = output.split(secret).join("[已隐藏]");
    }
  }
  return output.replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [已隐藏]");
}
