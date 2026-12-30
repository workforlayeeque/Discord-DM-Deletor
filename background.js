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
    // Lightweight extension API ping keeps the MV3 service worker awake
    // while a background deletion or export job is running.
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
    const text = n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n > 0 ? String(n) : "...";
    chrome.action.setBadgeBackgroundColor({ color: snap.paused ? "#f2bd4e" : "#4854d6" }).catch(() => {});
    chrome.action.setBadgeText({ text }).catch(() => {});
  } else if (String(snap.lastStatus || "").startsWith("Done")) {
    chrome.action.setBadgeBackgroundColor({ color: "#2b8a57" }).catch(() => {});
    chrome.action.setBadgeText({ text: "OK" }).catch(() => {});
  } else if (/^Stopped \(/.test(String(snap.lastStatus || ""))) {
    chrome.action.setBadgeBackgroundColor({ color: "#c43035" }).catch(() => {});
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
    // Keep the MV3 service worker awake while connected OR running so Chrome
    // never drops the in-memory session token after 30s of idle time.
    setKeepalive(snap.running || snap.hasToken);
    broadcast({ type: "API_STATE", snapshot: snap });
  },
  onLog: (entry) => {
    broadcast({ type: "API_LOG", entry });
  },
  onBadge: updateBadge,
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg?.type) return false;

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
