export function normalizeOpenAIBaseUrl(baseUrl, { appendV1 = false } = {}) {
  const input = String(baseUrl || "").trim();
  if (!input) return null;

  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const pathname = url.pathname.replace(/\/+$/, "");
  const v1Match = /^(.*\/v1)(?=\/|$)/i.exec(pathname);
  if (v1Match) return `${url.origin}${v1Match[1]}`;

  if (appendV1 && pathname === "") return `${url.origin}/v1`;
  return `${url.origin}${pathname}`.replace(/\/+$/, "");
}
