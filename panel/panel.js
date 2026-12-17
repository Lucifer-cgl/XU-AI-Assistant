const LOCAL_API_BASE = (() => {
  if (
    window.location.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(window.location.hostname) &&
    window.location.pathname.startsWith("/panel/")
  ) {
    return window.location.origin;
  }
  return "http://127.0.0.1:8787";
})();
const CONTEXT_POLL_MS = 1500;
const HEALTH_POLL_MS = 8000;
const ANSWER_TIMEOUT_MS = 180000;

const elements = {
  serviceState: document.querySelector("#service-state"),
  themeToggle: document.querySelector("#theme-toggle"),
  openHistory: document.querySelector("#open-history"),
  historyDialog: document.querySelector("#history-dialog"),
  closeHistory: document.querySelector("#close-history"),
  clearHistory: document.querySelector("#clear-history"),
  historyCount: document.querySelector("#history-count"),
  historyEmpty: document.querySelector("#history-empty"),
  historyList: document.querySelector("#history-list"),
  warning: document.querySelector("#service-warning"),
  warningTitle: document.querySelector("#warning-title"),
  warningText: document.querySelector("#warning-text"),
  contextBadge: document.querySelector("#context-badge"),
  contextEmpty: document.querySelector("#context-empty"),
  contextDetails: document.querySelector("#context-details"),
  courseName: document.querySelector("#course-name"),
  noteTitle: document.querySelector("#note-title"),
  sectionTitle: document.querySelector("#section-title"),
  contextHint: document.querySelector("#context-hint"),
  questionForm: document.querySelector("#question-form"),
  question: document.querySelector("#question"),
  scopeSelect: document.querySelector("#scope-select"),
  askButton: document.querySelector("#ask-button"),
  quickQuestions: document.querySelector("#quick-questions"),
  answerSection: document.querySelector("#answer-section"),
  answerMeta: document.querySelector("#answer-meta"),
  answerQuestion: document.querySelector("#answer-question"),
  answerLoading: document.querySelector("#answer-loading"),
  answerLoadingText: document.querySelector("#answer-loading-text"),
  answerProgress: document.querySelector("#answer-progress"),
  answerError: document.querySelector("#answer-error"),
  answerContent: document.querySelector("#answer-content"),
  answerStorage: document.querySelector("#answer-storage"),
  answerCacheState: document.querySelector("#answer-cache-state"),
  answerSessionDir: document.querySelector("#answer-session-dir"),
  answerSessionFiles: document.querySelector("#answer-session-files"),
  copySessionPath: document.querySelector("#copy-session-path"),
  generateAnimation: document.querySelector("#generate-animation"),
  animationGenerationStatus: document.querySelector("#animation-generation-status"),
  animationSection: document.querySelector("#animation-section"),
  animationMeta: document.querySelector("#animation-meta"),
  animationJobStatus: document.querySelector("#animation-job-status"),
  animationFrameWrap: document.querySelector("#animation-frame-wrap"),
  animationStage: document.querySelector("#animation-stage"),
  animationSubtitle: document.querySelector("#animation-subtitle"),
  animationControls: document.querySelector("#animation-controls"),
  animationPlay: document.querySelector("#animation-play"),
  animationRestart: document.querySelector("#animation-restart"),
  animationFullscreen: document.querySelector("#animation-fullscreen"),
  animationRecord: document.querySelector("#animation-record"),
  animationFloatClose: document.querySelector("#animation-float-close"),
  animationProgressRow: document.querySelector("#animation-progress-row"),
  animationSeek: document.querySelector("#animation-seek"),
  animationTime: document.querySelector("#animation-time"),
  animationSceneMeta: document.querySelector("#animation-scene-meta"),
  animationWarnings: document.querySelector("#animation-warnings"),
  animationStorage: document.querySelector("#animation-storage"),
  animationDir: document.querySelector("#animation-dir"),
  animationFiles: document.querySelector("#animation-files"),
  citationsSection: document.querySelector("#citations-section"),
  citationCount: document.querySelector("#citation-count"),
  citationList: document.querySelector("#citation-list"),
  answerAiNote: document.querySelector("#answer-ai-note"),
  checkUpdate: document.querySelector("#check-update"),
  versionLabel: document.querySelector("#version-label"),
  toast: document.querySelector("#toast")
};

const state = {
  context: null,
  contextKey: undefined,
  contextError: "",
  contextInFlight: null,
  health: { reachable: false, configured: false, version: "", providerId: "" },
  healthInFlight: null,
  serviceStartError: "",
  busy: false,
  lastAnswer: null,
  lastQuestion: "",
  lastContext: null,
  currentSessionId: null,
  historySessions: [],
  historyLoaded: false,
  streamingText: ""
};

const animationState = {
  token: 0,
  generating: false,
  job: null,
  timeline: null,
  index: -1,
  playing: false,
  paused: false,
  finished: false,
  audio: null,
  sceneTimer: null,
  sceneStartedAt: 0,
  sceneRemainingMs: 0,
  totalDurationSec: 0,
  progressTimer: null,
  progressBaseSec: 0,
  progressStartedAt: 0,
  seeking: false,
  recording: false,
  exporting: false
};

let toastTimer = null;
let animationPipWindow = null;
let animationPipTimer = null;
let animationPipStage = null;
let animationPipSubtitle = null;
let animationPipTime = null;
let animationPipPlay = null;
let animationPipRendered = {
  index: -2,
  offset: 0,
  playing: false,
  paused: true,
  finished: false,
  at: 0
};
let animationSyncChannel = null;
let animationMirrorCount = 0;
let animationMirrorTabId = null;
let animationMirrorWindowId = null;
let animationMirrorMode = false;
let animationMirrorClientId = null;
let exportMode = false;
let floatMode = false;
let floatResizeObserver = null;
let floatResizeFrame = 0;
const NATIVE_HOST_NAME = "com.xuassistant.local";
const LOCAL_SERVICE_IDLE_MS = 30 * 60 * 1000;
const XU_URL_PATTERN = /^(?:https:\/\/(?:xu\.lucifer-cgl\.workers\.dev|lucifer\.gicp\.fun)\/|http:\/\/127\.0\.0\.1:5175\/)/i;
let nativeServicePort = null;
let nativeServiceStarting = null;
let localServiceIdleTimer = null;
let nativeServiceDisconnecting = false;

const standaloneJobId = new URLSearchParams(window.location.search).get("standalone");
if (standaloneJobId) {
  void initStandalone(standaloneJobId).catch((error) => {
    console.error("XU 精读助手动画页初始化失败", error);
    showToast(error?.message || "动画页初始化失败", "error");
  });
} else {
  init().catch((error) => {
    console.error("XU 精读助手初始化失败", error);
    elements.serviceState.textContent = "初始化失败";
    elements.serviceState.dataset.state = "offline";
  });
}

const THEME_STORAGE_KEY = "xu-ui-theme";

function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function syncThemeButton() {
  if (!elements.themeToggle) return;
  const dark = currentTheme() === "dark";
  elements.themeToggle.textContent = dark ? "浅色" : "夜间";
  elements.themeToggle.title = dark ? "切换到浅色配色" : "切换到夜间配色";
  elements.themeToggle.setAttribute("aria-label", elements.themeToggle.title);
}

function setTheme(theme, persist = true) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // localStorage 不可用时只影响持久化。
    }
  }
  if (animationPipWindow && !animationPipWindow.closed) {
    try {
      animationPipWindow.document.documentElement.dataset.theme = next;
    } catch {
      // PiP 窗口可能已关闭。
    }
  }
  syncThemeButton();
}

function toggleTheme() {
  setTheme(currentTheme() === "dark" ? "light" : "dark");
}

async function init() {
  elements.versionLabel.textContent = `v${chrome.runtime.getManifest().version}`;
  syncThemeButton();
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY) setTheme(event.newValue, false);
  });
  await restoreScope();
  bindEvents();
  registerLocalServiceLifecycle();

  try {
    await chrome.runtime.sendMessage({ type: "PANEL_OPENED" });
  } catch {
    // 扩展刚重载时可能无法通知，页面本身仍可继续工作。
  }

  window.addEventListener("pagehide", () => {
    closeAnimationPip();
    stopLocalService({ reason: "panel" });
    try {
      chrome.runtime.sendMessage({ type: "PANEL_CLOSED" });
    } catch {
      // ignore
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "CLOSE_PANEL_VIEW") window.close();
    return false;
  });

  if (await hasOpenXuTab()) {
    await ensureLocalService();
  }
  await Promise.all([refreshHealth(), refreshContext()]);
  void refreshHistoryList();
  ensureAnimationSyncChannel();
  window.setInterval(broadcastAnimationState, 150);
  window.setInterval(() => {
    refreshContext();
  }, CONTEXT_POLL_MS);
  window.setInterval(() => {
    refreshHealth();
  }, HEALTH_POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) touchLocalServiceActivity();
    refreshHealth();
    refreshContext();
  });
}

async function initStandalone(jobId) {
  document.body.classList.add("standalone-mode");
  const params = new URLSearchParams(window.location.search);
  animationMirrorMode = params.get("sync") === "1";
  exportMode = params.get("export") === "1";
  floatMode = params.get("float") === "1";
  if (floatMode) document.body.classList.add("float-mode");
  if (exportMode) document.body.classList.add("export-mode", "animation-recording");
  window.addEventListener("pagehide", closeAnimationPip);
  bindEvents();
  try {
    const payload = await localFetch(`/api/animation/${encodeURIComponent(jobId)}`);
    const job = payload.job;
    if (!job) throw new LocalServiceError("找不到这个微动画任务。");
    resumeAnimationJob(job);
    document.title = `微动画 · ${job.question || job.id}`;
    elements.animationFloatClose.hidden = !floatMode;
    if (floatMode) installFloatResize();
    if (animationMirrorMode) initAnimationMirrorSync();
    if (exportMode) window.__xuExportReady = true;
  } catch (error) {
    showToast(error?.message || "无法加载微动画", "error");
    elements.animationSection.hidden = false;
    elements.animationJobStatus.textContent = error?.message || "无法加载微动画";
  }
}

function fitFloatFrame() {
  if (!floatMode) return;
  const section = elements.animationSection;
  const frame = section.querySelector(".animation-frame");
  if (!frame) return;
  const frameWrap = section.querySelector(".animation-frame-wrap");
  const subtitle = elements.animationSubtitle;
  const controls = elements.animationControls;
  const progress = elements.animationProgressRow;
  const sectionStyle = window.getComputedStyle(section);
  const number = (value) => {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const padX = number(sectionStyle.paddingLeft) + number(sectionStyle.paddingRight);
  const padY = number(sectionStyle.paddingTop) + number(sectionStyle.paddingBottom);
  const gap = number(sectionStyle.rowGap);
  const wrapGap = frameWrap ? number(window.getComputedStyle(frameWrap).rowGap) : 0;
  const controlsHeight = controls && !controls.hidden ? controls.offsetHeight : 0;
  const progressHeight = progress && !progress.hidden ? progress.offsetHeight : 0;
  const subtitleHeight = subtitle ? subtitle.offsetHeight : 0;
  const availableWidth = Math.max(120, section.clientWidth - padX);
  const availableHeight = Math.max(
    80,
    section.clientHeight - padY - controlsHeight - progressHeight - subtitleHeight - gap * 2 - wrapGap
  );
  const scale = Math.min(availableWidth / 16, availableHeight / 9);
  const width = Math.max(120, Math.floor(16 * scale));
  const height = Math.max(68, Math.floor(9 * scale));
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.style.maxWidth = "100%";
  if (frameWrap) frameWrap.style.width = `${width}px`;
  if (subtitle) subtitle.style.width = `${width}px`;
  if (controls) controls.style.width = `${width}px`;
  if (progress) progress.style.width = `${width}px`;
}

function installFloatResize() {
  if (floatResizeObserver) return;
  const schedule = () => {
    if (floatResizeFrame) window.cancelAnimationFrame(floatResizeFrame);
    floatResizeFrame = window.requestAnimationFrame(() => {
      floatResizeFrame = 0;
      fitFloatFrame();
    });
  };
  window.addEventListener("resize", schedule);
  if (typeof ResizeObserver !== "undefined") {
    floatResizeObserver = new ResizeObserver(schedule);
    for (const element of [
      elements.animationSection,
      elements.animationSubtitle,
      elements.animationControls,
      elements.animationProgressRow
    ]) {
      if (element) floatResizeObserver.observe(element);
    }
  }
  schedule();
}

function setAnimationAudioMuted(muted) {
  if (animationState.audio) animationState.audio.muted = Boolean(muted);
}

function ensureAnimationSyncChannel() {
  if (animationSyncChannel || typeof BroadcastChannel === "undefined") return animationSyncChannel;
  animationSyncChannel = new BroadcastChannel("xu-animation-sync");
  animationSyncChannel.onmessage = (event) => {
    const message = event.data;
    if (!message) return;
    if (message.type === "mirror-open") {
      if (message.jobId !== animationState.job?.id) return;
      animationMirrorCount += 1;
      setAnimationAudioMuted(true);
      broadcastAnimationState();
      return;
    }
    if (message.type === "mirror-closed") {
      animationMirrorCount = Math.max(0, animationMirrorCount - 1);
      if (animationMirrorCount === 0) setAnimationAudioMuted(false);
      return;
    }
    if (message.type === "mirror-ready") {
      broadcastAnimationState();
      return;
    }
    if (message.type === "command" && message.jobId === animationState.job?.id) {
      if (message.command === "toggle") toggleAnimationPlayback();
      else if (message.command === "restart") restartAnimation();
      else if (message.command === "seek") seekAnimationTo(Number(message.seconds) || 0);
      broadcastAnimationState();
    }
  };
  return animationSyncChannel;
}

function broadcastAnimationState() {
  if (!animationSyncChannel || !animationState.job) return;
  animationSyncChannel.postMessage({
    type: "state",
    jobId: animationState.job.id,
    index: animationState.index,
    global: currentAnimationTime(),
    playing: animationState.playing,
    paused: animationState.paused,
    finished: animationState.finished,
    total: animationState.totalDurationSec
  });
}

function closeAnimationMirrorTab() {
  const tabId = animationMirrorTabId;
  animationMirrorTabId = null;
  animationMirrorCount = 0;
  setAnimationAudioMuted(false);
  if (tabId !== null && tabId !== undefined && chrome?.tabs?.remove) {
    try {
      const removing = chrome.tabs.remove(tabId);
      removing?.catch?.(() => {});
    } catch {
      // 标签页可能已经被用户关闭。
    }
  }
}

function closeAnimationMirrorWindow() {
  const windowId = animationMirrorWindowId;
  animationMirrorWindowId = null;
  animationMirrorCount = 0;
  setAnimationAudioMuted(false);
  if (windowId !== null && windowId !== undefined && chrome?.windows?.remove) {
    try {
      const removing = chrome.windows.remove(windowId);
      removing?.catch?.(() => {});
    } catch {
      // 小窗可能已经被用户关闭。
    }
  }
}

async function openAnimationPopupWindow(jobId) {
  if (!jobId) return false;
  if (!chrome?.windows?.create) {
    showToast("当前浏览器无法打开悬浮小窗。", "error");
    return false;
  }
  closeAnimationMirrorTab();
  closeAnimationMirrorWindow();
  const url = chrome.runtime.getURL(`panel/index.html?standalone=${encodeURIComponent(jobId)}&sync=1&float=1`);
  const created = await chrome.windows.create({
    url,
    type: "popup",
    width: 760,
    height: 560,
    focused: true
  });
  animationMirrorWindowId = created?.id ?? null;
  return true;
}

async function openStandalonePage(jobId) {
  if (!jobId) return false;
  if (!chrome?.tabs?.create) {
    showToast("当前浏览器无法打开独立动画页。", "error");
    return false;
  }
  closeAnimationMirrorTab();
  const url = chrome.runtime.getURL(`panel/index.html?standalone=${encodeURIComponent(jobId)}&sync=1`);
  const tab = await chrome.tabs.create({ url });
  animationMirrorTabId = tab?.id ?? null;
  return true;
}

function initAnimationMirrorSync() {
  if (!animationMirrorMode || typeof BroadcastChannel === "undefined") return;
  animationMirrorClientId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  animationSyncChannel = new BroadcastChannel("xu-animation-sync");
  animationSyncChannel.onmessage = (event) => {
    const message = event.data;
    if (message?.type === "state") applyAnimationMirrorState(message);
  };
  const announce = (type) => {
    animationSyncChannel.postMessage({
      type,
      clientId: animationMirrorClientId,
      jobId: animationState.job?.id
    });
  };
  announce("mirror-open");
  announce("mirror-ready");
  window.addEventListener("pagehide", () => {
    try {
      announce("mirror-closed");
    } catch {
      // 页面已经销毁。
    }
  }, { once: true });
}

function applyAnimationMirrorState(state) {
  if (!animationMirrorMode || !animationState.timeline || state.jobId !== animationState.job?.id) return;
  if (animationState.seeking) return;
  const targetGlobal = Math.max(0, Number(state.global) || 0);
  const targetPlaying = Boolean(state.playing);
  const targetIndex = state.index < 0 ? 0 : state.index;
  const currentIndex = animationState.index < 0 ? 0 : animationState.index;
  const drift = Math.abs(currentAnimationTime() - targetGlobal);
  if (state.index !== animationState.index || targetIndex !== currentIndex || drift > 0.45) {
    animationState.playing = targetPlaying;
    animationState.paused = !targetPlaying;
    seekAnimationTo(targetGlobal);
    if (targetPlaying && !animationState.playing) playAnimation();
    if (!targetPlaying && animationState.playing) pauseAnimation();
    return;
  }
  if (targetPlaying !== animationState.playing) {
    if (targetPlaying) playAnimation();
    else pauseAnimation();
  }
}

function sendAnimationMirrorCommand(command, extra = {}) {
  if (!animationMirrorMode || !animationSyncChannel) return false;
  animationSyncChannel.postMessage({
    type: "command",
    clientId: animationMirrorClientId,
    jobId: animationState.job?.id,
    command,
    ...extra
  });
  return true;
}

async function handleAnimationDownload() {
  if (!document.body.classList.contains("standalone-mode")) {
    await startDirectAnimationDownload();
    return;
  }
  void recordStandaloneAnimation();
}

async function startDirectAnimationDownload() {
  if (animationState.exporting) return;
  const jobId = animationState.job?.id;
  if (!jobId) {
    showToast("还没有可下载的微动画。", "warn");
    return;
  }
  animationState.exporting = true;
  elements.animationRecord.disabled = true;
  elements.animationRecord.textContent = "导出中…";
  showToast("正在生成 MP4，完成后会自动保存到浏览器默认下载文件夹。");
  try {
    let status = await localFetch(`/api/animation/${encodeURIComponent(jobId)}/export`, {
      method: "POST",
      timeoutMs: 60000
    });
    while (status.status !== "done") {
      if (status.status === "error") throw new Error(status.message || "视频导出失败");
      const progress = Number(status.progress || 0);
      elements.animationRecord.textContent = progress > 0 ? `导出 ${progress}%…` : "导出中…";
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      status = await localFetch(`/api/animation/${encodeURIComponent(jobId)}/export`, {
        timeoutMs: 15000
      });
    }
    const url = `${LOCAL_API_BASE}/api/animation/${encodeURIComponent(jobId)}/export/file`;
    const filename = `xu-animation-${jobId}.mp4`;
    if (chrome?.downloads?.download) {
      await new Promise((resolve, reject) => {
        chrome.downloads.download({ url, filename, saveAs: false }, (downloadId) => {
          const error = chrome.runtime.lastError;
          if (error || !downloadId) reject(new Error(error?.message || "无法保存视频文件"));
          else resolve();
        });
      });
    } else {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
    }
    showToast("视频已保存到浏览器默认下载文件夹。");
  } catch (error) {
    showToast(error?.message || "导出视频失败", "error");
  } finally {
    animationState.exporting = false;
    elements.animationRecord.disabled = false;
    elements.animationRecord.textContent = document.body.classList.contains("standalone-mode") ? "录制并下载" : "下载视频";
  }
}

function mediaRecorderMimeType() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];
  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) || "";
}

async function saveAnimationBlob(blob, jobId) {
  const url = URL.createObjectURL(blob);
  const filename = `xu-animation-${jobId || "video"}.webm`;
  try {
    if (chrome?.downloads?.download) {
      try {
        await new Promise((resolve, reject) => {
          chrome.downloads.download({ url, filename, saveAs: false }, (downloadId) => {
            const error = chrome.runtime.lastError;
            if (error || !downloadId) reject(new Error(error?.message || "无法保存视频文件"));
            else resolve();
          });
        });
        return;
      } catch {
        // 下载 API 被限制时退回页面内下载链接。
      }
    }
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

async function recordStandaloneAnimation() {
  if (animationState.recording) return;
  if (!animationState.timeline) {
    showToast("请先等微动画生成完成。", "warn");
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    showToast("当前浏览器不支持屏幕/标签页录制，请更新浏览器后重试。", "error");
    return;
  }
  animationState.recording = true;
  elements.animationRecord.disabled = true;
  const wasMirror = animationMirrorMode;
  let stream = null;
  try {
    showToast("请选择当前动画标签页，并勾选“分享标签页音频”。");
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: true
    });
    const mimeType = mediaRecorderMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };
    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });
    if (wasMirror) {
      sendAnimationMirrorCommand("restart");
      animationMirrorMode = false;
      await new Promise((resolve) => window.setTimeout(resolve, 80));
    }
    document.body.classList.add("animation-recording");
    elements.animationRecord.hidden = true;
    restartAnimation();
    recorder.start(250);
    await new Promise((resolve) => {
      window.setTimeout(resolve, Math.max(1500, animationState.totalDurationSec * 1000 + 900));
    });
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
    const blob = new Blob(chunks, { type: recorder.mimeType || "video/webm" });
    await saveAnimationBlob(blob, animationState.job?.id);
    showToast("视频已生成，请在浏览器下载列表中查看。");
  } catch (error) {
    showToast(error?.message || "录制视频失败", "error");
  } finally {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    document.body.classList.remove("animation-recording");
    animationState.recording = false;
    animationMirrorMode = wasMirror;
    elements.animationRecord.disabled = false;
    elements.animationRecord.hidden = false;
    elements.animationRecord.textContent = document.body.classList.contains("standalone-mode") ? "录制并下载" : "下载视频";
  }
}

function bindEvents() {
  elements.questionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void askQuestion();
  });

  elements.question.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void askQuestion();
    }
  });

  elements.quickQuestions.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-prompt]") : null;
    if (!button || button.disabled) return;
    elements.question.value = button.dataset.prompt || "";
    void askQuestion();
  });

  elements.scopeSelect.addEventListener("change", () => {
    chrome.storage.local.set({ readingScope: elements.scopeSelect.value }).catch(() => {});
  });

  elements.answerSection.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-citation-index]") : null;
    if (!button) return;
    const index = Number(button.dataset.citationIndex);
    if (Number.isInteger(index)) void openCitation(index);
  });

  elements.themeToggle.addEventListener("click", () => {
    toggleTheme();
  });

  elements.checkUpdate.addEventListener("click", () => {
    void checkForUpdates();
  });

  elements.copySessionPath.addEventListener("click", () => {
    void copySessionPath();
  });

  elements.generateAnimation.addEventListener("click", () => {
    void startAnimationGeneration();
  });
  elements.animationPlay.addEventListener("click", () => {
    if (sendAnimationMirrorCommand("toggle")) return;
    toggleAnimationPlayback();
  });
  elements.animationRestart.addEventListener("click", () => {
    if (sendAnimationMirrorCommand("restart")) return;
    restartAnimation();
  });
  elements.animationFullscreen.addEventListener("click", () => {
    void toggleAnimationFullscreen();
  });
  elements.animationRecord.addEventListener("click", () => {
    void handleAnimationDownload();
  });
  elements.animationFloatClose.addEventListener("click", () => {
    window.close();
  });
  elements.animationSeek.addEventListener("input", () => {
    animationState.seeking = true;
    const target = Number(elements.animationSeek.value);
    if (Number.isFinite(target)) {
      elements.animationTime.textContent = `${formatAnimationClock(target)} / ${formatAnimationClock(animationState.totalDurationSec)}`;
    }
  });
  elements.animationSeek.addEventListener("change", () => {
    const target = Number(elements.animationSeek.value);
    animationState.seeking = false;
    if (!Number.isFinite(target)) return;
    if (sendAnimationMirrorCommand("seek", { seconds: target })) return;
    seekAnimationTo(target);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (document.body.classList.contains("animation-expanded")) {
      document.body.classList.remove("animation-expanded");
      updateAnimationFullscreenLabel();
    } else if (animationPipWindow && !animationPipWindow.closed) {
      closeAnimationPip();
    }
  });

  elements.openHistory.addEventListener("click", () => {
    openHistoryDialog();
  });
  elements.closeHistory.addEventListener("click", () => {
    elements.historyDialog.close();
  });
  elements.clearHistory.addEventListener("click", () => {
    void clearHistory();
  });
  elements.historyList.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const deleteButton = target.closest("[data-delete-session]");
    if (deleteButton) {
      event.stopPropagation();
      void deleteHistorySession(deleteButton.dataset.deleteSession);
      return;
    }
    const openButton = target.closest("[data-open-session]");
    if (openButton) void openHistorySession(openButton.dataset.openSession);
  });
  elements.historyDialog.addEventListener("click", (event) => {
    if (event.target === elements.historyDialog) elements.historyDialog.close();
  });
}

async function restoreScope() {
  try {
    const saved = await chrome.storage.local.get(["readingScope"]);
    if (saved.readingScope === "note" || saved.readingScope === "course") {
      elements.scopeSelect.value = saved.readingScope;
    }
  } catch {
    // 使用默认值 course。
  }
}

class LocalServiceError extends Error {
  constructor(message, { code = "", status = 0, offline = false } = {}) {
    super(message);
    this.name = "LocalServiceError";
    this.code = code;
    this.status = status;
    this.offline = offline;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function isXuTabUrl(url) {
  return XU_URL_PATTERN.test(String(url || ""));
}

async function hasOpenXuTab() {
  try {
    const tabs = await chrome.tabs.query({});
    return tabs.some((tab) => isXuTabUrl(tab.url));
  } catch {
    return false;
  }
}

async function probeLocalHealth(timeoutMs = 1200) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${LOCAL_API_BASE}/api/health`, {
      method: "GET",
      signal: controller.signal
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function scheduleLocalServiceIdleStop() {
  if (localServiceIdleTimer) window.clearTimeout(localServiceIdleTimer);
  localServiceIdleTimer = null;
  if (!nativeServicePort) return;
  localServiceIdleTimer = window.setTimeout(() => {
    stopLocalService({ reason: "idle" });
  }, LOCAL_SERVICE_IDLE_MS);
}

function touchLocalServiceActivity() {
  if (nativeServicePort) scheduleLocalServiceIdleStop();
}

function stopLocalService({ reason = "manual" } = {}) {
  if (localServiceIdleTimer) {
    window.clearTimeout(localServiceIdleTimer);
    localServiceIdleTimer = null;
  }
  const port = nativeServicePort;
  if (!port) return;
  nativeServicePort = null;
  nativeServiceDisconnecting = true;
  try {
    port.postMessage({ command: "stop" });
  } catch {
    // Host may already be gone.
  }
  try {
    port.disconnect();
  } catch {
    // ignore
  }
  if (reason === "idle") {
    state.serviceStartError = "本地服务已自动停止；下次发送消息时会自动启动。";
  } else if (reason === "xu-tab") {
    state.serviceStartError = "XU 页面已关闭，本地服务已停止；打开新的 XU 页面后会自动启动。";
  } else {
    state.serviceStartError = "";
  }
  state.health = { ...state.health, reachable: false };
  if (reason !== "panel") renderServiceState();
}

async function ensureLocalService() {
  if (await probeLocalHealth()) {
    state.serviceStartError = "";
    return true;
  }
  if (nativeServiceStarting) return nativeServiceStarting;

  nativeServiceStarting = (async () => {
    state.serviceStartError = "";
    elements.serviceState.textContent = "正在启动本地服务…";
    elements.serviceState.dataset.state = "checking";
    elements.serviceState.title = "正在自动启动本地服务";
    elements.warning.hidden = true;

    if (!chrome?.runtime?.connectNative) {
      state.serviceStartError = "当前浏览器不支持自动启动本地服务，请运行 server\\start.cmd 手动启动。";
      state.health = { ...state.health, reachable: false };
      renderServiceState();
      return false;
    }

    if (!nativeServicePort) {
      try {
        nativeServiceDisconnecting = false;
        const port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
        nativeServicePort = port;
        port.onMessage.addListener(() => {
          // The host acknowledges start/stop; health polling confirms readiness.
        });
        port.onDisconnect.addListener(() => {
          const lastError = chrome.runtime.lastError;
          if (nativeServicePort === port) nativeServicePort = null;
          if (nativeServiceDisconnecting) {
            nativeServiceDisconnecting = false;
            return;
          }
          if (lastError) {
            state.serviceStartError = `无法连接自动启动组件：${lastError.message}。请运行 install-native-host.cmd 后重新加载扩展。`;
          } else {
            state.serviceStartError = "本地服务已停止；下次发送消息时会自动启动。";
          }
          state.health = { ...state.health, reachable: false };
          renderServiceState();
        });
      } catch (error) {
        state.serviceStartError = `无法连接自动启动组件：${error?.message || "未知错误"}`;
        state.health = { ...state.health, reachable: false };
        renderServiceState();
        return false;
      }
    }

    try {
      nativeServicePort.postMessage({ command: "start" });
    } catch (error) {
      state.serviceStartError = `无法请求自动启动本地服务：${error?.message || "未知错误"}`;
      renderServiceState();
      return false;
    }

    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (await probeLocalHealth(1000)) {
        state.serviceStartError = "";
        scheduleLocalServiceIdleStop();
        return true;
      }
      if (!nativeServicePort) break;
      await wait(300);
    }

    if (!state.serviceStartError) {
      state.serviceStartError = "本地服务启动超时；请查看 native-host 生成的 service.log，或运行 server\\start.cmd 查看错误。";
    }
    state.health = { ...state.health, reachable: false };
    renderServiceState();
    return false;
  })();

  try {
    return await nativeServiceStarting;
  } finally {
    nativeServiceStarting = null;
  }
}

function registerLocalServiceLifecycle() {
  for (const eventName of ["pointerdown", "keydown", "input"]) {
    document.addEventListener(eventName, touchLocalServiceActivity, { passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) touchLocalServiceActivity();
  });
  const checkTabs = () => {
    void (async () => {
      const open = await hasOpenXuTab();
      if (!open) {
        stopLocalService({ reason: "xu-tab" });
        return;
      }
      if (!nativeServicePort && !(await probeLocalHealth(1000))) {
        await ensureLocalService();
      }
    })();
  };
  chrome.tabs.onRemoved.addListener(checkTabs);
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) checkTabs();
  });
  chrome.tabs.onCreated.addListener(checkTabs);
}

async function localFetch(path, { method = "GET", body, timeoutMs = 12000, autoStart = true, serviceRetry = false } = {}) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response;

  try {
    response = await fetch(`${LOCAL_API_BASE}${path}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
  } catch (error) {
    window.clearTimeout(timer);
    if (controller.signal.aborted) {
      throw new LocalServiceError("本地服务响应超时，请稍后重试。", { code: "LOCAL_TIMEOUT", offline: true });
    }
    if (autoStart && !serviceRetry && await ensureLocalService()) {
      return localFetch(path, { method, body, timeoutMs, autoStart, serviceRetry: true });
    }
    throw new LocalServiceError("无法连接本地服务，请确认自动启动组件已安装或服务仍在运行。", { code: "LOCAL_OFFLINE", offline: true });
  } finally {
    window.clearTimeout(timer);
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || payload?.ok === false) {
    throw new LocalServiceError(payload?.error?.message || `本地服务返回错误（HTTP ${response.status}）`, {
      code: payload?.error?.code || "",
      status: response.status,
      offline: false
    });
  }
  return payload || {};
}

async function runtimeMessage(message) {
  try {
    const response = await chrome.runtime.sendMessage(message);
    if (!response) throw new Error("扩展后台没有响应");
    return response;
  } catch (error) {
    if (/Extension context invalidated/i.test(String(error?.message || error))) {
      throw new Error("扩展刚重新加载，请重新打开侧栏并刷新 XU 页面");
    }
    throw error;
  }
}

async function refreshHealth() {
  if (state.healthInFlight) return state.healthInFlight;

  const work = (async () => {
    try {
      const health = await localFetch("/api/health", { timeoutMs: 3000, autoStart: false });
      state.serviceStartError = "";
      state.health = {
        reachable: true,
        configured: Boolean(health.chatConfigured),
        version: health.version || "",
        providerId: health.chatProviderId || ""
      };
    } catch {
      state.health = { reachable: false, configured: false, version: "", providerId: "" };
    } finally {
      renderServiceState();
      updateAskAvailability();
    }
  })();

  state.healthInFlight = work;
  try {
    await work;
  } finally {
    if (state.healthInFlight === work) state.healthInFlight = null;
  }
}

async function refreshContext({ force = false } = {}) {
  if (state.contextInFlight) {
    if (!force) return state.context;
    try {
      await state.contextInFlight;
    } catch {
      // 旧请求失败不影响新请求。
    }
  }

  const work = (async () => {
    try {
      const response = await runtimeMessage({ type: "GET_ACTIVE_CONTEXT" });
      if (!response?.ok) throw new Error(response?.error || "读取当前页面失败");
      const context = response.context || null;
      state.context = context;
      state.contextError = "";
      const key = JSON.stringify(context);
      if (key !== state.contextKey) {
        state.contextKey = key;
        renderContext();
      }
    } catch (error) {
      state.context = null;
      state.contextError = error?.message || "读取当前页面失败";
      const key = `error:${state.contextError}`;
      if (key !== state.contextKey) {
        state.contextKey = key;
        renderContext();
      }
    }
  })();

  state.contextInFlight = work;
  try {
    await work;
  } finally {
    if (state.contextInFlight === work) state.contextInFlight = null;
    updateAskAvailability();
  }
  return state.context;
}

function renderServiceState() {
  const health = state.health;
  if (health.reachable && health.configured) {
    elements.serviceState.textContent = "已就绪";
    elements.serviceState.dataset.state = "ok";
    elements.serviceState.title = health.version ? `本地服务 v${health.version}` : "本地服务已连接";
    elements.warning.hidden = true;
    return;
  }

  elements.warning.hidden = false;
  if (health.reachable) {
    elements.serviceState.textContent = "待配置模型";
    elements.serviceState.dataset.state = "warn";
    elements.serviceState.title = "本地服务已连接，但聊天模型尚未配置";
    elements.warning.dataset.tone = "warn";
    elements.warningTitle.textContent = "模型尚未配置";
    elements.warningText.textContent = "本地服务已连接。请打开模型配置页，填写 Base URL 和 API Key，获取并选择可用模型，再保存测试。";
    return;
  }

  elements.serviceState.textContent = "本地服务离线";
  elements.serviceState.dataset.state = "offline";
  elements.serviceState.title = "本地服务没有连接";
  elements.warning.dataset.tone = "offline";
  elements.warningTitle.textContent = state.serviceStartError ? "本地服务自动启动失败" : "本地服务没有连接";
  elements.warningText.textContent = state.serviceStartError
    || "本地服务会在打开助手或下一次操作时自动启动；如果长时间没有响应，请重新加载扩展并刷新 XU 页面。";
}

function renderContext() {
  const context = state.context;
  if (!context) {
    elements.contextBadge.textContent = "未定位";
    elements.contextBadge.dataset.state = "";
    elements.contextEmpty.hidden = false;
    elements.contextDetails.hidden = true;
    elements.contextEmpty.textContent = state.contextError
      ? `无法读取当前页面：${state.contextError}。请打开 XU 笔记页；如果刚更新扩展，请刷新 XU 页面。`
      : "打开一篇 XU 课程笔记后，这里会显示当前课程、笔记和小节。如果刚更新扩展，请刷新 XU 页面。";
    updateAskAvailability();
    return;
  }

  elements.contextEmpty.hidden = true;
  elements.contextDetails.hidden = false;

  const supported = Boolean(context.supported && context.articleReady);
  let badge = "已定位";
  let badgeState = "ready";
  let hint = "";

  if (!context.articleReady) {
    badge = "读取中";
    badgeState = "warn";
    hint = "正在读取当前笔记…";
  } else if (!context.supported) {
    badge = "不支持";
    badgeState = "warn";
    if (context.unsupportedReason === "html") hint = "当前笔记是 HTML 页面，精读助手目前只支持 Markdown 笔记。";
    else if (context.unsupportedReason === "error") hint = "当前笔记没有加载成功，请刷新 XU 页面后重试。";
    else if (context.unsupportedReason === "article-missing") hint = "没有找到当前笔记正文，请刷新 XU 页面后重试。";
    else hint = "当前页面暂不支持精读问答。";
  } else if (!context.sectionTitle) {
    hint = "未定位到具体小节；提问时会结合当前笔记和课程检索。";
  }

  elements.contextBadge.textContent = badge;
  elements.contextBadge.dataset.state = badgeState;
  elements.courseName.textContent = context.courseName || "未分类课程";
  elements.noteTitle.textContent = context.noteTitle || (context.articleReady ? "未命名笔记" : "正在读取笔记…");
  elements.noteTitle.title = context.noteTitle || "";
  elements.sectionTitle.textContent = context.sectionTitle || (supported ? "未定位到小节" : "—");
  elements.sectionTitle.title = Array.isArray(context.sectionTitles) ? context.sectionTitles.join(" / ") : "";
  elements.contextHint.hidden = !hint;
  elements.contextHint.textContent = hint;
  updateAskAvailability();
}

function updateAskAvailability() {
  const usableContext = Boolean(state.context?.supported && state.context?.articleReady);
  const canAsk = Boolean(!state.busy && state.health.reachable && state.health.configured && usableContext);

  elements.askButton.disabled = !canAsk;
  elements.question.disabled = state.busy;
  elements.scopeSelect.disabled = state.busy;
  elements.askButton.textContent = state.busy ? "生成中…" : "提问";

  for (const button of elements.quickQuestions.querySelectorAll("[data-prompt]")) {
    button.disabled = !canAsk;
  }

  let reason = "";
  if (!state.health.reachable) reason = "本地服务未连接";
  else if (!state.health.configured) reason = "模型尚未配置";
  else if (!usableContext) reason = "请先打开一篇支持精读的 XU Markdown 笔记";
  elements.askButton.title = reason;
}

async function askQuestion() {
  if (state.busy) return;
  const question = elements.question.value.trim();
  if (!question) {
    elements.question.focus();
    return;
  }

  state.busy = true;
  updateAskAvailability();

  try {
    const [, context] = await Promise.all([refreshHealth(), refreshContext({ force: true })]);

    if (!state.health.reachable) {
      showToast("本地服务未连接，请先启动本地服务。", "error");
      return;
    }
    if (!state.health.configured) {
      showToast("模型尚未配置。请打开模型配置页填写 Key 并测试连接。", "error");
      return;
    }
    if (!context?.supported || !context?.articleReady) {
      showToast("当前没有可提问的 XU Markdown 笔记。", "error");
      return;
    }

    showAnswerLoading(question);
    const response = await streamAsk({
      question,
      noteId: context.noteId,
      courseId: context.courseId || undefined,
      noteTitle: context.noteTitle || undefined,
      sectionTitle: context.sectionTitle || undefined,
      sectionTitles: context.sectionTitles?.length ? context.sectionTitles : undefined,
      scope: elements.scopeSelect.value
    }, {
      onEvent: handleStreamEvent
    });

    state.lastAnswer = response;
    state.lastQuestion = question;
    state.lastContext = context;
    state.currentSessionId = response.session?.id || null;
    renderAnswer(response, question);
    elements.question.value = "";
  } catch (error) {
    if (error?.offline || error?.code === "API_KEY_MISSING") {
      await refreshHealth();
    }
    showAnswerError(error?.message || "生成回答失败，请稍后重试。", question);
  } finally {
    state.busy = false;
    updateAskAvailability();
  }
}

async function streamAsk(body, { onEvent } = {}) {
  if (!(await ensureLocalService())) {
    throw new LocalServiceError(state.serviceStartError || "无法自动启动本地服务。", {
      code: "LOCAL_OFFLINE",
      offline: true
    });
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ANSWER_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(`${LOCAL_API_BASE}/api/ask/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } catch (error) {
    window.clearTimeout(timer);
    if (controller.signal.aborted) {
      throw new LocalServiceError("生成超时，已中止请求。", { code: "LOCAL_TIMEOUT", offline: true });
    }
    throw new LocalServiceError("无法连接本地服务，请确认服务窗口仍在运行。", { code: "LOCAL_OFFLINE", offline: true });
  }

  if (!response.ok) {
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    window.clearTimeout(timer);
    throw new LocalServiceError(payload?.error?.message || `本地服务返回错误（HTTP ${response.status}）`, {
      code: payload?.error?.code || "",
      status: response.status
    });
  }
  if (!response.body) {
    window.clearTimeout(timer);
    throw new LocalServiceError("本地服务没有返回可读取的流。", { code: "INVALID_STREAM" });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let final = null;
  let streamError = null;

  const consumeLine = async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (event.type === "error") {
      streamError = event;
      if (typeof onEvent === "function") await onEvent(event);
      return;
    }
    if (event.type === "done") {
      final = event;
      return;
    }
    if (typeof onEvent === "function") await onEvent(event);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        await consumeLine(buffer.slice(0, newlineIndex));
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf("\n");
      }
    }
    if (buffer.trim()) await consumeLine(buffer);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new LocalServiceError("生成超时，已中止请求。", { code: "LOCAL_TIMEOUT", offline: true });
    }
    throw new LocalServiceError("本地服务连接中断，请检查服务窗口。", { code: "STREAM_INTERRUPTED" });
  } finally {
    window.clearTimeout(timer);
    try {
      await reader.cancel();
    } catch {
      // 已经结束的流无需再次取消。
    }
  }

  if (streamError) {
    throw new LocalServiceError(streamError.error?.message || "生成回答失败。", {
      code: streamError.error?.code || "ASK_FAILED"
    });
  }
  if (!final) {
    throw new LocalServiceError("本地服务提前结束了回答流。", { code: "STREAM_ENDED_EARLY" });
  }
  return final;
}

function handleStreamEvent(event) {
  if (event.type === "session") {
    elements.answerSessionDir.textContent = event.session?.dir || "";
    return;
  }
  if (event.type === "phase") {
    elements.answerLoadingText.textContent = event.label || "正在处理…";
    if (event.phase === "generation") {
      elements.answerProgress.hidden = false;
      elements.answerProgress.textContent = `模型 ${event.model || ""} 开始生成…`;
    }
    return;
  }
  if (event.type === "retrieval") {
    const retrieval = event.retrieval || {};
    elements.answerLoadingText.textContent = "检索完成，正在调用文本模型…";
    elements.answerProgress.hidden = false;
    elements.answerProgress.textContent = `检索 ${formatDuration(retrieval.retrievalMs || 0)} · ${retrieval.usedChunks ?? "?"} 段 · ${retrieval.contextChars ?? "?"} 字`;
    return;
  }
  if (event.type === "cache") {
    if (event.hit) {
      elements.answerProgress.hidden = false;
      elements.answerProgress.textContent = "缓存命中，直接复用已有回答";
    }
    return;
  }
  if (event.type === "delta") {
    state.streamingText += event.text || "";
    elements.answerContent.hidden = false;
    elements.answerContent.classList.add("streaming");
    elements.answerContent.textContent = state.streamingText;
    elements.answerLoading.hidden = true;
    elements.answerProgress.hidden = false;
    elements.answerProgress.textContent = `模型生成中 · 已输出 ${state.streamingText.length} 字`;
    return;
  }
  if (event.type === "error") {
    // 由 streamAsk 统一抛出错误；这里只保留已生成的文本。
    return;
  }
}

function showAnswerLoading(question) {
  state.streamingText = "";
  resetAnimationForNewAnswer();
  elements.generateAnimation.hidden = true;
  elements.animationGenerationStatus.hidden = true;
  elements.animationGenerationStatus.textContent = "";
  elements.answerSection.hidden = false;
  elements.answerSection.setAttribute("aria-busy", "true");
  elements.answerMeta.textContent = "检索与生成中…";
  elements.answerQuestion.textContent = `你问：${question}`;
  elements.answerLoading.hidden = false;
  elements.answerLoadingText.textContent = "正在检索本课程笔记并生成回答…";
  elements.answerProgress.hidden = true;
  elements.answerProgress.textContent = "";
  elements.answerError.hidden = true;
  elements.answerContent.hidden = true;
  elements.answerContent.classList.remove("streaming");
  elements.answerContent.replaceChildren();
  elements.answerStorage.hidden = true;
  elements.answerSessionDir.textContent = "";
  elements.answerSessionFiles.replaceChildren();
  elements.citationsSection.hidden = true;
  elements.answerAiNote.hidden = true;
  scrollAnswerIntoView();
}

function renderAnswer(response, question) {
  const citations = Array.isArray(response.citations) ? response.citations : [];
  elements.answerSection.hidden = false;
  elements.answerSection.setAttribute("aria-busy", "false");
  elements.answerMeta.textContent = describeAnswerMeta(response);
  elements.answerQuestion.textContent = `你问：${question}`;
  elements.answerLoading.hidden = true;
  elements.answerProgress.hidden = true;
  elements.answerError.hidden = true;
  elements.answerContent.hidden = false;
  elements.answerContent.classList.remove("streaming");
  elements.answerContent.innerHTML = formatAnswer(response.answer || "", citations);
  renderSession(response);
  renderCitations(citations);
  elements.answerAiNote.hidden = false;
  elements.generateAnimation.hidden = !(response.answer && response.providerId);
  elements.generateAnimation.disabled = false;
  elements.animationGenerationStatus.hidden = true;
  elements.animationGenerationStatus.textContent = "";
  state.currentSessionId = response.session?.id || state.currentSessionId;
  void refreshHistoryList();
  scrollAnswerIntoView();
}

function renderSession(response) {
  const session = response.session;
  if (!session?.dir) {
    elements.answerStorage.hidden = true;
    return;
  }
  elements.answerStorage.hidden = false;
  elements.answerSessionDir.textContent = session.dir;
  elements.answerCacheState.textContent = response.cache?.hit ? "缓存命中" : "新生成";
  const files = Array.isArray(session.files) ? session.files : [];
  elements.answerSessionFiles.replaceChildren(...files.map((file) => {
    const item = document.createElement("li");
    item.textContent = file;
    return item;
  }));
}

function showAnswerError(message, question) {
  resetAnimationForNewAnswer();
  elements.generateAnimation.hidden = true;
  elements.animationGenerationStatus.hidden = true;
  elements.answerSection.hidden = false;
  elements.answerSection.setAttribute("aria-busy", "false");
  elements.answerMeta.textContent = "";
  elements.answerQuestion.textContent = question ? `你问：${question}` : "";
  elements.answerLoading.hidden = true;
  elements.answerProgress.hidden = true;
  elements.answerContent.hidden = true;
  elements.answerContent.classList.remove("streaming");
  elements.answerStorage.hidden = true;
  elements.citationsSection.hidden = true;
  elements.answerAiNote.hidden = true;
  elements.answerError.hidden = false;
  elements.answerError.textContent = message;
  scrollAnswerIntoView();
}

function scrollAnswerIntoView() {
  window.requestAnimationFrame(() => {
    elements.answerSection.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

function describeAnswerMeta(response) {
  const parts = [];
  if (response.model) parts.push(response.model);
  else if (!response.providerId) parts.push("未调用模型");
  if (response.cache?.hit) parts.push("缓存命中");
  else if (response.providerId) parts.push("新生成");
  if (Number.isFinite(response.timing?.retrievalMs)) parts.push(`检索 ${formatDuration(response.timing.retrievalMs)}`);
  if (Number.isFinite(response.timing?.modelMs) && response.timing.modelMs > 0) parts.push(`模型 ${formatDuration(response.timing.modelMs)}`);
  if (Number.isFinite(response.timing?.totalMs)) parts.push(`总 ${formatDuration(response.timing.totalMs)}`);
  if (Number.isFinite(response.retrieval?.usedChunks)) parts.push(`${response.retrieval.usedChunks} 段`);
  return parts.join(" · ");
}

async function copySessionPath() {
  const value = elements.answerSessionDir.textContent.trim();
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    showToast("记录路径已复制");
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(elements.answerSessionDir);
    selection?.removeAllRanges();
    selection?.addRange(range);
    showToast("请按 Ctrl+C 复制选中的路径", "warn");
  }
}

function formatHistoryTime(value) {
  if (!value) return "时间未知";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间未知";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

async function refreshHistoryList() {
  try {
    const payload = await localFetch("/api/sessions?limit=500", { timeoutMs: 10000 });
    state.historySessions = Array.isArray(payload.sessions) ? payload.sessions : [];
    state.historyLoaded = true;
    renderHistoryList();
  } catch (error) {
    if (elements.historyDialog?.open || !state.historyLoaded) {
      elements.historyEmpty.hidden = false;
      elements.historyEmpty.textContent = `无法读取历史记录：${error.message || "本地服务未连接"}`;
    }
  }
}

function renderHistoryList() {
  const sessions = state.historySessions;
  elements.historyCount.textContent = `${sessions.length} 条对话`;
  elements.clearHistory.disabled = sessions.length === 0;
  elements.openHistory.textContent = sessions.length ? `历史 ${sessions.length}` : "历史";
  if (!sessions.length) {
    elements.historyList.replaceChildren();
    elements.historyEmpty.hidden = false;
    elements.historyEmpty.textContent = "还没有历史对话。向 XU 笔记提问后会出现在这里。";
    return;
  }
  elements.historyEmpty.hidden = true;
  elements.historyList.replaceChildren(...sessions.map((session) => {
    const item = document.createElement("li");
    item.className = "history-item";
    if (session.id === state.currentSessionId) item.classList.add("active");
    item.dataset.sessionId = session.id;

    const open = document.createElement("button");
    open.type = "button";
    open.className = "history-open";
    open.dataset.openSession = session.id;
    const question = document.createElement("strong");
    question.className = "history-question";
    question.textContent = session.question || "（没有记录问题）";
    const meta = document.createElement("span");
    meta.className = "history-meta";
    const parts = [formatHistoryTime(session.createdAt)];
    if (session.noteTitle) parts.push(session.noteTitle);
    if (session.animationCount > 0) parts.push("有微动画");
    meta.textContent = parts.join(" · ");
    open.append(question, meta);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "history-delete";
    remove.dataset.deleteSession = session.id;
    remove.setAttribute("aria-label", `删除历史对话：${session.question || session.id}`);
    remove.title = "删除这条历史对话及其微动画、视频、语音、缓存和相关日志";
    remove.textContent = "删除";

    item.append(open, remove);
    return item;
  }));
}

function openHistoryDialog() {
  if (!elements.historyDialog.open) elements.historyDialog.showModal();
  void refreshHistoryList();
}

async function openHistorySession(sessionId) {
  if (!sessionId) return;
  if (state.busy) {
    showToast("正在生成回答，请完成后再打开历史对话。", "warn");
    return;
  }
  elements.historyDialog.close();
  try {
    const detail = await localFetch(`/api/sessions/${encodeURIComponent(sessionId)}`);
    if (!detail?.answer) throw new LocalServiceError("这条历史对话没有保存回答。");
    resetAnimationForNewAnswer();
    const request = detail.request || {};
    const response = {
      answer: detail.answer || "",
      citations: detail.citations || [],
      providerId: detail.providerId || null,
      model: detail.model || null,
      usage: detail.usage || null,
      finishReason: detail.finishReason || null,
      timing: detail.timing || {},
      retrieval: detail.retrieval || null,
      cache: detail.cache || { hit: false },
      session: detail.session
    };
    state.lastAnswer = response;
    state.lastQuestion = detail.session?.question || request.question || "";
    state.lastContext = {
      supported: true,
      articleReady: true,
      courseId: request.courseId || null,
      noteId: request.noteId || null,
      noteTitle: request.noteTitle || "",
      sectionTitle: request.sectionTitle || "",
      sectionTitles: Array.isArray(request.sectionTitles) ? request.sectionTitles : null
    };
    state.currentSessionId = detail.session?.id || sessionId;
    renderAnswer(response, state.lastQuestion);
    renderHistoryList();
    const animation = Array.isArray(detail.animations) && detail.animations.length
      ? [...detail.animations].sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || "")))[0]
      : null;
    if (animation) resumeAnimationJob(animation);
  } catch (error) {
    showToast(error?.message || "无法打开历史对话", "error");
  }
}

function clearCurrentHistoryView() {
  resetAnimationForNewAnswer();
  elements.answerSection.hidden = true;
  elements.answerContent.replaceChildren();
  elements.answerQuestion.textContent = "";
  elements.answerMeta.textContent = "";
  elements.citationsSection.hidden = true;
  elements.answerStorage.hidden = true;
  elements.answerAiNote.hidden = true;
  state.lastAnswer = null;
  state.lastQuestion = "";
  state.lastContext = null;
  state.currentSessionId = null;
}

async function deleteHistorySession(sessionId) {
  if (!sessionId) return;
  const session = state.historySessions.find((item) => item.id === sessionId);
  const label = session?.question ? `“${session.question}”` : "这条历史对话";
  if (!window.confirm(`删除${label}？会同时删除它保存的微动画、视频、语音、缓存和相关日志，无法恢复。`)) return;
  if (state.busy) {
    showToast("正在生成回答，请完成后再删除历史对话。", "warn");
    return;
  }
  try {
    await localFetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      timeoutMs: 15000
    });
    if (state.currentSessionId === sessionId) clearCurrentHistoryView();
    await refreshHistoryList();
    renderHistoryList();
    showToast("历史对话及相关微动画、缓存已删除");
  } catch (error) {
    showToast(error?.message || "删除历史对话失败", "error");
  }
}

async function clearHistory() {
  if (!state.historySessions.length) return;
  if (!window.confirm("清空全部历史对话？会同时删除所有微动画、视频、语音、缓存和请求日志，无法恢复。")) return;
  if (state.busy) {
    showToast("正在生成回答，请完成后再清空历史。", "warn");
    return;
  }
  try {
    await localFetch("/api/sessions", { method: "DELETE", timeoutMs: 30000 });
    clearCurrentHistoryView();
    await refreshHistoryList();
    renderHistoryList();
    showToast("全部历史对话已清空");
  } catch (error) {
    showToast(error?.message || "清空历史失败", "error");
  }
}

function resumeAnimationJob(job) {
  if (!job?.id) return;
  animationState.token += 1;
  const token = animationState.token;
  animationState.generating = job.status !== "done" && job.status !== "error";
  animationState.job = job;
  animationState.timeline = null;
  animationState.index = -1;
  animationState.finished = false;
  animationState.playing = false;
  animationState.paused = false;
  animationState.pollFailures = 0;
  stopAnimationPlayback();
  elements.animationSection.hidden = false;
  elements.animationMeta.textContent = "";
  elements.animationFrameWrap.hidden = true;
  elements.animationControls.hidden = true;
  elements.animationRecord.hidden = true;
  elements.animationFloatClose.hidden = true;
  elements.animationProgressRow.hidden = true;
  elements.animationWarnings.hidden = true;
  elements.animationStorage.hidden = true;
  elements.animationStage.replaceChildren();
  elements.animationSubtitle.textContent = "";
  elements.animationSceneMeta.textContent = "";
  updateAnimationJobUI(job);
  if (["queued", "storyboard", "tts"].includes(job.status)) {
    scheduleAnimationPoll(token);
  }
}

function resetAnimationForNewAnswer() {
  closeAnimationPip();
  closeAnimationMirrorTab();
  closeAnimationMirrorWindow();
  document.body.classList.remove("animation-expanded");
  elements.animationFullscreen.textContent = "放大";
  animationState.token += 1;
  animationState.generating = false;
  animationState.job = null;
  animationState.timeline = null;
  animationState.index = -1;
  animationState.finished = false;
  animationState.playing = false;
  animationState.paused = false;
  animationState.pollFailures = 0;
  stopAnimationPlayback();
  elements.generateAnimation.disabled = false;
  elements.animationGenerationStatus.hidden = true;
  elements.animationGenerationStatus.textContent = "";
  elements.animationSection.hidden = true;
  elements.animationJobStatus.textContent = "";
  elements.animationFrameWrap.hidden = true;
  elements.animationControls.hidden = true;
  elements.animationRecord.hidden = true;
  elements.animationFloatClose.hidden = true;
  elements.animationProgressRow.hidden = true;
  elements.animationMeta.textContent = "";
  elements.animationSceneMeta.textContent = "";
  elements.animationSubtitle.textContent = "";
  elements.animationWarnings.hidden = true;
  elements.animationWarnings.textContent = "";
  elements.animationStorage.hidden = true;
  elements.animationDir.textContent = "";
  elements.animationFiles.textContent = "";
  elements.animationStage.replaceChildren();
  animationState.totalDurationSec = 0;
  animationState.seeking = false;
  elements.animationSeek.max = "0";
  elements.animationSeek.value = "0";
  elements.animationTime.textContent = "00:00 / 00:00";
}

function stopAnimationPlayback() {
  stopAnimationProgress();
  if (animationState.sceneTimer) {
    window.clearTimeout(animationState.sceneTimer);
    animationState.sceneTimer = null;
  }
  if (animationState.audio) {
    try {
      animationState.audio.pause();
      animationState.audio.src = "";
    } catch {
      // 忽略已经释放的音频。
    }
    animationState.audio = null;
  }
  elements.animationStage.classList.remove("paused");
}

async function startAnimationGeneration() {
  if (animationState.generating) return;
  const answer = state.lastAnswer;
  if (!answer?.answer) {
    showToast("请先完成一次问答。", "error");
    return;
  }
  closeAnimationMirrorTab();
  closeAnimationMirrorWindow();
  const token = ++animationState.token;
  animationState.generating = true;
  animationState.pollFailures = 0;
  animationState.job = null;
  animationState.timeline = null;
  animationState.index = -1;
  animationState.finished = false;
  stopAnimationPlayback();
  elements.generateAnimation.disabled = true;
  elements.animationGenerationStatus.hidden = false;
  elements.animationGenerationStatus.textContent = "正在创建微动画任务…";
  elements.animationSection.hidden = false;
  elements.animationMeta.textContent = "";
  elements.animationJobStatus.textContent = "排队中…";
  elements.animationFrameWrap.hidden = true;
  elements.animationControls.hidden = true;
  elements.animationRecord.hidden = true;
  elements.animationFloatClose.hidden = true;
  elements.animationProgressRow.hidden = true;
  elements.animationWarnings.hidden = true;
  elements.animationStorage.hidden = true;
  elements.animationStage.replaceChildren();
  elements.animationSubtitle.textContent = "";
  elements.animationSceneMeta.textContent = "";
  const context = state.lastContext;
  try {
    const payload = await localFetch("/api/animation", {
      method: "POST",
      timeoutMs: 15000,
      body: {
        question: state.lastQuestion,
        sessionId: answer.session?.id || state.currentSessionId || undefined,
        answer: answer.answer,
        noteId: context?.noteId,
        courseId: context?.courseId,
        noteTitle: context?.noteTitle,
        sectionTitle: context?.sectionTitle,
        sectionTitles: context?.sectionTitles?.length ? context.sectionTitles : undefined,
        citations: answer.citations || []
      }
    });
    if (token !== animationState.token) return;
    animationState.job = payload.job;
    updateAnimationJobUI(payload.job);
    scheduleAnimationPoll(token);
  } catch (error) {
    if (token !== animationState.token) return;
    animationState.generating = false;
    elements.generateAnimation.disabled = false;
    elements.animationGenerationStatus.textContent = `生成失败：${error.message}`;
    elements.animationJobStatus.textContent = "微动画生成失败";
    showToast("微动画生成失败", "error");
  }
}

function scheduleAnimationPoll(token) {
  if (token !== animationState.token) return;
  window.setTimeout(async () => {
    if (token !== animationState.token) return;
    const jobId = animationState.job?.id;
    if (!jobId) return;
    try {
      const payload = await localFetch(`/api/animation/${encodeURIComponent(jobId)}`, { timeoutMs: 15000 });
      if (token !== animationState.token) return;
      animationState.pollFailures = 0;
      animationState.job = payload.job;
      updateAnimationJobUI(payload.job);
      if (["queued", "storyboard", "tts"].includes(payload.job.status)) {
        scheduleAnimationPoll(token);
      }
    } catch (error) {
      if (token !== animationState.token) return;
      animationState.pollFailures += 1;
      if (animationState.pollFailures < 3) {
        scheduleAnimationPoll(token);
        return;
      }
      animationState.generating = false;
      elements.generateAnimation.disabled = false;
      elements.animationJobStatus.textContent = `状态查询失败：${error.message}`;
      elements.animationGenerationStatus.textContent = "生成状态查询失败";
    }
  }, 700);
}

function updateAnimationJobUI(job) {
  if (!job) return;
  elements.animationJobStatus.textContent = job.message || "正在生成微动画…";
  if (job.status === "done") {
    animationState.generating = false;
    elements.generateAnimation.disabled = false;
    elements.animationGenerationStatus.hidden = false;
    elements.animationGenerationStatus.textContent = "微动画已生成";
    renderAnimationResult(job);
    void refreshHistoryList();
    return;
  }
  if (job.status === "error") {
    animationState.generating = false;
    elements.generateAnimation.disabled = false;
    elements.animationGenerationStatus.hidden = false;
    elements.animationGenerationStatus.textContent = `生成失败：${job.error?.message || job.message || "未知错误"}`;
    elements.animationFrameWrap.hidden = true;
    elements.animationControls.hidden = true;
    elements.animationRecord.hidden = true;
    elements.animationProgressRow.hidden = true;
    return;
  }
  animationState.generating = true;
  elements.animationGenerationStatus.hidden = false;
  elements.animationGenerationStatus.textContent = job.status === "queued"
    ? "队列中…"
    : job.status === "storyboard"
      ? "正在生成分镜…"
      : "正在合成本机旁白…";
}

function renderAnimationResult(job) {
  const timeline = job.timeline;
  if (!timeline?.scenes?.length) {
    elements.animationJobStatus.textContent = "任务完成，但没有可播放的镜头。";
    return;
  }
  animationState.job = job;
  animationState.timeline = timeline;
  animationState.index = -1;
  animationState.playing = false;
  animationState.paused = false;
  animationState.finished = false;
  animationState.sceneRemainingMs = 0;
  stopAnimationProgress();
  animationState.totalDurationSec = Number(timeline.meta?.durationSec || timeline.scenes.reduce((sum, scene) => sum + Number(scene.duration_sec || 0), 0));
  animationState.progressBaseSec = 0;
  animationState.seeking = false;
  elements.animationSection.hidden = false;
  elements.animationFrameWrap.hidden = false;
  elements.animationControls.hidden = false;
  elements.animationProgressRow.hidden = false;
  elements.animationSeek.max = String(animationState.totalDurationSec);
  elements.animationSeek.value = "0";
  elements.animationTime.textContent = `00:00 / ${formatAnimationClock(animationState.totalDurationSec)}`;
  elements.animationJobStatus.textContent = job.message || "微动画已生成";
  elements.animationMeta.textContent = [
    `${timeline.scenes.length} 个镜头`,
    `${Math.round(timeline.meta?.durationSec || 0)} 秒`,
    timeline.meta?.audioAvailable ? "" : "静音版"
  ].filter(Boolean).join(" · ");
  elements.animationWarnings.hidden = !(job.warnings?.length);
  elements.animationWarnings.textContent = (job.warnings || []).join(" ");
  elements.animationStorage.hidden = !job.dir;
  elements.animationDir.textContent = job.dir || "";
  elements.animationFiles.textContent = (job.files || []).join(" · ");
  elements.animationPlay.textContent = "播放";
  elements.animationRecord.hidden = false;
  elements.animationRecord.disabled = false;
  elements.animationRecord.textContent = document.body.classList.contains("standalone-mode") ? "录制并下载" : "下载视频";
  elements.animationSceneMeta.textContent = `1 / ${timeline.scenes.length}`;
  elements.animationStage.classList.remove("paused");
  elements.animationSubtitle.textContent = timeline.scenes[0].narration || "";
  buildAnimationScene(timeline.scenes[0]);
  if (floatMode) window.requestAnimationFrame(fitFloatFrame);
}

function animationDelay(element, delay) {
  element.style.setProperty("--delay", `${Math.max(0, delay)}s`);
  return element;
}

function animationElement(tag, className, text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function animationSvgElement(tag, className, attributes = {}, text = "") {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (className) element.setAttribute("class", className);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) element.setAttribute(name, String(value));
  }
  if (text) element.textContent = text;
  return element;
}

function hasCjk(value) {
  return /[\u3400-\u9fff]/.test(String(value || ""));
}

function isPureMathText(value) {
  const source = String(value || "").trim();
  if (!source || hasCjk(source)) return false;
  return /[\\_^=+\-*/()[\]{}]/.test(source) || /^[A-Za-z](?:[_^](?:\{[^{}]*\}|[A-Za-z0-9]+))*$/.test(source);
}

function repairAnimationStep(item) {
  let label = String(item?.label || "");
  let detail = String(item?.detail || "");
  let latex = String(item?.latex || "");
  if (isPureMathText(label) && latex && !isPureMathText(latex)) {
    const previousLabel = label;
    label = latex;
    latex = previousLabel;
  }
  if (latex && !isPureMathText(latex)) {
    detail = detail ? `${latex} ${detail}` : latex;
    latex = "";
  }
  return { ...item, label, detail, latex };
}

function appendBareMathText(parent, value) {
  const source = String(value ?? "");
  if (!source || !window.katex) {
    parent.append(document.createTextNode(source));
    return parent;
  }
  const scripted = String.raw`[A-Za-z][A-Za-z0-9]*(?:[_^](?:\{[^{}]*\}|[A-Za-z0-9]+))+`;
  const command = String.raw`\\[A-Za-z]+(?:\{[^{}]*\})*(?:[_^]\{[^{}]*\})*`;
  const atom = String.raw`(?:${scripted}(?:\([^()]*\))?|[A-Za-z0-9]+(?:\.[0-9]+)?(?:\([^()]*\))?|\([^()]*\)|\{[^{}]*\}|${command})`;
  const pattern = new RegExp(String.raw`(?:${scripted}|${command})(?:\s*(?:[=+\-*/<>]|\\[A-Za-z]+)\s*${atom})*`, "g");
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) parent.append(document.createTextNode(source.slice(cursor, start)));
    const host = animationElement("span", "anim-inline-math");
    try {
      window.katex.render(match[0], host, {
        displayMode: false,
        throwOnError: false,
        strict: "ignore",
        trust: false
      });
      parent.append(host);
    } catch {
      parent.append(document.createTextNode(match[0]));
    }
    cursor = start + match[0].length;
  }
  if (cursor < source.length) parent.append(document.createTextNode(source.slice(cursor)));
  return parent;
}

function appendInlineMath(parent, value) {
  const source = String(value ?? "");
  if (!source) return parent;
  if (!window.katex) {
    parent.append(document.createTextNode(source));
    return parent;
  }
  const pattern = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g;
  let cursor = 0;
  for (const match of source.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) appendBareMathText(parent, source.slice(cursor, start));
    const tex = String(match[1] ?? match[2] ?? match[3] ?? match[4] ?? "").trim();
    const display = Boolean(match[1] || match[4]);
    if (!tex) {
      parent.append(document.createTextNode(match[0]));
    } else {
      const host = animationElement("span", display ? "anim-inline-math anim-inline-display" : "anim-inline-math");
      try {
        window.katex.render(tex, host, {
          displayMode: display,
          throwOnError: false,
          strict: "ignore",
          trust: false
        });
        parent.append(host);
      } catch {
        parent.append(document.createTextNode(match[0]));
      }
    }
    cursor = start + match[0].length;
  }
  if (cursor < source.length) appendBareMathText(parent, source.slice(cursor));
  return parent;
}

function animationRichElement(tag, className, text, delay) {
  const element = animationElement(tag, className);
  appendInlineMath(element, text);
  if (delay !== undefined) animationDelay(element, delay);
  return element;
}

function animationMath(tex, displayMode = false) {
  const host = animationElement("span", "anim-math");
  const source = String(tex || "")
    .trim()
    .replace(/^\$\$([\s\S]*?)\$\$$/, "$1")
    .replace(/^\$([\s\S]*?)\$$/, "$1")
    .replace(/^\\\(([\s\S]*?)\\\)$/, "$1")
    .replace(/^\\\[([\s\S]*?)\\\]$/, "$1")
    .trim();
  if (!source) return host;
  if (window.katex) {
    try {
      window.katex.render(source, host, {
        displayMode,
        throwOnError: false,
        strict: "ignore",
        trust: false
      });
      return host;
    } catch {
      // 退化为文本。
    }
  }
  host.textContent = source;
  return host;
}

function animationItemCard(item, delay, className = "anim-item anim-card") {
  const prepared = repairAnimationStep(item);
  const card = animationDelay(animationElement("div", className), delay);
  if (prepared.label) card.append(animationRichElement("div", "anim-card-label", prepared.label));
  if (prepared.latex) card.append(animationMath(prepared.latex, false));
  if (prepared.detail) card.append(animationRichElement("div", "anim-card-detail", prepared.detail));
  return card;
}

function addAnimationHeading(root, params) {
  if (!params.heading) return;
  root.append(animationRichElement("div", "anim-heading anim-item", params.heading, 0));
}

function animationGraphPoint(value) {
  if (Array.isArray(value) && value.length >= 2) {
    return { x: Number(value[0]) || 0, y: Number(value[1]) || 0 };
  }
  if (!value || typeof value !== "object") return null;
  return { x: Number(value.x) || 0, y: Number(value.y) || 0 };
}

function animationGraphPath(points) {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const before = points[Math.max(0, index - 1)];
    const current = points[index];
    const next = points[index + 1];
    const after = points[Math.min(points.length - 1, index + 2)];
    const controlA = {
      x: current.x + (next.x - before.x) / 6,
      y: current.y + (next.y - before.y) / 6
    };
    const controlB = {
      x: next.x - (after.x - current.x) / 6,
      y: next.y - (after.y - current.y) / 6
    };
    path += ` C ${controlA.x} ${controlA.y} ${controlB.x} ${controlB.y} ${next.x} ${next.y}`;
  }
  return path;
}

function buildAnimationGraph(params) {
  const graph = animationElement("div", "anim-graph");
  const lines = Array.isArray(params.lines) ? params.lines : [];
  const colors = ["accent", "warm", "muted"];
  const lineColor = (line, index) => {
    const value = String(line.color || "").toLowerCase();
    return colors.includes(value) ? value : colors[index % colors.length];
  };
  const lineStyle = (line) => {
    const value = String(line.style || "").toLowerCase();
    return ["solid", "dashed", "dotted"].includes(value) ? value : "solid";
  };

  if (lines.some((line) => line.label)) {
    const legend = animationElement("div", "anim-graph-legend");
    lines.forEach((line, index) => {
      if (!line.label) return;
      const item = animationElement("span", "anim-graph-legend-item");
      item.append(
        animationElement("span", `anim-graph-swatch anim-graph-swatch-${lineColor(line, index)}`),
        animationElement("span", "anim-graph-legend-label", line.label)
      );
      legend.append(item);
    });
    graph.append(legend);
  }

  const svg = animationSvgElement("svg", "anim-graph-svg", {
    viewBox: "0 0 1000 560",
    preserveAspectRatio: "xMidYMid meet",
    role: "img",
    "aria-label": params.heading || "坐标图"
  });
  const defs = animationSvgElement("defs");
  const axisMarker = animationSvgElement("marker", "", {
    id: "anim-graph-axis-arrow",
    viewBox: "0 0 10 10",
    refX: "9",
    refY: "5",
    markerWidth: "7",
    markerHeight: "7",
    orient: "auto-start-reverse"
  });
  axisMarker.append(animationSvgElement("path", "", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#5a6c63" }));
  const arrowMarker = animationSvgElement("marker", "", {
    id: "anim-graph-arrow-head",
    viewBox: "0 0 10 10",
    refX: "9",
    refY: "5",
    markerWidth: "7",
    markerHeight: "7",
    orient: "auto"
  });
  arrowMarker.append(animationSvgElement("path", "", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#b9653b" }));
  defs.append(axisMarker, arrowMarker);
  svg.append(defs);

  const plot = { left: 92, top: 28, right: 958, bottom: 470 };
  const mapX = (value) => plot.left + (Math.max(0, Math.min(100, Number(value) || 0)) / 100) * (plot.right - plot.left);
  const mapY = (value) => plot.bottom - (Math.max(0, Math.min(100, Number(value) || 0)) / 100) * (plot.bottom - plot.top);

  for (const fraction of [0.25, 0.5, 0.75]) {
    svg.append(
      animationSvgElement("line", "anim-graph-grid", {
        x1: plot.left + (plot.right - plot.left) * fraction,
        y1: plot.top,
        x2: plot.left + (plot.right - plot.left) * fraction,
        y2: plot.bottom
      }),
      animationSvgElement("line", "anim-graph-grid", {
        x1: plot.left,
        y1: plot.top + (plot.bottom - plot.top) * fraction,
        x2: plot.right,
        y2: plot.top + (plot.bottom - plot.top) * fraction
      })
    );
  }

  svg.append(
    animationSvgElement("line", "anim-graph-axis anim-graph-fade", {
      x1: plot.left,
      y1: plot.bottom,
      x2: plot.right + 8,
      y2: plot.bottom,
      "marker-end": "url(#anim-graph-axis-arrow)"
    }),
    animationSvgElement("line", "anim-graph-axis anim-graph-fade", {
      x1: plot.left,
      y1: plot.bottom,
      x2: plot.left,
      y2: plot.top - 8,
      "marker-end": "url(#anim-graph-axis-arrow)"
    }),
    animationSvgElement("text", "anim-graph-axis-label", {
      x: plot.left + (plot.right - plot.left) / 2,
      y: plot.bottom + 62,
      "text-anchor": "middle"
    }, params.xLabel || "x"),
    animationSvgElement("text", "anim-graph-axis-label", {
      x: plot.left - 42,
      y: plot.top + (plot.bottom - plot.top) / 2,
      "text-anchor": "middle",
      transform: `rotate(-90 ${plot.left - 42} ${plot.top + (plot.bottom - plot.top) / 2})`
    }, params.yLabel || "y"),
    animationSvgElement("text", "anim-graph-origin", {
      x: plot.left - 18,
      y: plot.bottom + 26,
      "text-anchor": "middle"
    }, "0")
  );

  lines.forEach((line, index) => {
    const points = (line.points || []).map(animationGraphPoint).filter(Boolean);
    if (points.length < 2) return;
    const style = lineStyle(line);
    const className = `anim-graph-line anim-graph-line-${lineColor(line, index)} ${style === "solid" ? "anim-graph-draw" : `anim-graph-${style} anim-graph-fade`}`;
    const path = animationSvgElement("path", className, {
      d: animationGraphPath(points.map((point) => ({ x: mapX(point.x), y: mapY(point.y) }))),
      pathLength: "1"
    });
    path.style.setProperty("--delay", `${0.2 + index * 0.24}s`);
    svg.append(path);
  });

  (params.projections || []).forEach((projection, index) => {
    const point = animationGraphPoint(projection);
    if (!point) return;
    const group = animationSvgElement("g", "anim-graph-fade");
    group.style.setProperty("--delay", `${0.8 + index * 0.16}s`);
    const x = mapX(point.x);
    const y = mapY(point.y);
    const axis = projection.axis || "x";
    if (axis === "x" || axis === "both") {
      group.append(animationSvgElement("line", "anim-graph-guide", { x1: x, y1: y, x2: x, y2: plot.bottom }));
      if (projection.label) {
        group.append(animationSvgElement("text", "anim-graph-projection-label", {
          x,
          y: plot.bottom + 34,
          "text-anchor": "middle"
        }, projection.label));
      }
    }
    if (axis === "y" || axis === "both") {
      group.append(animationSvgElement("line", "anim-graph-guide", { x1: x, y1: y, x2: plot.left, y2: y }));
      if (projection.label) {
        group.append(animationSvgElement("text", "anim-graph-projection-label", {
          x: plot.left - 18,
          y: y + 6,
          "text-anchor": "end"
        }, projection.label));
      }
    }
    svg.append(group);
  });

  (params.points || []).forEach((point, index) => {
    const normalized = animationGraphPoint(point);
    if (!normalized) return;
    const x = mapX(normalized.x);
    const y = mapY(normalized.y);
    const group = animationSvgElement("g", "anim-graph-fade");
    group.style.setProperty("--delay", `${0.9 + index * 0.18}s`);
    if (point.highlight) {
      group.append(animationSvgElement("circle", "anim-graph-ring", { cx: x, cy: y, r: 17 }));
    }
    group.append(animationSvgElement("circle", `anim-graph-point${point.highlight ? " anim-graph-point-highlight" : ""}`, {
      cx: x,
      cy: y,
      r: 7
    }));
    if (point.label) {
      const anchor = normalized.x > 78 ? "end" : "start";
      group.append(animationSvgElement("text", "anim-graph-point-label", {
        x: x + (anchor === "end" ? -14 : 14),
        y: y - 12,
        "text-anchor": anchor
      }, point.label));
    }
    svg.append(group);
  });

  (params.arrows || []).forEach((arrow, index) => {
    const from = animationGraphPoint(arrow.from);
    const to = animationGraphPoint(arrow.to);
    if (!from || !to) return;
    const group = animationSvgElement("g", "anim-graph-fade");
    group.style.setProperty("--delay", `${1.05 + index * 0.18}s`);
    const x1 = mapX(from.x);
    const y1 = mapY(from.y);
    const x2 = mapX(to.x);
    const y2 = mapY(to.y);
    group.append(animationSvgElement("line", "anim-graph-arrow", {
      x1,
      y1,
      x2,
      y2,
      "marker-end": "url(#anim-graph-arrow-head)"
    }));
    if (arrow.label) {
      group.append(animationSvgElement("text", "anim-graph-point-label", {
        x: (x1 + x2) / 2,
        y: (y1 + y2) / 2 - 12,
        "text-anchor": "middle"
      }, arrow.label));
    }
    svg.append(group);
  });

  graph.append(svg);
  return graph;
}

function buildAnimationScene(scene, offsetSeconds = 0) {
  const stage = elements.animationStage;
  stage.replaceChildren();
  const root = animationElement("div", `anim-scene anim-template-${scene.template}`);
  root.style.setProperty("--seek-offset", `${Math.max(0, Number(offsetSeconds) || 0)}s`);
  const params = scene.params || {};
  addAnimationHeading(root, params);

  if (scene.template === "concept") {
    const hub = animationDelay(animationElement("div", "anim-concept-hub anim-item", "概念"), 0.15);
    const items = animationElement("div", "anim-concept-items");
    (params.items || []).forEach((item, index) => items.append(animationItemCard(item, 0.35 + index * 0.32)));
    root.append(hub, animationDelay(animationElement("div", "anim-concept-line"), 0.25), items);
  } else if (scene.template === "flow") {
    const flow = animationElement("div", "anim-flow");
    (params.items || []).forEach((item, index) => {
      if (index > 0) flow.append(animationDelay(animationElement("div", "anim-arrow", "→"), 0.25 + index * 0.32));
      flow.append(animationItemCard(item, 0.2 + index * 0.32, "anim-item anim-flow-node"));
    });
    root.append(flow);
  } else if (scene.template === "compare") {
    const compare = animationElement("div", "anim-compare");
    const left = animationElement("div", "anim-compare-side");
    const right = animationElement("div", "anim-compare-side");
    left.append(animationRichElement("div", "anim-compare-heading anim-item", params.left?.heading || "左侧", 0.15));
    right.append(animationRichElement("div", "anim-compare-heading anim-item", params.right?.heading || "右侧", 0.35));
    (params.left?.items || []).forEach((item, index) => left.append(animationItemCard(item, 0.3 + index * 0.25)));
    (params.right?.items || []).forEach((item, index) => right.append(animationItemCard(item, 0.5 + index * 0.25)));
    compare.append(left, animationDelay(animationElement("div", "anim-vs anim-item", "VS"), 0.3), right);
    root.append(compare);
  } else if (scene.template === "formula") {
    const formulaWrap = animationElement("div", "anim-formula-wrap");
    if (params.formula) {
      const formula = animationDelay(animationElement("div", "anim-formula anim-item"), 0.15);
      formula.append(animationMath(params.formula, true));
      formulaWrap.append(formula);
    }
    const steps = animationElement("div", "anim-steps");
    (params.steps || []).forEach((item, index) => {
      const prepared = repairAnimationStep(item);
      const step = animationDelay(animationElement("div", "anim-step anim-item"), 0.55 + index * 0.35);
      if (prepared.latex) step.append(animationMath(prepared.latex, false));
      if (prepared.label) step.append(animationRichElement("div", "anim-step-label", prepared.label));
      if (prepared.detail) step.append(animationRichElement("div", "anim-card-detail", prepared.detail));
      steps.append(step);
    });
    root.append(formulaWrap, steps);
  } else if (scene.template === "graph") {
    root.append(buildAnimationGraph(params));
  } else if (scene.template === "timeline") {
    const timeline = animationElement("div", "anim-timeline");
    const axis = animationDelay(animationElement("div", "anim-timeline-axis"), 0.1);
    const events = animationElement("div", "anim-timeline-events");
    (params.events || []).forEach((event, index) => {
      const item = animationDelay(animationElement("div", "anim-timeline-event anim-item"), 0.35 + index * 0.35);
      if (event.time) item.append(animationRichElement("div", "anim-timeline-time", event.time));
      item.append(animationRichElement("div", "anim-timeline-label", event.label || ""));
      if (event.detail) item.append(animationRichElement("div", "anim-card-detail", event.detail));
      events.append(item);
    });
    timeline.append(axis, events);
    root.append(timeline);
  } else {
    const points = animationElement("div", "anim-points");
    (params.points || []).forEach((point, index) => {
      const item = animationDelay(animationElement("div", "anim-point anim-item"), 0.25 + index * 0.35);
      item.append(animationElement("span", "anim-point-mark", "✓"), animationRichElement("span", "anim-point-text", point));
      points.append(item);
    });
    if (params.question) {
      points.append(animationRichElement("div", "anim-question anim-item", `问：${params.question}`, 0.8));
    }
    if (params.answer) {
      points.append(animationRichElement("div", "anim-answer anim-item", `答：${params.answer}`, 1.05));
    }
    root.append(points);
  }
  stage.append(root);
}

function animationButtonLabel() {
  if (animationState.playing) return "暂停";
  if (animationState.paused) return "继续";
  if (animationState.finished) return "重播";
  return "播放";
}

function updateAnimationPlayLabel() {
  elements.animationPlay.textContent = animationButtonLabel();
}

function formatAnimationClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function currentAnimationTime() {
  const total = animationState.totalDurationSec || 0;
  const elapsed = animationState.progressTimer
    ? (performance.now() - animationState.progressStartedAt) / 1000
    : 0;
  return Math.max(0, Math.min(total, (animationState.progressBaseSec || 0) + elapsed));
}

function updateAnimationProgress() {
  if (!animationState.timeline || !Number.isFinite(animationState.totalDurationSec)) return;
  const current = currentAnimationTime();
  if (!animationState.seeking) elements.animationSeek.value = String(current);
  if (!animationState.seeking) {
    elements.animationTime.textContent = `${formatAnimationClock(current)} / ${formatAnimationClock(animationState.totalDurationSec)}`;
  }
}

function beginAnimationProgress(positionSeconds) {
  animationState.progressBaseSec = Math.max(0, Math.min(animationState.totalDurationSec || 0, Number(positionSeconds) || 0));
  animationState.progressStartedAt = performance.now();
  if (animationState.progressTimer) window.clearInterval(animationState.progressTimer);
  animationState.progressTimer = null;
  updateAnimationProgress();
  if (animationState.playing) {
    animationState.progressTimer = window.setInterval(updateAnimationProgress, 200);
  }
}

function stopAnimationProgress() {
  const current = currentAnimationTime();
  if (animationState.progressTimer) {
    window.clearInterval(animationState.progressTimer);
    animationState.progressTimer = null;
  }
  animationState.progressBaseSec = current;
  updateAnimationProgress();
}

function startAnimationScene(index, offsetSeconds = 0) {
  const timeline = animationState.timeline;
  if (!timeline?.scenes?.[index]) return;
  stopAnimationMedia();
  const scene = timeline.scenes[index];
  const duration = Number(scene.duration_sec || 5);
  const offset = Math.max(0, Math.min(duration - 0.05, Number(offsetSeconds) || 0));
  animationState.index = index;
  animationState.sceneRemainingMs = Math.max(800, (duration - offset) * 1000);
  animationState.sceneStartedAt = performance.now();
  animationState.paused = false;
  animationState.finished = false;
  buildAnimationScene(scene, offset);
  elements.animationSubtitle.textContent = scene.narration || "";
  elements.animationSceneMeta.textContent = `${index + 1} / ${timeline.scenes.length}`;
  elements.animationStage.classList.remove("paused");
  const audioUrl = scene.audioUrl;
  if (audioUrl) {
    const audio = new Audio(`${LOCAL_API_BASE}${audioUrl}`);
    audio.muted = animationMirrorCount > 0 || exportMode;
    animationState.audio = audio;
    const beginAudio = () => {
      if (offset > 0) {
        try {
          audio.currentTime = Math.min(offset, Math.max(0, Number(audio.duration) || offset));
        } catch {
          // 元数据尚未就绪时由计时器推进。
        }
      }
      if (animationState.playing) {
        audio.play().catch(() => {
          // 自动播放受限时保留字幕，由计时器推进。
        });
      }
    };
    if (offset > 0) {
      audio.addEventListener("loadedmetadata", beginAudio, { once: true });
      audio.load();
    } else {
      beginAudio();
    }
  }
  scheduleAnimationSceneTimer(animationState.sceneRemainingMs);
  beginAnimationProgress((scene.startSec || 0) + offset);
  updateAnimationPlayLabel();
  if (floatMode) window.requestAnimationFrame(fitFloatFrame);
}

function stopAnimationMedia() {
  if (animationState.sceneTimer) {
    window.clearTimeout(animationState.sceneTimer);
    animationState.sceneTimer = null;
  }
  if (animationState.audio) {
    try {
      animationState.audio.pause();
      animationState.audio.currentTime = 0;
    } catch {
      // ignore
    }
    animationState.audio = null;
  }
}

function scheduleAnimationSceneTimer(milliseconds) {
  if (animationState.sceneTimer) window.clearTimeout(animationState.sceneTimer);
  animationState.sceneStartedAt = performance.now();
  animationState.sceneRemainingMs = milliseconds;
  animationState.sceneTimer = window.setTimeout(() => {
    animationState.sceneTimer = null;
    if (animationState.playing) advanceAnimationScene();
  }, milliseconds);
}

function advanceAnimationScene() {
  if (!animationState.playing) return;
  const scenes = animationState.timeline?.scenes || [];
  if (animationState.index + 1 >= scenes.length) {
    finishAnimation();
    return;
  }
  startAnimationScene(animationState.index + 1);
}

function finishAnimation() {
  stopAnimationMedia();
  stopAnimationProgress();
  animationState.playing = false;
  animationState.paused = false;
  animationState.finished = true;
  animationState.progressBaseSec = animationState.totalDurationSec;
  updateAnimationProgress();
  elements.animationStage.classList.remove("paused");
  elements.animationSceneMeta.textContent = "播放结束";
  updateAnimationPlayLabel();
}

function playAnimation() {
  if (!animationState.timeline) return;
  if (animationState.finished) {
    restartAnimation();
    return;
  }
  if (animationState.paused) {
    elements.animationStage.classList.remove("paused");
    if (animationState.audio) animationState.audio.play().catch(() => {});
    animationState.playing = true;
    animationState.paused = false;
    scheduleAnimationSceneTimer(animationState.sceneRemainingMs);
    beginAnimationProgress(animationState.progressBaseSec);
    updateAnimationPlayLabel();
    return;
  }
  if (animationState.playing) return;
  animationState.playing = true;
  if (animationState.index < 0) {
    startAnimationScene(0);
    return;
  }
  elements.animationStage.classList.remove("paused");
  if (animationState.audio) animationState.audio.play().catch(() => {});
  scheduleAnimationSceneTimer(animationState.sceneRemainingMs);
  beginAnimationProgress(animationState.progressBaseSec);
  updateAnimationPlayLabel();
}

function pauseAnimation() {
  if (!animationState.playing) return;
  const elapsed = performance.now() - animationState.sceneStartedAt;
  animationState.sceneRemainingMs = Math.max(0, animationState.sceneRemainingMs - elapsed);
  if (animationState.sceneTimer) {
    window.clearTimeout(animationState.sceneTimer);
    animationState.sceneTimer = null;
  }
  stopAnimationProgress();
  if (animationState.audio) animationState.audio.pause();
  elements.animationStage.classList.add("paused");
  animationState.playing = false;
  animationState.paused = true;
  updateAnimationPlayLabel();
}

function toggleAnimationPlayback() {
  if (!animationState.timeline) return;
  if (animationState.playing) pauseAnimation();
  else playAnimation();
}

function restartAnimation() {
  if (!animationState.timeline) return;
  stopAnimationMedia();
  animationState.playing = true;
  animationState.paused = false;
  animationState.finished = false;
  startAnimationScene(0);
}

function seekAnimationTo(targetSeconds) {
  if (!animationState.timeline?.scenes?.length) return;
  const total = animationState.totalDurationSec || 0;
  const target = Math.max(0, Math.min(Math.max(0, total - 0.05), Number(targetSeconds) || 0));
  const scenes = animationState.timeline.scenes;
  let index = scenes.findIndex((scene) => target < (scene.startSec || 0) + (scene.duration_sec || 0));
  if (index < 0) index = scenes.length - 1;
  const scene = scenes[index];
  const offset = Math.max(0, Math.min((scene.duration_sec || 0) - 0.05, target - (scene.startSec || 0)));
  const wasPlaying = animationState.playing;
  animationState.playing = wasPlaying;
  animationState.paused = !wasPlaying;
  animationState.finished = false;
  startAnimationScene(index, offset);
  animationState.paused = !wasPlaying;
  updateAnimationPlayLabel();
  updateAnimationProgress();
}

async function toggleAnimationFullscreen() {
  if (!document.body.classList.contains("standalone-mode")) {
    const jobId = animationState.job?.id;
    if (!jobId) {
      showToast("还没有可放大的微动画。", "warn");
      return;
    }
    const opened = await openAnimationPopupWindow(jobId);
    if (opened) showToast("已打开悬浮小窗，画面与侧栏同步。");
    return;
  }
  if (animationPipWindow && !animationPipWindow.closed) {
    closeAnimationPip();
    return;
  }
  if (window.documentPictureInPicture?.requestWindow) {
    try {
      await openAnimationPip();
      return;
    } catch (error) {
      showToast(`打开独立小窗失败：${error?.message || "浏览器拒绝了请求"}`, "error");
      return;
    }
  }
  document.body.classList.toggle("animation-expanded");
  updateAnimationFullscreenLabel();
  showToast("当前浏览器不支持独立小窗，已改为在侧栏内放大。", "warn");
}

async function openAnimationPip() {
  document.body.classList.remove("animation-expanded");
  const pip = await window.documentPictureInPicture.requestWindow({
    width: 760,
    height: 560
  });
  const doc = pip.document;
  doc.title = "XU 微动画";
  doc.documentElement.dataset.theme = currentTheme();
  const base = doc.createElement("base");
  base.href = document.baseURI;
  doc.head.append(base);
  for (const node of document.querySelectorAll('link[rel="stylesheet"], style')) {
    doc.head.append(node.cloneNode(true));
  }
  doc.body.className = "pip-mode";
  doc.body.innerHTML = `
    <div class="pip-shell">
      <div class="animation-frame">
        <div id="pip-stage" class="animation-stage"></div>
      </div>
      <div id="pip-subtitle" class="animation-subtitle"></div>
      <div class="pip-footer">
        <span id="pip-time"></span>
        <span class="pip-actions">
          <button id="pip-play" class="secondary compact" type="button">暂停</button>
          <button id="pip-close" class="secondary compact" type="button">关闭小窗</button>
        </span>
      </div>
    </div>
  `;
  animationPipWindow = pip;
  animationPipStage = doc.querySelector("#pip-stage");
  animationPipSubtitle = doc.querySelector("#pip-subtitle");
  animationPipTime = doc.querySelector("#pip-time");
  animationPipPlay = doc.querySelector("#pip-play");
  animationPipRendered = {
    index: -2,
    offset: 0,
    playing: false,
    paused: true,
    finished: false,
    at: 0
  };
  doc.querySelector("#pip-close")?.addEventListener("click", closeAnimationPip);
  animationPipPlay?.addEventListener("click", () => {
    toggleAnimationPlayback();
    updateAnimationPipControls();
  });
  pip.addEventListener("pagehide", () => onAnimationPipClosed(pip), { once: true });
  if (animationPipTimer) window.clearInterval(animationPipTimer);
  animationPipTimer = window.setInterval(syncAnimationPip, 150);
  syncAnimationPip();
  updateAnimationFullscreenLabel();
}

function onAnimationPipClosed(pipWindow) {
  if (pipWindow && animationPipWindow && animationPipWindow !== pipWindow) return;
  if (animationPipTimer) {
    window.clearInterval(animationPipTimer);
    animationPipTimer = null;
  }
  animationPipWindow = null;
  animationPipStage = null;
  animationPipSubtitle = null;
  animationPipTime = null;
  animationPipPlay = null;
  animationPipRendered = {
    index: -2,
    offset: 0,
    playing: false,
    paused: true,
    finished: false,
    at: 0
  };
  updateAnimationFullscreenLabel();
}

function closeAnimationPip() {
  const pip = animationPipWindow;
  if (!pip) {
    if (animationPipTimer) {
      window.clearInterval(animationPipTimer);
      animationPipTimer = null;
    }
    return;
  }
  try {
    if (!pip.closed) pip.close();
  } catch {
    // 窗口可能已经被浏览器关闭。
  }
  onAnimationPipClosed(pip);
}

function syncAnimationPip() {
  const pip = animationPipWindow;
  if (!pip || pip.closed) {
    onAnimationPipClosed(pip);
    return;
  }
  if (!animationPipStage) return;
  const timeline = animationState.timeline;
  const mainRoot = elements.animationStage.querySelector(".anim-scene");
  if (!timeline?.scenes?.length || !mainRoot) {
    if (animationPipStage.childElementCount) animationPipStage.replaceChildren();
    if (animationPipSubtitle) animationPipSubtitle.textContent = "等待微动画画面…";
    return;
  }
  const rawIndex = animationState.index;
  const index = rawIndex < 0 ? 0 : Math.min(rawIndex, timeline.scenes.length - 1);
  const scene = timeline.scenes[index];
  const currentGlobal = currentAnimationTime();
  const offset = Math.max(0, Math.min(Number(scene.duration_sec || 0), currentGlobal - (scene.startSec || 0)));
  const playing = Boolean(animationState.playing);
  const finished = Boolean(animationState.finished);
  const paused = !playing;
  const now = performance.now();
  if (animationPipSubtitle) animationPipSubtitle.textContent = scene.narration || "";
  if (animationPipTime) {
    animationPipTime.textContent = `${formatAnimationClock(currentGlobal)} / ${formatAnimationClock(animationState.totalDurationSec)}`;
  }
  updateAnimationPipControls();
  const expected = animationPipRendered.offset + (
    animationPipRendered.playing ? (now - animationPipRendered.at) / 1000 : 0
  );
  const drift = Math.abs(offset - expected);
  const shouldRebuild = index !== animationPipRendered.index
    || playing !== animationPipRendered.playing
    || paused !== animationPipRendered.paused
    || finished !== animationPipRendered.finished
    || drift > 0.35;
  if (!shouldRebuild) return;
  const clone = mainRoot.cloneNode(true);
  clone.style.setProperty("--seek-offset", `${offset}s`);
  animationPipStage.replaceChildren(clone);
  animationPipStage.classList.toggle("paused", !playing);
  animationPipRendered = {
    index,
    offset,
    playing: playing && !finished,
    paused,
    finished,
    at: now
  };
}

function updateAnimationPipControls() {
  if (animationPipPlay) animationPipPlay.textContent = animationButtonLabel();
}

function updateAnimationFullscreenLabel() {
  if (animationPipWindow && !animationPipWindow.closed) {
    elements.animationFullscreen.textContent = "关闭小窗";
  } else if (document.body.classList.contains("animation-expanded")) {
    elements.animationFullscreen.textContent = "还原";
  } else {
    elements.animationFullscreen.textContent = "放大";
  }
}

function formatDuration(milliseconds) {
  return milliseconds < 1000 ? `${milliseconds} ms` : `${(milliseconds / 1000).toFixed(1)} 秒`;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function createMathExtensions(store) {
  const block = {
    name: "xuBlockMath",
    level: "block",
    start(src) {
      const match = src.match(/\$\$|\\\[/);
      return match ? match.index : undefined;
    },
    tokenizer(src) {
      let match = /^\$\$([\s\S]+?)\$\$/.exec(src);
      if (!match) match = /^\\\[([\s\S]+?)\\\]/.exec(src);
      if (!match) return undefined;
      return {
        type: "xuBlockMath",
        raw: match[0],
        text: match[1].trim()
      };
    },
    renderer(token) {
      const index = store.length;
      store.push({ tex: token.text, display: true });
      return `<div class="xu-math-block" data-xu-math="${index}"></div>`;
    }
  };

  const inline = {
    name: "xuInlineMath",
    level: "inline",
    start(src) {
      const match = src.match(/\$|\\\(/);
      return match ? match.index : undefined;
    },
    tokenizer(src) {
      let match = /^\$\$([\s\S]+?)\$\$/.exec(src);
      if (match) {
        return { type: "xuInlineMath", raw: match[0], text: match[1].trim(), display: true };
      }
      match = /^\$(?!\$)([^$\n]+?)\$/.exec(src);
      if (match) {
        return { type: "xuInlineMath", raw: match[0], text: match[1].trim(), display: false };
      }
      match = /^\\\(([\s\S]+?)\\\)/.exec(src);
      if (match) {
        return { type: "xuInlineMath", raw: match[0], text: match[1].trim(), display: false };
      }
      return undefined;
    },
    renderer(token) {
      const index = store.length;
      store.push({ tex: token.text, display: Boolean(token.display) });
      return `<span class="xu-math-inline" data-xu-math="${index}"></span>`;
    }
  };

  return [block, inline];
}

function applyCitationButtons(root, validIndexes) {
  if (!validIndexes.size) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest("code, pre, script, style, textarea, .katex")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  for (const node of nodes) {
    const value = node.nodeValue || "";
    if (!/\[\d/.test(value)) continue;
    const pattern = /\[(\d{1,3}(?:\s*[,，、]\s*\d{1,3})*)\]/g;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    let replaced = false;
    let match;
    while ((match = pattern.exec(value))) {
      const numbers = match[1]
        .split(/[,，、]/)
        .map((part) => Number(part.trim()))
        .filter((number) => validIndexes.has(number));
      if (!numbers.length) continue;
      if (match.index > cursor) {
        fragment.append(document.createTextNode(value.slice(cursor, match.index)));
      }
      numbers.forEach((number, index) => {
        if (index > 0) fragment.append(document.createTextNode(" "));
        const button = document.createElement("button");
        button.type = "button";
        button.className = "citation-ref";
        button.dataset.citationIndex = String(number);
        button.setAttribute("aria-label", `查看引用 ${number}`);
        button.textContent = `[${number}]`;
        fragment.append(button);
      });
      cursor = pattern.lastIndex;
      replaced = true;
    }
    if (!replaced) continue;
    if (cursor < value.length) fragment.append(document.createTextNode(value.slice(cursor)));
    node.parentNode.replaceChild(fragment, node);
  }
}

function formatMarkdownAnswer(raw, validIndexes) {
  const parser = new window.marked.Marked();
  const mathStore = [];
  parser.use({ extensions: createMathExtensions(mathStore) });
  const parsed = parser.parse(String(raw || ""));
  const sanitized = window.DOMPurify.sanitize(parsed, {
    ADD_ATTR: ["data-xu-math"]
  });
  const container = document.createElement("div");
  container.innerHTML = sanitized;
  applyCitationButtons(container, validIndexes);

  for (const element of container.querySelectorAll("[data-xu-math]")) {
    const item = mathStore[Number(element.dataset.xuMath)];
    if (!item) {
      element.remove();
      continue;
    }
    try {
      window.katex.render(item.tex, element, {
        displayMode: item.display,
        throwOnError: false,
        strict: "ignore",
        trust: false
      });
    } catch {
      element.textContent = item.tex;
    }
  }
  return container.innerHTML;
}

function formatAnswerBasic(raw, validIndexes) {
  let html = escapeHtml(raw);
  html = html.replace(/\[(\d{1,3}(?:\s*[,，、]\s*\d{1,3})*)\]/g, (match, group) => {
    const numbers = group
      .split(/[,，、]/)
      .map((part) => Number(part.trim()))
      .filter((number) => validIndexes.has(number));
    if (!numbers.length) return match;
    return numbers
      .map((number) => `<button type="button" class="citation-ref" data-citation-index="${number}" aria-label="查看引用 ${number}">[${number}]</button>`)
      .join("");
  });
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\n/g, "<br>");
  return html;
}

function formatAnswer(raw, citations) {
  const validIndexes = new Set(citations.map((citation) => Number(citation.index)));
  if (window.marked?.Marked && window.DOMPurify && window.katex) {
    try {
      return formatMarkdownAnswer(raw, validIndexes);
    } catch (error) {
      console.warn("Markdown/KaTeX 渲染失败，回退为纯文本格式", error);
    }
  }
  return formatAnswerBasic(raw, validIndexes);
}

function renderCitations(citations) {
  if (!citations.length) {
    elements.citationsSection.hidden = true;
    elements.citationList.replaceChildren();
    elements.citationCount.textContent = "";
    return;
  }

  const usedCount = citations.filter((citation) => citation.used).length;
  elements.citationCount.textContent = usedCount
    ? `${usedCount} / ${citations.length} 条被正文引用`
    : `共 ${citations.length} 条`;
  elements.citationList.replaceChildren(...citations.map(buildCitationItem));
  elements.citationsSection.hidden = false;
}

function buildCitationItem(citation) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "citation-card";
  button.dataset.citationIndex = String(citation.index);
  button.dataset.used = String(Boolean(citation.used));
  button.title = citation.used ? "正文引用了这条资料" : "这条资料被检索到，但正文没有直接引用";

  const number = document.createElement("span");
  number.className = "citation-number";
  number.textContent = `[${citation.index}]`;

  const body = document.createElement("span");
  body.className = "citation-body";
  const title = document.createElement("strong");
  title.textContent = `《${citation.noteTitle || "未命名笔记"}》`;
  const section = document.createElement("span");
  section.className = "citation-section";
  section.textContent = citation.section || "未定位小节";
  if (citation.isCurrentSection) {
    const current = document.createElement("span");
    current.className = "citation-current";
    current.textContent = "当前小节";
    section.append(current);
  }
  body.append(title, section);

  if (citation.sourceRef) {
    const source = document.createElement("span");
    source.className = "citation-source";
    source.textContent = citation.sourceRef;
    body.append(source);
  }

  button.append(number, body);
  item.append(button);
  return item;
}

async function openCitation(index) {
  const citation = state.lastAnswer?.citations?.find((item) => Number(item.index) === index);
  if (!citation) return;

  try {
    const response = await runtimeMessage({
      type: "OPEN_CITATION",
      noteId: citation.noteId,
      sectionTitle: citation.section,
      sectionTitles: citation.sectionTitles
    });
    if (!response?.ok) throw new Error(response?.error || "无法定位到原笔记");
    if (response.result?.ok === false) throw new Error(response.result.error || "无法定位到原小节");
    showToast("已定位到原笔记");
  } catch (error) {
    showToast(error?.message || "无法定位到原笔记", "error");
  }
}

function showToast(message, tone = "ok") {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.dataset.tone = tone;
  elements.toast.classList.add("visible");
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("visible"), 3400);
}

async function checkForUpdates() {
  const button = elements.checkUpdate;
  button.disabled = true;
  button.textContent = "检查中…";
  try {
    const response = await fetch(`https://raw.githubusercontent.com/Lucifer-cgl/XU-AI-Assistant/main/version.json?t=${Date.now()}`);
    if (!response.ok) throw new Error("版本信息暂不可用");
    const latest = await response.json();
    const currentVersion = chrome.runtime.getManifest().version;
    if (compareVersions(latest.version, currentVersion) > 0) {
      showToast(`发现新版本 v${latest.version}，即将打开下载页`);
      await chrome.tabs.create({ url: latest.downloadUrl });
    } else {
      showToast(`当前已是最新版 v${currentVersion}`);
    }
  } catch (error) {
    showToast(`${error.message}，请稍后再试`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "检查更新";
  }
}

function compareVersions(left, right) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return difference;
  }
  return 0;
}
