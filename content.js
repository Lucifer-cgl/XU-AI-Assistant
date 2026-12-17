const BUTTON_ID = "xu-ai-assistant-trigger";
const POSITION_KEY = "triggerPosition";
const COLLAPSED_KEY = "triggerCollapsed";
const DRAG_THRESHOLD = 5;

installTrigger();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "PANEL_STATE") {
    const button = document.getElementById(BUTTON_ID);
    if (button) setPanelState(button, Boolean(message.open));
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "GET_XU_CONTEXT") {
    sendResponse(getXUContext());
    return false;
  }

  if (message?.type === "OPEN_XU_CITATION") {
    openCitation({
      noteId: message.noteId,
      sectionTitles: message.sectionTitles,
      sectionTitle: message.sectionTitle
    }).then((result) => sendResponse(result)).catch((error) => {
      sendResponse({ ok: false, error: error?.message || "无法定位到原文" });
    });
    return true;
  }

  return false;
});

function installTrigger() {
  if (document.getElementById(BUTTON_ID)) return;

  const button = document.createElement("button");
  button.id = BUTTON_ID;
  button.type = "button";
  button.setAttribute("aria-label", "打开 XU 精读助手");
  button.title = "打开 XU 精读助手";
  button.textContent = "墟";
  let dragged = false;
  let dragResetTimer = null;
  let preferredPosition = null;

  restoreTriggerPosition(button, (position) => { preferredPosition = position; });
  restoreCollapsedState(button);
  setupTriggerDragging(button, () => {
    dragged = true;
    window.clearTimeout(dragResetTimer);
    dragResetTimer = window.setTimeout(() => { dragged = false; }, 500);
  }, {
    getPreferredPosition: () => preferredPosition,
    setPreferredPosition: (position) => { preferredPosition = position; }
  });
  button.addEventListener("click", () => {
    if (dragged) {
      dragged = false;
      return;
    }
    if (button.dataset.collapsed) {
      setCollapsedState(button, false);
      return;
    }
    const nextOpen = button.dataset.panelOpen !== "true";
    safeSendMessage({ type: nextOpen ? "OPEN_SIDE_PANEL" : "CLOSE_SIDE_PANEL" }, (response) => {
      if (!response?.ok) {
        button.dataset.error = "true";
        button.title = response?.needsRefresh
          ? "扩展已重新加载，请刷新当前 XU 页面"
          : nextOpen ? "请点击浏览器工具栏中的扩展图标打开" : "当前浏览器不允许网页按钮关闭侧边栏";
        window.setTimeout(() => delete button.dataset.error, 1800);
        return;
      }
      setPanelState(button, nextOpen);
    });
  });
  button.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    setCollapsedState(button, !button.dataset.collapsed);
  });
  document.body.append(button);
}

async function restoreTriggerPosition(button, setPreferredPosition) {
  const saved = await safeStorageGet(POSITION_KEY);
  const position = saved[POSITION_KEY];
  if (!position) return;
  setPreferredPosition(position);
  placeTrigger(button, position.x * window.innerWidth, position.y * window.innerHeight);
}

async function restoreCollapsedState(button) {
  const saved = await safeStorageGet(COLLAPSED_KEY);
  const state = saved[COLLAPSED_KEY];
  if (state?.collapsed) applyCollapsedState(button, state.edge || "right");
}

function setupTriggerDragging(button, markDragged, positionStore) {
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let originLeft = 0;
  let originTop = 0;
  let isDragging = false;

  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    const rect = button.getBoundingClientRect();
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    originLeft = rect.left;
    originTop = rect.top;
    isDragging = false;
    button.setPointerCapture(pointerId);
  });

  button.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointerId) return;
    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;
    if (!isDragging && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) return;
    isDragging = true;
    markDragged();
    button.dataset.dragging = "true";
    if (button.dataset.collapsed) setCollapsedState(button, false);
    placeTrigger(button, originLeft + deltaX, originTop + deltaY);
  });

  const finish = async (event) => {
    if (event.pointerId !== pointerId) return;
    if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    pointerId = null;
    delete button.dataset.dragging;
    if (!isDragging) return;
    const rect = button.getBoundingClientRect();
    const position = {
      x: rect.left / window.innerWidth,
      y: rect.top / window.innerHeight
    };
    positionStore.setPreferredPosition(position);
    await safeStorageSet({ [POSITION_KEY]: position });
  };

  button.addEventListener("pointerup", finish);
  button.addEventListener("pointercancel", finish);
  window.addEventListener("resize", () => {
    if (button.dataset.collapsed) return;
    const position = positionStore.getPreferredPosition();
    if (!position) return;
    placeTrigger(button, position.x * window.innerWidth, position.y * window.innerHeight);
  });
}

function placeTrigger(button, requestedLeft, requestedTop) {
  const margin = 8;
  const width = button.offsetWidth || 48;
  const height = button.offsetHeight || 48;
  const left = Math.min(Math.max(margin, requestedLeft), window.innerWidth - width - margin);
  const top = Math.min(Math.max(margin, requestedTop), window.innerHeight - height - margin);
  button.style.left = `${left}px`;
  button.style.top = `${top}px`;
  button.style.right = "auto";
  button.style.bottom = "auto";
}

function setPanelState(button, open) {
  if (open) {
    button.dataset.panelOpen = "true";
    button.title = "关闭 XU 精读助手；右键可缩到边缘";
  } else {
    delete button.dataset.panelOpen;
    button.title = "打开 XU 精读助手；右键可缩到边缘";
  }
}

function setCollapsedState(button, collapsed) {
  if (!collapsed) {
    delete button.dataset.collapsed;
    safeStorageSet({ [COLLAPSED_KEY]: { collapsed: false } });
    button.title = button.dataset.panelOpen === "true" ? "关闭 XU 精读助手；右键可缩到边缘" : "打开 XU 精读助手；右键可缩到边缘";
    return;
  }
  const rect = button.getBoundingClientRect();
  const edge = rect.left + rect.width / 2 < window.innerWidth / 2 ? "left" : "right";
  applyCollapsedState(button, edge);
  safeStorageSet({ [COLLAPSED_KEY]: { collapsed: true, edge } });
}

function applyCollapsedState(button, edge) {
  button.dataset.collapsed = edge;
  button.title = "XU 精读助手已缩到边缘；左键或右键恢复";
}

function safeSendMessage(message, callback) {
  try {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        callback({ ok: false, needsRefresh: isExtensionContextInvalidated(chrome.runtime.lastError) });
        return;
      }
      callback(response);
    });
  } catch (error) {
    callback({ ok: false, needsRefresh: isExtensionContextInvalidated(error), error: error.message });
  }
}

async function safeStorageGet(key) {
  try {
    return await chrome.storage.local.get(key);
  } catch (error) {
    if (isExtensionContextInvalidated(error)) return {};
    throw error;
  }
}

async function safeStorageSet(value) {
  try {
    await chrome.storage.local.set(value);
  } catch (error) {
    if (!isExtensionContextInvalidated(error)) throw error;
  }
}

function isExtensionContextInvalidated(error) {
  return /Extension context invalidated/i.test(String(error?.message || error));
}

function getXUContext() {
  const noteId = getCurrentNoteId();
  if (!noteId) return null;

  const course = courseInfoForNote(noteId);
  const article = document.querySelector("#article");
  const errorState = document.querySelector(".error-state");
  const loadingState = document.querySelector(".loading-state");
  const supported = Boolean(article && article.classList.contains("markdown-source"));
  let unsupportedReason = "";
  if (!article) {
    if (errorState) unsupportedReason = "error";
    else if (loadingState) unsupportedReason = "loading";
    else unsupportedReason = "article-missing";
  } else if (!supported) {
    unsupportedReason = article.classList.contains("html-source") ? "html" : "unsupported";
  }

  const context = {
    noteId,
    courseId: course?.courseId || null,
    courseName: course?.courseName || "",
    articleReady: Boolean(article),
    supported,
    unsupportedReason,
    noteTitle: article ? readNoteTitle(article, noteId) : "",
    sectionId: "",
    sectionTitle: "",
    sectionTitles: []
  };

  if (!supported) return context;

  const headings = [...article.querySelectorAll("h2, h3, h4")];
  const activeHeading = findActiveHeading(headings);
  if (activeHeading) {
    context.sectionId = activeHeading.id || "";
    context.sectionTitles = buildSectionPath(headings, activeHeading);
    context.sectionTitle = context.sectionTitles[context.sectionTitles.length - 1] || "";
  }
  return context;
}

function getCurrentNoteId() {
  const match = location.hash.match(/^#\/read\/(.+)$/);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return "";
  }
}

function courseInfoForNote(noteId) {
  const segments = String(noteId).split("/");
  const courseIndex = segments.findIndex((segment) => /^课程[:：]/.test(segment));
  if (courseIndex >= 0) {
    return {
      courseId: segments.slice(0, courseIndex + 1).join("/"),
      courseName: segments[courseIndex].replace(/^课程[:：]\s*/, "")
    };
  }
  return segments.length > 1 ? { courseId: segments[0], courseName: segments[0] } : null;
}

function readNoteTitle(article, noteId) {
  const heading = article.querySelector("h1")?.textContent;
  if (heading?.trim()) return collapseText(heading);
  const title = document.title.split(" · ")[0];
  if (title?.trim()) return collapseText(title);
  return noteId.split("/").pop()?.replace(/\.md$/i, "") || "";
}

function findActiveHeading(headings) {
  if (!headings.length) return null;
  const anchor = Math.min(window.innerHeight * 0.32, 220);
  let active = null;
  for (const heading of headings) {
    const top = heading.getBoundingClientRect().top;
    if (top <= anchor) active = heading;
    else if (active) break;
  }
  return active;
}

function buildSectionPath(headings, target) {
  const stack = [];
  for (const heading of headings) {
    const level = Number(heading.tagName.slice(1));
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const title = collapseText(heading.textContent);
    if (!title) continue;
    stack.push({ level, title });
    if (heading === target) break;
  }
  return stack.map((item) => item.title);
}

function collapseText(value = "") {
  return String(value).replace(/\s+/g, " ").trim();
}

function normalizeHeadingText(value = "") {
  return collapseText(value).normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

async function openCitation({ noteId, sectionTitles, sectionTitle }) {
  if (!noteId) throw new Error("缺少来源笔记");
  const targetNoteId = String(noteId);
  const currentNoteId = getCurrentNoteId();

  if (currentNoteId !== targetNoteId) {
    const previousArticle = document.querySelector("#article");
    location.hash = `#/read/${encodeURIComponent(targetNoteId)}`;
    const opened = await waitFor(() => {
      const article = document.querySelector("#article");
      return Boolean(article && article !== previousArticle);
    }, 8000);
    if (!opened) throw new Error("打开原笔记超时，请手动打开该笔记");
  }

  const article = document.querySelector("#article");
  if (!article || !article.classList.contains("markdown-source")) {
    throw new Error("目标不是可定位的 Markdown 笔记");
  }
  await sleep(140);

  const titles = Array.isArray(sectionTitles) ? sectionTitles : [];
  const heading = findHeadingBySection(article, titles, sectionTitle);
  if (!heading) {
    throw new Error("已打开原笔记，但没有找到对应小节");
  }

  const headerHeight = document.querySelector(".site-header")?.offsetHeight || 76;
  const dockHeight = document.querySelector(".doc-tab-dock")?.offsetHeight || 0;
  const top = window.scrollY + heading.getBoundingClientRect().top - headerHeight - dockHeight - 18;
  window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  return { ok: true };
}

function findHeadingBySection(article, sectionTitles, sectionTitle) {
  const headings = [...article.querySelectorAll("h2, h3, h4")];
  const wanted = (Array.isArray(sectionTitles) ? sectionTitles : []).map(normalizeHeadingText).filter(Boolean);

  if (wanted.length) {
    const stack = [];
    for (const heading of headings) {
      const level = Number(heading.tagName.slice(1));
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, title: collapseText(heading.textContent) });
      if (stack.length !== wanted.length) continue;
      if (stack.every((item, index) => normalizeHeadingText(item.title) === wanted[index])) return heading;
    }
  }

  const wantedTitle = normalizeHeadingText(sectionTitle || wanted[wanted.length - 1] || "");
  if (!wantedTitle) return null;
  return headings.find((heading) => normalizeHeadingText(heading.textContent) === wantedTitle) || null;
}

function waitFor(predicate, timeoutMs = 8000, intervalMs = 100) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const timer = window.setInterval(() => {
      if (predicate()) {
        window.clearInterval(timer);
        resolve(true);
      } else if (Date.now() - startedAt >= timeoutMs) {
        window.clearInterval(timer);
        resolve(false);
      }
    }, intervalMs);
  });
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
