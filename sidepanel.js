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

function stateForStatusText(statusText) {
  const s = String(statusText || "");
  if (s.startsWith("Done")) return "ok";
  if (/^(Blocked|Stopped \(|Display name|Message list|Not in|Invalid|Token|Connection failed)/i.test(s)) return "err";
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
    getSelectedItem: () => items.find((x) => x.value === selectedValue) || null,
    close: () => setOpen(false),
    setDisabled(disabled) {
      trigger.disabled = Boolean(disabled);
      if (disabled && open) setOpen(false);
    },
  };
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
  dmListbox.close();
  formatListbox.close();
  savePrefs();
  if (!isApi) inspectActiveTab();
}

tabApi.addEventListener("click", () => switchModeTab("api"));
tabUi.addEventListener("click", () => switchModeTab("ui"));

// ==================== BACKGROUND API MODE ====================
const apiEls = {
  statusIcon: $("apiStatusIcon"),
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
  selfIdentity: $("apiSelfIdentity"),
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

function updateApiPartnerSlots() {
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
    updateApiPartnerSlots();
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

apiEls.channelId.addEventListener("input", () => updateApiPartnerSlots());

function selectedApiChannelId() {
  return apiEls.channelId.value.trim() || dmListbox.getValue();
}

function updateApiStartButton() {
  const dry = apiEls.dryRun.checked;
  apiEls.statDeletedLabel.textContent = dry ? "Would Delete" : "Deleted";
  apiEls.startBtn.textContent = dry ? "Start Dry Run" : "Delete Messages";
  apiEls.startBtn.classList.toggle("btn-primary", dry);
  apiEls.startBtn.classList.toggle("btn-danger", !dry);
}

function setApiInputsDisabled(disabled) {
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
    apiEls.connectBtn,
  ]) {
    el.disabled = disabled;
  }
}

function populateChannels(channels = []) {
  apiChannels = Array.isArray(channels) ? channels : [];
  if (!apiChannels.length) {
    dmListbox.setItems([], "Connect first to load DMs");
    updateApiPartnerSlots();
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
  updateApiPartnerSlots();
}

function applyApiSnapshot(snap) {
  if (!snap) return;
  apiConnected = Boolean(snap.hasToken && snap.user);
  apiRunning = Boolean(snap.running);

  if (snap.user) {
    apiEls.selfIdentity.classList.remove("hidden");
    apiEls.selfName.textContent = snap.user.displayName || snap.user.username || "Unknown";
    apiEls.selfUsername.textContent = formatHandle(snap.user.username);
    apiEls.badge.textContent = "Ready";
    apiEls.badge.className = "badge dm";
  } else {
    apiEls.selfIdentity.classList.add("hidden");
    apiEls.selfName.textContent = "Not set";
    apiEls.selfUsername.textContent = "Not set";
    apiEls.badge.textContent = "No Tab";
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
    setStatusIcon(apiEls.statusIcon, snap.paused ? "warn" : "run");
    apiEls.statusLabel.textContent = snap.lastStatus || "Running";
  } else {
    setApiInputsDisabled(!apiEls.confirmBar.classList.contains("hidden"));
    updateApiStartButton();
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
    backupFormat: formatListbox.getValue() || "txt",
    webhookUrl: apiEls.webhookUrl.value.trim(),
  };
}

async function launchApiDelete(options) {
  await savePrefs();
  apiEls.confirmBar.classList.add("hidden");
  apiPendingOpts = null;
  resetLogBox(apiEls.logBox, "Starting background job.");
  const res = await chrome.runtime.sendMessage({ type: "API_START_DELETE", options });
  if (!res?.ok) {
    setApiInputsDisabled(false);
    setStatusIcon(apiEls.statusIcon, "err");
    apiEls.statusLabel.textContent = "Could not start";
    appendLogTo(apiEls.logBox, { time: "", text: res?.error || "Failed to start.", level: "error" });
  }
}

apiEls.connectBtn.addEventListener("click", async () => {
  apiEls.connectBtn.disabled = true;
  apiEls.statusLabel.textContent = "Connecting";
  setStatusIcon(apiEls.statusIcon, "run");
  const rawToken = apiEls.token.value.trim();
  const res = await chrome.runtime.sendMessage({ type: "API_CONNECT", token: rawToken });
  apiEls.connectBtn.disabled = false;
  if (!res?.ok) {
    setStatusIcon(apiEls.statusIcon, "err");
    apiEls.statusLabel.textContent = "Connection failed";
    appendLogTo(apiEls.logBox, { time: "", text: res?.error || "Could not connect.", level: "error" });
    return;
  }
  apiEls.token.value = "";
  applyApiSnapshot(res);
  appendLogTo(apiEls.logBox, {
    time: "",
    text: `Loaded ${res.channels?.length || 0} DM(s) as @${res.user?.username}. You can close the Discord tab.`,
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

for (const el of [apiEls.delayMs, apiEls.maxDeletes, apiEls.dryRun]) {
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
  const ch = apiChannels.find((c) => c.id === options.channelId);
  const label = ch ? (ch.username ? `${ch.displayName} (@${ch.username})` : ch.displayName) : `Channel ${options.channelId}`;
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
  launchApiDelete(apiPendingOpts || readApiOptions());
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
  resetLogBox(apiEls.logBox, dest === "webhook" ? "Backing up to webhook." : "Exporting conversation.");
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
    appendLogTo(apiEls.logBox, { time: "", text: res?.error || "Export failed.", level: "error" });
    setStatusIcon(apiEls.statusIcon, "err");
  }
}

apiEls.exportWebhookBtn.addEventListener("click", () => startApiExport("webhook"));
apiEls.exportFileBtn.addEventListener("click", () => startApiExport("download"));

// ==================== UI (NO TOKEN) MODE ====================
const els = {
  checkBtn: $("checkBtn"),
  statusIcon: $("uiStatusIcon"),
  statusLabel: $("statusLabel"),
  routeBadge: $("routeBadge"),
  partnerName: $("partnerName"),
  partnerUsername: $("partnerUsername"),
  selfName: $("selfName"),
  selfUsername: $("selfUsername"),
  visibleCount: $("visibleCount"),
  myDisplayName: $("myDisplayName"),
  myUsername: $("myUsername"),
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
    els.myUsername,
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
    myUsername: els.myUsername.value.trim(),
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
  if (!res.isDmRoute && !options.allowNonDm) return "This is a server channel. Enable 'Allow group DMs or servers' first.";
  if (res.isLikelyGroupDm && !options.allowNonDm) return "This is a group DM. Enable 'Allow group DMs or servers' and enter your name or username.";
  if ((!res.isDmRoute || res.isLikelyGroupDm) && !options.myDisplayName && !options.myUsername) {
    return "Type your display name or username before running in a group DM or server channel.";
  }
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
    myUsername: els.myUsername.value.trim(),
    delayMs: clampDelay(els.delayMs.value, 800, 300),
    maxDeletes: clampMaxDeletes(els.maxDeletes.value),
    dryRun: els.dryRun.checked,
    shiftDelete: els.shiftDelete.checked,
    allowNonDm: els.allowNonDm.checked,
    apiDelayMs: clampDelay(apiEls.delayMs.value, 650, 350),
    apiMaxDeletes: clampMaxDeletes(apiEls.maxDeletes.value),
    apiDryRun: apiEls.dryRun.checked,
    apiBackupFormat: formatListbox.getValue() || "txt",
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
  if (typeof p.myUsername === "string") els.myUsername.value = p.myUsername;
  if (Number.isFinite(p.delayMs)) els.delayMs.value = String(clampDelay(p.delayMs, 800, 300));
  if (Number.isFinite(p.maxDeletes)) els.maxDeletes.value = String(clampMaxDeletes(p.maxDeletes));
  if (typeof p.dryRun === "boolean") els.dryRun.checked = p.dryRun;
  if (typeof p.shiftDelete === "boolean") els.shiftDelete.checked = p.shiftDelete;
  if (typeof p.allowNonDm === "boolean") els.allowNonDm.checked = p.allowNonDm;
  if (Number.isFinite(p.apiDelayMs)) apiEls.delayMs.value = String(clampDelay(p.apiDelayMs, 650, 350));
  if (Number.isFinite(p.apiMaxDeletes)) apiEls.maxDeletes.value = String(clampMaxDeletes(p.apiMaxDeletes));
  if (typeof p.apiDryRun === "boolean") apiEls.dryRun.checked = p.apiDryRun;
  if (p.apiBackupFormat === "json" || p.apiBackupFormat === "txt") {
    formatListbox.setValue(p.apiBackupFormat, p.apiBackupFormat === "json" ? ".json full export" : ".txt transcript");
  }
  currentDryRun = els.dryRun.checked;
  updateStartButtonAppearance();
  updateApiStartButton();
}

async function inspectActiveTab() {
  setConfirmVisible(false);
  const tab = await getActiveTab();
  if (!tab?.id || !tab.url || !tab.url.startsWith("https://discord.com/")) {
    activeTabId = null;
    setStatusIcon(els.statusIcon, "err");
    els.statusLabel.textContent = "Open discord.com in this tab";
    els.routeBadge.textContent = "Not Discord";
    els.routeBadge.className = "badge";
    els.partnerName.textContent = "None";
    els.partnerUsername.textContent = "None";
    els.selfName.textContent = "Not found";
    els.selfUsername.textContent = "Not found";
    els.visibleCount.textContent = "0";
    updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
    resetLogBox(els.logBox, "Open a DM on discord.com and click Check.");
    setRunningUi(false, false);
    return null;
  }
  activeTabId = tab.id;
  try {
    const res = await ensureInjectedAndSend(tab.id, { type: "DM_DELETER_INSPECT" });
    els.partnerName.textContent = res.partnerName || res.channelName || "None";
    els.partnerUsername.textContent = res.partnerUsername ? formatHandle(res.partnerUsername) : "None";
    els.selfName.textContent = res.selfName || res.detectedNames?.[0] || "Not found";
    els.selfUsername.textContent = res.selfUsername
      ? formatHandle(res.selfUsername)
      : res.detectedNames?.[1]
        ? formatHandle(res.detectedNames[1])
        : "Not found";
    els.visibleCount.textContent = res.hasMessageList ? String(res.visibleMessageCount) : "0";

    if (!res.valid) {
      setStatusIcon(els.statusIcon, "warn");
      els.statusLabel.textContent = "Open a DM conversation";
      els.routeBadge.textContent = "No chat";
      els.routeBadge.className = "badge warn";
    } else if (res.isDmRoute && !res.isLikelyGroupDm) {
      setStatusIcon(els.statusIcon, res.running ? (res.paused ? "warn" : "run") : "ok");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Ready (1-on-1 DM)";
      els.routeBadge.textContent = "DM";
      els.routeBadge.className = "badge dm";
    } else if (res.isLikelyGroupDm) {
      setStatusIcon(els.statusIcon, res.running ? (res.paused ? "warn" : "run") : "warn");
      els.statusLabel.textContent = res.running ? res.lastStatus : "Group DM detected";
      els.routeBadge.textContent = "Group DM";
      els.routeBadge.className = "badge warn";
    } else {
      setStatusIcon(els.statusIcon, res.running ? (res.paused ? "warn" : "run") : "warn");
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
    setStatusIcon(els.statusIcon, "err");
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
    setStatusIcon(els.statusIcon, "err");
    return;
  }
  await savePrefs();
  updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
  resetLogBox(els.logBox, "Starting.");
  setConfirmVisible(false);
  try {
    const started = await ensureInjectedAndSend(activeTabId, { type: "DM_DELETER_START", options });
    if (started?.ok) {
      setRunningUi(true, false, Boolean(started.dryRun), started.dryRun ? "dryRun" : "delete");
      setStatusIcon(els.statusIcon, "run");
    } else {
      setRunningUi(false, false);
      setStatusIcon(els.statusIcon, stateForStatusText(started?.status || "Blocked"));
      els.statusLabel.textContent = started?.status || "Could not start";
      appendLogTo(els.logBox, { time: "", text: started?.error || "Failed to start.", level: "error" }, 150);
    }
  } catch (err) {
    setRunningUi(false, false);
    setStatusIcon(els.statusIcon, "err");
    appendLogTo(els.logBox, { time: "", text: String(err?.message || err), level: "error" }, 150);
  }
}

els.checkBtn.addEventListener("click", () => inspectActiveTab());
els.clearLogBtn.addEventListener("click", () => resetLogBox(els.logBox, "Log cleared."));

for (const input of [els.myDisplayName, els.myUsername, els.delayMs, els.maxDeletes, els.dryRun, els.shiftDelete, els.allowNonDm]) {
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
    setStatusIcon(els.statusIcon, "err");
    return;
  }
  pendingOptions = options;
  els.confirmText.textContent =
    `Permanently delete your messages in "${res.partnerName || res.channelName}"` +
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
    setStatusIcon(els.statusIcon, "err");
    return;
  }
  const webhookUrl = els.webhookUrl.value.trim();
  if (mode === "webhook" && !webhookUrl) {
    appendLogTo(els.logBox, { time: "", text: "Paste a Discord webhook URL first.", level: "error" }, 150);
    setStatusIcon(els.statusIcon, "err");
    return;
  }
  updateStats({ deleted: 0, skipped: 0, failed: 0, scanned: 0 });
  resetLogBox(els.logBox, mode === "webhook" ? "Collecting messages for webhook backup." : "Collecting messages for .txt export.");
  try {
    const started = await ensureInjectedAndSend(activeTabId, {
      type: "DM_DELETER_EXPORT",
      options: { mode, webhookUrl },
    });
    if (started?.ok) {
      setRunningUi(true, false, false, "export");
      setStatusIcon(els.statusIcon, "run");
    } else {
      setRunningUi(false, false);
      setStatusIcon(els.statusIcon, stateForStatusText(started?.status || "Invalid"));
      els.statusLabel.textContent = started?.status || "Could not export";
      appendLogTo(els.logBox, { time: "", text: started?.error || "Export failed.", level: "error" }, 150);
    }
  } catch (err) {
    setRunningUi(false, false);
    setStatusIcon(els.statusIcon, "err");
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

  if (sender?.tab?.id && sender.tab.id !== activeTabId) return;
  if (msg.type === "DM_DELETER_LOG" && msg.entry) {
    appendLogTo(els.logBox, msg.entry, 150);
  } else if (msg.type === "DM_DELETER_STATE") {
    updateStats(msg.stats);
    setRunningUi(Boolean(msg.running), Boolean(msg.paused), Boolean(msg.dryRun), msg.mode);
    els.statusLabel.textContent = msg.lastStatus || "Idle";
    setStatusIcon(els.statusIcon, msg.running ? (msg.paused ? "warn" : "run") : stateForStatusText(msg.lastStatus));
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
