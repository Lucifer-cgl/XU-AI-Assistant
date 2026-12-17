import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "./errors.mjs";
import { chatWithProvider, synthesizeWithProvider } from "./providers/index.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const STORYBOARD_PROMPT_PATH = path.resolve(MODULE_DIR, "../prompts/storyboard.system.md");
const STYLE = "xu-whiteboard";
const ALLOWED_TEMPLATES = new Set(["concept", "flow", "compare", "formula", "timeline", "summary", "graph"]);
let storyboardPromptPromise;

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function sha256Buffer(value) {
  return createHash("sha256").update(value).digest("hex");
}

function storyboardFingerprint(storyboard) {
  if (!storyboard || typeof storyboard !== "object") return "";
  const stable = {
    title: storyboard.meta?.title || "",
    scenes: (Array.isArray(storyboard.scenes) ? storyboard.scenes : []).map((scene) => ({
      id: scene.id,
      template: scene.template,
      narration: scene.narration,
      speechText: scene.speechText,
      visual_event: scene.visual_event,
      params: scene.params
    }))
  };
  return sha256(JSON.stringify(stable));
}

function localStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate())
  ].join("") + "-" + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join("");
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getStoryboardPrompt() {
  if (!storyboardPromptPromise) {
    storyboardPromptPromise = readFile(STORYBOARD_PROMPT_PATH, "utf8");
  }
  return storyboardPromptPromise;
}

const SPEECH_LETTER_NAMES = {
  A: "诶",
  B: "比",
  C: "西",
  D: "迪",
  E: "伊",
  F: "艾弗",
  G: "吉",
  H: "艾尺",
  I: "艾",
  J: "杰",
  K: "凯",
  L: "艾尔",
  M: "艾姆",
  N: "恩",
  O: "欧",
  P: "批",
  Q: "丘",
  R: "阿尔",
  S: "艾斯",
  T: "提",
  U: "优",
  V: "维",
  W: "达不溜",
  X: "艾克斯",
  Y: "歪",
  Z: "则"
};

function latexToPlainMath(value) {
  return String(value || "")
    .replace(/\\left|\\right/g, "")
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
    .replace(/\\text\{([^{}]*)\}/g, "$1")
    .replace(/\\mathrm\{([^{}]*)\}/g, "$1")
    .replace(/\\mathbf\{([^{}]*)\}/g, "$1")
    .replace(/\\sum/g, "Σ")
    .replace(/\\Delta/g, "Δ")
    .replace(/\\alpha/g, "α")
    .replace(/\\beta/g, "β")
    .replace(/\\gamma/g, "γ")
    .replace(/\\lambda/g, "λ")
    .replace(/\\mu/g, "μ")
    .replace(/\\pi/g, "π")
    .replace(/\\times/g, "×")
    .replace(/\\cdot/g, "·")
    .replace(/\\div/g, "÷")
    .replace(/\\approx/g, "≈")
    .replace(/\\neq/g, "≠")
    .replace(/\\leq|\\le/g, "≤")
    .replace(/\\geq|\\ge/g, "≥")
    .replace(/\\[,;:!]/g, "")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanNarration(value) {
  return String(value || "")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_, math) => latexToPlainMath(math))
    .replace(/\$([^$\n]+?)\$/g, (_, math) => latexToPlainMath(math))
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => latexToPlainMath(math))
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => latexToPlainMath(math))
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/\[\d{1,3}(?:\s*[,，、]\s*\d{1,3})*\]/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSpeechText(value) {
  let text = cleanNarration(value);
  text = text
    .replace(/([A-Za-z])-(?=[A-Za-z])/g, "$1 ")
    .replace(/([A-Za-z])\*(?=[^A-Za-z0-9]|$)/g, "$1 星")
    .replace(/(\d+(?:\.\d+)?)%/g, "百分之$1")
    .replace(/°/g, "度")
    .replace(/≈/g, "约等于")
    .replace(/≠/g, "不等于")
    .replace(/≥/g, "大于等于")
    .replace(/≤/g, "小于等于")
    .replace(/=/g, " 等于 ")
    .replace(/\+/g, " 加 ")
    .replace(/[−–—]/g, " 减 ")
    .replace(/-/g, " 减 ")
    .replace(/[×*]/g, " 乘 ")
    .replace(/[÷/]/g, " 除以 ")
    .replace(/>/g, " 大于 ")
    .replace(/</g, " 小于 ")
    .replace(/[()（）]/g, " ")
    .replace(/[{}[\]]/g, " ")
    .replace(/_/g, " ")
    .replace(/\^/g, " 的 ")
    .replace(/∞/g, "无穷")
    .replace(/±/g, "正负")
    .replace(/→/g, " 到 ");

  text = text.replace(/[A-Za-z]+[0-9]*/g, (token) => {
    const letters = token.replace(/[0-9]/g, "");
    const acronym = /^[A-Z]{1,4}$/.test(letters);
    const singleLower = /^[a-z]$/.test(letters);
    const variable = /^[A-Za-z][0-9]+$/.test(token) && letters.length <= 2;
    if (!acronym && !singleLower && !variable) return token;
    return [...token]
      .map((character) => {
        if (/[A-Za-z]/.test(character)) return SPEECH_LETTER_NAMES[character.toUpperCase()] || character;
        return character;
      })
      .join(" ");
  });

  return text.replace(/\s+/g, " ").trim();
}

function extractJson(raw) {
  let source = String(raw || "").trim();
  const fence = source.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) source = fence[1].trim();
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("模型没有返回 JSON 对象");
  }
  return JSON.parse(source.slice(start, end + 1));
}

function normalizeTemplate(value) {
  const template = asString(value).toLowerCase();
  const aliases = {
    hook: "concept",
    equation: "formula",
    contrast: "compare",
    process: "flow",
    checklist: "summary",
    chart: "graph",
    curve: "graph",
    diagram: "graph",
    coordinate: "graph"
  };
  const normalized = aliases[template] || template;
  return ALLOWED_TEMPLATES.has(normalized) ? normalized : "summary";
}

function normalizeItems(value, max = 6) {
  if (!Array.isArray(value)) return [];
  const items = [];
  for (const entry of value) {
    let item;
    if (typeof entry === "string") {
      item = { label: entry.trim(), detail: "", latex: "" };
    } else if (isObject(entry)) {
      item = {
        label: asString(entry.label || entry.text || entry.title || entry.name),
        detail: asString(entry.detail || entry.description || entry.note),
        latex: asString(entry.latex || entry.formula || entry.equation)
      };
    } else {
      continue;
    }
    if (!item.label && item.latex) item.label = item.latex;
    if (item.label || item.latex) items.push(item);
    if (items.length >= max) break;
  }
  return items;
}

function hasCjk(value) {
  return /[\u3400-\u9fff]/.test(String(value || ""));
}

function looksLikeLatexToken(value) {
  const source = String(value || "").trim();
  if (!source || hasCjk(source)) return false;
  return /[\\_^=+\-*/()[\]{}]/.test(source) || /^[A-Za-z](?:[_^](?:\{[^{}]*\}|[A-Za-z0-9]+))*$/.test(source);
}

function repairFormulaSteps(steps) {
  for (const step of steps) {
    if (!step) continue;
    if (looksLikeLatexToken(step.label) && step.latex && !looksLikeLatexToken(step.latex)) {
      const label = step.label;
      step.label = step.latex;
      step.latex = label;
    }
    if (step.latex && !looksLikeLatexToken(step.latex)) {
      step.detail = step.detail ? `${step.latex} ${step.detail}` : step.latex;
      step.latex = "";
    }
  }
  return steps;
}

function normalizePoints(value, max = 4) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (typeof entry === "string") return entry.trim();
      if (isObject(entry)) return asString(entry.label || entry.text || entry.detail);
      return "";
    })
    .filter(Boolean)
    .slice(0, max);
}

function normalizeSide(value, fallbackItems = []) {
  if (!isObject(value)) {
    return { heading: "", items: normalizeItems(fallbackItems) };
  }
  return {
    heading: asString(value.heading || value.title),
    items: normalizeItems(value.items || value.points || [])
  };
}

function normalizeGraphPoint(value) {
  if (Array.isArray(value) && value.length >= 2) {
    const x = clamp(Number(value[0]), 0, 100);
    const y = clamp(Number(value[1]), 0, 100);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  if (!isObject(value)) return null;
  const x = clamp(Number(value.x), 0, 100);
  const y = clamp(Number(value.y), 0, 100);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function normalizeGraphLine(value, index) {
  if (!isObject(value)) return null;
  const rawPoints = Array.isArray(value.points)
    ? value.points
    : Array.isArray(value.coordinates)
      ? value.coordinates
      : (Number.isFinite(Number(value.x1)) && Number.isFinite(Number(value.y1))
          && Number.isFinite(Number(value.x2)) && Number.isFinite(Number(value.y2))
        ? [[value.x1, value.y1], [value.x2, value.y2]]
        : []);
  const points = rawPoints.map(normalizeGraphPoint).filter(Boolean).slice(0, 6);
  if (points.length < 2) return null;
  const styleValue = asString(value.style || value.dash).toLowerCase();
  const style = ["solid", "dashed", "dotted"].includes(styleValue) ? styleValue : "solid";
  const colorValue = asString(value.color || value.tone).toLowerCase();
  const color = ["accent", "warm", "muted"].includes(colorValue)
    ? colorValue
    : ["accent", "warm", "muted"][index % 3];
  return {
    label: asString(value.label || value.name || value.text),
    points,
    style,
    color
  };
}

function normalizeGraph(params, heading) {
  const rawLines = Array.isArray(params.lines)
    ? params.lines
    : Array.isArray(params.curves)
      ? params.curves
      : Array.isArray(params.series)
        ? params.series
        : [];
  const lines = rawLines.map(normalizeGraphLine).filter(Boolean).slice(0, 5);
  const rawPoints = Array.isArray(params.points) ? params.points : (Array.isArray(params.markers) ? params.markers : []);
  const points = rawPoints.map((entry) => {
    const point = normalizeGraphPoint(entry);
    if (!point) return null;
    return {
      ...point,
      label: isObject(entry) ? asString(entry.label || entry.text || entry.name) : "",
      highlight: Boolean(isObject(entry) && (entry.highlight || entry.emphasis))
    };
  }).filter(Boolean).slice(0, 4);
  const rawProjections = Array.isArray(params.projections)
    ? params.projections
    : (Array.isArray(params.guides) ? params.guides : []);
  const projections = rawProjections.map((entry) => {
    if (!isObject(entry)) return null;
    const point = normalizeGraphPoint(entry);
    if (!point) return null;
    const axisValue = asString(entry.axis || entry.to).toLowerCase();
    const axis = ["x", "y", "both"].includes(axisValue) ? axisValue : "x";
    return {
      ...point,
      axis,
      label: asString(entry.label || entry.text)
    };
  }).filter(Boolean).slice(0, 3);
  const rawArrows = Array.isArray(params.arrows) ? params.arrows : [];
  const arrows = rawArrows.map((entry) => {
    if (!isObject(entry)) return null;
    const from = normalizeGraphPoint(entry.from || entry.start);
    const to = normalizeGraphPoint(entry.to || entry.end);
    if (!from || !to) return null;
    const colorValue = asString(entry.color || entry.tone).toLowerCase();
    return {
      from,
      to,
      label: asString(entry.label || entry.text),
      color: ["accent", "warm", "muted"].includes(colorValue) ? colorValue : "warm"
    };
  }).filter(Boolean).slice(0, 3);
  return {
    heading,
    xLabel: asString(params.xLabel || params.xAxis || params.horizontal || "x"),
    yLabel: asString(params.yLabel || params.yAxis || params.vertical || "y"),
    lines,
    points,
    projections,
    arrows
  };
}

function normalizeScene(raw, index) {
  if (!isObject(raw)) return null;
  let template = normalizeTemplate(raw.template);
  const narration = cleanNarration(raw.narration);
  if (!narration) return null;
  const params = isObject(raw.params) ? raw.params : {};
  const heading = asString(params.heading || params.title || raw.heading || "");
  const visualEvent = asString(raw.visual_event || raw.visualEvent);
  const duration = clamp(Number(raw.duration_sec) || 5, 3, 10);

  let normalizedParams = { heading };
  if (template === "concept" || template === "flow") {
    const items = normalizeItems(params.items || params.points || params.steps);
    normalizedParams = {
      heading,
      items: items.length ? items : [{ label: heading || narration.slice(0, 24), detail: "", latex: "" }]
    };
  } else if (template === "compare") {
    const items = normalizeItems(params.items);
    const half = Math.max(1, Math.ceil(items.length / 2));
    const left = normalizeSide(params.left, items.slice(0, half));
    const right = normalizeSide(params.right, items.slice(half));
    normalizedParams = {
      heading,
      left: { heading: left.heading || "左侧", items: left.items.length ? left.items : [{ label: "—", detail: "", latex: "" }] },
      right: { heading: right.heading || "右侧", items: right.items.length ? right.items : [{ label: "—", detail: "", latex: "" }] }
    };
  } else if (template === "formula") {
    const steps = repairFormulaSteps(normalizeItems(params.steps || params.items));
    const formula = asString(params.formula || params.latex || params.equation) || steps.find((item) => item.latex)?.latex || "";
    normalizedParams = {
      heading,
      formula,
      steps
    };
  } else if (template === "timeline") {
    const sourceEvents = Array.isArray(params.events) ? params.events : (Array.isArray(params.items) ? params.items : []);
    const events = sourceEvents.map((entry) => {
      if (typeof entry === "string") return { time: "", label: entry.trim(), detail: "" };
      if (!isObject(entry)) return null;
      return {
        time: asString(entry.time || entry.when || entry.date),
        label: asString(entry.label || entry.text || entry.title),
        detail: asString(entry.detail || entry.description)
      };
    }).filter((entry) => entry && (entry.label || entry.detail)).slice(0, 6);
    normalizedParams = { heading, events };
  } else if (template === "summary") {
    const points = normalizePoints(params.points || params.items);
    normalizedParams = {
      heading,
      points: points.length ? points : [narration],
      question: asString(params.question),
      answer: asString(params.answer)
    };
  } else if (template === "graph") {
    const graph = normalizeGraph(params, heading);
    if (graph.lines.length) {
      normalizedParams = graph;
    } else {
      template = "summary";
      const points = normalizePoints(params.points || params.items);
      normalizedParams = {
        heading,
        points: points.length ? points : [narration],
        question: asString(params.question),
        answer: asString(params.answer)
      };
    }
  }

  let id = asString(raw.id);
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) id = `s${index + 1}`;
  return {
    id,
    template,
    duration_sec: Math.round(duration * 10) / 10,
    narration,
    speechText: buildSpeechText(narration),
    visual_event: visualEvent,
    params: normalizedParams
  };
}

function scaleStoryboardDurations(scenes) {
  const total = scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
  const target = total < 15 ? 15 : total > 40 ? 40 : total;
  if (total === target) return scenes;
  const factor = target / total;
  for (const scene of scenes) {
    scene.duration_sec = Math.round(clamp(scene.duration_sec * factor, 3, 10) * 10) / 10;
  }
  const adjusted = scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
  const difference = Math.round((target - adjusted) * 10) / 10;
  if (difference !== 0) {
    const last = scenes[scenes.length - 1];
    last.duration_sec = Math.round(clamp(last.duration_sec + difference, 3, 10) * 10) / 10;
  }
  return scenes;
}

function normalizeStoryboard(raw, { question = "" } = {}) {
  if (!isObject(raw)) throw new Error("分镜不是 JSON 对象");
  if (!Array.isArray(raw.scenes)) throw new Error("分镜缺少 scenes");
  const scenes = raw.scenes.map(normalizeScene).filter(Boolean).slice(0, 5);
  if (scenes.length < 3) throw new Error("分镜少于 3 个镜头");
  const ids = new Set();
  for (let index = 0; index < scenes.length; index += 1) {
    if (ids.has(scenes[index].id)) scenes[index].id = `s${index + 1}`;
    ids.add(scenes[index].id);
  }
  scaleStoryboardDurations(scenes);
  const total = scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
  const meta = isObject(raw.meta) ? raw.meta : {};
  return {
    meta: {
      title: asString(meta.title) || asString(question).slice(0, 24) || "精读微动画",
      duration_sec: Math.round(total * 10) / 10,
      style: STYLE,
      source_note: asString(meta.source_note),
      source_section: asString(meta.source_section)
    },
    scenes
  };
}

function extractSentences(text) {
  return cleanNarration(text)
    .split(/(?<=[。！？!?])|\n+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 4);
}

function truncateNarration(text, maxLength = 110) {
  const clean = cleanNarration(text);
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1)}…`;
}

function normalizeNumberToken(token) {
  return String(token).replace(/[\s,，]/g, "");
}

function extractStoryboardNumbers(text) {
  const tokens = new Set();
  const normalized = String(text || "")
    .replace(/(\d)[\s,，]+(?=\d{3}(?:\D|$))/g, "$1")
    .replace(/\s+/g, " ");
  for (const match of normalized.matchAll(/(?<!\d)\d+(?:\.\d+)?(?!\d)/g)) {
    tokens.add(normalizeNumberToken(match[0]));
  }
  for (const match of String(text || "").matchAll(/[零〇一二三四五六七八九十百千万亿两]+[万千百亿]/g)) {
    tokens.add(match[0]);
  }
  return tokens;
}

function collectStoryboardText(value, output = []) {
  if (typeof value === "string") {
    output.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStoryboardText(item, output);
  } else if (isObject(value)) {
    for (const item of Object.values(value)) collectStoryboardText(item, output);
  }
  return output;
}

function storyboardNumbersComeFromAnswer(storyboard, answer) {
  const allowed = extractStoryboardNumbers(answer);
  const storyText = collectStoryboardText({
    title: storyboard.meta?.title,
    visuals: storyboard.scenes?.map((scene) => ({
      narration: scene.narration,
      visual_event: scene.visual_event,
      params: scene.params
    }))
  }).join(" ");
  const introduced = [...extractStoryboardNumbers(storyText)].filter((token) => !allowed.has(token));
  return introduced.length === 0;
}

function fallbackStoryboard(answer, question = "") {
  let sentences = extractSentences(answer);
  if (sentences.length < 3) {
    sentences = cleanNarration(answer).split(/[。！？!?；;]\s*/).map((part) => part.trim()).filter((part) => part.length >= 4);
  }
  if (sentences.length < 3) {
    const clean = cleanNarration(answer) || "本段回答缺少可展开的内容。";
    const size = Math.max(1, Math.ceil(clean.length / 3));
    sentences = [0, 1, 2].map((index) => clean.slice(index * size, (index + 1) * size)).filter(Boolean);
  }
  while (sentences.length < 3) sentences.push(sentences[sentences.length - 1] || "请回看上面的回答。");
  const scenes = sentences.slice(0, 3).map((sentence, index) => {
    const narration = truncateNarration(sentence, 75);
    return {
      id: `s${index + 1}`,
      template: "summary",
      duration_sec: 5,
      narration,
      visual_event: "要点依次出现并收束",
      params: {
        heading: index === 0 ? "先看结论" : index === 1 ? "逐步拆开" : "一起收束",
        points: [narration],
        question: index === 2 ? "这一节最关键的是什么？" : "",
        answer: ""
      }
    };
  });
  return normalizeStoryboard({
    meta: { title: (question || "精读微动画").slice(0, 24), duration_sec: 15, style: STYLE },
    scenes
  }, { question });
}

function readWavDuration(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) return 0;
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") return 0;
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bitsPerSample = 0;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString("ascii", offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (chunkId === "fmt " && chunkSize >= 16) {
      channels = buffer.readUInt16LE(dataStart + 2);
      sampleRate = buffer.readUInt32LE(dataStart + 4);
      bitsPerSample = buffer.readUInt16LE(dataStart + 14);
    } else if (chunkId === "data") {
      dataSize = Math.min(chunkSize, buffer.length - dataStart);
      break;
    }
    offset = dataStart + chunkSize + (chunkSize % 2);
  }
  if (!sampleRate || !channels || !bitsPerSample || !dataSize) return 0;
  return dataSize / (sampleRate * channels * (bitsPerSample / 8));
}

function srtTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = Math.floor(total % 60);
  const millis = Math.round((total - Math.floor(total)) * 1000);
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${pad(millis, 3)}`;
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

export class AnimationService {
  constructor({ getWorkspace, store, logger = console, ttsManager = null }) {
    this.getWorkspace = getWorkspace;
    this.store = store;
    this.logger = logger;
    this.ttsManager = ttsManager;
    this.jobs = new Map();
    this.activeJobs = new Set();
  }

  hasActiveJobs() {
    return this.activeJobs.size > 0;
  }

  jobDirectory(jobId) {
    if (!/^job-[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/.test(String(jobId))) {
      throw new AppError(400, "INVALID_ANIMATION_ID", "微动画任务 id 无效。");
    }
    const workspace = this.getWorkspace();
    return path.join(workspace.jobsDir, jobId);
  }

  async writeJob(job, name, value) {
    const filePath = path.join(job.dir, name);
    const payload = typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`;
    await writeFile(filePath, payload, "utf8");
    if (!job.files.includes(name)) job.files.push(name);
  }

  async updateJob(job, patch) {
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    await this.writeJob(job, "job.json", job);
    return job;
  }

  publicJob(job) {
    return job;
  }

  async createJob(input = {}) {
    const answer = typeof input.answer === "string" ? input.answer.trim() : "";
    if (!answer) throw new AppError(400, "ANIMATION_ANSWER_REQUIRED", "请先完成一次问答，再生成微动画。");
    if (answer.length > 16000) throw new AppError(400, "ANIMATION_ANSWER_TOO_LONG", "回答过长，无法直接生成微动画。");
    const workspace = this.getWorkspace();
    await workspace.ensure();
    const id = `job-${localStamp()}-${randomBytes(3).toString("hex")}`;
    const dir = path.join(workspace.jobsDir, id);
    await mkdir(dir, { recursive: true });
    const request = {
      question: typeof input.question === "string" ? input.question : "",
      sessionId: typeof input.sessionId === "string" && input.sessionId.trim() ? input.sessionId.trim() : null,
      noteId: typeof input.noteId === "string" ? input.noteId : null,
      courseId: typeof input.courseId === "string" ? input.courseId : null,
      noteTitle: typeof input.noteTitle === "string" ? input.noteTitle : "",
      sectionTitle: typeof input.sectionTitle === "string" ? input.sectionTitle : "",
      sectionTitles: Array.isArray(input.sectionTitles) ? input.sectionTitles : null,
      citations: Array.isArray(input.citations) ? input.citations : [],
      answer
    };
    const now = new Date().toISOString();
    const job = {
      id,
      dir,
      status: "queued",
      stage: "queued",
      message: "微动画任务已排队",
      createdAt: now,
      updatedAt: now,
      question: request.question,
      sessionId: request.sessionId,
      noteId: request.noteId,
      noteTitle: request.noteTitle,
      answerPreview: answer.slice(0, 300),
      files: [],
      warnings: []
    };
    await this.writeJob(job, "request.json", request);
    await this.writeJob(job, "job.json", job);
    this.jobs.set(id, job);
    this.activeJobs.add(id);
    void this.runJob(job, request)
      .catch((error) => this.failJob(job, error))
      .finally(() => this.activeJobs.delete(id));
    return this.publicJob(job);
  }

  async generateStoryboard(workspace, request) {
    const prompt = await getStoryboardPrompt();
    let provider = null;
    let storyboard;
    let cacheHit = false;
    try {
      provider = await this.store.resolveChatProvider({ role: "storyboard" });
      const cacheKey = sha256(JSON.stringify({
        version: 1,
        promptHash: sha256(prompt),
        question: request.question,
        answer: request.answer,
        providerId: provider.id,
        model: provider.model,
        style: STYLE
      }));
      const cacheFile = path.join(workspace.cacheDir, "storyboards", `${cacheKey}.json`);
      const cached = await readJsonIfExists(cacheFile);
      if (cached?.storyboard) {
        storyboard = normalizeStoryboard(cached.storyboard, { question: request.question });
        cacheHit = true;
      } else {
        const messages = [
          { role: "system", content: prompt },
          {
            role: "user",
            content: [
              `【当前笔记】${request.noteTitle || "未定位"}`,
              `【当前小节】${request.sectionTitle || "未定位"}`,
              `【用户问题】${request.question || "未提供"}`,
              "",
              "【回答原文】",
              request.answer
            ].join("\n")
          }
        ];
        const result = await chatWithProvider(provider, messages, { temperature: 0.2, maxTokens: 2200 });
        storyboard = normalizeStoryboard(extractJson(result.content), { question: request.question });
        if (!storyboardNumbersComeFromAnswer(storyboard, request.answer)) {
          throw new Error("分镜引入了回答中没有的数字或金额");
        }
        await mkdir(path.dirname(cacheFile), { recursive: true });
        await writeFile(cacheFile, `${JSON.stringify({
          version: 1,
          createdAt: new Date().toISOString(),
          providerId: provider.id,
          model: result.model || provider.model,
          storyboard
        }, null, 2)}\n`, "utf8");
      }
      return { storyboard, cacheHit, warning: null };
    } catch (error) {
      return {
        storyboard: fallbackStoryboard(request.answer, request.question),
        cacheHit: false,
        warning: `分镜生成未通过，已改用简化分镜：${error?.message || "未知错误"}`
      };
    }
  }

  async resolveTextSpeechFallback() {
    let chatProvider;
    try {
      chatProvider = await this.store.resolveChatProvider({ role: "storyboard" });
    } catch {
      chatProvider = await this.store.resolveChatProvider({ role: "chat" });
    }
    return {
      ...chatProvider,
      id: `${chatProvider.id}:speech`,
      label: `${chatProvider.label || chatProvider.id}（语音合成）`,
      kind: "tts",
      adapter: "openai-speech",
      options: {
        ...(chatProvider.options || {}),
        voice: chatProvider.options?.speechVoice || "alloy"
      },
      textSpeechFallback: true
    };
  }

  async synthesizeScenes(workspace, storyboard, request) {
    let primaryError = null;
    let primaryProvider = null;
    try {
      primaryProvider = await this.store.resolveTtsProvider();
    } catch (error) {
      primaryError = error;
    }

    if (primaryProvider) {
      try {
        return await this.synthesizeScenesWithProvider(workspace, storyboard, request, primaryProvider, {
          autoStart: true
        });
      } catch (error) {
        primaryError = error;
      }
    }

    let fallbackError = null;
    try {
      const fallbackProvider = await this.resolveTextSpeechFallback();
      const result = await this.synthesizeScenesWithProvider(workspace, storyboard, request, fallbackProvider, {
        autoStart: false
      });
      const source = primaryError
        ? `语音合成不可用，已改用文本模型 ${fallbackProvider.model} 合成旁白`
        : `未检测到可用的语音合成配置，已改用文本模型 ${fallbackProvider.model} 合成旁白`;
      result.warning = result.warning ? `${source}；${result.warning}` : `${source}。`;
      return result;
    } catch (error) {
      fallbackError = error;
    }

    for (const scene of storyboard.scenes) {
      scene.audioUrl = null;
      scene.audioDurationSec = 0;
    }
    const reason = fallbackError?.message || primaryError?.message || "未知错误";
    return {
      audioAvailable: false,
      warning: `语音合成不可用，已生成静音版：${reason}`,
      cacheHits: [],
      ttsSpeed: 1
    };
  }

  async synthesizeScenesWithProvider(workspace, storyboard, request, provider, { autoStart = false } = {}) {
    let lease = null;
    try {
      if (autoStart && this.ttsManager) {
        lease = await this.ttsManager.acquire(provider);
      }
      const voice = provider.options?.voice || (provider.adapter === "local-tts" ? "zf_001" : "alloy");
      const audioDir = path.join(request.dir, "audio");
      await mkdir(audioDir, { recursive: true });
      const cacheDir = path.join(workspace.cacheDir, "tts");
      await mkdir(cacheDir, { recursive: true });
      const plannedDurations = new Map(storyboard.scenes.map((scene) => [scene.id, scene.duration_sec]));

      const renderScenes = async (speed) => {
        const cacheHits = [];
        for (const scene of storyboard.scenes) {
          const text = scene.speechText || buildSpeechText(scene.narration);
          const cacheKey = sha256(JSON.stringify({
            version: 2,
            providerId: provider.id,
            model: provider.model || "kokoro",
            voice,
            speed,
            text
          }));
          const cacheFile = path.join(cacheDir, `${cacheKey}.wav`);
          let audio;
          let fromCache = true;
          try {
            audio = await readFile(cacheFile);
          } catch {
            fromCache = false;
            const result = await synthesizeWithProvider(provider, { input: text, voice, speed });
            audio = result.audio;
            await writeFile(cacheFile, audio);
          }
          await writeFile(path.join(audioDir, `${scene.id}.wav`), audio);
          const audioDuration = readWavDuration(audio);
          scene.audioDurationSec = Math.round(audioDuration * 100) / 100;
          scene.duration_sec = Math.max(
            plannedDurations.get(scene.id) || scene.duration_sec,
            Math.round((Math.max(audioDuration, 0) + 0.35) * 10) / 10
          );
          scene.audioUrl = `/api/animation/${request.id}/audio/${scene.id}.wav`;
          cacheHits.push(fromCache);
        }
        return cacheHits;
      };

      let speed = 1;
      let cacheHits = await renderScenes(speed);
      let warning = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const currentDuration = storyboard.scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
        if (currentDuration <= 40) break;
        const totalAudio = storyboard.scenes.reduce((sum, scene) => sum + (scene.audioDurationSec || 0), 0);
        const targetAudio = Math.max(1, 40 - storyboard.scenes.length * 0.35);
        if (totalAudio <= targetAudio) break;
        const nextSpeed = Math.min(1.8, (totalAudio / targetAudio) * speed);
        if (nextSpeed <= speed + 0.02) break;
        speed = Math.round(nextSpeed * 100) / 100;
        cacheHits = await renderScenes(speed);
        warning = `旁白语速已自动调整为 ${speed} 倍，以尽量控制在 40 秒内。`;
      }
      const finalDuration = storyboard.scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
      if (finalDuration > 40) {
        const extra = `当前成片约 ${Math.round(finalDuration * 10) / 10} 秒，超过 40 秒；可以缩短旁白后重新生成。`;
        warning = warning ? `${warning}${extra}` : extra;
      } else if (speed > 1 && !warning) {
        warning = `旁白语速已自动调整为 ${speed} 倍，以控制在 40 秒内。`;
      }
      return { audioAvailable: true, warning, cacheHits, ttsSpeed: speed };
    } finally {
      if (lease && this.ttsManager) {
        try {
          await this.ttsManager.release(provider);
        } catch (error) {
          this.logger.warn?.("[animation] 关闭本机配音服务失败", error);
        }
      }
    }
  }

  async runJob(job, request) {
    const workspace = this.getWorkspace();
    const runRequest = { ...request, id: job.id, dir: job.dir };
    await this.updateJob(job, { status: "storyboard", stage: "storyboard", message: "正在生成分镜" });

    const storyboardResult = await this.generateStoryboard(workspace, request);
    const storyboard = storyboardResult.storyboard;
    if (storyboardResult.warning) {
      job.warnings.push(storyboardResult.warning);
      await this.updateJob(job, { warnings: job.warnings });
    }

    await this.updateJob(job, {
      status: "tts",
      stage: "tts",
      message: "正在合成本机旁白",
      storyboard,
      storyboardCacheHit: storyboardResult.cacheHit
    });

    const audioResult = await this.synthesizeScenes(workspace, storyboard, runRequest);
    if (audioResult.warning) {
      job.warnings.push(audioResult.warning);
    }
    if (audioResult.audioAvailable) {
      for (const scene of storyboard.scenes) {
        const audioFile = `audio/${scene.id}.wav`;
        if (!job.files.includes(audioFile)) job.files.push(audioFile);
      }
    }

    const totalDuration = storyboard.scenes.reduce((sum, scene) => sum + scene.duration_sec, 0);
    storyboard.meta.duration_sec = Math.round(totalDuration * 10) / 10;
    let cursor = 0;
    const timelineScenes = storyboard.scenes.map((scene, index) => {
      const start = cursor;
      cursor += scene.duration_sec;
      return {
        ...scene,
        index: index + 1,
        startSec: Math.round(start * 100) / 100,
        audioUrl: scene.audioUrl || null,
        audioDurationSec: scene.audioDurationSec || 0
      };
    });
    const timeline = {
      version: 1,
      jobId: job.id,
      meta: {
        ...storyboard.meta,
        durationSec: Math.round(cursor * 10) / 10,
        audioAvailable: audioResult.audioAvailable,
        ttsSpeed: audioResult.ttsSpeed || 1
      },
      scenes: timelineScenes
    };

    const subtitleLines = [];
    for (const scene of timelineScenes) {
      subtitleLines.push(`${scene.index}\n${srtTime(scene.startSec)} --> ${srtTime(scene.startSec + scene.duration_sec)}\n${scene.narration}\n`);
    }
    const narrationLines = [
      `# ${storyboard.meta.title}`,
      "",
      ...timelineScenes.flatMap((scene) => [
        `## ${scene.index}. ${scene.template}${scene.params?.heading ? ` · ${scene.params.heading}` : ""}`,
        "",
        scene.narration,
        "",
        scene.visual_event ? `> 视觉事件：${scene.visual_event}` : "",
        ""
      ])
    ];

    await this.writeJob(job, "storyboard.json", storyboard);
    await this.writeJob(job, "timeline.json", timeline);
    await this.writeJob(job, "subtitles.srt", subtitleLines.join("\n"));
    await this.writeJob(job, "narration.md", narrationLines.join("\n"));
    job.warnings = job.warnings.filter(Boolean);
    await this.updateJob(job, {
      status: "done",
      stage: "done",
      message: "微动画已生成",
      storyboard,
      timeline,
      audioAvailable: audioResult.audioAvailable,
      audioCacheHits: audioResult.cacheHits,
      audioTtsSpeed: audioResult.ttsSpeed || 1,
      storyboardCacheHit: storyboardResult.cacheHit,
      completedAt: new Date().toISOString()
    });
  }

  async failJob(job, error) {
    const message = error?.message || "微动画生成失败";
    job.warnings = Array.isArray(job.warnings) ? job.warnings : [];
    job.warnings.push(message);
    try {
      await this.updateJob(job, {
        status: "error",
        stage: "error",
        message,
        error: { code: error?.code || "ANIMATION_FAILED", message },
        completedAt: new Date().toISOString()
      });
    } catch (writeError) {
      this.logger.error?.("[animation] 无法写入失败任务", writeError);
    }
  }

  async getJob(jobId) {
    if (this.jobs.has(jobId)) return this.publicJob(this.jobs.get(jobId));
    const dir = this.jobDirectory(jobId);
    const job = await readJsonIfExists(path.join(dir, "job.json"));
    if (!job) throw new AppError(404, "ANIMATION_NOT_FOUND", "找不到这个微动画任务。");
    this.jobs.set(jobId, job);
    return this.publicJob(job);
  }

  async listJobs({ limit = 500 } = {}) {
    const workspace = this.getWorkspace();
    await workspace.ensure();
    let entries;
    try {
      entries = await readdir(workspace.jobsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const jobs = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^job-[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/.test(entry.name)) continue;
      const job = await readJsonIfExists(path.join(workspace.jobsDir, entry.name, "job.json"));
      if (job) jobs.push(job);
    }
    jobs.sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")));
    return jobs.slice(0, Math.max(1, Math.min(1000, Number(limit) || 500)));
  }

  async findJobsForSession(session, answer) {
    const normalizedAnswer = String(answer || "").trim();
    const jobs = await this.listJobs({ limit: 1000 });
    const matching = [];
    for (const job of jobs) {
      if (job.sessionId) {
        if (job.sessionId === session.id) matching.push(job);
        continue;
      }
      if (!job.question || job.question !== (session.question || "")) continue;
      const request = await readJsonIfExists(path.join(this.jobDirectory(job.id), "request.json"));
      if (request && String(request.answer || "").trim() === normalizedAnswer) {
        matching.push(job);
      }
    }
    return matching;
  }

  async linkLegacyJobs() {
    const workspace = this.getWorkspace();
    const jobs = await this.listJobs({ limit: 1000 });
    const unlinked = jobs.filter((job) => !job.sessionId);
    if (!unlinked.length) return 0;
    const sessions = await workspace.listSessions({ limit: 500 });
    const answers = new Map();
    for (const session of sessions) {
      try {
        const detail = await workspace.getSession(session.id);
        answers.set(session.id, String(detail.answer || "").trim());
      } catch {
        // 损坏的记录不参与匹配。
      }
    }
    let linked = 0;
    for (const job of unlinked) {
      const request = await readJsonIfExists(path.join(this.jobDirectory(job.id), "request.json"));
      if (!request) continue;
      const match = sessions.find((session) => session.question === job.question && answers.get(session.id) === String(request.answer || "").trim());
      if (!match) continue;
      job.sessionId = match.id;
      await writeFile(path.join(this.jobDirectory(job.id), "job.json"), `${JSON.stringify(job, null, 2)}\n`, "utf8");
      this.jobs.set(job.id, job);
      linked += 1;
    }
    return linked;
  }

  async deleteJobs(jobIds) {
    const ids = [...new Set(jobIds)];
    for (const jobId of ids) {
      if (this.activeJobs.has(jobId)) {
        throw new AppError(409, "ANIMATION_IN_PROGRESS", "有微动画正在生成，请稍后再删除。");
      }
      this.jobDirectory(jobId);
    }
    for (const jobId of ids) {
      await rm(this.jobDirectory(jobId), { recursive: true, force: true });
      this.jobs.delete(jobId);
    }
    return { deleted: ids.length, ids };
  }

  async cleanupOrphanedJobs() {
    const workspace = this.getWorkspace();
    await this.linkLegacyJobs();
    const sessionIds = new Set(await workspace.listSessionIds());
    const jobs = await this.listJobs({ limit: 1000 });
    const orphanIds = jobs
      .filter((job) => !job.sessionId || !sessionIds.has(job.sessionId))
      .map((job) => job.id);
    if (!orphanIds.length) return { deleted: 0, ids: [] };
    return this.deleteJobs(orphanIds);
  }

  async pruneStoryboardCache(jobs = null) {
    const workspace = this.getWorkspace();
    const remaining = jobs || await this.listJobs({ limit: 1000 });
    const keep = new Set(
      remaining
        .map((job) => storyboardFingerprint(job.storyboard))
        .filter(Boolean)
    );
    const cacheDir = path.join(workspace.cacheDir, "storyboards");
    let entries;
    try {
      entries = await readdir(cacheDir, { withFileTypes: true });
    } catch {
      return { deleted: 0 };
    }
    let deleted = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const cached = await readJsonIfExists(path.join(cacheDir, entry.name));
      if (!cached?.storyboard || !keep.has(storyboardFingerprint(cached.storyboard))) {
        await rm(path.join(cacheDir, entry.name), { force: true });
        deleted += 1;
      }
    }
    return { deleted };
  }

  async pruneTtsCache(jobs = null) {
    const workspace = this.getWorkspace();
    const remaining = jobs || await this.listJobs({ limit: 1000 });
    const keep = new Set();
    for (const job of remaining) {
      const audioDir = path.join(workspace.jobsDir, job.id, "audio");
      let files;
      try {
        files = await readdir(audioDir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.isFile() || !/\.wav$/i.test(file.name)) continue;
        try {
          const audio = await readFile(path.join(audioDir, file.name));
          keep.add(sha256Buffer(audio));
        } catch {
          // 读不到音频时仍可继续清理其他缓存。
        }
      }
    }
    const cacheDir = path.join(workspace.cacheDir, "tts");
    let entries;
    try {
      entries = await readdir(cacheDir, { withFileTypes: true });
    } catch {
      return { deleted: 0 };
    }
    let deleted = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !/\.wav$/i.test(entry.name)) continue;
      try {
        const audio = await readFile(path.join(cacheDir, entry.name));
        if (!keep.has(sha256Buffer(audio))) {
          await rm(path.join(cacheDir, entry.name), { force: true });
          deleted += 1;
        }
      } catch {
        // 读取失败的缓存不强行删除。
      }
    }
    return { deleted };
  }

  async clearJobs() {
    if (this.activeJobs.size > 0) {
      throw new AppError(409, "ANIMATION_IN_PROGRESS", "有微动画正在生成，请稍后再清空历史。");
    }
    const workspace = this.getWorkspace();
    await workspace.ensure();
    const entries = await readdir(workspace.jobsDir, { withFileTypes: true });
    let deleted = 0;
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^job-[0-9]{8}-[0-9]{6}-[a-f0-9]{6}$/.test(entry.name)) continue;
      await rm(path.join(workspace.jobsDir, entry.name), { recursive: true, force: true });
      deleted += 1;
    }
    this.jobs.clear();
    return { deleted };
  }

  async readAudio(jobId, sceneId) {
    const normalizedSceneId = String(sceneId).replace(/\.wav$/i, "");
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(normalizedSceneId)) {
      throw new AppError(400, "INVALID_SCENE_ID", "镜头 id 无效。");
    }
    const job = await this.getJob(jobId);
    const scene = Array.isArray(job.timeline?.scenes)
      ? job.timeline.scenes.find((item) => item.id === normalizedSceneId)
      : null;
    if (!scene?.audioUrl) {
      throw new AppError(404, "ANIMATION_AUDIO_NOT_FOUND", "这个镜头没有音频。");
    }
    const audioPath = path.join(job.dir, "audio", `${normalizedSceneId}.wav`);
    try {
      return await readFile(audioPath);
    } catch {
      throw new AppError(404, "ANIMATION_AUDIO_NOT_FOUND", "找不到这个镜头的音频文件。");
    }
  }
}

export {
  extractJson,
  fallbackStoryboard,
  normalizeStoryboard,
  readWavDuration
};
