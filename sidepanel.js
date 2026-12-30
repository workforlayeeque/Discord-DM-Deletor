const $ = (id) => document.getElementById(id);

const els = {
  checkBtn: $("checkBtn"),
  statusDot: $("statusDot"),
  statusLabel: $("statusLabel"),
  routeBadge: $("routeBadge"),
  channelName: $("channelName"),
  detectedUser: $("detectedUser"),
  visibleCount: $("visibleCount"),
  myDisplayName: $("myDisplayName"),
  keyword: $("keyword"),
  delayMs: $("delayMs"),
  maxDeletes: $("maxDeletes"),
  dryRun: $("dryRun"),
  shiftDelete: $("shiftDelete"),
  allowNonDm: $("allowNonDm"),
  confirmBar: $("confirmBar"),
  confirmText: $("confirmText"),
  confirmYes: $("confirmYes"),
  confirmNo: $("confirmNo"),
  startBtn: $("startBtn"),
  pauseBtn: $("pauseBtn"),
  stopBtn: $("stopBtn"),
  statDeleted: $("statDeleted"),
  statDeletedLabel: $("statDeletedLabel"),
  statSkipped: $("statSkipped"),
  statFailed: $("statFailed"),
  statScanned: $("statScanned"),
  webhookUrl: $("webhookUrl"),
  exportWebhookBtn: $("exportWebhookBtn"),
  exportTxtBtn: $("exportTxtBtn"),
  logBox: $("logBox"),
  clearLogBtn: $("clearLogBtn"),
};

let activeTabId = null;
let pendingOptions = null;
let currentDryRun = true;
let currentMode = "delete";
let isRunning = false;

const PREF_KEY = "dmDeleterPrefs";

function clampDelay(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 800;
  return Math.floor(Math.max(300, Math.min(15000, n)));
}

function clampMaxDeletes(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(Math.min(100000, n));
}

function appendLog(entry) {
  const empty = els.logBox.querySelector(".log-empty");
  if (empty) empty.remove();

  const row = document.createElement("div");
  row.className = `log-line ${entry.level || "info"}`;

  const ts = document.createElement("span");
  ts.className = "log-time";
  ts.textContent = entry.time || "";

  const msg = document.createElement("span");
  msg.textContent = entry.text || "";

  row.appendChild(ts);
  row.appendChild(msg);
  els.logBox.appendChild(row);

  while (els.logBox.children.length > 150) {
    els.logBox.removeChild(els.logBox.firstChild);
  }
  els.logBox.scrollTop = els.logBox.scrollHeight;
}

function resetLogPlaceholder(text = "Open a DM on discord.com and click Check Page.") {
  els.logBox.innerHTML = "";
  const empty = document.createElement("div");
  empty.className = "log-empty";
  empty.textContent = text;
  els.logBox.appendChild(empty);
}

function setConfirmVisible(visible) {
  els.confirmBar.classList.toggle("hidden", !visible);
  if (!visible) pendingOptions = null;
  setInputsDisabled(isRunning || visible);
}

function setInputsDisabled(disabled) {
  els.dryRun.disabled = disabled;
  els.shiftDelete.disabled = disabled;
  els.allowNonDm.disabled = disabled;
  els.myDisplayName.disabled = disabled;
  els.keyword.disabled = disabled;
  els.delayMs.disabled = disabled;
  els.maxDeletes.disabled = disabled;
  els.webhookUrl.disabled = disabled;
  els.exportWebhookBtn.disabled = disabled;
  els.exportTxtBtn.disabled = disabled;
}

function updateStartButtonAppearance() {
  const dry = els.dryRun.checked;
  els.statDeletedLabel.textContent = dry ? "Would Delete" : "Deleted";
  els.startBtn.textContent = dry ? "Start Dry Run" : "Delete Messages";
  els.startBtn.classList.toggle("btn-primary", dry);
  els.startBtn.classList.toggle("btn-danger", !dry);
}

function setRunningUi(running, paused, dryRun = currentDryRun, mode = currentMode) {
  isRunning = running;
  currentDryRun = Boolean(dryRun);
  currentMode = mode || (currentDryRun ? "dryRun" : "delete");
  els.startBtn.disabled = running;
  els.pauseBtn.disabled = !running;
  els.stopBtn.disabled = !running;
  els.pauseBtn.textContent = paused ? "Resume" : "Pause";
  if (running) {
    els.confirmBar.classList.add("hidden");
    pendingOptions = null;
    setInputsDisabled(true);
    els.statDeletedLabel.textContent =
      currentMode === "export" ? "Backed Up" : currentDryRun ? "Would Delete" : "Deleted";
  } else {
    setInputsDisabled(!els.confirmBar.classList.contains("hidden"));
    updateStartButtonAppearance();
  }
}

function updateStats(stats = {}) {
  els.statDeleted.textContent = String(stats.deleted ?? 0);
  els.statSkipped.textContent = String(stats.skipped ?? 0);
  els.statFailed.textContent = String(stats.failed ?? 0);
  els.statScanned.textContent = String(stats.scanned ?? 0);
}

function setDot(mode) {
  els.statusDot.className = `dot ${mode}`;
}

function dotModeForStatus(statusText) {
  const s = String(statusText || "");
  if (s.startsWith("Done")) return "ok";
  if (/^(Blocked|Stopped \(|Display name|Message list|Not in)/i.test(s)) return "err";
  return "warn";
}

function readCurrentOptions() {
  const delayMs = clampDelay(els.delayMs.value);
  const maxDeletes = clampMaxDeletes(els.maxDeletes.value);
  els.delayMs.value = String(delayMs);
  els.maxDeletes.value = String(maxDeletes);
  return {
    myDisplayName: els.myDisplayName.value.trim(),
    keyword: els.keyword.value.trim(),
    delayMs,
    maxDeletes,
    dryRun: els.dryRun.checked,
    shiftDelete: els.shiftDelete.checked,
    allowNonDm: els.allowNonDm.checked,
  };
}

function validateBeforeConfirm(res, options) {
  if (!res || !res.valid) {
    return "Switch to an open Discord DM chat first.";
  }
  if (!res.isDmRoute && !options.allowNonDm) {
    return "This is a server channel. Enable 'Allow group DMs / server channels' first.";
  }
  if (res.isLikelyGroupDm && !options.allowNonDm) {
    return "This is a group DM. Enable 'Allow group DMs / server channels' and enter your display name.";
  }
  if ((!res.isDmRoute || res.isLikelyGroupDm) && !options.myDisplayName) {
    return "Type your exact display name before running in a group DM or server channel.";
  }
  if (!res.hasMessageList || !res.hasScroller) {
    return "Discord's message list could not be found on this tab.";
  }
  return null;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function ensureInjectedAndSend(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    const injected = await chrome.runtime.sendMessage({
      type: "ENSURE_CONTENT_SCRIPT",
      tabId,
    });
    if (!injected?.ok) {
      throw new Error(injected?.error || "Could not inject script into tab.");
    }
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

async function savePrefs() {
  const delayMs = clampDelay(els.delayMs.value);
  const maxDeletes = clampMaxDeletes(els.maxDeletes.value);
  const prefs = {
    myDisplayName: els.myDisplayName.value.trim(),
    delayMs,
    maxDeletes,
    dryRun: els.dryRun.checked,
    shiftDelete: els.shiftDelete.checked,
    allowNonDm: els.allowNonDm.checked,
  };
  await chrome.storage.local.set({ [PREF_KEY]: prefs });
}

async function loadPrefs() {
  const data = await chrome.storage.local.get(PREF_KEY);
  const p = data?.[PREF_KEY];
  if (!p) return;
  if (typeof p.myDisplayName === "string") els.myDisplayName.value = p.myDisplayName;
  if (Number.isFinite(p.delayMs)) els.delayMs.value = String(clampDelay(p.delayMs));
  if (Number.isFinite(p.maxDeletes)) els.maxDeletes.value = String(clampMaxDeletes(p.maxDeletes));
  if (typeof p.dryRun === "boolean") els.dryRun.checked = p.dryRun;
  if (typeof p.shiftDelete === "boolean") els.shiftDelete.checked = p.shiftDelete;
  if (typeof p.allowNonDm === "boolean") els.allowNonDm.checked = p.allowNonDm;
  currentDryRun = els.dryRun.checked;
  updateStartButtonAppearance();
}

async function inspectActiveTab() {
  setConfirmVisible(false);
  const tab = await getActiveTab();
  if (!tab?.id || !tab.url || !tab.url.startsWith("https://discord.com/")) {
    activeTabId = null;
    setDot("err");
    els.statusLabel.textContent = "Open discord.com in this tab";
    els.routeBadge.textContent = "Not Discord";
    els.routeBadge.className = "badge";
    els.channelName.textContent = "—";
    els.detectedUser.textContent = "—";
    els.visibleCount.textContent = "—";
    updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
    resetLogPlaceholder("Open a DM on discord.com and click Check Page.");
    setRunningUi(false, false);
    return null;
  }

  activeTabId = tab.id;
  try {
    const res = await ensureInjectedAndSend(tab.id, { type: "DM_DELETER_INSPECT" });

    els.channelName.textContent = res.channelName || "—";
    els.visibleCount.textContent = res.hasMessageList ? String(res.visibleMessageCount) : "0";
    els.detectedUser.textContent = res.detectedNames?.length
      ? res.detectedNames.join(" / ")
      : "Not found";

    if (!res.valid) {
      setDot("warn");
      els.statusLabel.textContent = "Open a DM conversation";
      els.routeBadge.textContent = "No chat";
      els.routeBadge.className = "badge warn";
    } else if (res.isDmRoute && !res.isLikelyGroupDm) {
      setDot(res.running ? (res.paused ? "warn" : "run") : "ok");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Ready (1-on-1 DM)";
      els.routeBadge.textContent = "DM";
      els.routeBadge.className = "badge dm";
    } else if (res.isLikelyGroupDm) {
      setDot(res.running ? (res.paused ? "warn" : "run") : "warn");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Group DM detected";
      els.routeBadge.textContent = "Group DM";
      els.routeBadge.className = "badge warn";
    } else {
      setDot(res.running ? (res.paused ? "warn" : "run") : "warn");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Server channel";
      els.routeBadge.textContent = "Server";
      els.routeBadge.className = "badge warn";
    }

    updateStats(res.stats);
    setRunningUi(Boolean(res.running), Boolean(res.paused), Boolean(res.dryRun), res.mode);

    if (res.logs?.length) {
      els.logBox.innerHTML = "";
      for (const entry of res.logs) appendLog(entry);
    } else {
      resetLogPlaceholder(
        res.valid
          ? "Ready. Click Start Dry Run first to preview matched messages."
          : "Open a DM on discord.com and click Check Page."
      );
    }

    return res;
  } catch (err) {
    setDot("err");
    els.statusLabel.textContent = "Reload the Discord tab";
    els.routeBadge.textContent = "Error";
    els.routeBadge.className = "badge";
    setRunningUi(false, false);
    resetLogPlaceholder("Could not connect to this Discord tab. Reload it and click Check Page.");
    appendLog({ time: "", text: String(err?.message || err), level: "error" });
    return null;
  }
}

async function launchRun(options) {
  const res = await inspectActiveTab();
  const validationError = validateBeforeConfirm(res, options);
  if (validationError || !activeTabId) {
    appendLog({ time: "", text: validationError || "Switch to an open Discord DM chat first.", level: "error" });
    setDot("err");
    return;
  }

  await savePrefs();
  updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
  resetLogPlaceholder("Starting…");
  setConfirmVisible(false);

  try {
    const started = await ensureInjectedAndSend(activeTabId, {
      type: "DM_DELETER_START",
      options,
    });
    if (started?.ok) {
      setRunningUi(true, false, Boolean(started.dryRun), started.dryRun ? "dryRun" : "delete");
      setDot("run");
    } else {
      setRunningUi(false, false);
      setDot(dotModeForStatus(started?.status || "Blocked"));
      els.statusLabel.textContent = started?.status || "Could not start";
      appendLog({ time: "", text: started?.error || "Failed to start.", level: "error" });
    }
  } catch (err) {
    setRunningUi(false, false);
    setDot("err");
    appendLog({ time: "", text: String(err?.message || err), level: "error" });
  }
}

els.checkBtn.addEventListener("click", () => {
  inspectActiveTab();
});

els.clearLogBtn.addEventListener("click", () => {
  resetLogPlaceholder("Log cleared.");
});

for (const input of [els.myDisplayName, els.delayMs, els.maxDeletes, els.dryRun, els.shiftDelete, els.allowNonDm]) {
  input.addEventListener("change", () => {
    els.delayMs.value = String(clampDelay(els.delayMs.value));
    els.maxDeletes.value = String(clampMaxDeletes(els.maxDeletes.value));
    savePrefs();
    updateStartButtonAppearance();
  });
}

els.startBtn.addEventListener("click", async () => {
  const options = readCurrentOptions();
  if (options.dryRun) {
    await launchRun(options);
    return;
  }
  const res = await inspectActiveTab();
  const validationError = validateBeforeConfirm(res, options);
  if (validationError) {
    appendLog({ time: "", text: validationError, level: "error" });
    setDot("err");
    return;
  }
  pendingOptions = options;
  els.confirmText.textContent =
    `Permanently delete your messages in "${res.channelName}"` +
    (options.keyword ? ` matching "${options.keyword}"` : "") +
    (options.maxDeletes > 0 ? ` (up to ${options.maxDeletes})` : "") +
    "? This cannot be undone.";
  setConfirmVisible(true);
});

els.confirmNo.addEventListener("click", () => {
  setConfirmVisible(false);
});

els.confirmYes.addEventListener("click", () => {
  const opts = pendingOptions || readCurrentOptions();
  launchRun(opts);
});

els.pauseBtn.addEventListener("click", async () => {
  if (!activeTabId) return;
  try {
    const res = await ensureInjectedAndSend(activeTabId, { type: "DM_DELETER_PAUSE" });
    if (res?.ok) {
      setRunningUi(true, Boolean(res.paused), Boolean(res.dryRun), res.mode);
    }
  } catch {}
});

els.stopBtn.addEventListener("click", async () => {
  if (!activeTabId) return;
  try {
    await ensureInjectedAndSend(activeTabId, { type: "DM_DELETER_STOP" });
  } catch {}
});

async function startExport(mode) {
  const res = await inspectActiveTab();
  if (!res || !activeTabId || !res.valid) {
    appendLog({ time: "", text: "Switch to an open Discord DM chat first.", level: "error" });
    setDot("err");
    return;
  }
  const webhookUrl = els.webhookUrl.value.trim();
  if (mode === "webhook" && !webhookUrl) {
    appendLog({ time: "", text: "Paste a Discord webhook URL first.", level: "error" });
    setDot("err");
    return;
  }
  updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
  resetLogPlaceholder(mode === "webhook" ? "Collecting messages for webhook backup…" : "Collecting messages for .txt export…");
  try {
    const started = await ensureInjectedAndSend(activeTabId, {
      type: "DM_DELETER_EXPORT",
      options: { mode, webhookUrl },
    });
    if (started?.ok) {
      setRunningUi(true, false, false, "export");
      setDot("run");
    } else {
      setRunningUi(false, false);
      setDot(dotModeForStatus(started?.status || "Invalid"));
      els.statusLabel.textContent = started?.status || "Could not export";
      appendLog({ time: "", text: started?.error || "Export failed.", level: "error" });
    }
  } catch (err) {
    setRunningUi(false, false);
    setDot("err");
    appendLog({ time: "", text: String(err?.message || err), level: "error" });
  }
}

els.exportWebhookBtn.addEventListener("click", () => startExport("webhook"));
els.exportTxtBtn.addEventListener("click", () => startExport("download"));

chrome.runtime.onMessage.addListener((msg, sender) => {
  // Ignore updates from other Discord tabs so multi-tab usage never scrambles UI state.
  if (sender?.tab?.id && sender.tab.id !== activeTabId) return;

  if (msg?.type === "DM_DELETER_LOG" && msg.entry) {
    appendLog(msg.entry);
  } else if (msg?.type === "DM_DELETER_STATE") {
    updateStats(msg.stats);
    setRunningUi(Boolean(msg.running), Boolean(msg.paused), Boolean(msg.dryRun), msg.mode);
    els.statusLabel.textContent = msg.lastStatus || "Idle";
    if (msg.running) {
      setDot(msg.paused ? "warn" : "run");
    } else {
      setDot(dotModeForStatus(msg.lastStatus));
    }
  }
});

chrome.tabs.onActivated.addListener(() => {
  inspectActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && changeInfo.url && !isRunning) {
    inspectActiveTab();
  }
});

loadPrefs().then(() => inspectActiveTab());
