const $ = (id) => document.getElementById(id);

const PREF_KEY = "dmDeleterPrefs";

// ==================== SHARED SVG STATUS ICONS ====================
const STATUS_SVG = {
  idle: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/></svg>',
  run: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  ok: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.3 2.3 4.7-4.8"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  err: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6"/><path d="M9 9l6 6"/></svg>',
};

function setStatusIcon(el, state) {
  const key = STATUS_SVG[state] ? state : "idle";
  el.setAttribute("data-state", key);
  el.innerHTML = STATUS_SVG[key];
}

function appendLog(entry, limit = 200) {
  const box = apiEls.logBox;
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

function resetLog(text) {
  const box = apiEls.logBox;
  box.innerHTML = "";
  const empty = document.createElement("div");
  empty.className = "log-empty";
  empty.textContent = text;
  box.appendChild(empty);
}

function stateForStatusText(statusText) {
  const s = String(statusText || "");
  if (s.startsWith("Done")) return "ok";
  if (/^(Blocked|Stopped \(|Display name|Message list|Not in|Invalid|Token|Connection failed)/i.test(s)) return "err";
  return "warn";
}

function clampDelay(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 650;
  return Math.floor(Math.max(350, Math.min(15000, n)));
}

function clampMaxDeletes(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(Math.min(100000, n));
}

function fmtEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "Calculating";
  if (seconds < 60) return `ETA ${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  if (m < 60) return `ETA ${m}m ${s}s`;
  return `ETA ${Math.floor(m / 60)}h ${m % 60}m`;
}

function formatHandle(raw) {
  const clean = String(raw || "").trim().replace(/^@/, "");
  return clean ? `@${clean}` : "None";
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

// ==================== ACCESSIBLE CUSTOM LISTBOX ====================
function createListbox({ wrap, trigger, triggerText, menu, emptyText, onSelect }) {
  let items = [];
  let selectedValue = "";
  let activeIndex = -1;
  let open = false;
  let typeBuffer = "";
  let typeTimer = null;

  const setOpen = (next) => {
    if (trigger.disabled && next) return;
    open = Boolean(next);
    trigger.setAttribute("aria-expanded", String(open));
    menu.classList.toggle("hidden", !open);
    if (open) {
      const idx = items.findIndex((x) => x.value === selectedValue);
      setActive(idx >= 0 ? idx : items.length > 0 ? 0 : -1);
      menu.focus?.();
    } else {
      menu.removeAttribute?.("aria-activedescendant");
    }
  };

  const setActive = (idx) => {
    const optionEls = Array.from(menu.querySelectorAll(".listbox-option"));
    optionEls.forEach((el) => el.classList.remove("active"));
    if (idx < 0 || idx >= optionEls.length) {
      activeIndex = -1;
      return;
    }
    activeIndex = idx;
    const activeEl = optionEls[idx];
    activeEl.classList.add("active");
    if (activeEl.id) menu.setAttribute?.("aria-activedescendant", activeEl.id);
    activeEl.scrollIntoView?.({ block: "nearest" });
  };

  const render = () => {
    menu.innerHTML = "";
    if (!items.length) {
      const li = document.createElement("li");
      li.className = "listbox-empty";
      li.setAttribute("role", "presentation");
      li.textContent = emptyText;
      menu.appendChild(li);
      return;
    }
    items.forEach((item, idx) => {
      const li = document.createElement("li");
      li.id = `${menu.id}-opt-${idx}`;
      li.className = "listbox-option";
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(item.value === selectedValue));

      const nameSpan = document.createElement("span");
      nameSpan.className = "opt-name";
      nameSpan.textContent = item.primary;
      li.appendChild(nameSpan);

      if (item.secondary) {
        const handleSpan = document.createElement("span");
        handleSpan.className = "opt-handle";
        handleSpan.textContent = item.secondary;
        li.appendChild(handleSpan);
      }

      li.addEventListener("click", (e) => {
        e.stopPropagation();
        choose(idx);
      });
      li.addEventListener("mouseenter", () => setActive(idx));
      menu.appendChild(li);
    });
  };

  const choose = (idx) => {
    const item = items[idx];
    if (!item) return;
    selectedValue = item.value;
    triggerText.textContent = item.triggerLabel || item.primary;
    render();
    setOpen(false);
    trigger.focus?.();
    if (onSelect) onSelect(item);
  };

  const handleKeydown = (e) => {
    if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
        trigger.focus?.();
      }
      return;
    }
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length) setActive((activeIndex + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setActive((activeIndex - 1 + items.length) % items.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      if (items.length) setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      if (items.length) setActive(items.length - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (activeIndex >= 0) choose(activeIndex);
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeBuffer += e.key.toLowerCase();
      clearTimeout(typeTimer);
      typeTimer = setTimeout(() => { typeBuffer = ""; }, 500);
      const matchIdx = items.findIndex((it) =>
        `${it.primary} ${it.secondary || ""}`.toLowerCase().includes(typeBuffer)
      );
      if (matchIdx >= 0) setActive(matchIdx);
    }
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!open);
  });
  trigger.addEventListener("keydown", handleKeydown);
  menu.addEventListener("keydown", handleKeydown);
  document.addEventListener?.("click", (e) => {
    if (open && !wrap.contains?.(e.target)) setOpen(false);
  });

  render();

  return {
    setItems(nextItems, placeholderText) {
      items = Array.isArray(nextItems) ? nextItems : [];
      const current = items.find((x) => x.value === selectedValue);
      if (current) {
        triggerText.textContent = current.triggerLabel || current.primary;
      } else {
        selectedValue = "";
        triggerText.textContent = placeholderText || emptyText;
      }
      render();
    },
    setValue(value, fallbackLabel) {
      selectedValue = value || "";
      const found = items.find((x) => x.value === selectedValue);
      if (found) triggerText.textContent = found.triggerLabel || found.primary;
      else if (fallbackLabel) triggerText.textContent = fallbackLabel;
      render();
    },
    getValue: () => selectedValue,
    setDisabled(disabled) {
      trigger.disabled = Boolean(disabled);
      if (disabled && open) setOpen(false);
    },
  };
}

// ==================== ELEMENTS ====================
const apiEls = {
  statusIcon: $("apiStatusIcon"),
  statusLabel: $("apiStatusLabel"),
  badge: $("apiBadge"),
  progressWrap: $("apiProgressWrap"),
  progressBar: $("apiProgressBar"),
  etaRow: $("apiEtaRow"),
  progressText: $("apiProgressText"),
  etaText: $("apiEtaText"),
  tokenForm: $("apiTokenForm"),
  token: $("apiToken"),
  connectBtn: $("apiConnectBtn"),
  connectedPanel: $("apiConnectedPanel"),
  refreshBtn: $("apiRefreshBtn"),
  clearTokenBtn: $("apiClearTokenBtn"),
  selfName: $("apiSelfName"),
  selfUsername: $("apiSelfUsername"),
  dmWrap: $("apiDmWrap"),
  dmTrigger: $("apiDmTrigger"),
  dmTriggerText: $("apiDmTriggerText"),
  dmListbox: $("apiDmListbox"),
  partnerNameLabel: $("apiPartnerNameLabel"),
  partnerName: $("apiPartnerName"),
  partnerUserLabel: $("apiPartnerUserLabel"),
  partnerUsername: $("apiPartnerUsername"),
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
  formatWrap: $("apiFormatWrap"),
  formatTrigger: $("apiFormatTrigger"),
  formatTriggerText: $("apiFormatTriggerText"),
  formatListbox: $("apiFormatListbox"),
  exportWebhookBtn: $("apiExportWebhookBtn"),
  exportFileBtn: $("apiExportFileBtn"),
  logBox: $("apiLogBox"),
  clearLogBtn: $("apiClearLogBtn"),
};

let apiChannels = [];
let apiPendingOpts = null;
let apiRunning = false;
let apiConnected = false;

function updatePartnerSlots() {
  const overrideId = apiEls.channelId.value.trim();
  const pickedId = overrideId || dmListbox.getValue();
  const ch = apiChannels.find((c) => c.id === pickedId);

  if (!pickedId) {
    apiEls.partnerNameLabel.textContent = "Person Name";
    apiEls.partnerUserLabel.textContent = "Username";
    apiEls.partnerName.textContent = "None selected";
    apiEls.partnerUsername.textContent = "None";
    return;
  }

  if (!ch) {
    apiEls.partnerNameLabel.textContent = "Channel ID";
    apiEls.partnerUserLabel.textContent = "Username";
    apiEls.partnerName.textContent = pickedId;
    apiEls.partnerUsername.textContent = "Unknown";
    return;
  }

  if (ch.isGroup) {
    apiEls.partnerNameLabel.textContent = "Group Name";
    apiEls.partnerUserLabel.textContent = "Members";
    apiEls.partnerName.textContent = ch.displayName || "Group DM";
    apiEls.partnerUsername.textContent = String(ch.memberCount || "");
  } else {
    apiEls.partnerNameLabel.textContent = "Person Name";
    apiEls.partnerUserLabel.textContent = "Username";
    apiEls.partnerName.textContent = ch.displayName || ch.username || "Unknown";
    apiEls.partnerUsername.textContent = ch.username ? formatHandle(ch.username) : "None";
  }
}

const dmListbox = createListbox({
  wrap: apiEls.dmWrap,
  trigger: apiEls.dmTrigger,
  triggerText: apiEls.dmTriggerText,
  menu: apiEls.dmListbox,
  emptyText: "Connect first to load DMs",
  onSelect: () => {
    apiEls.channelId.value = "";
    updatePartnerSlots();
  },
});

const formatListbox = createListbox({
  wrap: apiEls.formatWrap,
  trigger: apiEls.formatTrigger,
  triggerText: apiEls.formatTriggerText,
  menu: apiEls.formatListbox,
  emptyText: "No formats",
  onSelect: () => savePrefs(),
});

formatListbox.setItems(
  [
    { value: "txt", primary: ".txt transcript", triggerLabel: ".txt transcript" },
    { value: "json", primary: ".json full export", triggerLabel: ".json full export" },
  ],
  ".txt transcript"
);
formatListbox.setValue("txt", ".txt transcript");

apiEls.channelId.addEventListener("input", () => updatePartnerSlots());

function selectedChannelId() {
  return apiEls.channelId.value.trim() || dmListbox.getValue();
}

function updateStartButton() {
  const dry = apiEls.dryRun.checked;
  apiEls.statDeletedLabel.textContent = dry ? "Would Delete" : "Deleted";
  apiEls.startBtn.textContent = dry ? "Start Dry Run" : "Delete Messages";
  apiEls.startBtn.classList.toggle("btn-primary", dry);
  apiEls.startBtn.classList.toggle("btn-danger", !dry);
}

function setInputsDisabled(disabled) {
  dmListbox.setDisabled(disabled);
  formatListbox.setDisabled(disabled);
  for (const el of [
    apiEls.channelId,
    apiEls.keyword,
    apiEls.after,
    apiEls.before,
    apiEls.delayMs,
    apiEls.maxDeletes,
    apiEls.dryRun,
    apiEls.backupFirst,
    apiEls.webhookUrl,
    apiEls.exportWebhookBtn,
    apiEls.exportFileBtn,
    apiEls.refreshBtn,
  ]) {
    el.disabled = disabled;
  }
}

function populateChannels(channels = []) {
  apiChannels = Array.isArray(channels) ? channels : [];
  if (!apiChannels.length) {
    dmListbox.setItems([], "Connect first to load DMs");
    updatePartnerSlots();
    return;
  }
  const items = apiChannels.map((c) => {
    const fallbackName = c.displayName || c.label || c.id;
    const secondary = c.isGroup
      ? `${c.memberCount || 0} members`
      : c.username
        ? formatHandle(c.username)
        : "";
    return {
      value: c.id,
      primary: fallbackName,
      secondary,
      triggerLabel: secondary && !c.isGroup ? `${fallbackName} (${secondary})` : fallbackName,
    };
  });
  dmListbox.setItems(items, `Choose a DM (${items.length} loaded)`);
  updatePartnerSlots();
}

function applySnapshot(snap) {
  if (!snap) return;
  apiConnected = Boolean(snap.hasToken && snap.user);
  apiRunning = Boolean(snap.running);

  // When connected, hide the token form completely so no token box stays visible.
  apiEls.tokenForm.classList.toggle("hidden", apiConnected);
  apiEls.connectedPanel.classList.toggle("hidden", !apiConnected);

  if (apiConnected) {
    apiEls.selfName.textContent = snap.user.displayName || snap.user.username || "Unknown";
    apiEls.selfUsername.textContent = formatHandle(snap.user.username);
    apiEls.badge.textContent = "Ready";
    apiEls.badge.className = "badge dm";
  } else {
    apiEls.selfName.textContent = "Not set";
    apiEls.selfUsername.textContent = "Not set";
    apiEls.badge.textContent = "Offline";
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
    setInputsDisabled(true);
    apiEls.statDeletedLabel.textContent =
      snap.mode === "export" ? "Backed Up" : snap.mode === "dryRun" ? "Would Delete" : "Deleted";
    setStatusIcon(apiEls.statusIcon, snap.paused ? "warn" : "run");
    apiEls.statusLabel.textContent = snap.lastStatus || "Running";
  } else {
    setInputsDisabled(!apiEls.confirmBar.classList.contains("hidden"));
    updateStartButton();
    if (snap.lastStatus && snap.lastStatus !== "Idle") {
      setStatusIcon(apiEls.statusIcon, stateForStatusText(snap.lastStatus));
      apiEls.statusLabel.textContent = snap.lastStatus;
      if (snap.mode === "delete" && snap.stats?.deleted > 0) {
        apiEls.statDeletedLabel.textContent = "Deleted";
      } else if (snap.mode === "export" && snap.stats?.deleted > 0) {
        apiEls.statDeletedLabel.textContent = "Backed Up";
      }
    } else if (apiConnected) {
      setStatusIcon(apiEls.statusIcon, "ok");
      apiEls.statusLabel.textContent = "Connected: pick a DM";
    } else {
      setStatusIcon(apiEls.statusIcon, "idle");
      apiEls.statusLabel.textContent = "Not connected";
    }
  }

  const total = Number(snap.totalEstimate) || 0;
  const done = Number(snap.stats?.deleted) || 0;
  if (total > 0 && (snap.mode === "delete" || snap.mode === "dryRun")) {
    const pct = Math.max(0, Math.min(100, (done / total) * 100));
    apiEls.progressWrap.classList.remove("hidden");
    apiEls.etaRow.classList.remove("hidden");
    apiEls.progressWrap.setAttribute("aria-valuenow", String(Math.round(pct)));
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
        appendLog({ time: "", text: `Downloaded ${dl.filename}.`, level: "ok" });
      }
    }).catch(() => {});
  }
}

async function savePrefs() {
  const prefs = {
    delayMs: clampDelay(apiEls.delayMs.value),
    maxDeletes: clampMaxDeletes(apiEls.maxDeletes.value),
    dryRun: apiEls.dryRun.checked,
    backupFormat: formatListbox.getValue() || "txt",
  };
  await chrome.storage.local.set({ [PREF_KEY]: prefs });
}

async function loadPrefs() {
  const data = await chrome.storage.local.get(PREF_KEY);
  const p = data?.[PREF_KEY];
  if (!p) return;
  const savedDelay = Number.isFinite(p.apiDelayMs) ? p.apiDelayMs : p.delayMs;
  const savedMax = Number.isFinite(p.apiMaxDeletes) ? p.apiMaxDeletes : p.maxDeletes;
  const savedDry = typeof p.apiDryRun === "boolean" ? p.apiDryRun : p.dryRun;
  const savedFmt = p.apiBackupFormat || p.backupFormat;
  if (Number.isFinite(savedDelay)) apiEls.delayMs.value = String(clampDelay(savedDelay));
  if (Number.isFinite(savedMax)) apiEls.maxDeletes.value = String(clampMaxDeletes(savedMax));
  if (typeof savedDry === "boolean") apiEls.dryRun.checked = savedDry;
  if (savedFmt === "json" || savedFmt === "txt") {
    formatListbox.setValue(savedFmt, savedFmt === "json" ? ".json full export" : ".txt transcript");
  }
  updateStartButton();
}

function readOptions() {
  const delayMs = clampDelay(apiEls.delayMs.value);
  const maxDeletes = clampMaxDeletes(apiEls.maxDeletes.value);
  apiEls.delayMs.value = String(delayMs);
  apiEls.maxDeletes.value = String(maxDeletes);
  return {
    channelId: selectedChannelId(),
    keyword: apiEls.keyword.value.trim(),
    afterDate: apiEls.after.value,
    beforeDate: apiEls.before.value,
    delayMs,
    maxDeletes,
    dryRun: apiEls.dryRun.checked,
    backupFirst: apiEls.backupFirst.checked,
    backupFormat: formatListbox.getValue() || "txt",
    webhookUrl: apiEls.webhookUrl.value.trim(),
  };
}

async function doConnect(rawToken) {
  apiEls.connectBtn.disabled = true;
  apiEls.refreshBtn.disabled = true;
  apiEls.statusLabel.textContent = "Connecting";
  setStatusIcon(apiEls.statusIcon, "run");
  const res = await chrome.runtime.sendMessage({ type: "API_CONNECT", token: rawToken });
  apiEls.connectBtn.disabled = false;
  apiEls.refreshBtn.disabled = false;
  if (!res?.ok) {
    setStatusIcon(apiEls.statusIcon, "err");
    apiEls.statusLabel.textContent = "Connection failed";
    appendLog({ time: "", text: res?.error || "Could not connect.", level: "error" });
    return;
  }
  apiEls.token.value = "";
  applySnapshot(res);
  appendLog({
    time: "",
    text: `Loaded ${res.channels?.length || 0} DM(s) as @${res.user?.username}.`,
    level: "ok",
  });
}

async function launchDelete(options) {
  await savePrefs();
  apiEls.confirmBar.classList.add("hidden");
  apiPendingOpts = null;
  resetLog("Starting background job.");
  const res = await chrome.runtime.sendMessage({ type: "API_START_DELETE", options });
  if (!res?.ok) {
    setInputsDisabled(false);
    setStatusIcon(apiEls.statusIcon, "err");
    apiEls.statusLabel.textContent = "Could not start";
    appendLog({ time: "", text: res?.error || "Failed to start.", level: "error" });
  }
}

apiEls.connectBtn.addEventListener("click", () => doConnect(apiEls.token.value.trim()));
apiEls.refreshBtn.addEventListener("click", () => doConnect(""));
apiEls.token.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    doConnect(apiEls.token.value.trim());
  }
});

apiEls.clearTokenBtn.addEventListener("click", async () => {
  apiEls.token.value = "";
  apiEls.webhookUrl.value = "";
  await chrome.runtime.sendMessage({ type: "API_CLEAR_TOKEN" });
  const st = await chrome.runtime.sendMessage({ type: "API_GET_STATE" });
  applySnapshot(st?.snapshot);
  resetLog("Disconnected and cleared token from memory.");
});

for (const el of [apiEls.delayMs, apiEls.maxDeletes, apiEls.dryRun]) {
  el.addEventListener("change", () => {
    apiEls.delayMs.value = String(clampDelay(apiEls.delayMs.value));
    apiEls.maxDeletes.value = String(clampMaxDeletes(apiEls.maxDeletes.value));
    savePrefs();
    updateStartButton();
  });
}

apiEls.startBtn.addEventListener("click", () => {
  const options = readOptions();
  if (!apiConnected) {
    appendLog({ time: "", text: "Connect with your Discord token first.", level: "error" });
    return;
  }
  if (!/^\d{10,25}$/.test(options.channelId)) {
    appendLog({ time: "", text: "Pick a DM or enter a valid Channel ID.", level: "error" });
    return;
  }
  if (options.dryRun) {
    launchDelete(options);
    return;
  }
  if (options.backupFirst && !options.webhookUrl) {
    appendLog({ time: "", text: "Paste a Discord webhook URL for auto-backup first.", level: "error" });
    return;
  }
  const ch = apiChannels.find((c) => c.id === options.channelId);
  const label = ch
    ? ch.username
      ? `${ch.displayName} (@${ch.username})`
      : ch.displayName
    : `Channel ${options.channelId}`;
  apiPendingOpts = options;
  apiEls.confirmText.textContent =
    `Permanently delete your messages in "${label}"` +
    (options.backupFirst ? " (backing up to webhook first)" : "") +
    (options.keyword ? ` matching "${options.keyword}"` : "") +
    (options.maxDeletes > 0 ? ` (up to ${options.maxDeletes})` : "") +
    "? This cannot be undone.";
  apiEls.confirmBar.classList.remove("hidden");
  setInputsDisabled(true);
});

apiEls.confirmNo.addEventListener("click", () => {
  apiEls.confirmBar.classList.add("hidden");
  apiPendingOpts = null;
  setInputsDisabled(false);
});

apiEls.confirmYes.addEventListener("click", () => {
  launchDelete(apiPendingOpts || readOptions());
});

apiEls.pauseBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "API_PAUSE" }).catch(() => {});
});

apiEls.stopBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "API_STOP" }).catch(() => {});
});

apiEls.clearLogBtn.addEventListener("click", () => {
  resetLog("Log cleared.");
});

async function startExport(dest) {
  const channelId = selectedChannelId();
  if (!apiConnected) {
    appendLog({ time: "", text: "Connect with your Discord token first.", level: "error" });
    return;
  }
  if (!/^\d{10,25}$/.test(channelId)) {
    appendLog({ time: "", text: "Pick a DM or enter a valid Channel ID.", level: "error" });
    return;
  }
  const webhookUrl = apiEls.webhookUrl.value.trim();
  if (dest === "webhook" && !webhookUrl) {
    appendLog({ time: "", text: "Paste a Discord webhook URL first.", level: "error" });
    return;
  }
  resetLog(dest === "webhook" ? "Backing up to webhook." : "Exporting conversation.");
  const res = await chrome.runtime.sendMessage({
    type: "API_START_EXPORT",
    options: {
      channelId,
      dest,
      format: formatListbox.getValue() || "txt",
      webhookUrl,
    },
  });
  if (!res?.ok) {
    appendLog({ time: "", text: res?.error || "Export failed.", level: "error" });
    setStatusIcon(apiEls.statusIcon, "err");
  }
}

apiEls.exportWebhookBtn.addEventListener("click", () => startExport("webhook"));
apiEls.exportFileBtn.addEventListener("click", () => startExport("download"));

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg?.type) return;
  if (msg.type === "API_LOG" && msg.entry) {
    appendLog(msg.entry);
  } else if (msg.type === "API_STATE" && msg.snapshot) {
    applySnapshot(msg.snapshot);
  }
});

// ==================== BOOT ====================
loadPrefs().then(async () => {
  try {
    const st = await chrome.runtime.sendMessage({ type: "API_GET_STATE" });
    if (st?.ok && st.snapshot) {
      applySnapshot(st.snapshot);
      if (st.snapshot.logs?.length) {
        apiEls.logBox.innerHTML = "";
        for (const entry of st.snapshot.logs) appendLog(entry);
      }
    }
  } catch {}
});
