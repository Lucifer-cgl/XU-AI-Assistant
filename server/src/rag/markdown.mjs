import path from "node:path";

const HEADING_PATTERN = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const DEFAULT_TARGET_CHARS = 700;
const DEFAULT_MAX_CHARS = 950;

export function plainInline(value = "") {
  return String(value)
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_~]/g, "")
    .replace(/==/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeHeading(value = "") {
  return plainInline(value).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

export function parseFrontmatter(source) {
  const normalized = String(source).replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!match) return { metadata: {}, body: normalized };

  const metadata = {};
  for (const line of match[1].split("\n")) {
    if (!line || /^\s/.test(line)) continue;
    const separator = line.indexOf(":");
    if (separator < 1) continue;
    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    metadata[key] = value;
  }
  return { metadata, body: normalized.slice(match[0].length) };
}

function isFenceClose(line, fence) {
  if (!fence) return false;
  const match = line.trim().match(/^(`{3,}|~{3,})\s*$/);
  return Boolean(match && match[1][0] === fence.char && match[1].length >= fence.length);
}

export function parseMarkdownSections(body) {
  const lines = String(body).replace(/\r\n/g, "\n").split("\n");
  const sections = [];
  let h1 = "";
  let stack = [];
  let current = { path: [], lines: [] };
  let fence = null;

  const flush = () => {
    const content = current.lines.join("\n").trim();
    if (content) sections.push({ path: current.path.length ? current.path : ["概述"], content });
    current = { path: current.path, lines: [] };
  };

  for (const line of lines) {
    if (fence) {
      current.lines.push(line);
      if (isFenceClose(line, fence)) fence = null;
      continue;
    }

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
      current.lines.push(line);
      continue;
    }

    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      const level = heading[1].length;
      const title = plainInline(heading[2]);
      if (level === 1) {
        if (!h1) h1 = title;
        continue;
      }
      if (level <= 4 && title) {
        flush();
        while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
        stack.push({ level, title });
        current = { path: stack.map((item) => item.title), lines: [] };
        continue;
      }
    }

    current.lines.push(line);
  }
  flush();
  return { h1, sections };
}

function decodeEntities(text = "") {
  return String(text)
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_match, value) => String.fromCodePoint(Number(value)));
}

function svgReplacement(svg) {
  const title = svg.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const description = svg.match(/<desc[^>]*>([\s\S]*?)<\/desc>/i)?.[1];
  const labels = [title, description]
    .filter(Boolean)
    .map((value) => plainInline(decodeEntities(value)))
    .filter(Boolean);
  return labels.length ? `[图示：${labels.join("；")}]` : "[图示]";
}

export function cleanMarkdown(text = "") {
  return String(text)
    .replace(/\r\n/g, "\n")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, (svg) => svgReplacement(svg))
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractSourceRef(text = "") {
  const cleaned = cleanMarkdown(text);
  const sourceLine = cleaned.match(/(?:^|\n)\s*(?:>\s*)?来源[:：]\s*([^\n]+)/);
  if (sourceLine) return plainInline(sourceLine[1]).slice(0, 180);
  const pages = cleaned.match(/(?:课件)?第\s*\d+(?:\s*[—–~～\-至到]\s*\d+)?(?:\s*[、,，和及]\s*\d+(?:\s*[—–~～\-至到]\s*\d+)?)*\s*张/);
  return pages ? pages[0] : "";
}

function splitNonAtomicBlock(text, maxChars) {
  const pieces = [];
  let rest = text.trim();

  while (rest.length > maxChars) {
    const candidates = [
      rest.lastIndexOf("\n", maxChars),
      rest.lastIndexOf("。", maxChars),
      rest.lastIndexOf("！", maxChars),
      rest.lastIndexOf("？", maxChars),
      rest.lastIndexOf("；", maxChars),
      rest.lastIndexOf(". ", maxChars)
    ];
    let cut = Math.max(...candidates);
    if (cut < Math.floor(maxChars * 0.35)) cut = maxChars - 1;
    let piece = rest.slice(0, cut + 1).trim();
    if (piece.length > maxChars) piece = piece.slice(0, maxChars);
    if (piece) pieces.push(piece);
    rest = rest.slice(piece.length).trimStart();
  }

  if (rest) pieces.push(rest);
  return pieces;
}

function splitBlocks(text) {
  const lines = String(text).split("\n");
  const blocks = [];
  let current = [];
  let fence = null;
  let math = false;
  let atomic = false;

  const flush = () => {
    const blockText = current.join("\n").trim();
    if (blockText) blocks.push({ text: blockText, atomic });
    current = [];
    atomic = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!fence && !math) {
      if (!trimmed) {
        flush();
        continue;
      }
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
      if (fenceMatch) {
        fence = { char: fenceMatch[1][0], length: fenceMatch[1].length };
        atomic = true;
        current.push(line);
        continue;
      }
      if (trimmed === "$$" || (trimmed.startsWith("$$") && !trimmed.endsWith("$$"))) {
        math = true;
        atomic = true;
        current.push(line);
        continue;
      }
      current.push(line);
      continue;
    }

    current.push(line);
    if (fence) {
      if (isFenceClose(line, fence)) fence = null;
    } else if (math) {
      if (trimmed === "$$" || trimmed.endsWith("$$")) math = false;
    }
  }
  flush();
  return blocks;
}

export function chunkText(text, { targetChars = DEFAULT_TARGET_CHARS, maxChars = DEFAULT_MAX_CHARS } = {}) {
  const blocks = splitBlocks(text);
  const chunks = [];
  let current = "";

  const flush = () => {
    const value = current.trim();
    if (value) chunks.push(value);
    current = "";
  };

  for (const block of blocks) {
    const pieces = block.atomic || block.text.length <= maxChars
      ? [block.text]
      : splitNonAtomicBlock(block.text, maxChars);
    for (const piece of pieces) {
      if (!piece) continue;
      if (piece.length > maxChars) {
        flush();
        chunks.push(piece);
        continue;
      }
      if (current && current.length + 2 + piece.length > maxChars) flush();
      current = current ? `${current}\n\n${piece}` : piece;
      if (current.length >= targetChars) flush();
    }
  }
  flush();
  return chunks;
}

function hasMeaningfulContent(text) {
  return /[\p{L}\p{N}]/u.test(text);
}

export function chunkMarkdown(source, {
  fileName = "",
  targetChars = DEFAULT_TARGET_CHARS,
  maxChars = DEFAULT_MAX_CHARS
} = {}) {
  const { metadata, body } = parseFrontmatter(source);
  const { h1, sections } = parseMarkdownSections(body);
  const title = plainInline(metadata.title || h1 || path.basename(fileName, path.extname(fileName)) || "未命名笔记");
  const description = plainInline(metadata.description || "");
  const noteSourceRef = extractSourceRef(body);
  const chunks = [];

  for (const section of sections) {
    const cleaned = cleanMarkdown(section.content);
    if (!cleaned) continue;
    for (const text of chunkText(cleaned, { targetChars, maxChars })) {
      if (!hasMeaningfulContent(text)) continue;
      chunks.push({
        sectionTitles: section.path,
        section: section.path.join(" / "),
        text,
        sourceRef: extractSourceRef(text) || noteSourceRef
      });
    }
  }

  return {
    title,
    description,
    order: Number(metadata.order) || 999,
    chunks,
    sourceRef: noteSourceRef
  };
}
