const $ = (id) => document.getElementById(id);

const PREF_KEY = "dmDeleterPrefs";

// ==================== SHARED HELPERS ====================
function appendLogTo(box, entry, limit = 200) {
  const empty = box.querySelector(".log-empty");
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
  box.appendChild(row);
  while (box.children.length > limit) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function resetLogBox(box, text) {
  box.innerHTML = "";
  const empty = document.createElement("div");
  empty.className = "log-empty";
  empty.textContent = text;
  box.appendChild(empty);
}

function setDotEl(dotEl, mode) {
  dotEl.className = `dot ${mode}`;
}

function dotModeForStatus(statusText) {
  const s = String(statusText || "");
  if (s.startsWith("Done")) return "ok";
  if (/^(Blocked|Stopped \(|Display name|Message list|Not in|Invalid|Token)/i.test(s)) return "err";
  return "warn";
}

function clampDelay(raw, fallback = 800, min = 300) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(Math.max(min, Math.min(15000, n)));
}

function clampMaxDeletes(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(Math.min(100000, n));
}

function fmtEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "ETA —";
  if (seconds < 60) return `ETA ${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m < 60) return `ETA ${m}m ${s}s`;
  return `ETA ${Math.floor(m / 60)}h ${m % 60}m`;
}

function triggerFileDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ==================== MODE TABS ====================
const tabApi = $("tabApi");
const tabUi = $("tabUi");
const paneApi = $("paneApi");
const paneUi = $("paneUi");
let activeModeTab = "api";

function switchModeTab(tab) {
  activeModeTab = tab === "ui" ? "ui" : "api";
  const isApi = activeModeTab === "api";
  tabApi.classList.toggle("active", isApi);
  tabApi.setAttribute("aria-selected", String(isApi));
  tabUi.classList.toggle("active", !isApi);
  tabUi.setAttribute("aria-selected", String(!isApi));
  paneApi.classList.toggle("hidden", !isApi);
  paneUi.classList.toggle("hidden", isApi);
  savePrefs();
  if (!isApi) inspectActiveTab();
}

tabApi.addEventListener("click", () => switchModeTab("api"));
tabUi.addEventListener("click", () => switchModeTab("ui"));

// ==================== BACKGROUND API MODE ====================
const apiEls = {
  dot: $("apiDot"),
  statusLabel: $("apiStatusLabel"),
  badge: $("apiBadge"),
  progressWrap: $("apiProgressWrap"),
  progressBar: $("apiProgressBar"),
  etaRow: $("apiEtaRow"),
  progressText: $("apiProgressText"),
  etaText: $("apiEtaText"),
  token: $("apiToken"),
  connectBtn: $("apiConnectBtn"),
  clearTokenBtn: $("apiClearTokenBtn"),
  userLine: $("apiUserLine"),
  channelSelect: $("apiChannelSelect"),
  channelId: $("apiChannelId"),
  keyword: $("apiKeyword"),
  after: $("apiAfter"),
  before: $("apiBefore"),
  delayMs: $("apiDelayMs"),
  maxDeletes: $("apiMaxDeletes"),
  dryRun: $("apiDryRun"),
  backupFirst: $("apiBackupFirst"),
  confirmBar: $("apiConfirmBar"),
  confirmText: $("apiConfirmText"),
  confirmYes: $("apiConfirmYes"),
  confirmNo: $("apiConfirmNo"),
  startBtn: $("apiStartBtn"),
  pauseBtn: $("apiPauseBtn"),
  stopBtn: $("apiStopBtn"),
  statDeleted: $("apiStatDeleted"),
  statDeletedLabel: $("apiStatDeletedLabel"),
  statSkipped: $("apiStatSkipped"),
  statFailed: $("apiStatFailed"),
  statScanned: $("apiStatScanned"),
  webhookUrl: $("apiWebhookUrl"),
  backupFormat: $("apiBackupFormat"),
  exportWebhookBtn: $("apiExportWebhookBtn"),
  exportFileBtn: $("apiExportFileBtn"),
  logBox: $("apiLogBox"),
  clearLogBtn: $("apiClearLogBtn"),
};

let apiPendingOpts = null;
let apiRunning = false;
let apiConnected = false;

function selectedApiChannelId() {
  return apiEls.channelId.value.trim() || apiEls.channelSelect.value.trim();
}

function updateApiStartButton() {
  const dry = apiEls.dryRun.checked;
  apiEls.statDeletedLabel.textContent = dry ? "Would Delete" : "Deleted";
  apiEls.startBtn.textContent = dry ? "Start Dry Run" : "Delete Messages";
  apiEls.startBtn.classList.toggle("btn-primary", dry);
  apiEls.startBtn.classList.toggle("btn-danger", !dry);
}

function setApiInputsDisabled(disabled) {
  for (const el of [
    apiEls.channelSelect,
    apiEls.channelId,
    apiEls.keyword,
    apiEls.after,
    apiEls.before,
    apiEls.delayMs,
    apiEls.maxDeletes,
    apiEls.dryRun,
    apiEls.backupFirst,
    apiEls.webhookUrl,
    apiEls.backupFormat,
    apiEls.exportWebhookBtn,
    apiEls.exportFileBtn,
    apiEls.connectBtn,
  ]) {
    el.disabled = disabled;
  }
}

function populateChannels(channels = []) {
  const prev = apiEls.channelSelect.value;
  apiEls.channelSelect.innerHTML = "";
  if (!channels.length) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "Connect first to load DMs…";
    apiEls.channelSelect.appendChild(opt);
    return;
  }
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = `Choose a DM (${channels.length} loaded)…`;
  apiEls.channelSelect.appendChild(placeholder);
  for (const c of channels) {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.label;
    apiEls.channelSelect.appendChild(opt);
  }
  if (prev && channels.some((c) => c.id === prev)) {
    apiEls.channelSelect.value = prev;
  }
}

function applyApiSnapshot(snap) {
  if (!snap) return;
  apiConnected = Boolean(snap.hasToken && snap.user);
  apiRunning = Boolean(snap.running);

  if (snap.user) {
    apiEls.userLine.textContent = `Connected as ${snap.user.displayName} (@${snap.user.username})`;
    apiEls.userLine.classList.remove("hidden");
    apiEls.badge.textContent = "Ready · No Tab";
    apiEls.badge.className = "badge dm";
  } else {
    apiEls.userLine.classList.add("hidden");
    apiEls.badge.textContent = "No Tab Needed";
    apiEls.badge.className = "badge";
  }

  if (Array.isArray(snap.channels) && (snap.channels.length > 0 || !snap.hasToken)) {
    populateChannels(snap.channels);
  }

  apiEls.statDeleted.textContent = String(snap.stats?.deleted ?? 0);
  apiEls.statSkipped.textContent = String(snap.stats?.skipped ?? 0);
  apiEls.statFailed.textContent = String(snap.stats?.failed ?? 0);
  apiEls.statScanned.textContent = String(snap.stats?.scanned ?? 0);

  apiEls.startBtn.disabled = apiRunning;
  apiEls.pauseBtn.disabled = !apiRunning;
  apiEls.stopBtn.disabled = !apiRunning;
  apiEls.pauseBtn.textContent = snap.paused ? "Resume" : "Pause";

  if (apiRunning) {
    apiEls.confirmBar.classList.add("hidden");
    apiPendingOpts = null;
    setApiInputsDisabled(true);
    apiEls.statDeletedLabel.textContent =
      snap.mode === "export" ? "Backed Up" : snap.mode === "dryRun" ? "Would Delete" : "Deleted";
    setDotEl(apiEls.dot, snap.paused ? "warn" : "run");
    apiEls.statusLabel.textContent = snap.lastStatus || "Running…";
  } else {
    setApiInputsDisabled(!apiEls.confirmBar.classList.contains("hidden"));
    updateApiStartButton();
    if (snap.lastStatus && snap.lastStatus !== "Idle") {
      setDotEl(apiEls.dot, dotModeForStatus(snap.lastStatus));
      apiEls.statusLabel.textContent = snap.lastStatus;
    } else if (apiConnected) {
      setDotEl(apiEls.dot, "ok");
      apiEls.statusLabel.textContent = "Connected — pick a DM";
    } else {
      setDotEl(apiEls.dot, "");
      apiEls.statusLabel.textContent = "Not connected";
    }
  }

  // Progress bar & ETA when Discord search provides total_results
  const total = Number(snap.totalEstimate) || 0;
  const done = Number(snap.stats?.deleted) || 0;
  if (total > 0 && (snap.mode === "delete" || snap.mode === "dryRun")) {
    const pct = Math.max(0, Math.min(100, (done / total) * 100));
    apiEls.progressWrap.classList.remove("hidden");
    apiEls.etaRow.classList.remove("hidden");
    apiEls.progressBar.style.width = `${pct.toFixed(1)}%`;
    apiEls.progressText.textContent = `${done} / ${total} (${Math.round(pct)}%)`;
    const elapsedSec = (Date.now() - (snap.startedAt || Date.now())) / 1000;
    const remaining = done > 0 && apiRunning ? ((total - done) * elapsedSec) / done : -1;
    apiEls.etaText.textContent = apiRunning ? fmtEta(remaining) : "Done";
  } else {
    apiEls.progressWrap.classList.add("hidden");
    apiEls.etaRow.classList.add("hidden");
  }

  if (snap.hasDownloadReady && !apiRunning) {
    chrome.runtime.sendMessage({ type: "API_TAKE_EXPORT" }).then((dl) => {
      if (dl?.ok && dl.content) {
        triggerFileDownload(dl.filename, dl.content, dl.mime);
        appendLogTo(apiEls.logBox, { time: "", text: `Downloaded ${dl.filename}.`, level: "ok" });
      }
    }).catch(() => {});
  }
}

function readApiOptions() {
  const delayMs = clampDelay(apiEls.delayMs.value, 650, 350);
  const maxDeletes = clampMaxDeletes(apiEls.maxDeletes.value);
  apiEls.delayMs.value = String(delayMs);
  apiEls.maxDeletes.value = String(maxDeletes);
  return {
    channelId: selectedApiChannelId(),
    keyword: apiEls.keyword.value.trim(),
    afterDate: apiEls.after.value,
    beforeDate: apiEls.before.value,
    delayMs,
    maxDeletes,
    dryRun: apiEls.dryRun.checked,
    backupFirst: apiEls.backupFirst.checked,
    backupFormat: apiEls.backupFormat.value,
    webhookUrl: apiEls.webhookUrl.value.trim(),
  };
}

async function launchApiDelete(options) {
  await savePrefs();
  apiEls.confirmBar.classList.add("hidden");
  apiPendingOpts = null;
  resetLogBox(apiEls.logBox, "Starting background job…");
  const res = await chrome.runtime.sendMessage({ type: "API_START_DELETE", options });
  if (!res?.ok) {
    setApiInputsDisabled(false);
    setDotEl(apiEls.dot, "err");
    apiEls.statusLabel.textContent = "Could not start";
    appendLogTo(apiEls.logBox, { time: "", text: res?.error || "Failed to start.", level: "error" });
  }
}

apiEls.connectBtn.addEventListener("click", async () => {
  apiEls.connectBtn.disabled = true;
  apiEls.statusLabel.textContent = "Connecting…";
  setDotEl(apiEls.dot, "run");
  const rawToken = apiEls.token.value.trim();
  const res = await chrome.runtime.sendMessage({ type: "API_CONNECT", token: rawToken });
  apiEls.connectBtn.disabled = false;
  if (!res?.ok) {
    setDotEl(apiEls.dot, "err");
    apiEls.statusLabel.textContent = "Connection failed";
    appendLogTo(apiEls.logBox, { time: "", text: res?.error || "Could not connect.", level: "error" });
    return;
  }
  apiEls.token.value = ""; // Wipe visible input once stored in service-worker RAM.
  applyApiSnapshot(res);
  appendLogTo(apiEls.logBox, {
    time: "",
    text: `Loaded ${res.channels?.length || 0} DM(s) as @${res.user?.username}. Safe to close Discord tab.`,
    level: "ok",
  });
});

apiEls.clearTokenBtn.addEventListener("click", async () => {
  apiEls.token.value = "";
  apiEls.webhookUrl.value = "";
  await chrome.runtime.sendMessage({ type: "API_CLEAR_TOKEN" });
  const st = await chrome.runtime.sendMessage({ type: "API_GET_STATE" });
  applyApiSnapshot(st?.snapshot);
  resetLogBox(apiEls.logBox, "Token cleared from memory.");
});

for (const el of [apiEls.delayMs, apiEls.maxDeletes, apiEls.dryRun, apiEls.backupFormat]) {
  el.addEventListener("change", () => {
    apiEls.delayMs.value = String(clampDelay(apiEls.delayMs.value, 650, 350));
    apiEls.maxDeletes.value = String(clampMaxDeletes(apiEls.maxDeletes.value));
    savePrefs();
    updateApiStartButton();
  });
}

apiEls.startBtn.addEventListener("click", () => {
  const options = readApiOptions();
  if (!apiConnected) {
    appendLogTo(apiEls.logBox, { time: "", text: "Connect with your Discord token first.", level: "error" });
    return;
  }
  if (!/^\d{10,25}$/.test(options.channelId)) {
    appendLogTo(apiEls.logBox, { time: "", text: "Pick a DM or enter a valid Channel ID.", level: "error" });
    return;
  }
  if (options.dryRun) {
    launchApiDelete(options);
    return;
  }
  if (options.backupFirst && !options.webhookUrl) {
    appendLogTo(apiEls.logBox, { time: "", text: "Paste a Discord webhook URL for auto-backup first.", level: "error" });
    return;
  }
  const label =
    apiEls.channelSelect.selectedOptions?.[0]?.value === options.channelId
      ? apiEls.channelSelect.selectedOptions[0].textContent
      : `Channel ${options.channelId}`;
  apiPendingOpts = options;
  apiEls.confirmText.textContent =
    `Permanently delete your messages in "${label}"` +
    (options.backupFirst ? " (backing up to webhook first)" : "") +
    (options.keyword ? ` matching "${options.keyword}"` : "") +
    (options.maxDeletes > 0 ? ` (up to ${options.maxDeletes})` : "") +
    "? This cannot be undone.";
  apiEls.confirmBar.classList.remove("hidden");
  setApiInputsDisabled(true);
});

apiEls.confirmNo.addEventListener("click", () => {
  apiEls.confirmBar.classList.add("hidden");
  apiPendingOpts = null;
  setApiInputsDisabled(false);
});

apiEls.confirmYes.addEventListener("click", () => {
  const opts = apiPendingOpts || readApiOptions();
  launchApiDelete(opts);
});

apiEls.pauseBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "API_PAUSE" }).catch(() => {});
});

apiEls.stopBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "API_STOP" }).catch(() => {});
});

apiEls.clearLogBtn.addEventListener("click", () => {
  resetLogBox(apiEls.logBox, "Log cleared.");
});

async function startApiExport(dest) {
  const channelId = selectedApiChannelId();
  if (!apiConnected) {
    appendLogTo(apiEls.logBox, { time: "", text: "Connect with your Discord token first.", level: "error" });
    return;
  }
  if (!/^\d{10,25}$/.test(channelId)) {
    appendLogTo(apiEls.logBox, { time: "", text: "Pick a DM or enter a valid Channel ID.", level: "error" });
    return;
  }
  const webhookUrl = apiEls.webhookUrl.value.trim();
  if (dest === "webhook" && !webhookUrl) {
    appendLogTo(apiEls.logBox, { time: "", text: "Paste a Discord webhook URL first.", level: "error" });
    return;
  }
  resetLogBox(apiEls.logBox, dest === "webhook" ? "Backing up to webhook…" : "Exporting conversation…");
  const res = await chrome.runtime.sendMessage({
    type: "API_START_EXPORT",
    options: {
      channelId,
      dest,
      format: apiEls.backupFormat.value,
      webhookUrl,
    },
  });
  if (!res?.ok) {
    appendLogTo(apiEls.logBox, { time: "", text: res?.error || "Export failed.", level: "error" });
    setDotEl(apiEls.dot, "err");
  }
}

apiEls.exportWebhookBtn.addEventListener("click", () => startApiExport("webhook"));
apiEls.exportFileBtn.addEventListener("click", () => startApiExport("download"));

// ==================== UI (NO TOKEN) MODE ====================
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

function setConfirmVisible(visible) {
  els.confirmBar.classList.toggle("hidden", !visible);
  if (!visible) pendingOptions = null;
  setInputsDisabled(isRunning || visible);
}

function setInputsDisabled(disabled) {
  for (const el of [
    els.dryRun,
    els.shiftDelete,
    els.allowNonDm,
    els.myDisplayName,
    els.keyword,
    els.delayMs,
    els.maxDeletes,
    els.webhookUrl,
    els.exportWebhookBtn,
    els.exportTxtBtn,
  ]) {
    el.disabled = disabled;
  }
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

function readCurrentOptions() {
  const delayMs = clampDelay(els.delayMs.value, 800, 300);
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
  if (!res || !res.valid) return "Switch to an open Discord DM chat first.";
  if (!res.isDmRoute && !options.allowNonDm) return "This is a server channel. Enable 'Allow group DMs / server channels' first.";
  if (res.isLikelyGroupDm && !options.allowNonDm) return "This is a group DM. Enable 'Allow group DMs / server channels' and enter your display name.";
  if ((!res.isDmRoute || res.isLikelyGroupDm) && !options.myDisplayName) return "Type your exact display name before running in a group DM or server channel.";
  if (!res.hasMessageList || !res.hasScroller) return "Discord's message list could not be found on this tab.";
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
    const injected = await chrome.runtime.sendMessage({ type: "ENSURE_CONTENT_SCRIPT", tabId });
    if (!injected?.ok) throw new Error(injected?.error || "Could not inject script into tab.");
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

async function savePrefs() {
  const prefs = {
    activeModeTab,
    myDisplayName: els.myDisplayName.value.trim(),
    delayMs: clampDelay(els.delayMs.value, 800, 300),
    maxDeletes: clampMaxDeletes(els.maxDeletes.value),
    dryRun: els.dryRun.checked,
    shiftDelete: els.shiftDelete.checked,
    allowNonDm: els.allowNonDm.checked,
    apiDelayMs: clampDelay(apiEls.delayMs.value, 650, 350),
    apiMaxDeletes: clampMaxDeletes(apiEls.maxDeletes.value),
    apiDryRun: apiEls.dryRun.checked,
    apiBackupFormat: apiEls.backupFormat.value,
  };
  await chrome.storage.local.set({ [PREF_KEY]: prefs });
}

async function loadPrefs() {
  const data = await chrome.storage.local.get(PREF_KEY);
  const p = data?.[PREF_KEY];
  if (!p) return;
  if (p.activeModeTab === "ui" || p.activeModeTab === "api") {
    activeModeTab = p.activeModeTab;
    const isApi = activeModeTab === "api";
    tabApi.classList.toggle("active", isApi);
    tabApi.setAttribute("aria-selected", String(isApi));
    tabUi.classList.toggle("active", !isApi);
    tabUi.setAttribute("aria-selected", String(!isApi));
    paneApi.classList.toggle("hidden", !isApi);
    paneUi.classList.toggle("hidden", isApi);
  }
  if (typeof p.myDisplayName === "string") els.myDisplayName.value = p.myDisplayName;
  if (Number.isFinite(p.delayMs)) els.delayMs.value = String(clampDelay(p.delayMs, 800, 300));
  if (Number.isFinite(p.maxDeletes)) els.maxDeletes.value = String(clampMaxDeletes(p.maxDeletes));
  if (typeof p.dryRun === "boolean") els.dryRun.checked = p.dryRun;
  if (typeof p.shiftDelete === "boolean") els.shiftDelete.checked = p.shiftDelete;
  if (typeof p.allowNonDm === "boolean") els.allowNonDm.checked = p.allowNonDm;
  if (Number.isFinite(p.apiDelayMs)) apiEls.delayMs.value = String(clampDelay(p.apiDelayMs, 650, 350));
  if (Number.isFinite(p.apiMaxDeletes)) apiEls.maxDeletes.value = String(clampMaxDeletes(p.apiMaxDeletes));
  if (typeof p.apiDryRun === "boolean") apiEls.dryRun.checked = p.apiDryRun;
  if (p.apiBackupFormat === "json" || p.apiBackupFormat === "txt") apiEls.backupFormat.value = p.apiBackupFormat;
  currentDryRun = els.dryRun.checked;
  updateStartButtonAppearance();
  updateApiStartButton();
}

async function inspectActiveTab() {
  setConfirmVisible(false);
  const tab = await getActiveTab();
  if (!tab?.id || !tab.url || !tab.url.startsWith("https://discord.com/")) {
    activeTabId = null;
    setDotEl(els.statusDot, "err");
    els.statusLabel.textContent = "Open discord.com in this tab";
    els.routeBadge.textContent = "Not Discord";
    els.routeBadge.className = "badge";
    els.channelName.textContent = "—";
    els.detectedUser.textContent = "—";
    els.visibleCount.textContent = "—";
    updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
    resetLogBox(els.logBox, "Open a DM on discord.com and click Check.");
    setRunningUi(false, false);
    return null;
  }
  activeTabId = tab.id;
  try {
    const res = await ensureInjectedAndSend(tab.id, { type: "DM_DELETER_INSPECT" });
    els.channelName.textContent = res.channelName || "—";
    els.visibleCount.textContent = res.hasMessageList ? String(res.visibleMessageCount) : "0";
    els.detectedUser.textContent = res.detectedNames?.length ? res.detectedNames.join(" / ") : "Not found";

    if (!res.valid) {
      setDotEl(els.statusDot, "warn");
      els.statusLabel.textContent = "Open a DM conversation";
      els.routeBadge.textContent = "No chat";
      els.routeBadge.className = "badge warn";
    } else if (res.isDmRoute && !res.isLikelyGroupDm) {
      setDotEl(els.statusDot, res.running ? (res.paused ? "warn" : "run") : "ok");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Ready (1-on-1 DM)";
      els.routeBadge.textContent = "DM";
      els.routeBadge.className = "badge dm";
    } else if (res.isLikelyGroupDm) {
      setDotEl(els.statusDot, res.running ? (res.paused ? "warn" : "run") : "warn");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Group DM detected";
      els.routeBadge.textContent = "Group DM";
      els.routeBadge.className = "badge warn";
    } else {
      setDotEl(els.statusDot, res.running ? (res.paused ? "warn" : "run") : "warn");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Server channel";
      els.routeBadge.textContent = "Server";
      els.routeBadge.className = "badge warn";
    }
    updateStats(res.stats);
    setRunningUi(Boolean(res.running), Boolean(res.paused), Boolean(res.dryRun), res.mode);
    if (res.logs?.length) {
      els.logBox.innerHTML = "";
      for (const entry of res.logs) appendLogTo(els.logBox, entry, 150);
    } else {
      resetLogBox(els.logBox, res.valid ? "Ready. Run Dry Run first to preview matched messages." : "Open a DM on discord.com and click Check.");
    }
    return res;
  } catch (err) {
    setDotEl(els.statusDot, "err");
    els.statusLabel.textContent = "Reload the Discord tab";
    els.routeBadge.textContent = "Error";
    els.routeBadge.className = "badge";
    setRunningUi(false, false);
    resetLogBox(els.logBox, "Could not connect to this Discord tab. Reload it and click Check.");
    appendLogTo(els.logBox, { time: "", text: String(err?.message || err), level: "error" }, 150);
    return null;
  }
}

async function launchRun(options) {
  const res = await inspectActiveTab();
  const errText = validateBeforeConfirm(res, options);
  if (errText || !activeTabId) {
    appendLogTo(els.logBox, { time: "", text: errText || "Switch to an open Discord DM chat first.", level: "error" }, 150);
    setDotEl(els.statusDot, "err");
    return;
  }
  await savePrefs();
  updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
  resetLogBox(els.logBox, "Starting…");
  setConfirmVisible(false);
  try {
    const started = await ensureInjectedAndSend(activeTabId, { type: "DM_DELETER_START", options });
    if (started?.ok) {
      setRunningUi(true, false, Boolean(started.dryRun), started.dryRun ? "dryRun" : "delete");
      setDotEl(els.statusDot, "run");
    } else {
      setRunningUi(false, false);
      setDotEl(els.statusDot, dotModeForStatus(started?.status || "Blocked"));
      els.statusLabel.textContent = started?.status || "Could not start";
      appendLogTo(els.logBox, { time: "", text: started?.error || "Failed to start.", level: "error" }, 150);
    }
  } catch (err) {
    setRunningUi(false, false);
    setDotEl(els.statusDot, "err");
    appendLogTo(els.logBox, { time: "", text: String(err?.message || err), level: "error" }, 150);
  }
}

els.checkBtn.addEventListener("click", () => inspectActiveTab());
els.clearLogBtn.addEventListener("click", () => resetLogBox(els.logBox, "Log cleared."));

for (const input of [els.myDisplayName, els.delayMs, els.maxDeletes, els.dryRun, els.shiftDelete, els.allowNonDm]) {
  input.addEventListener("change", () => {
    els.delayMs.value = String(clampDelay(els.delayMs.value, 800, 300));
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
  const errText = validateBeforeConfirm(res, options);
  if (errText) {
    appendLogTo(els.logBox, { time: "", text: errText, level: "error" }, 150);
    setDotEl(els.statusDot, "err");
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

els.confirmNo.addEventListener("click", () => setConfirmVisible(false));
els.confirmYes.addEventListener("click", () => launchRun(pendingOptions || readCurrentOptions()));

els.pauseBtn.addEventListener("click", async () => {
  if (!activeTabId) return;
  try {
    const res = await ensureInjectedAndSend(activeTabId, { type: "DM_DELETER_PAUSE" });
    if (res?.ok) setRunningUi(true, Boolean(res.paused), Boolean(res.dryRun), res.mode);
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
    appendLogTo(els.logBox, { time: "", text: "Switch to an open Discord DM chat first.", level: "error" }, 150);
    setDotEl(els.statusDot, "err");
    return;
  }
  const webhookUrl = els.webhookUrl.value.trim();
  if (mode === "webhook" && !webhookUrl) {
    appendLogTo(els.logBox, { time: "", text: "Paste a Discord webhook URL first.", level: "error" }, 150);
    setDotEl(els.statusDot, "err");
    return;
  }
  updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
  resetLogBox(els.logBox, mode === "webhook" ? "Collecting messages for webhook backup…" : "Collecting messages for .txt export…");
  try {
    const started = await ensureInjectedAndSend(activeTabId, {
      type: "DM_DELETER_EXPORT",
      options: { mode, webhookUrl },
    });
    if (started?.ok) {
      setRunningUi(true, false, false, "export");
      setDotEl(els.statusDot, "run");
    } else {
      setRunningUi(false, false);
      setDotEl(els.statusDot, dotModeForStatus(started?.status || "Invalid"));
      els.statusLabel.textContent = started?.status || "Could not export";
      appendLogTo(els.logBox, { time: "", text: started?.error || "Export failed.", level: "error" }, 150);
    }
  } catch (err) {
    setRunningUi(false, false);
    setDotEl(els.statusDot, "err");
    appendLogTo(els.logBox, { time: "", text: String(err?.message || err), level: "error" }, 150);
  }
}

els.exportWebhookBtn.addEventListener("click", () => startExport("webhook"));
els.exportTxtBtn.addEventListener("click", () => startExport("download"));

// ==================== MESSAGE ROUTER ====================
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg?.type) return;

  if (msg.type === "API_LOG" && msg.entry) {
    appendLogTo(apiEls.logBox, msg.entry);
    return;
  }
  if (msg.type === "API_STATE" && msg.snapshot) {
    applyApiSnapshot(msg.snapshot);
    return;
  }

  // UI-mode events: ignore updates from non-active tabs.
  if (sender?.tab?.id && sender.tab.id !== activeTabId) return;
  if (msg.type === "DM_DELETER_LOG" && msg.entry) {
    appendLogTo(els.logBox, msg.entry, 150);
  } else if (msg.type === "DM_DELETER_STATE") {
    updateStats(msg.stats);
    setRunningUi(Boolean(msg.running), Boolean(msg.paused), Boolean(msg.dryRun), msg.mode);
    els.statusLabel.textContent = msg.lastStatus || "Idle";
    setDotEl(els.statusDot, msg.running ? (msg.paused ? "warn" : "run") : dotModeForStatus(msg.lastStatus));
  }
});

chrome.tabs.onActivated.addListener(() => {
  if (activeModeTab === "ui") inspectActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (activeModeTab === "ui" && tabId === activeTabId && changeInfo.url && !isRunning) {
    inspectActiveTab();
  }
});

// ==================== BOOT ====================
loadPrefs().then(async () => {
  try {
    const st = await chrome.runtime.sendMessage({ type: "API_GET_STATE" });
    if (st?.ok && st.snapshot) {
      applyApiSnapshot(st.snapshot);
      if (st.snapshot.logs?.length) {
        apiEls.logBox.innerHTML = "";
        for (const entry of st.snapshot.logs) appendLogTo(apiEls.logBox, entry);
      }
    }
  } catch {}
  if (activeModeTab === "ui") inspectActiveTab();
});
