export const VIDEO_PROTOCOLS = new Set(["generic", "seedance", "kling"]);

const PROTOCOL_MARKERS = [
  { protocol: "seedance", pattern: /\/api\/v3\/contents\/generations\/tasks(?=\/|$)/i },
  { protocol: "kling", pattern: /\/kling(?=\/|$)/i },
  { protocol: "generic", pattern: /\/v1\/videos\/generations(?=\/|$)/i }
];

export function normalizeVideoEndpoint(baseUrl) {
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
  for (const { protocol, pattern } of PROTOCOL_MARKERS) {
    const match = pattern.exec(pathname);
    if (match) {
      const prefix = pathname.slice(0, match.index).replace(/\/+$/, "");
      return { siteRoot: `${url.origin}${prefix}`, protocol };
    }
  }

  if (/\/v1$/i.test(pathname)) {
    const prefix = pathname.replace(/\/v1$/i, "").replace(/\/+$/, "");
    return { siteRoot: `${url.origin}${prefix}`, protocol: null };
  }

  return { siteRoot: `${url.origin}${pathname}`.replace(/\/+$/, ""), protocol: null };
}

export function videoSiteRoot(baseUrl) {
  const normalized = normalizeVideoEndpoint(baseUrl);
  return normalized ? normalized.siteRoot : "";
}
