/* global importScripts, chrome, createApiEngine */
importScripts("api-engine.js");

function configureSidePanel() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {});
  }
}

configureSidePanel();
chrome.runtime.onInstalled.addListener(configureSidePanel);

let keepaliveTimer = null;

function setKeepalive(active) {
  if (active && !keepaliveTimer) {
    // Calling a lightweight extension API keeps the MV3 service worker awake
    // while a background deletion/export job is actively running.
    keepaliveTimer = setInterval(() => {
      chrome.runtime.getPlatformInfo(() => {});
    }, 15000);
  } else if (!active && keepaliveTimer) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function updateBadge(snap) {
  if (!chrome.action || !chrome.action.setBadgeText) return;
  if (snap.running) {
    const n = snap.stats?.deleted || snap.stats?.scanned || 0;
    const text = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n > 0 ? String(n) : "…";
    chrome.action.setBadgeBackgroundColor({ color: snap.paused ? "#f0b232" : "#5865f2" }).catch(() => {});
    chrome.action.setBadgeText({ text }).catch(() => {});
  } else if (String(snap.lastStatus || "").startsWith("Done")) {
    chrome.action.setBadgeBackgroundColor({ color: "#2b8a57" }).catch(() => {});
    chrome.action.setBadgeText({ text: "OK" }).catch(() => {});
  } else if (/^Stopped \(/.test(String(snap.lastStatus || ""))) {
    chrome.action.setBadgeBackgroundColor({ color: "#da373c" }).catch(() => {});
    chrome.action.setBadgeText({ text: "!" }).catch(() => {});
  } else {
    chrome.action.setBadgeText({ text: "" }).catch(() => {});
  }
}

function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

const api = createApiEngine({
  onState: (snap) => {
    setKeepalive(snap.running);
    broadcast({ type: "API_STATE", snapshot: snap });
  },
  onLog: (entry) => {
    broadcast({ type: "API_LOG", entry });
  },
  onBadge: updateBadge,
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg?.type) return false;

  if (msg.type === "ENSURE_CONTENT_SCRIPT" && Number.isInteger(msg.tabId)) {
    chrome.scripting
      .executeScript({ target: { tabId: msg.tabId }, files: ["content.js"] })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === "API_GET_STATE") {
    sendResponse({ ok: true, snapshot: api.getSnapshot() });
    return false;
  }

  if (msg.type === "API_CONNECT") {
    api.connectAndLoadDms(msg.token).then(sendResponse);
    return true;
  }

  if (msg.type === "API_CLEAR_TOKEN") {
    sendResponse(api.clearToken());
    return false;
  }

  if (msg.type === "API_START_DELETE") {
    api.startDeleteJob(msg.options || {}).then(sendResponse);
    return true;
  }

  if (msg.type === "API_START_EXPORT") {
    api.startExportJob(msg.options || {}).then(sendResponse);
    return true;
  }

  if (msg.type === "API_PAUSE") {
    sendResponse(api.togglePause());
    return false;
  }

  if (msg.type === "API_STOP") {
    sendResponse(api.stop());
    return false;
  }

  if (msg.type === "API_TAKE_EXPORT") {
    sendResponse(api.takeLastExport());
    return false;
  }

  return false;
});
