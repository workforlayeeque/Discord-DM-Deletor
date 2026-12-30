(() => {
  if (window.__discordDmDeleterLoaded) return;
  window.__discordDmDeleterLoaded = true;

  const STATE = {
    running: false,
    paused: false,
    stopRequested: false,
    dryRun: false,
    mode: "delete",
    channelPath: "",
    stats: {
      deleted: 0,
      skipped: 0,
      failed: 0,
      scanned: 0,
    },
    lastStatus: "Idle",
    logs: [],
  };

  const MAX_LOGS = 150;
  const MAX_CONSECUTIVE_FAILURES = 5;
  const MAX_EMPTY_SCROLLS = 5;
  const SKIP_STATE_INTERVAL_MS = 250;
  const WEBHOOK_URL_RE = /^https:\/\/discord\.com\/api\/webhooks\/(\d+)\/([A-Za-z0-9._-]+)(?:\?[^\s]*)?$/;
  const WEBHOOK_PART_BYTES = 7 * 1024 * 1024;
  const REPLY_SELECTOR = '[id^="message-reply-context-"], [class*="repliedMessage"]';
  const STATUS_WORD_RE =
    /^(online|idle|do not disturb|invisible|offline|mute|muted|unmute|deafen|deafened|undeafen|user settings|voice connected|voice disconnected|streaming|custom status|set status|switch accounts)$/i;

  const cleanText = (value) =>
    String(value || "")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/\s+/g, " ")
      .trim();

  const normalize = (value) => cleanText(value).toLowerCase();

  function emit(type, payload = {}) {
    try {
      chrome.runtime.sendMessage({ type, ...payload }).catch(() => {});
    } catch {
      // Side panel may be closed; safe to ignore.
    }
  }

  function addLog(text, level = "info") {
    const time = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const entry = { time, text, level };
    STATE.logs.push(entry);
    if (STATE.logs.length > MAX_LOGS) {
      STATE.logs.shift();
    }
    emit("DM_DELETER_LOG", { entry });
  }

  function pushState(statusText) {
    if (typeof statusText === "string") {
      STATE.lastStatus = statusText;
    }
    emit("DM_DELETER_STATE", {
      running: STATE.running,
      paused: STATE.paused,
      dryRun: STATE.dryRun,
      mode: STATE.mode,
      stats: { ...STATE.stats },
      lastStatus: STATE.lastStatus,
    });
  }

  let wakeSleep = null;

  function cancelActiveSleep() {
    if (wakeSleep) {
      const fn = wakeSleep;
      wakeSleep = null;
      fn();
    }
  }

  // Single cancellable timer using real wall-clock elapsed time so Chrome's
  // background-tab throttling (1s+ timer clamp) never multiplies a short delay
  // into 8-15 consecutive throttled ticks, while Stop/Pause still wake instantly.
  async function sleepInterruptible(ms) {
    let remaining = Math.max(0, ms);
    while (true) {
      if (STATE.stopRequested) return false;
      if (STATE.paused) {
        await new Promise((resolve) => {
          const timer = setTimeout(done, 1000);
          function done() {
            clearTimeout(timer);
            if (wakeSleep === done) wakeSleep = null;
            resolve();
          }
          wakeSleep = done;
        });
        continue;
      }
      if (remaining <= 0) return !STATE.stopRequested;
      const start = Date.now();
      await new Promise((resolve) => {
        const timer = setTimeout(done, remaining);
        function done() {
          clearTimeout(timer);
          if (wakeSleep === done) wakeSleep = null;
          resolve();
        }
        wakeSleep = done;
      });
      remaining -= Date.now() - start;
    }
  }

  function findOpenMenu() {
    const menus = Array.from(document.querySelectorAll('[role="menu"]'));
    return menus.find((m) => m.offsetParent !== null) || null;
  }

  function isMessageActionsMenu(menu) {
    if (!menu) return false;
    if (menu.querySelector('[id^="message-actions-"]')) return true;
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    return items.some((el) =>
      /^(delete(\s+message)?|edit(\s+message)?|reply|copy text|copy message link|pin message|add reaction|mark unread)$/i.test(
        cleanText(el.textContent)
      )
    );
  }

  function findOpenDialog() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]'));
    return dialogs.find((d) => d.offsetParent !== null) || null;
  }

  function pressEscape() {
    const opts = {
      key: "Escape",
      code: "Escape",
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true,
    };
    const active = document.activeElement && document.activeElement.isConnected
      ? document.activeElement
      : null;
    const target = findOpenDialog() || findOpenMenu() || active || document.body;
    if (target) {
      target.dispatchEvent(new KeyboardEvent("keydown", opts));
      target.dispatchEvent(new KeyboardEvent("keyup", opts));
    }
  }

  function dispatchShiftKey(pressed) {
    const type = pressed ? "keydown" : "keyup";
    const opts = {
      key: "Shift",
      code: "ShiftLeft",
      keyCode: 16,
      which: 16,
      location: 1,
      shiftKey: pressed,
      bubbles: true,
      cancelable: true,
    };
    window.dispatchEvent(new KeyboardEvent(type, opts));
    document.dispatchEvent(new KeyboardEvent(type, opts));
    const target = findOpenMenu() || (document.activeElement?.isConnected ? document.activeElement : document.body);
    if (target) target.dispatchEvent(new KeyboardEvent(type, opts));
  }

  function clickWithShift(el) {
    const rect = el.getBoundingClientRect();
    const clientX = rect.left + Math.max(2, rect.width / 2);
    const clientY = rect.top + Math.max(2, rect.height / 2);
    const opts = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      buttons: 1,
      shiftKey: true,
      clientX,
      clientY,
    };
    dispatchShiftKey(true);
    try {
      el.dispatchEvent(new MouseEvent("pointerdown", opts));
      el.dispatchEvent(new MouseEvent("mousedown", opts));
      el.dispatchEvent(new MouseEvent("pointerup", { ...opts, buttons: 0 }));
      el.dispatchEvent(new MouseEvent("mouseup", { ...opts, buttons: 0 }));
      el.dispatchEvent(new MouseEvent("click", { ...opts, buttons: 0 }));
    } finally {
      dispatchShiftKey(false);
    }
  }

  function extractMessageId(li) {
    const match = (li?.id || "").match(/^chat-messages-\d+-(\d+)$/);
    return match ? match[1] : null;
  }

  function getChannelInfo() {
    const match = location.pathname.match(/^\/channels\/([^/]+)\/([^/]+)/);
    if (!match) {
      return {
        valid: false,
        isDmRoute: false,
        isLikelyGroupDm: false,
        guildId: null,
        channelId: null,
        channelName: "Not inside a channel",
      };
    }

    const [, guildId, channelId] = match;
    const isDmRoute = guildId === "@me";

    const headerScope =
      document.querySelector('section[aria-label="Channel header"]') ||
      document.querySelector('main header') ||
      document.querySelector("header");

    const titleSelectors = [
      'section[aria-label="Channel header"] h1',
      'main header h1',
      'h1[class*="title"]',
      'main h1',
    ];
    let channelName = "";
    for (const sel of titleSelectors) {
      const el = document.querySelector(sel);
      const t = cleanText(el?.textContent);
      if (t) {
        channelName = t;
        break;
      }
    }
    if (!channelName) {
      channelName = document.title
        .replace(/\s*\|\s*Discord\s*$/i, "")
        .replace(/^Discord\s*\|\s*/i, "")
        .trim();
    }

    let isLikelyGroupDm = false;
    let partnerUsername = "";
    if (isDmRoute && headerScope) {
      const hasMembersToggle = Boolean(
        headerScope.querySelector(
          '[aria-label="Show Member List"], [aria-label="Hide Member List"], [aria-label="Member List"], [aria-label="Members"]'
        )
      );
      const hasGroupTitle = /,\s*\S+/.test(channelName) &&
        Boolean(headerScope.querySelector('[aria-label*="Members"]'));
      isLikelyGroupDm = hasMembersToggle || hasGroupTitle;

      if (!isLikelyGroupDm) {
        // Attempt to read partner @username from the open DM profile panel or header nickname tag.
        const handleCandidates = document.querySelectorAll(
          'aside [class*="userTagUsername"], [aria-label="User Profile"] [class*="username"], [class*="nicknameIcons"] ~ span, section[aria-label="Channel header"] [class*="akaBadge"] ~ span, section[aria-label="Channel header"] [class*="subtext"]'
        );
        for (const el of handleCandidates) {
          const raw = cleanText(el.textContent).replace(/^@/, "");
          if (raw && raw.length <= 32 && !/\s/.test(raw) && normalize(raw) !== normalize(channelName)) {
            partnerUsername = raw;
            break;
          }
        }
        // Fallback: if the header itself displays a bare handle without spaces, use it when no display name differs.
        if (!partnerUsername && /^@?[a-z0-9._]{2,32}$/i.test(channelName)) {
          partnerUsername = channelName.replace(/^@/, "");
        }
      }
    }

    return {
      valid: true,
      isDmRoute,
      isLikelyGroupDm,
      guildId,
      channelId,
      channelName: channelName || channelId,
      partnerName: channelName || channelId,
      partnerUsername,
    };
  }

  function detectSelfDetails() {
    const names = [];
    const seen = new Set();
    const excludeSel =
      '[class*="activity"], [class*="rtcConnection"], [class*="connection_"], [class*="listening"], [class*="voice"]';

    const add = (raw) => {
      const cleaned = cleanText(raw).replace(/^@/, "");
      if (!cleaned || cleaned.length > 40) return;
      if (STATUS_WORD_RE.test(cleaned)) return;
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(cleaned)) return;
      const key = normalize(cleaned);
      if (seen.has(key)) return;
      seen.add(key);
      names.push(cleaned);
    };

    const accountContainers = [];
    const directPanel = document.querySelector(
      'section[aria-label="User status and settings"], section[aria-label*="User area"]'
    );
    if (directPanel) {
      accountContainers.push(directPanel);
    } else {
      const settingsBtn = document.querySelector('[class*="panels_"] [aria-label="User Settings"]');
      const row = settingsBtn?.closest('[class*="container_"]');
      if (row) accountContainers.push(row);
    }

    for (const container of accountContainers) {
      const tag = container.querySelector('[class*="nameTag_"]');
      if (tag) {
        for (const el of tag.querySelectorAll("div, span")) {
          if (el.children.length > 0) continue;
          if (el.closest(excludeSel)) continue;
          add(el.textContent);
        }
      }
      if (names.length > 0) break;

      const avatarTrigger = container.querySelector('[class*="avatarWrapper_"], [aria-label*="Set Status"]');
      const userBlock = avatarTrigger || container;
      for (const el of userBlock.querySelectorAll('[class*="panelTitle"], [class*="subtext_"]')) {
        if (el.children.length > 0) continue;
        if (el.closest(excludeSel)) continue;
        add(el.textContent);
      }
    }

    const displayName = names[0] || "";
    const username = names[1] || (names[0] && /^[a-z0-9._]{2,32}$/i.test(names[0]) ? names[0] : "");
    return {
      displayName,
      username,
      names: names.slice(0, 2),
    };
  }

  function detectSelfNames() {
    return detectSelfDetails().names;
  }

  function getMessageList() {
    return (
      document.querySelector('[data-list-id="chat-messages"]') ||
      document.querySelector('ol[class*="scrollerInner"]')
    );
  }

  function getChatScroller() {
    const list = getMessageList();
    let el = list ? list.parentElement : null;
    while (el && el !== document.body) {
      const style = window.getComputedStyle(el);
      const canScroll =
        (style.overflowY === "auto" || style.overflowY === "scroll" || style.overflowY === "overlay") &&
        el.scrollHeight >= el.clientHeight;
      if (canScroll) return el;
      el = el.parentElement;
    }
    return list?.parentElement || null;
  }

  function getMessageAuthorText(li) {
    const candidates = li.querySelectorAll('span[id^="message-username-"], h3 span[class*="username"]');
    for (const el of candidates) {
      if (el.closest(REPLY_SELECTOR)) continue;
      const text = cleanText(el.textContent);
      if (text) return text;
    }
    return null;
  }

  function getOwnContentElement(li) {
    const msgId = extractMessageId(li);
    if (msgId) {
      const exact = document.getElementById(`message-content-${msgId}`);
      if (exact && li.contains(exact)) return exact;
    }
    const candidates = li.querySelectorAll('[id^="message-content-"]');
    for (const el of candidates) {
      if (el.closest(REPLY_SELECTOR)) continue;
      return el;
    }
    return null;
  }

  function getOwnAccessoriesElement(li) {
    const msgId = extractMessageId(li);
    if (msgId) {
      const exact = document.getElementById(`message-accessories-${msgId}`);
      if (exact && li.contains(exact)) return exact;
    }
    const candidates = li.querySelectorAll('[id^="message-accessories-"]');
    for (const el of candidates) {
      if (el.closest(REPLY_SELECTOR)) continue;
      return el;
    }
    return null;
  }

  function isSystemOrNonMessage(li) {
    const id = li.id || "";
    if (!id.startsWith("chat-messages-") || id.endsWith("-divider")) return true;
    if (li.querySelector('[class*="blockedSystemMessage"]')) return true;
    if (li.querySelector('[class*="systemMessage"]')) return true;
    const hasContent = Boolean(
      getOwnContentElement(li) ||
      getOwnAccessoriesElement(li) ||
      li.querySelector('[class*="messageAttachment"], [class*="stickerAsset"]')
    );
    const hasHeader = Boolean(getMessageAuthorText(li));
    if (!hasContent && !hasHeader && cleanText(li.textContent).length === 0) return true;
    return false;
  }

  function getMessageText(li) {
    const contentEl = getOwnContentElement(li);
    if (!contentEl) return "";
    // Clone so we can strip Discord's "(edited)" tag without mutating the DOM.
    const clone = contentEl.cloneNode(true);
    for (const edited of clone.querySelectorAll('[class*="edited_"], [class*="edited__"]')) {
      edited.remove();
    }
    return cleanText(clone.textContent || "");
  }

  function getMessageTimestamp(li) {
    const timeEl = li.querySelector('time[datetime], [id^="message-timestamp-"] time');
    if (timeEl) {
      const iso = timeEl.getAttribute("datetime") || "";
      if (iso) {
        const d = new Date(iso);
        if (!Number.isNaN(d.getTime())) {
          return { iso, display: d.toISOString().replace("T", " ").slice(0, 19) + " UTC" };
        }
      }
      const txt = cleanText(timeEl.textContent);
      if (txt) return { iso: txt, display: txt };
    }
    return { iso: "", display: "" };
  }

  function getMessageAttachments(li) {
    const acc = getOwnAccessoriesElement(li);
    if (!acc) return [];
    const urls = new Set();
    for (const el of acc.querySelectorAll("a[href], img[src], video[src]")) {
      const raw = el.getAttribute("href") || el.getAttribute("src") || "";
      if (!/^https?:\/\//i.test(raw)) continue;
      if (/\/assets\//i.test(raw) || /emojis\//i.test(raw)) continue;
      urls.add(raw);
    }
    return Array.from(urls).slice(0, 10);
  }

  function validateWebhookUrl(raw) {
    const trimmed = String(raw || "").trim();
    const normalized = trimmed.replace(
      /^https:\/\/(?:ptb\.|canary\.)?(?:discordapp\.com|discord\.com)\/api\/webhooks\//i,
      "https://discord.com/api/webhooks/"
    );
    if (!WEBHOOK_URL_RE.test(normalized)) {
      return { ok: false, error: "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...)." };
    }
    return { ok: true, url: normalized };
  }

  function snowflakeToBigInt(id) {
    try {
      return BigInt(id || "0");
    } catch {
      return 0n;
    }
  }

  function formatTranscript(info, records) {
    const lines = [
      `Discord DM Backup: ${info.channelName}`,
      `Channel ID: ${info.channelId}`,
      `Exported: ${new Date().toISOString()}`,
      `Messages: ${records.length}`,
      "----------------------------------------",
    ];
    for (const r of records) {
      const ts = r.time ? `[${r.time}] ` : "";
      const author = r.author || "Unknown";
      const body = r.text || (r.attachments.length ? "" : "[no text / embed]");
      lines.push(`${ts}${author}: ${body}`.trimEnd());
      for (const att of r.attachments) {
        lines.push(`  [attachment] ${att}`);
      }
    }
    return lines.join("\n") + "\n";
  }

  function splitTextByBytes(text, maxBytes) {
    const encoder = new TextEncoder();
    if (encoder.encode(text).length <= maxBytes) return [text];
    const parts = [];
    let chunk = [];
    let chunkBytes = 0;
    for (const line of text.split("\n")) {
      const b = encoder.encode(line + "\n").length;
      if (chunk.length > 0 && chunkBytes + b > maxBytes) {
        parts.push(chunk.join("\n") + "\n");
        chunk = [];
        chunkBytes = 0;
      }
      chunk.push(line);
      chunkBytes += b;
    }
    if (chunk.length > 0) parts.push(chunk.join("\n"));
    return parts;
  }

  async function postWebhookFile(webhookUrl, contentText, filename, fileContent) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (STATE.stopRequested) return { ok: false, error: "Stopped by user." };
      const form = new FormData();
      form.append("payload_json", JSON.stringify({ content: contentText }));
      form.append(
        "files[0]",
        new Blob([fileContent], { type: "text/plain;charset=utf-8" }),
        filename
      );

      let resp;
      try {
        resp = await fetch(webhookUrl, { method: "POST", body: form });
      } catch (err) {
        return { ok: false, error: `Network error posting to webhook: ${err?.message || err}` };
      }

      if (resp.status === 429) {
        let retryMs = 2000;
        try {
          const data = await resp.json();
          if (Number.isFinite(data?.retry_after)) {
            retryMs = Math.max(500, Math.min(15000, Math.ceil(data.retry_after * 1000)));
          }
        } catch {}
        addLog(`Webhook rate-limited — waiting ${(retryMs / 1000).toFixed(1)}s...`, "warn");
        if (!(await sleepInterruptible(retryMs))) return { ok: false, error: "Stopped by user." };
        continue;
      }

      if (!resp.ok) {
        return { ok: false, error: `Webhook returned HTTP ${resp.status}.` };
      }
      return { ok: true };
    }
    return { ok: false, error: "Webhook failed after repeated rate limits." };
  }

  async function runExportLoop(options, info) {
    const mode = options.mode === "download" ? "download" : "webhook";
    const webhookUrl = options.webhookUrl || "";
    const collected = new Map();
    let emptyScrolls = 0;

    addLog(
      `Export started (${mode === "webhook" ? "webhook backup" : "local .txt"}) for "${info.channelName}"...`
    );
    pushState("Exporting conversation...");

    try {
      while (!STATE.stopRequested) {
        if (location.pathname !== STATE.channelPath) {
          addLog("Channel changed — stopping export.", "warn");
          pushState("Stopped (channel changed)");
          return;
        }

        const scroller = getChatScroller();
        if (!scroller) {
          addLog("Lost Discord's chat scroller — stopping export.", "error");
          pushState("Stopped (scroller lost)");
          return;
        }

        const visible = scanVisibleMessages();
        let addedNow = 0;
        for (const item of visible) {
          const existing = collected.get(item.id);
          const msgId = extractMessageId(item.li) || item.id;
          if (!existing) {
            const ts = getMessageTimestamp(item.li);
            collected.set(item.id, {
              id: item.id,
              msgId,
              author: item.author || "",
              time: ts.display,
              text: item.text,
              attachments: getMessageAttachments(item.li),
            });
            addedNow += 1;
          } else if (!existing.author && item.author) {
            // Backfill author when an older page above reveals the group header.
            existing.author = item.author;
          }
        }

        STATE.stats.scanned = collected.size;
        pushState(`Exporting… (${collected.size} msgs collected)`);

        if (hasBeginningMarker() && scroller.scrollTop <= 20) {
          break;
        }

        const prevScrollTop = scroller.scrollTop;
        const stepPx = Math.max(360, Math.floor(scroller.clientHeight * 0.85));
        scroller.scrollTop = Math.max(0, scroller.scrollTop - stepPx);

        if (!(await sleepInterruptible(700))) {
          addLog("Export stopped by user.", "warn");
          pushState("Stopped");
          return;
        }

        if (addedNow === 0 && scroller.scrollTop === prevScrollTop) {
          emptyScrolls += 1;
          if (emptyScrolls >= MAX_EMPTY_SCROLLS) break;
          await sleepInterruptible(450);
        } else {
          emptyScrolls = 0;
        }
      }

      if (STATE.stopRequested) {
        addLog("Export stopped by user.", "warn");
        pushState("Stopped");
        return;
      }

      const records = Array.from(collected.values()).sort((a, b) => {
        const ai = snowflakeToBigInt(a.msgId);
        const bi = snowflakeToBigInt(b.msgId);
        return ai < bi ? -1 : ai > bi ? 1 : 0;
      });

      const safeName = (info.channelName || "discord-dm")
        .replace(/[^a-z0-9_-]+/gi, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40) || "discord-dm";
      const stamp = new Date().toISOString().slice(0, 10);
      const transcript = formatTranscript(info, records);

      if (mode === "download") {
        const filename = `${safeName}_${stamp}.txt`;
        const blob = new Blob([transcript], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        STATE.stats.deleted = records.length;
        addLog(`Saved ${records.length} message(s) to ${filename}.`, "ok");
        pushState(`Done — saved ${records.length} msgs`);
        return;
      }

      const parts = splitTextByBytes(transcript, WEBHOOK_PART_BYTES);
      pushState(`Uploading backup (${parts.length} file${parts.length === 1 ? "" : "s"})...`);
      for (let i = 0; i < parts.length; i++) {
        const filename = parts.length === 1
          ? `${safeName}_${stamp}.txt`
          : `${safeName}_${stamp}_part${i + 1}of${parts.length}.txt`;
        const label = parts.length === 1
          ? `DM backup: **${info.channelName}** (${records.length} messages)`
          : `DM backup: **${info.channelName}** (${records.length} messages, part ${i + 1}/${parts.length})`;
        const res = await postWebhookFile(webhookUrl, label, filename, parts[i]);
        if (!res.ok) {
          addLog(res.error, "error");
          pushState("Stopped (webhook error)");
          return;
        }
        if (i + 1 < parts.length) {
          await sleepInterruptible(800);
        }
      }
      STATE.stats.deleted = records.length;
      addLog(`Sent backup (${records.length} messages, ${parts.length} file${parts.length === 1 ? "" : "s"}) to webhook.`, "ok");
      pushState(`Done — backed up ${records.length} msgs`);
    } finally {
      STATE.running = false;
      STATE.paused = false;
      STATE.stopRequested = false;
      pushState();
    }
  }

  function hasBeginningMarker() {
    const list = getMessageList();
    if (!list) return false;
    const introCandidates = Array.from(
      list.querySelectorAll('[class*="empty_"], [class*="container_"]')
    ).filter((el) => !el.closest('li[id^="chat-messages-"]'));
    for (const el of introCandidates) {
      const sample = normalize(el.textContent);
      if (
        sample.includes("this is the beginning of your direct message history") ||
        sample.includes("beginning of your direct message history with") ||
        sample.includes("welcome to the beginning of the") ||
        sample.includes("this is the beginning of the")
      ) {
        return true;
      }
    }
    return false;
  }

  function scanVisibleMessages() {
    const list = getMessageList();
    if (!list) return [];

    const rows = Array.from(list.querySelectorAll('li[id^="chat-messages-"]'));
    const items = [];
    let currentAuthor = null;

    for (const li of rows) {
      if (isSystemOrNonMessage(li)) {
        if (li.querySelector('[class*="systemMessage"]')) {
          currentAuthor = null;
        }
        continue;
      }
      const headerAuthor = getMessageAuthorText(li);
      if (headerAuthor) {
        currentAuthor = headerAuthor;
      }
      items.push({
        id: li.id,
        li,
        author: currentAuthor,
        text: getMessageText(li),
      });
    }
    return items;
  }

  function inspectPage() {
    const info = getChannelInfo();
    const selfInfo = detectSelfDetails();
    const list = getMessageList();
    const scroller = getChatScroller();
    const messages = list ? scanVisibleMessages() : [];
    const authorsFound = Array.from(new Set(messages.map((m) => m.author).filter(Boolean))).slice(0, 8);

    return {
      ok: true,
      ...info,
      detectedNames: selfInfo.names,
      selfName: selfInfo.displayName,
      selfUsername: selfInfo.username,
      hasMessageList: Boolean(list),
      hasScroller: Boolean(scroller),
      visibleMessageCount: messages.length,
      authorsFound,
      running: STATE.running,
      paused: STATE.paused,
      dryRun: STATE.dryRun,
      mode: STATE.mode,
      stats: { ...STATE.stats },
      lastStatus: STATE.lastStatus,
      logs: STATE.logs.slice(-40),
    };
  }

  // Use setTimeout instead of requestAnimationFrame so timeouts still fire if
  // the tab is briefly occluded or unfocused.
  function waitForElement(finder, timeoutMs = 1000, pollMs = 30) {
    const effectiveTimeout = document.hidden ? Math.max(timeoutMs, 6000) : timeoutMs;
    const effectivePoll = document.hidden ? Math.max(pollMs, 150) : pollMs;
    return new Promise((resolve) => {
      const start = Date.now();
      const check = () => {
        if (STATE.stopRequested) return resolve(null);
        const found = finder();
        if (found) return resolve(found);
        if (Date.now() - start >= effectiveTimeout) return resolve(null);
        setTimeout(check, effectivePoll);
      };
      check();
    });
  }

  function findDeleteMenuItem(menu) {
    if (!menu) return null;
    const direct = menu.querySelector('#message-actions-delete');
    if (direct) return direct;
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    return (
      items.find((el) => /^delete(\s+message)?$/i.test(cleanText(el.textContent))) ||
      null
    );
  }

  function hasEditMenuItem(menu) {
    if (!menu) return false;
    if (menu.querySelector('#message-actions-edit')) return true;
    const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
    return items.some((el) => /^edit(\s+message)?$/i.test(cleanText(el.textContent)));
  }

  function findDeleteDialogButton() {
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [aria-modal="true"]'));
    for (const dialog of dialogs) {
      if (dialog.offsetParent === null) continue;
      const bodyText = normalize(dialog.textContent);
      if (!bodyText.includes("delete")) continue;
      const buttons = Array.from(dialog.querySelectorAll("button"));
      const confirmBtn = buttons.find(
        (b) => !b.disabled && b.offsetParent !== null && /^delete$/i.test(cleanText(b.textContent))
      );
      if (confirmBtn) return confirmBtn;
    }
    return null;
  }

  async function ensureNoMenuOpen() {
    if (!findOpenMenu()) return;
    pressEscape();
    await waitForElement(() => (!findOpenMenu() ? true : null), 250, 25);
  }

  function pickClickableTarget(li) {
    const candidates = [
      getOwnContentElement(li),
      getOwnAccessoriesElement(li),
      li.querySelector('[class*="contents_"]'),
      li.querySelector('[class*="messageContent"]'),
      li,
    ].filter(Boolean);

    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) {
        return { el, rect: r };
      }
    }
    return { el: li, rect: li.getBoundingClientRect() };
  }

  async function openMessageMenu(li) {
    await ensureNoMenuOpen();
    if (STATE.stopRequested) return null;

    const { el: target, rect } = pickClickableTarget(li);
    const clientX = Math.max(
      10,
      Math.min(window.innerWidth - 10, rect.left + Math.min(60, Math.max(12, rect.width / 2)))
    );
    const clientY = Math.max(
      10,
      Math.min(window.innerHeight - 10, rect.top + Math.min(20, Math.max(8, rect.height / 2)))
    );

    // Primary strategy: right-click contextmenu on the message body (never reply preview)
    target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        view: window,
        button: 2,
        buttons: 2,
        clientX,
        clientY,
      })
    );

    let menu = await waitForElement(() => {
      const m = findOpenMenu();
      return isMessageActionsMenu(m) ? m : null;
    }, 600, 30);
    if (menu) return menu;

    if (STATE.stopRequested) return null;
    await ensureNoMenuOpen();
    if (STATE.stopRequested) return null;

    // Fallback strategy: hover the row and click the "More" actions button
    for (const evt of ["pointerenter", "mouseenter", "mouseover"]) {
      li.dispatchEvent(
        new MouseEvent(evt, { bubbles: true, cancelable: true, view: window, clientX, clientY })
      );
    }
    const moreBtn = await waitForElement(
      () => li.querySelector('[aria-label="More"], [aria-label="Message Actions"]'),
      400,
      30
    );
    if (moreBtn && !STATE.stopRequested) {
      moreBtn.click();
      menu = await waitForElement(() => {
        const m = findOpenMenu();
        return isMessageActionsMenu(m) ? m : null;
      }, 600, 30);
      if (menu) return menu;
    }

    return null;
  }

  function highlightDryRun(li) {
    const prevOutline = li.style.outline;
    const prevRadius = li.style.borderRadius;
    li.style.outline = "2px dashed #f0b232";
    li.style.borderRadius = "6px";
    setTimeout(() => {
      li.style.outline = prevOutline;
      li.style.borderRadius = prevRadius;
    }, 1800);
  }

  async function waitForMessageGone(msgId, timeoutMs = 4000) {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      if (STATE.stopRequested) return false;
      if (!document.getElementById(msgId)) return true;
      await new Promise((r) => setTimeout(r, 40));
    }
    return !document.getElementById(msgId);
  }

  function authorMatchesAny(author, targetNames) {
    if (!author || targetNames.length === 0) return false;
    const normAuthor = normalize(author);
    return targetNames.some((t) => normAuthor === normalize(t));
  }

  function validateStartOptions(options) {
    const info = getChannelInfo();
    if (!info.valid) {
      return { ok: false, status: "Not in a Discord channel", error: "Open a Discord DM channel first (discord.com/channels/@me/...)." };
    }

    const allowNonDm = Boolean(options.allowNonDm);
    if (!info.isDmRoute && !allowNonDm) {
      return { ok: false, status: "Blocked: server channel", error: "This is a server channel. Enable 'Allow group DMs / server channels' to run here." };
    }
    if (info.isLikelyGroupDm && !allowNonDm) {
      return { ok: false, status: "Blocked: group DM", error: "This is a group DM. Enable 'Allow group DMs / server channels' and set your display name." };
    }

    const list = getMessageList();
    const scroller = getChatScroller();
    if (!list || !scroller) {
      return { ok: false, status: "Message list not found", error: "Could not locate Discord's message list or scroller on this page." };
    }

    const manualDisplay = cleanText(options.myDisplayName).replace(/^@/, "");
    const manualUser = cleanText(options.myUsername).replace(/^@/, "");
    const manualNames = [manualDisplay, manualUser].filter(Boolean);
    const autoNames = detectSelfNames();
    const isStrict = !info.isDmRoute || info.isLikelyGroupDm || Boolean(options.strictAuthorOnly);
    const myNames = manualNames.length > 0 ? manualNames : autoNames;

    if (isStrict && manualNames.length === 0) {
      return {
        ok: false,
        status: "Display name required",
        error: "Group DM/server mode requires typing your display name or username so other people's messages are never deleted.",
      };
    }

    return { ok: true, info, myNames, isStrict, scroller };
  }

  async function runDeletionLoop(options, context) {
    const { info, myNames, isStrict } = context;
    const keyword = normalize(options.keyword);
    const maxDeletes = Math.floor(Math.max(0, Number(options.maxDeletes) || 0));
    const baseDelayMs = Math.max(300, Math.min(15000, Number(options.delayMs) || 800));
    const jitterMs = Math.min(350, Math.floor(baseDelayMs * 0.25));
    const shiftDelete = options.shiftDelete !== false;
    const dryRun = Boolean(options.dryRun);

    const seenIds = new Set();
    let consecutiveFailures = 0;
    let emptyScrolls = 0;
    let lastSkipEmit = 0;

    const pushSkipThrottled = () => {
      const now = performance.now();
      if (now - lastSkipEmit >= SKIP_STATE_INTERVAL_MS) {
        lastSkipEmit = now;
        pushState();
      }
    };

    addLog(
      `${dryRun ? "Dry run started" : "Deletion started"} in "${info.channelName}"` +
        (myNames.length ? ` (matching: ${myNames.join(" / ")})` : " (author auto-check via Delete menu)") +
        (!dryRun && shiftDelete ? " | shift-delete" : "") +
        (keyword ? ` | filter: "${keyword}"` : "") +
        (maxDeletes ? ` | limit: ${maxDeletes}` : "")
    );
    pushState(dryRun ? "Dry run scanning..." : "Running...");

    try {
      while (!STATE.stopRequested) {
        if (location.pathname !== STATE.channelPath) {
          addLog("Channel changed — stopping to prevent deleting in the wrong chat.", "warn");
          pushState("Stopped (channel changed)");
          break;
        }

        if (maxDeletes > 0 && STATE.stats.deleted >= maxDeletes) {
          addLog(`Reached max limit of ${maxDeletes} message(s).`, "ok");
          pushState(`Done (limit ${maxDeletes} reached)`);
          break;
        }

        const scroller = getChatScroller();
        if (!scroller) {
          addLog("Lost Discord's chat scroller — stopping.", "error");
          pushState("Stopped (scroller lost)");
          break;
        }

        const visible = scanVisibleMessages();
        const unseen = visible.filter((item) => !seenIds.has(item.id));

        if (unseen.length > 0) {
          emptyScrolls = 0;
          // Process bottom -> top (newest -> oldest) so deleting lower rows
          // preserves the author headers on upper rows in the same group.
          for (let i = unseen.length - 1; i >= 0; i--) {
            if (STATE.stopRequested) break;
            if (location.pathname !== STATE.channelPath) break;
            if (maxDeletes > 0 && STATE.stats.deleted >= maxDeletes) break;

            const item = unseen[i];
            const liveEl = document.getElementById(item.id);
            if (!liveEl) {
              seenIds.add(item.id);
              continue;
            }

            STATE.stats.scanned += 1;

            // Fast-skip known messages from someone else with zero sleep & throttled IPC
            if (item.author && myNames.length > 0 && !authorMatchesAny(item.author, myNames)) {
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushSkipThrottled();
              continue;
            }

            // In group DM / server mode, skip messages whose author could not be confirmed
            if (isStrict && (!item.author || !authorMatchesAny(item.author, myNames))) {
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushSkipThrottled();
              continue;
            }

            // Optional keyword filter (matches only the message's own text, never reply preview)
            if (keyword && !normalize(item.text).includes(keyword)) {
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushSkipThrottled();
              continue;
            }

            if (STATE.paused && !(await sleepInterruptible(0))) break;

            if (dryRun) {
              let canDelete = Boolean(item.author && authorMatchesAny(item.author, myNames));
              if (!canDelete) {
                liveEl.scrollIntoView({ block: "center", behavior: "instant" });
                if (!(await sleepInterruptible(50))) break;
                const menu = await openMessageMenu(liveEl);
                if (STATE.stopRequested) break;
                if (!menu) {
                  pressEscape();
                  seenIds.add(item.id);
                  STATE.stats.failed += 1;
                  consecutiveFailures += 1;
                  addLog("[Dry Run] Could not open message menu (skipping).", "warn");
                  pushState();
                  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                    addLog("Stopped after 5 consecutive menu failures (Discord layout may have changed).", "error");
                    pushState("Stopped (consecutive failures)");
                    return;
                  }
                  continue;
                }
                const delItem = findDeleteMenuItem(menu);
                canDelete = Boolean(delItem);
                consecutiveFailures = 0;
                pressEscape();
                await sleepInterruptible(40);
              } else {
                consecutiveFailures = 0;
              }
              seenIds.add(item.id);
              if (canDelete) {
                highlightDryRun(liveEl);
                STATE.stats.deleted += 1;
                const snippet = item.text ? item.text.slice(0, 40) : "[attachment / embed]";
                addLog(`[Dry Run] Would delete: "${snippet}"`, "info");
              } else {
                STATE.stats.skipped += 1;
              }
              pushState();
              continue;
            }

            liveEl.scrollIntoView({ block: "center", behavior: "instant" });
            if (!(await sleepInterruptible(50))) break;

            // Live deletion flow
            const menu = await openMessageMenu(liveEl);
            if (STATE.stopRequested) break;
            if (!menu) {
              pressEscape();
              seenIds.add(item.id);
              STATE.stats.failed += 1;
              consecutiveFailures += 1;
              addLog(
                document.hidden
                  ? "Could not open message menu while tabbed out (Chrome throttles hidden tabs). Use Background API mode to run tabbed out."
                  : "Could not open message menu (skipping).",
                "warn"
              );
              pushState();
              if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                addLog("Stopped after 5 consecutive menu failures (Discord layout may have changed).", "error");
                pushState("Stopped (consecutive failures)");
                return;
              }
              continue;
            }

            const deleteItem = findDeleteMenuItem(menu);
            if (!deleteItem) {
              pressEscape();
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              consecutiveFailures = 0;
              pushSkipThrottled();
              continue;
            }

            // Extra defense in depth for group DMs/servers
            if (isStrict && !authorMatchesAny(item.author, myNames) && !hasEditMenuItem(menu)) {
              pressEscape();
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushSkipThrottled();
              continue;
            }

            if (shiftDelete) {
              clickWithShift(deleteItem);
              // Race: either message disappears directly (Shift bypassed modal),
              // or Discord still opens the confirmation dialog (fallback click).
              const outcome = await waitForElement(() => {
                if (!document.getElementById(item.id)) return { type: "gone" };
                const dlgBtn = findDeleteDialogButton();
                if (dlgBtn) return { type: "dialog", btn: dlgBtn };
                return null;
              }, 500, 30);
              if (STATE.stopRequested) break;
              if (outcome?.type === "dialog") {
                outcome.btn.click();
              }
            } else {
              deleteItem.click();
              const confirmBtn = await waitForElement(findDeleteDialogButton, 1200, 30);
              if (STATE.stopRequested) break;
              if (!confirmBtn) {
                pressEscape();
                seenIds.add(item.id);
                STATE.stats.failed += 1;
                consecutiveFailures += 1;
                addLog("Delete confirmation dialog did not appear.", "warn");
                pushState();
                if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                  addLog("Stopped after 5 consecutive confirmation failures.", "error");
                  pushState("Stopped (consecutive failures)");
                  return;
                }
                continue;
              }
              confirmBtn.click();
            }

            const removed = await waitForMessageGone(item.id, 3500);
            if (STATE.stopRequested) break;
            seenIds.add(item.id);

            let waitMs = baseDelayMs + Math.floor(Math.random() * jitterMs);
            if (removed) {
              STATE.stats.deleted += 1;
              consecutiveFailures = 0;
              const snippet = item.text ? item.text.slice(0, 42) : "[attachment / embed]";
              addLog(`Deleted: "${snippet}"`, "ok");
            } else {
              pressEscape();
              STATE.stats.failed += 1;
              consecutiveFailures += 1;
              waitMs = Math.min(15000, Math.max(2000, baseDelayMs * 2));
              addLog("Message did not disappear (rate limit or error). Backing off.", "warn");
              if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                addLog("Stopped after 5 consecutive failures. Try raising the delay.", "error");
                pushState("Stopped (too many failures)");
                return;
              }
            }

            pushState();

            if (!(await sleepInterruptible(waitMs))) break;
          }
          // Flush any throttled skip counts at end of each visible batch.
          pushState();
          continue;
        }

        // No unseen visible messages left — check if we hit the beginning of history
        if (hasBeginningMarker() && scroller.scrollTop <= 20) {
          addLog("Reached the beginning of this chat history.", "ok");
          pushState("Done — beginning of chat");
          break;
        }

        const prevScrollTop = scroller.scrollTop;
        const stepPx = Math.max(320, Math.floor(scroller.clientHeight * 0.8));
        scroller.scrollTop = Math.max(0, scroller.scrollTop - stepPx);
        pushState("Scrolling up to load older messages...");

        if (!(await sleepInterruptible(750))) break;

        const afterVisible = scanVisibleMessages();
        const hasNew = afterVisible.some((item) => !seenIds.has(item.id));
        if (!hasNew && scroller.scrollTop === prevScrollTop) {
          emptyScrolls += 1;
          if (emptyScrolls >= MAX_EMPTY_SCROLLS) {
            addLog("No more older messages loaded. Finished!", "ok");
            pushState("Done — end of loaded history");
            break;
          }
          await sleepInterruptible(500);
        } else {
          emptyScrolls = 0;
        }
      }

      if (STATE.stopRequested) {
        pressEscape();
        addLog("Stopped by user.", "warn");
        pushState("Stopped");
      }
    } finally {
      STATE.running = false;
      STATE.paused = false;
      STATE.stopRequested = false;
      pushState();
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg?.type) return false;

    if (msg.type === "DM_DELETER_INSPECT") {
      sendResponse(inspectPage());
      return false;
    }

    if (msg.type === "DM_DELETER_START") {
      if (STATE.running) {
        sendResponse({ ok: false, error: "Already running." });
        return false;
      }
      const options = msg.options || {};
      const check = validateStartOptions(options);
      if (!check.ok) {
        STATE.logs = [{ time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }), text: check.error, level: "error" }];
        STATE.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
        STATE.lastStatus = check.status;
        sendResponse({ ok: false, error: check.error, status: check.status });
        return false;
      }
      // Lock state synchronously before replying so sidepanel never races.
      STATE.logs = [];
      STATE.running = true;
      STATE.paused = false;
      STATE.stopRequested = false;
      STATE.dryRun = Boolean(options.dryRun);
      STATE.mode = STATE.dryRun ? "dryRun" : "delete";
      STATE.channelPath = location.pathname;
      STATE.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
      sendResponse({ ok: true, dryRun: STATE.dryRun, mode: STATE.mode });
      runDeletionLoop(options, check);
      return false;
    }

    if (msg.type === "DM_DELETER_EXPORT") {
      if (STATE.running) {
        sendResponse({ ok: false, error: "Already running." });
        return false;
      }
      const info = getChannelInfo();
      if (!info.valid) {
        const error = "Open a Discord DM channel first.";
        STATE.lastStatus = "Not in a Discord channel";
        sendResponse({ ok: false, error, status: STATE.lastStatus });
        return false;
      }
      if (!getMessageList() || !getChatScroller()) {
        const error = "Could not locate Discord's message list on this page.";
        STATE.lastStatus = "Message list not found";
        sendResponse({ ok: false, error, status: STATE.lastStatus });
        return false;
      }
      const mode = msg.options?.mode === "download" ? "download" : "webhook";
      let webhookUrl = "";
      if (mode === "webhook") {
        const v = validateWebhookUrl(msg.options?.webhookUrl);
        if (!v.ok) {
          sendResponse({ ok: false, error: v.error, status: "Invalid webhook URL" });
          return false;
        }
        webhookUrl = v.url;
      }
      STATE.logs = [];
      STATE.running = true;
      STATE.paused = false;
      STATE.stopRequested = false;
      STATE.dryRun = false;
      STATE.mode = "export";
      STATE.channelPath = location.pathname;
      STATE.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
      sendResponse({ ok: true, mode });
      runExportLoop({ mode, webhookUrl }, info);
      return false;
    }

    if (msg.type === "DM_DELETER_PAUSE") {
      if (!STATE.running) {
        sendResponse({ ok: false });
        return false;
      }
      STATE.paused = !STATE.paused;
      cancelActiveSleep();
      addLog(STATE.paused ? "Paused." : "Resumed.", "warn");
      const resumeText = STATE.mode === "export"
        ? "Exporting conversation..."
        : STATE.dryRun
          ? "Dry run scanning..."
          : "Running...";
      pushState(STATE.paused ? "Paused" : resumeText);
      sendResponse({ ok: true, paused: STATE.paused, dryRun: STATE.dryRun, mode: STATE.mode });
      return false;
    }

    if (msg.type === "DM_DELETER_STOP") {
      if (STATE.running) {
        STATE.stopRequested = true;
        STATE.paused = false;
        cancelActiveSleep();
        pressEscape();
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
