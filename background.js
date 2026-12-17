chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.warn("无法设置侧边栏行为", error);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "OPEN_SIDE_PANEL") {
    openSidePanel(sender).then(() => sendResponse({ ok: true })).catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  if (message?.type === "CLOSE_SIDE_PANEL") {
    closeSidePanel().then(() => sendResponse({ ok: true })).catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  if (message?.type === "PANEL_OPENED" || message?.type === "PANEL_CLOSED") {
    notifyActiveXuTab({ type: "PANEL_STATE", open: message.type === "PANEL_OPENED" });
    return false;
  }

  if (message?.type === "GET_ACTIVE_CONTEXT") {
    getActiveContext().then((context) => sendResponse({ ok: true, context })).catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  if (message?.type === "OPEN_CITATION") {
    forwardToActiveXuTab({
      type: "OPEN_XU_CITATION",
      noteId: message.noteId,
      sectionTitle: message.sectionTitle,
      sectionTitles: message.sectionTitles
    }).then((result) => sendResponse({ ok: true, result })).catch((error) => {
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }

  return false;
});

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}

async function getActiveContext() {
  const tab = await getActiveTab();
  if (!tab?.id) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, { type: "GET_XU_CONTEXT" });
  } catch {
    return null;
  }
}

async function forwardToActiveXuTab(message) {
  const tab = await getActiveTab();
  if (!tab?.id) throw new Error("没有找到当前标签页");
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    throw new Error("当前页面不是 XU 笔记页；如果刚更新扩展，请刷新 XU 页面");
  }
}

async function notifyActiveXuTab(message) {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    // 当前活动页可能不是 XU，忽略即可。
  }
}

async function openSidePanel(sender) {
  if (sender.tab?.id) {
    await chrome.sidePanel.open({ tabId: sender.tab.id });
    return;
  }

  const tab = await getActiveTab();
  if (!tab?.id) throw new Error("没有找到当前页面");
  await chrome.sidePanel.open({ tabId: tab.id });
}

async function closeSidePanel() {
  await chrome.runtime.sendMessage({ type: "CLOSE_PANEL_VIEW" });
}
