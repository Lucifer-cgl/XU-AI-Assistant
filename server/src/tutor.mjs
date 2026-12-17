import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const TUTOR_PROMPT_PATH = path.resolve(MODULE_DIR, "../prompts/tutor.system.md");

let systemPromptPromise;

export function getTutorSystemPrompt() {
  if (!systemPromptPromise) {
    systemPromptPromise = readFile(TUTOR_PROMPT_PATH, "utf8");
  }
  return systemPromptPromise;
}

function describeCurrentSection(retrieval) {
  if (retrieval.currentSection?.matched) return retrieval.currentSection.label || "未定位";
  if (retrieval.currentSection?.requested) return retrieval.currentSection.requested;
  return "未定位";
}

export async function buildTutorMessages(retrieval, question) {
  const systemPrompt = await getTutorSystemPrompt();
  const sources = retrieval.chunks.map((chunk, index) => {
    const marker = chunk.isCurrentSection ? "（当前小节）" : "";
    return `[${index + 1}] 《${chunk.noteTitle}》 · ${chunk.section}${marker}\n${chunk.text}`;
  }).join("\n\n");

  const scopeLabel = retrieval.scope === "note" ? "仅当前笔记" : "本课程全部笔记";
  const userMessage = [
    "【当前阅读位置】",
    `课程：${retrieval.courseName}`,
    `当前笔记：${retrieval.noteTitle || "未定位"}`,
    `当前小节：${describeCurrentSection(retrieval)}`,
    "",
    `【检索范围】${scopeLabel}`,
    "",
    "【资料】",
    sources,
    "",
    "【用户问题】",
    question
  ].join("\n");

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userMessage }
  ];
}

function extractUsedCitationIndexes(answer, count) {
  const used = new Set();
  const pattern = /\[(\d{1,3}(?:\s*[,，、]\s*\d{1,3})*)\]/g;
  for (const match of String(answer || "").matchAll(pattern)) {
    for (const part of match[1].split(/[,，、]/)) {
      const index = Number(part.trim());
      if (Number.isInteger(index) && index >= 1 && index <= count) used.add(index);
    }
  }
  return used;
}

export function buildCitations(chunks, answer = "") {
  const used = extractUsedCitationIndexes(answer, chunks.length);
  return chunks.map((chunk, index) => ({
    index: index + 1,
    noteId: chunk.noteId,
    noteTitle: chunk.noteTitle,
    section: chunk.section,
    sectionTitles: chunk.sectionTitles,
    sourceRef: chunk.sourceRef || "",
    isCurrentSection: Boolean(chunk.isCurrentSection),
    used: used.has(index + 1)
  }));
}

export function contextCharCount(retrieval) {
  return retrieval.chunks.reduce((total, chunk) => total + chunk.text.length, 0);
}
