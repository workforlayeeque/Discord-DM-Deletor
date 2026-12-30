const $ = (id) => document.getElementById(id);

const PREF_KEY = "dmDeleterPrefs";

const els = {
  statusPill: $("apiStatusPill"),
  tokenForm: $("apiTokenForm"),
  token: $("apiToken"),
  connectBtn: $("apiConnectBtn"),
  connectedPanel: $("apiConnectedPanel"),
  selfName: $("apiSelfName"),
  selfUsername: $("apiSelfUsername"),
  refreshBtn: $("apiRefreshBtn"),
  clearTokenBtn: $("apiClearTokenBtn"),
  dmWrap: $("apiDmWrap"),
  dmTrigger: $("apiDmTrigger"),
  dmTriggerText: $("apiDmTriggerText"),
  dmListbox: $("apiDmListbox"),
  partnerNameLabel: $("apiPartnerNameLabel"),
  partnerName: $("apiPartnerName"),
  partnerUserLabel: $("apiPartnerUserLabel"),
  partnerUsername: $("apiPartnerUsername"),
  confirmBar: $("apiConfirmBar"),
  confirmText: $("apiConfirmText"),
  confirmYes: $("apiConfirmYes"),
  confirmNo: $("apiConfirmNo"),
  actionRow: $("apiActionRow"),
  startBtn: $("apiStartBtn"),
  pauseBtn: $("apiPauseBtn"),
  stopBtn: $("apiStopBtn"),
  statDeleted: $("apiStatDeleted"),
  statDeletedLabel: $("apiStatDeletedLabel"),
  statScanned: $("apiStatScanned"),
  statSkipped: $("apiStatSkipped"),
  statFailed: $("apiStatFailed"),
  channelId: $("apiChannelId"),
  keyword: $("apiKeyword"),
  after: $("apiAfter"),
  before: $("apiBefore"),
  delayMs: $("apiDelayMs"),
  maxDeletes: $("apiMaxDeletes"),
  dryRun: $("apiDryRun"),
  webhookUrl: $("apiWebhookUrl"),
  backupFirst: $("apiBackupFirst"),
  formatWrap: $("apiFormatWrap"),
  formatTrigger: $("apiFormatTrigger"),
  formatTriggerText: $("apiFormatTriggerText"),
  formatListbox: $("apiFormatListbox"),
  exportWebhookBtn: $("apiExportWebhookBtn"),
  exportFileBtn: $("apiExportFileBtn"),
  logBox: $("apiLogBox"),
  clearLogBtn: $("apiClearLogBtn"),
};

let channels = [];
let lastChannelsKey = "";
let pendingOpts = null;
let isRunning = false;
let isConnected = false;

function appendLog(entry) {
  const box = els.logBox;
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
  while (box.children.length > 200) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
}

function resetLog(text) {
  els.logBox.innerHTML = "";
  const empty = document.createElement("div");
  empty.className = "log-empty";
  empty.textContent = text;
  els.logBox.appendChild(empty);
}

function setPill(text, state = "idle") {
  els.statusPill.textContent = text;
  els.statusPill.setAttribute("data-state", state);
}

function stateForStatus(statusText) {
  const s = String(statusText || "");
  if (s.startsWith("Done") || s === "Ready") return "ok";
  if (/^(Stopped \(|Invalid|Token|Could not)/i.test(s)) return "err";
  if (s === "Offline" || s === "Idle") return "idle";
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

function createListbox({ wrap, trigger, triggerText, menu, emptyText, onSelect }) {
  let items = [];
  let selectedValue = "";
  let activeIndex = -1;
  let open = false;
  let typeBuffer = "";
  let typeTimer = null;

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

function updatePartnerSlots() {
  const pickedId = els.channelId.value.trim() || dmListbox.getValue();
  const ch = channels.find((c) => c.id === pickedId);

  if (!pickedId) {
    els.partnerNameLabel.textContent = "Name";
    els.partnerUserLabel.textContent = "Username";
    els.partnerName.textContent = "None";
    els.partnerUsername.textContent = "None";
    return;
  }
  if (!ch) {
    els.partnerNameLabel.textContent = "Channel ID";
    els.partnerUserLabel.textContent = "Username";
    els.partnerName.textContent = pickedId;
    els.partnerUsername.textContent = "Unknown";
    return;
  }
  if (ch.isGroup) {
    els.partnerNameLabel.textContent = "Group";
    els.partnerUserLabel.textContent = "Members";
    els.partnerName.textContent = ch.displayName || "Group DM";
    els.partnerUsername.textContent = String(ch.memberCount || "");
    return;
  }
  els.partnerNameLabel.textContent = "Name";
  els.partnerUserLabel.textContent = "Username";
  els.partnerName.textContent = ch.displayName || ch.username || "Unknown";
  els.partnerUsername.textContent = ch.username ? formatHandle(ch.username) : "None";
}

const dmListbox = createListbox({
  wrap: els.dmWrap,
  trigger: els.dmTrigger,
  triggerText: els.dmTriggerText,
  menu: els.dmListbox,
  emptyText: "Connect to load DMs",
  onSelect: () => {
    els.channelId.value = "";
    updatePartnerSlots();
  },
});

const formatListbox = createListbox({
  wrap: els.formatWrap,
  trigger: els.formatTrigger,
  triggerText: els.formatTriggerText,
  menu: els.formatListbox,
  emptyText: "No formats",
  onSelect: () => savePrefs(),
});

formatListbox.setItems(
  [
    { value: "txt", primary: ".txt", triggerLabel: ".txt" },
    { value: "json", primary: ".json", triggerLabel: ".json" },
  ],
  ".txt"
);
formatListbox.setValue("txt", ".txt");

els.channelId.addEventListener("input", updatePartnerSlots);

function selectedChannelId() {
  return els.channelId.value.trim() || dmListbox.getValue();
}

function updateStartLabel() {
  const dry = els.dryRun.checked;
  els.startBtn.textContent = dry ? "Count Matching Messages" : "Delete My Messages";
  els.startBtn.classList.toggle("btn-primary", dry);
  els.startBtn.classList.toggle("btn-danger", !dry);
  els.statDeletedLabel.textContent = dry ? "matched" : "deleted";
}

function setInputsDisabled(disabled) {
  dmListbox.setDisabled(disabled);
  formatListbox.setDisabled(disabled);
  for (const el of [
    els.channelId,
    els.keyword,
    els.after,
    els.before,
    els.delayMs,
    els.maxDeletes,
    els.dryRun,
    els.webhookUrl,
    els.backupFirst,
    els.exportWebhookBtn,
    els.exportFileBtn,
    els.refreshBtn,
  ]) {
    el.disabled = disabled;
  }
}

function populateChannels(next = []) {
  const list = Array.isArray(next) ? next : [];
  const key = list.map((c) => `${c.id}:${c.displayName || ""}:${c.username || ""}:${c.memberCount || 0}`).join("|");
  if (key === lastChannelsKey && channels.length === list.length) {
    updatePartnerSlots();
    return;
  }
  lastChannelsKey = key;
  channels = list;
  if (!channels.length) {
    dmListbox.setItems([], isConnected ? "No DMs found" : "Connect to load DMs");
    updatePartnerSlots();
    return;
  }
  dmListbox.setItems(
    channels.map((c) => {
      const name = c.displayName || c.label || c.id;
      const secondary = c.isGroup
        ? `${c.memberCount || 0} members`
        : c.username
          ? formatHandle(c.username)
          : "";
      return {
        value: c.id,
        primary: name,
        secondary,
        triggerLabel: secondary && !c.isGroup ? `${name} (${secondary})` : name,
      };
    }),
    `Select a DM (${channels.length})`
  );
  updatePartnerSlots();
}

function applySnapshot(snap) {
  if (!snap) return;
  isConnected = Boolean(snap.hasToken && snap.user);
  isRunning = Boolean(snap.running);

  els.tokenForm.classList.toggle("hidden", isConnected);
  els.connectedPanel.classList.toggle("hidden", !isConnected);

  if (isConnected) {
    els.selfName.textContent = snap.user.displayName || snap.user.username || "Unknown";
    els.selfUsername.textContent = formatHandle(snap.user.username);
  } else {
    els.selfName.textContent = "None";
    els.selfUsername.textContent = "None";
  }

  if (Array.isArray(snap.channels) && (snap.channels.length > 0 || !snap.hasToken)) {
    populateChannels(snap.channels);
  } else if (isConnected && Array.isArray(snap.channels) && snap.channels.length === 0) {
    populateChannels([]);
  }

  els.statDeleted.textContent = String(snap.stats?.deleted ?? 0);
  els.statScanned.textContent = String(snap.stats?.scanned ?? 0);
  els.statSkipped.textContent = String(snap.stats?.skipped ?? 0);
  els.statFailed.textContent = String(snap.stats?.failed ?? 0);

  els.startBtn.classList.toggle("hidden", isRunning);
  els.pauseBtn.classList.toggle("hidden", !isRunning);
  els.stopBtn.classList.toggle("hidden", !isRunning);
  els.pauseBtn.textContent = snap.paused ? "Resume" : "Pause";

  if (isRunning) {
    els.confirmBar.classList.add("hidden");
    els.actionRow.classList.remove("hidden");
    pendingOpts = null;
    setInputsDisabled(true);
    els.statDeletedLabel.textContent =
      snap.mode === "export" ? "backed up" : snap.mode === "dryRun" ? "matched" : "deleted";
    setPill(snap.lastStatus || "Deleting...", snap.paused ? "warn" : "run");
  } else {
    const confirmOpen = !els.confirmBar.classList.contains("hidden");
    els.actionRow.classList.toggle("hidden", confirmOpen);
    setInputsDisabled(confirmOpen);
    updateStartLabel();
    if (snap.lastStatus && snap.lastStatus !== "Idle") {
      setPill(snap.lastStatus, stateForStatus(snap.lastStatus));
      if (snap.mode === "delete" && snap.stats?.deleted > 0) els.statDeletedLabel.textContent = "deleted";
      else if (snap.mode === "export" && snap.stats?.deleted > 0) els.statDeletedLabel.textContent = "backed up";
    } else if (isConnected) {
      setPill("Ready", "ok");
    } else {
      setPill("Offline", "idle");
    }
  }

  if (snap.hasDownloadReady && !isRunning) {
    chrome.runtime.sendMessage({ type: "API_TAKE_EXPORT" }).then((dl) => {
      if (dl?.ok && dl.content) {
        triggerFileDownload(dl.filename, dl.content, dl.mime);
        appendLog({ time: "", text: `Downloaded ${dl.filename}`, level: "ok" });
      }
    }).catch(() => {});
  }
}

async function savePrefs() {
  await chrome.storage.local.set({
    [PREF_KEY]: {
      delayMs: clampDelay(els.delayMs.value),
      maxDeletes: clampMaxDeletes(els.maxDeletes.value),
      dryRun: els.dryRun.checked,
      backupFormat: formatListbox.getValue() || "txt",
    },
  });
}

async function loadPrefs() {
  const data = await chrome.storage.local.get(PREF_KEY);
  const p = data?.[PREF_KEY];
  if (!p) return;
  if (Number.isFinite(p.delayMs)) els.delayMs.value = String(clampDelay(p.delayMs));
  if (Number.isFinite(p.maxDeletes)) els.maxDeletes.value = String(clampMaxDeletes(p.maxDeletes));
  // Default to live delete (false) in v3 so clicking Delete actually deletes.
  if (typeof p.backupFormat === "string" && (p.backupFormat === "json" || p.backupFormat === "txt")) {
    formatListbox.setValue(p.backupFormat, `.${p.backupFormat}`);
  }
  updateStartLabel();
}

function readOptions() {
  const delayMs = clampDelay(els.delayMs.value);
  const maxDeletes = clampMaxDeletes(els.maxDeletes.value);
  els.delayMs.value = String(delayMs);
  els.maxDeletes.value = String(maxDeletes);
  return {
    channelId: selectedChannelId(),
    keyword: els.keyword.value.trim(),
    afterDate: els.after.value,
    beforeDate: els.before.value,
    delayMs,
    maxDeletes,
    dryRun: els.dryRun.checked,
    backupFirst: els.backupFirst.checked,
    backupFormat: formatListbox.getValue() || "txt",
    webhookUrl: els.webhookUrl.value.trim(),
  };
}

async function doConnect(rawToken) {
  els.connectBtn.disabled = true;
  els.refreshBtn.disabled = true;
  setPill("Connecting...", "run");
  const res = await chrome.runtime.sendMessage({ type: "API_CONNECT", token: rawToken });
  els.connectBtn.disabled = false;
  els.refreshBtn.disabled = false;
  if (!res?.ok) {
    setPill("Error", "err");
    appendLog({ time: "", text: res?.error || "Could not connect.", level: "error" });
    return;
  }
  els.token.value = "";
  applySnapshot(res);
  appendLog({ time: "", text: `Loaded ${res.channels?.length || 0} DM(s) as @${res.user?.username}`, level: "ok" });
}

async function launchDelete(options) {
  await savePrefs();
  els.confirmBar.classList.add("hidden");
  els.actionRow.classList.remove("hidden");
  pendingOpts = null;
  resetLog(options.dryRun ? "Counting matching messages..." : "Starting deletion...");
  const res = await chrome.runtime.sendMessage({ type: "API_START_DELETE", options });
  if (!res?.ok) {
    setInputsDisabled(false);
    setPill("Error", "err");
    appendLog({ time: "", text: res?.error || "Failed to start.", level: "error" });
  }
}

els.connectBtn.addEventListener("click", () => doConnect(els.token.value.trim()));
els.refreshBtn.addEventListener("click", () => doConnect(""));
els.token.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    doConnect(els.token.value.trim());
  }
});

els.clearTokenBtn.addEventListener("click", async () => {
  els.token.value = "";
  els.webhookUrl.value = "";
  await chrome.runtime.sendMessage({ type: "API_CLEAR_TOKEN" });
  const st = await chrome.runtime.sendMessage({ type: "API_GET_STATE" });
  applySnapshot(st?.snapshot);
  resetLog("Disconnected. Token cleared from memory.");
});

for (const el of [els.delayMs, els.maxDeletes, els.dryRun]) {
  el.addEventListener("change", () => {
    els.delayMs.value = String(clampDelay(els.delayMs.value));
    els.maxDeletes.value = String(clampMaxDeletes(els.maxDeletes.value));
    savePrefs();
    updateStartLabel();
  });
}

els.startBtn.addEventListener("click", () => {
  const options = readOptions();
  if (!isConnected) {
    appendLog({ time: "", text: "Connect with your token first.", level: "error" });
    return;
  }
  if (!/^\d{10,25}$/.test(options.channelId)) {
    appendLog({ time: "", text: "Pick a DM or enter a Channel ID.", level: "error" });
    return;
  }
  if (options.dryRun) {
    launchDelete(options);
    return;
  }
  if (options.backupFirst && !options.webhookUrl) {
    appendLog({ time: "", text: "Paste a Discord webhook URL first.", level: "error" });
    return;
  }
  const ch = channels.find((c) => c.id === options.channelId);
  const label = ch ? (ch.username ? `${ch.displayName} (@${ch.username})` : ch.displayName) : options.channelId;
  pendingOpts = options;
  els.confirmText.textContent =
    `Permanently delete your messages in "${label}"` +
    (options.keyword ? ` matching "${options.keyword}"` : "") +
    (options.maxDeletes > 0 ? ` (max ${options.maxDeletes})` : "") +
    "?";
  els.confirmBar.classList.remove("hidden");
  els.actionRow.classList.add("hidden");
  setInputsDisabled(true);
  els.confirmYes.focus?.();
});

els.confirmNo.addEventListener("click", () => {
  els.confirmBar.classList.add("hidden");
  els.actionRow.classList.remove("hidden");
  pendingOpts = null;
  setInputsDisabled(false);
  els.startBtn.focus?.();
});

els.confirmYes.addEventListener("click", () => {
  launchDelete(pendingOpts || readOptions());
});

els.pauseBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "API_PAUSE" }).catch(() => {});
});

els.stopBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "API_STOP" }).catch(() => {});
});

els.clearLogBtn.addEventListener("click", () => resetLog("Log cleared."));

async function startExport(dest) {
  const channelId = selectedChannelId();
  if (!isConnected) {
    appendLog({ time: "", text: "Connect with your token first.", level: "error" });
    return;
  }
  if (!/^\d{10,25}$/.test(channelId)) {
    appendLog({ time: "", text: "Pick a DM or enter a Channel ID.", level: "error" });
    return;
  }
  const webhookUrl = els.webhookUrl.value.trim();
  if (dest === "webhook" && !webhookUrl) {
    appendLog({ time: "", text: "Paste a Discord webhook URL first.", level: "error" });
    return;
  }
  resetLog(dest === "webhook" ? "Sending backup to webhook..." : "Preparing file...");
  const res = await chrome.runtime.sendMessage({
    type: "API_START_EXPORT",
    options: { channelId, dest, format: formatListbox.getValue() || "txt", webhookUrl },
  });
  if (!res?.ok) {
    appendLog({ time: "", text: res?.error || "Export failed.", level: "error" });
    setPill("Error", "err");
  }
}

els.exportWebhookBtn.addEventListener("click", () => startExport("webhook"));
els.exportFileBtn.addEventListener("click", () => startExport("download"));

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg?.type) return;
  if (msg.type === "API_LOG" && msg.entry) appendLog(msg.entry);
  else if (msg.type === "API_STATE" && msg.snapshot) applySnapshot(msg.snapshot);
});

loadPrefs().then(async () => {
  try {
    const st = await chrome.runtime.sendMessage({ type: "API_GET_STATE" });
    if (st?.ok && st.snapshot) {
      applySnapshot(st.snapshot);
      if (st.snapshot.logs?.length) {
        els.logBox.innerHTML = "";
        for (const entry of st.snapshot.logs) appendLog(entry);
      }
    }
  } catch {}
});
