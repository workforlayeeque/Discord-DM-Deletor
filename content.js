(() => {
  if (window.__discordDmDeleterLoaded) return;
  window.__discordDmDeleterLoaded = true;

  const STATE = {
    running: false,
    paused: false,
    stopRequested: false,
    dryRun: false,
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
      stats: { ...STATE.stats },
      lastStatus: STATE.lastStatus,
    });
  }

  async function sleepInterruptible(ms) {
    const step = 100;
    let remaining = Math.max(0, ms);
    while (remaining > 0) {
      if (STATE.stopRequested) return false;
      if (STATE.paused) {
        await new Promise((r) => setTimeout(r, step));
        continue;
      }
      const chunk = Math.min(step, remaining);
      await new Promise((r) => setTimeout(r, chunk));
      remaining -= chunk;
    }
    while (STATE.paused && !STATE.stopRequested) {
      await new Promise((r) => setTimeout(r, step));
    }
    return !STATE.stopRequested;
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
    if (isDmRoute && headerScope) {
      const hasMembersToggle = Boolean(
        headerScope.querySelector(
          '[aria-label="Show Member List"], [aria-label="Hide Member List"], [aria-label="Member List"], [aria-label="Members"]'
        )
      );
      const hasGroupTitle = /,\s*\S+/.test(channelName) &&
        Boolean(headerScope.querySelector('[aria-label*="Members"]'));
      isLikelyGroupDm = hasMembersToggle || hasGroupTitle;
    }

    return {
      valid: true,
      isDmRoute,
      isLikelyGroupDm,
      guildId,
      channelId,
      channelName: channelName || channelId,
    };
  }

  function detectSelfNames() {
    const names = new Set();
    const excludeSel =
      '[class*="activity"], [class*="rtcConnection"], [class*="connection_"], [class*="listening"], [class*="voice"]';

    const add = (raw) => {
      const cleaned = cleanText(raw).replace(/^@/, "");
      if (!cleaned || cleaned.length > 40) return;
      if (STATUS_WORD_RE.test(cleaned)) return;
      // Ignore durations/timestamps like "01:23"
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(cleaned)) return;
      names.add(cleaned);
    };

    // Prefer the exact user account panel container (avoids voice/Spotify/call banners).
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
      // Strictly grab the user's nameTag block first.
      const tag = container.querySelector('[class*="nameTag_"]');
      if (tag) {
        for (const el of tag.querySelectorAll("div, span")) {
          if (el.children.length > 0) continue;
          if (el.closest(excludeSel)) continue;
          add(el.textContent);
        }
      }
      if (names.size > 0) break;

      // Secondary fallback limited to panelTitle/subtext inside the avatar wrapper's sibling block.
      const avatarTrigger = container.querySelector('[class*="avatarWrapper_"], [aria-label*="Set Status"]');
      const userBlock = avatarTrigger || container;
      for (const el of userBlock.querySelectorAll('[class*="panelTitle"], [class*="subtext_"]')) {
        if (el.children.length > 0) continue;
        if (el.closest(excludeSel)) continue;
        add(el.textContent);
      }
    }

    return Array.from(names).slice(0, 2);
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
    const selfNames = detectSelfNames();
    const list = getMessageList();
    const scroller = getChatScroller();
    const messages = list ? scanVisibleMessages() : [];
    const authorsFound = Array.from(new Set(messages.map((m) => m.author).filter(Boolean))).slice(0, 8);

    return {
      ok: true,
      ...info,
      detectedNames: selfNames,
      hasMessageList: Boolean(list),
      hasScroller: Boolean(scroller),
      visibleMessageCount: messages.length,
      authorsFound,
      running: STATE.running,
      paused: STATE.paused,
      dryRun: STATE.dryRun,
      stats: { ...STATE.stats },
      lastStatus: STATE.lastStatus,
      logs: STATE.logs.slice(-40),
    };
  }

  // Use setTimeout instead of requestAnimationFrame so timeouts still fire if
  // the tab is briefly occluded or unfocused.
  function waitForElement(finder, timeoutMs = 1000) {
    return new Promise((resolve) => {
      const start = performance.now();
      const check = () => {
        if (STATE.stopRequested) return resolve(null);
        const found = finder();
        if (found) return resolve(found);
        if (performance.now() - start >= timeoutMs) return resolve(null);
        setTimeout(check, 60);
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
    await waitForElement(() => (!findOpenMenu() ? true : null), 350);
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
    }, 750);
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
      500
    );
    if (moreBtn && !STATE.stopRequested) {
      moreBtn.click();
      menu = await waitForElement(() => {
        const m = findOpenMenu();
        return isMessageActionsMenu(m) ? m : null;
      }, 750);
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
      await new Promise((r) => setTimeout(r, 120));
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

    const manualName = cleanText(options.myDisplayName).replace(/^@/, "");
    const autoNames = detectSelfNames();
    const isStrict = !info.isDmRoute || info.isLikelyGroupDm || Boolean(options.strictAuthorOnly);
    const myNames = manualName ? [manualName] : autoNames;

    if (isStrict && !manualName) {
      return {
        ok: false,
        status: "Display name required",
        error: "Group DM/server mode requires typing your exact display name so other people's messages are never deleted.",
      };
    }

    return { ok: true, info, myNames, isStrict, scroller };
  }

  async function runDeletionLoop(options, context) {
    const { info, myNames, isStrict } = context;
    const keyword = normalize(options.keyword);
    const maxDeletes = Math.floor(Math.max(0, Number(options.maxDeletes) || 0));
    const baseDelayMs = Math.max(600, Math.min(15000, Number(options.delayMs) || 1500));
    const jitterMs = Math.min(900, Math.floor(baseDelayMs * 0.35));
    const dryRun = Boolean(options.dryRun);

    const seenIds = new Set();
    let consecutiveFailures = 0;
    let emptyScrolls = 0;

    addLog(
      `${dryRun ? "Dry run started" : "Deletion started"} in "${info.channelName}"` +
        (myNames.length ? ` (matching: ${myNames.join(" / ")})` : " (author auto-check via Delete menu)") +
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

            if (!(await sleepInterruptible(80))) break;

            const item = unseen[i];
            const liveEl = document.getElementById(item.id);
            if (!liveEl) {
              seenIds.add(item.id);
              continue;
            }

            STATE.stats.scanned += 1;

            // Fast-skip known messages from someone else
            if (item.author && myNames.length > 0 && !authorMatchesAny(item.author, myNames)) {
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushState();
              continue;
            }

            // In group DM / server mode, skip messages whose author could not be confirmed
            if (isStrict && (!item.author || !authorMatchesAny(item.author, myNames))) {
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushState();
              continue;
            }

            // Optional keyword filter (matches only the message's own text, never reply preview)
            if (keyword && !normalize(item.text).includes(keyword)) {
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              pushState();
              continue;
            }

            liveEl.scrollIntoView({ block: "center", behavior: "instant" });
            if (!(await sleepInterruptible(120))) break;

            if (dryRun) {
              let canDelete = Boolean(item.author && authorMatchesAny(item.author, myNames));
              if (!canDelete) {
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
                await sleepInterruptible(90);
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

            // Live deletion flow
            const menu = await openMessageMenu(liveEl);
            if (STATE.stopRequested) break;
            if (!menu) {
              pressEscape();
              seenIds.add(item.id);
              STATE.stats.failed += 1;
              consecutiveFailures += 1;
              addLog("Could not open message menu (skipping).", "warn");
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
              await sleepInterruptible(120);
              pushState();
              continue;
            }

            // Extra defense in depth for group DMs/servers
            if (isStrict && !authorMatchesAny(item.author, myNames) && !hasEditMenuItem(menu)) {
              pressEscape();
              seenIds.add(item.id);
              STATE.stats.skipped += 1;
              await sleepInterruptible(120);
              pushState();
              continue;
            }

            deleteItem.click();

            const confirmBtn = await waitForElement(findDeleteDialogButton, 1500);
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
            const removed = await waitForMessageGone(item.id, 4000);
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
              waitMs = Math.min(20000, baseDelayMs * 2);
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

        if (!(await sleepInterruptible(1200))) break;

        const afterVisible = scanVisibleMessages();
        const hasNew = afterVisible.some((item) => !seenIds.has(item.id));
        if (!hasNew && scroller.scrollTop === prevScrollTop) {
          emptyScrolls += 1;
          if (emptyScrolls >= MAX_EMPTY_SCROLLS) {
            addLog("No more older messages loaded. Finished!", "ok");
            pushState("Done — end of loaded history");
            break;
          }
          await sleepInterruptible(800);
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
      STATE.channelPath = location.pathname;
      STATE.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
      sendResponse({ ok: true, dryRun: STATE.dryRun });
      runDeletionLoop(options, check);
      return false;
    }

    if (msg.type === "DM_DELETER_PAUSE") {
      if (!STATE.running) {
        sendResponse({ ok: false });
        return false;
      }
      STATE.paused = !STATE.paused;
      addLog(STATE.paused ? "Paused." : "Resumed.", "warn");
      pushState(STATE.paused ? "Paused" : STATE.dryRun ? "Dry run scanning..." : "Running...");
      sendResponse({ ok: true, paused: STATE.paused, dryRun: STATE.dryRun });
      return false;
    }

    if (msg.type === "DM_DELETER_STOP") {
      if (STATE.running) {
        STATE.stopRequested = true;
        STATE.paused = false;
        pressEscape();
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
})();
