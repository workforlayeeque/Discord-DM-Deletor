/* global FormData, Blob, TextEncoder, fetch */
(() => {
  const API_BASE = "https://discord.com/api/v9";
  const DISCORD_EPOCH_MS = 1420070400000n;
  const WEBHOOK_URL_RE = /^https:\/\/discord\.com\/api\/webhooks\/(\d+)\/([A-Za-z0-9._-]+)(?:\?[^\s]*)?$/;
  const WEBHOOK_PART_BYTES = 7 * 1024 * 1024;
  const MAX_LOGS = 200;
  // Standard deletable Discord message types (Default, Reply, Slash, Context Menu).
  const DELETABLE_TYPES = new Set([0, 19, 20, 23]);

  const cleanText = (v) => String(v || "").replace(/\s+/g, " ").trim();
  const normalize = (v) => cleanText(v).toLowerCase();

  function cleanTokenInput(raw) {
    return String(raw || "")
      .trim()
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim()
      .replace(/^Bearer\s+/i, "")
      .replace(/^["'`]+|["'`]+$/g, "")
      .trim();
  }

  function bigIntSafe(id) {
    try {
      return BigInt(String(id || "0"));
    } catch {
      return 0n;
    }
  }

  function dateToSnowflake(dateStr, endOfDay = false) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return "";
    const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
    const ms = Date.parse(dateStr + suffix);
    if (!Number.isFinite(ms)) return "";
    const diff = BigInt(ms) - DISCORD_EPOCH_MS;
    if (diff <= 0n) return "0";
    const sf = diff << 22n;
    // +1n past end-of-day makes Discord's exclusive ?before=<id> include the entire day.
    return (endOfDay ? sf + (1n << 22n) : sf).toString();
  }

  function validateWebhookUrl(raw) {
    const trimmed = String(raw || "").trim();
    const normalized = trimmed.replace(
      /^https:\/\/(?:ptb\.|canary\.)?(?:discordapp\.com|discord\.com)\/api\/webhooks\//i,
      "https://discord.com/api/webhooks/"
    );
    if (!WEBHOOK_URL_RE.test(normalized)) {
      return {
        ok: false,
        error: "Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...).",
      };
    }
    return { ok: true, url: normalized };
  }

  function getChannelDetails(ch) {
    if (ch.type === 3) {
      const names = (ch.recipients || []).map((r) => r.global_name || r.username).filter(Boolean);
      const displayName = ch.name || names.join(", ") || "Group DM";
      const memberCount = (ch.recipients?.length || 0) + 1;
      return {
        id: ch.id,
        type: ch.type,
        isGroup: true,
        displayName,
        username: "",
        memberCount,
        label: `[Group] ${displayName} (${memberCount})`,
      };
    }
    const r = ch.recipients?.[0];
    if (!r) {
      return {
        id: ch.id,
        type: ch.type,
        isGroup: false,
        displayName: `DM ${ch.id}`,
        username: "",
        memberCount: 2,
        label: `DM ${ch.id}`,
      };
    }
    const username = r.username || "";
    const displayName = r.global_name || username;
    return {
      id: ch.id,
      type: ch.type,
      isGroup: false,
      displayName,
      username,
      memberCount: 2,
      label: displayName && displayName !== username ? `${displayName} (@${username})` : `@${username}`,
    };
  }

  function formatTranscriptTxt(channelName, channelId, records) {
    const lines = [
      `Discord DM Backup: ${channelName}`,
      `Channel ID: ${channelId}`,
      `Exported: ${new Date().toISOString()}`,
      `Messages: ${records.length}`,
      "----------------------------------------",
    ];
    for (const r of records) {
      const ts = r.timestamp ? r.timestamp.replace("T", " ").slice(0, 19) + " UTC" : "";
      const head = ts ? `[${ts}] ${r.author}` : r.author;
      const body = r.content || (r.attachments.length ? "" : "[no text / embed]");
      lines.push(`${head}: ${body}`.trimEnd());
      if (r.replyTo) lines.push(`  reply to ${r.replyTo}`);
      for (const att of r.attachments) lines.push(`  [attachment] ${att}`);
    }
    return lines.join("\n") + "\n";
  }

  function splitTextByBytes(text, maxBytes) {
    const enc = new TextEncoder();
    if (enc.encode(text).length <= maxBytes) return [text];
    const parts = [];
    let chunk = [];
    let bytes = 0;
    for (const line of text.split("\n")) {
      const b = enc.encode(line + "\n").length;
      if (chunk.length > 0 && bytes + b > maxBytes) {
        parts.push(chunk.join("\n") + "\n");
        chunk = [];
        bytes = 0;
      }
      chunk.push(line);
      bytes += b;
    }
    if (chunk.length > 0) parts.push(chunk.join("\n"));
    return parts;
  }

  function safeFileStem(name) {
    return (
      String(name || "discord-dm")
        .replace(/[^a-z0-9_-]+/gi, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 42) || "discord-dm"
    );
  }

  function createApiEngine({ onState, onLog, onBadge } = {}) {
    // Kept strictly in RAM. Never saved to storage, never logged.
    let sessionToken = "";
    let currentUser = null;
    let cachedChannels = [];
    let lastExport = null;
    let wakeSleep = null;

    const job = {
      running: false,
      paused: false,
      stopRequested: false,
      mode: "idle", // "idle" | "delete" | "dryRun" | "export"
      channelId: "",
      channelName: "",
      stats: { deleted: 0, skipped: 0, failed: 0, scanned: 0 },
      startedAt: 0,
      lastStatus: "Idle",
      logs: [],
    };

    const getSnapshot = () => ({
      hasToken: Boolean(sessionToken),
      user: currentUser
        ? {
            id: currentUser.id,
            username: currentUser.username,
            displayName: currentUser.global_name || currentUser.username,
          }
        : null,
      channels: cachedChannels,
      running: job.running,
      paused: job.paused,
      mode: job.mode,
      channelId: job.channelId,
      channelName: job.channelName,
      stats: { ...job.stats },
      startedAt: job.startedAt,
      lastStatus: job.lastStatus,
      logs: job.logs.slice(-80),
      hasDownloadReady: Boolean(lastExport),
    });

    const emitState = (statusText) => {
      if (typeof statusText === "string") job.lastStatus = statusText;
      const snap = getSnapshot();
      if (onState) onState(snap);
      if (onBadge) onBadge(snap);
    };

    const addLog = (text, level = "info") => {
      const time = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const entry = { time, text, level };
      job.logs.push(entry);
      if (job.logs.length > MAX_LOGS) job.logs.shift();
      if (onLog) onLog(entry);
    };

    function cancelActiveSleep() {
      if (wakeSleep) {
        const fn = wakeSleep;
        wakeSleep = null;
        fn();
      }
    }

    async function sleepInterruptible(ms) {
      let remaining = Math.max(0, ms);
      while (true) {
        if (job.stopRequested) return false;
        if (job.paused) {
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
        if (remaining <= 0) return !job.stopRequested;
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

    async function discordRequest(path, { method = "GET", maxRetries = 6 } = {}) {
      if (!sessionToken) {
        return { ok: false, status: 401, error: "No Discord token set." };
      }
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (job.stopRequested) return { ok: false, status: 0, aborted: true };
        let resp;
        try {
          resp = await fetch(`${API_BASE}${path}`, {
            method,
            headers: { Authorization: sessionToken },
          });
        } catch (err) {
          if (attempt < 2) {
            await sleepInterruptible(1200);
            continue;
          }
          return { ok: false, status: 0, error: `Network error: ${err?.message || err}` };
        }

        if (resp.status === 204) return { ok: true, status: 204, data: null };

        if (resp.status === 429) {
          let retryMs = 1500;
          try {
            const body = await resp.json();
            if (Number.isFinite(body?.retry_after)) {
              retryMs = Math.ceil(body.retry_after * 1000) + 150;
            }
          } catch {
            const hdr = Number(resp.headers?.get?.("retry-after"));
            if (Number.isFinite(hdr) && hdr > 0) retryMs = Math.ceil(hdr * 1000) + 150;
          }
          retryMs = Math.max(400, Math.min(30000, retryMs));
          addLog(`Rate limited (429), waiting ${(retryMs / 1000).toFixed(1)}s`, "warn");
          if (!(await sleepInterruptible(retryMs))) {
            return { ok: false, status: 0, aborted: true };
          }
          continue;
        }

        let data = null;
        try {
          data = await resp.json();
        } catch {}

        if (resp.ok) return { ok: true, status: resp.status, data };
        const detail = data?.code ? `${data.message || "Error"} (${data.code})` : data?.message || `HTTP ${resp.status}`;
        return { ok: false, status: resp.status, data, error: detail };
      }
      return { ok: false, status: 429, error: "Too many retries (rate limited)." };
    }

    async function postWebhookFile(webhookUrl, contentText, filename, fileContent, mime) {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (job.stopRequested) return { ok: false, error: "Stopped by user." };
        const form = new FormData();
        form.append("payload_json", JSON.stringify({ content: contentText }));
        form.append("files[0]", new Blob([fileContent], { type: mime }), filename);
        let resp;
        try {
          resp = await fetch(webhookUrl, { method: "POST", body: form });
        } catch (err) {
          return { ok: false, error: `Webhook network error: ${err?.message || err}` };
        }
        if (resp.status === 429) {
          let retryMs = 2000;
          try {
            const d = await resp.json();
            if (Number.isFinite(d?.retry_after)) {
              retryMs = Math.max(500, Math.min(15000, Math.ceil(d.retry_after * 1000) + 150));
            }
          } catch {}
          addLog(`Webhook rate limited, waiting ${(retryMs / 1000).toFixed(1)}s`, "warn");
          if (!(await sleepInterruptible(retryMs))) return { ok: false, error: "Stopped by user." };
          continue;
        }
        if (!resp.ok) return { ok: false, error: `Webhook returned HTTP ${resp.status}.` };
        return { ok: true };
      }
      return { ok: false, error: "Webhook failed after repeated rate limits." };
    }

    async function connectAndLoadDms(rawToken) {
      const token = cleanTokenInput(rawToken);
      if (!token && !sessionToken) {
        return { ok: false, error: "Paste your Discord token first." };
      }
      if (token) sessionToken = token;

      const me = await discordRequest("/users/@me");
      if (!me.ok) {
        if (me.status === 401) {
          sessionToken = "";
          currentUser = null;
          cachedChannels = [];
        }
        return {
          ok: false,
          error: me.status === 401 ? "Invalid or expired token (401)." : me.error,
        };
      }
      currentUser = me.data;

      const chRes = await discordRequest("/users/@me/channels");
      if (!chRes.ok || !Array.isArray(chRes.data)) {
        if (chRes.status === 401) {
          sessionToken = "";
          currentUser = null;
          cachedChannels = [];
        }
        return {
          ok: false,
          error: chRes.status === 401 ? "Invalid or expired token (401)." : chRes.error || "Could not load DM list.",
        };
      }

      cachedChannels = chRes.data
        .filter((c) => c && (c.type === 1 || c.type === 3))
        .sort((a, b) => {
          const ai = bigIntSafe(a.last_message_id || a.id);
          const bi = bigIntSafe(b.last_message_id || b.id);
          return ai > bi ? -1 : ai < bi ? 1 : 0;
        })
        .map(getChannelDetails);

      emitState("Ready");
      return { ok: true, ...getSnapshot() };
    }

    function clearToken() {
      if (job.running) {
        job.stopRequested = true;
        job.paused = false;
        cancelActiveSleep();
      }
      sessionToken = "";
      currentUser = null;
      cachedChannels = [];
      lastExport = null;
      emitState("Offline");
      return { ok: true };
    }

    function getChannelLabel(channelId) {
      return cachedChannels.find((c) => c.id === channelId)?.label || `Channel ${channelId}`;
    }

    function normalizeMessageRecord(m) {
      const attachments = [];
      for (const a of m.attachments || []) if (a?.url) attachments.push(a.url);
      for (const e of m.embeds || []) if (e?.url && !attachments.includes(e.url)) attachments.push(e.url);
      const authorName = m.author
        ? m.author.global_name && m.author.global_name !== m.author.username
          ? `${m.author.global_name} (@${m.author.username})`
          : `@${m.author.username}`
        : "Unknown";
      let replyTo = "";
      if (m.referenced_message) {
        const ra = m.referenced_message.author?.global_name || m.referenced_message.author?.username || "Unknown";
        const rt = cleanText(m.referenced_message.content).slice(0, 80);
        replyTo = rt ? `${ra}: "${rt}"` : ra;
      }
      return {
        id: m.id,
        timestamp: m.timestamp || "",
        authorId: m.author?.id || "",
        author: authorName,
        content: m.content || "",
        replyTo,
        attachments,
      };
    }

    async function collectFullConversation(channelId) {
      const all = [];
      let before = "";
      while (!job.stopRequested) {
        const q = `/channels/${encodeURIComponent(channelId)}/messages?limit=100${before ? `&before=${before}` : ""}`;
        const res = await discordRequest(q);
        if (res.aborted) return { ok: false, aborted: true };
        if (!res.ok) return { ok: false, error: res.error || `HTTP ${res.status}` };
        const batch = Array.isArray(res.data) ? res.data : [];
        if (batch.length === 0) break;

        for (const m of batch) all.push(normalizeMessageRecord(m));
        job.stats.scanned = all.length;
        emitState(`Backing up (${all.length})`);

        before = batch[batch.length - 1].id;
        if (batch.length < 100) break;
        if (!(await sleepInterruptible(220))) return { ok: false, aborted: true };
      }

      if (job.stopRequested) return { ok: false, aborted: true };
      all.sort((a, b) => {
        const ai = bigIntSafe(a.id);
        const bi = bigIntSafe(b.id);
        return ai < bi ? -1 : ai > bi ? 1 : 0;
      });
      return { ok: true, records: all };
    }

    async function performBackup({ channelId, channelName, dest, format, webhookUrl }) {
      lastExport = null;
      const col = await collectFullConversation(channelId);
      if (col.aborted) return { ok: false, aborted: true };
      if (!col.ok) return { ok: false, error: col.error };

      const fmt = format === "json" ? "json" : "txt";
      const stem = safeFileStem(channelName);
      const stamp = new Date().toISOString().slice(0, 10);
      const mime = fmt === "json" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8";
      const fullContent =
        fmt === "json"
          ? JSON.stringify(
              {
                channelName,
                channelId,
                exportedAt: new Date().toISOString(),
                messageCount: col.records.length,
                messages: col.records,
              },
              null,
              2
            )
          : formatTranscriptTxt(channelName, channelId, col.records);

      if (dest === "download") {
        const filename = `${stem}_${stamp}.${fmt}`;
        lastExport = { filename, content: fullContent, mime };
        job.stats.deleted = col.records.length;
        addLog(`Saved ${col.records.length} messages (${filename})`, "ok");
        return { ok: true, count: col.records.length, downloadReady: true };
      }

      const parts =
        fmt === "txt"
          ? splitTextByBytes(fullContent, WEBHOOK_PART_BYTES)
          : splitTextByBytes(formatTranscriptTxt(channelName, channelId, col.records), WEBHOOK_PART_BYTES);
      const ext = fmt === "txt" || parts.length === 1 ? fmt : "txt";
      const uploadMime = ext === "json" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8";
      const uploadParts = ext === "json" && parts.length === 1 ? [fullContent] : parts;

      for (let i = 0; i < uploadParts.length; i++) {
        const filename =
          uploadParts.length === 1
            ? `${stem}_${stamp}.${ext}`
            : `${stem}_${stamp}_part${i + 1}of${uploadParts.length}.${ext}`;
        const label =
          uploadParts.length === 1
            ? `DM backup: **${channelName}** (${col.records.length} messages)`
            : `DM backup: **${channelName}** (${col.records.length} messages, part ${i + 1}/${uploadParts.length})`;
        const up = await postWebhookFile(webhookUrl, label, filename, uploadParts[i], uploadMime);
        if (!up.ok) return { ok: false, error: up.error };
        if (i + 1 < uploadParts.length) {
          if (!(await sleepInterruptible(800))) return { ok: false, aborted: true };
        }
      }
      job.stats.deleted = col.records.length;
      addLog(`Sent ${col.records.length} messages to webhook`, "ok");
      return { ok: true, count: col.records.length };
    }

    function matchesFilters(m, { keywordNorm, minIdBig, maxIdBig }) {
      if (!m || m.author?.id !== currentUser.id) return false;
      if (!DELETABLE_TYPES.has(m.type ?? 0)) return false;
      const idBig = bigIntSafe(m.id);
      if (minIdBig !== null && idBig < minIdBig) return false;
      if (maxIdBig !== null && idBig > maxIdBig) return false;
      if (keywordNorm && !normalize(m.content).includes(keywordNorm)) return false;
      return true;
    }

    async function deleteOneMessage(channelId, m, delayMs) {
      const del = await discordRequest(
        `/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(m.id)}`,
        { method: "DELETE" }
      );
      if (del.aborted) return "aborted";
      if (del.ok || del.status === 404) {
        job.stats.deleted += 1;
        const snippet = cleanText(m.content).slice(0, 46) || "[attachment]";
        addLog(`Deleted: "${snippet}"`, "ok");
        const jitter = Math.min(200, Math.floor(delayMs * 0.2));
        await sleepInterruptible(delayMs + Math.floor(Math.random() * jitter));
        return "deleted";
      }
      if (del.status === 401) {
        addLog("Token rejected (401)", "error");
        return "unauthorized";
      }
      if (del.status === 403) {
        job.stats.skipped += 1;
        addLog(`Skipped (403: ${del.error})`, "warn");
        return "skipped";
      }
      job.stats.failed += 1;
      addLog(`Failed: ${del.error || del.status}`, "warn");
      await sleepInterruptible(Math.min(10000, Math.max(1500, delayMs * 2)));
      return "failed";
    }

    // Reliable direct history pagination: avoids Discord /messages/search returning
    // 403/202/empty/stale ghosts on DMs, new messages, and Chrome extension origins.
    async function runDeleteViaHistory(opts, filters) {
      const { channelId, dryRun, maxDeletes, delayMs } = opts;
      let before = filters.maxId || "";
      let consecutiveFailures = 0;
      let lastEmit = 0;

      const emitThrottled = () => {
        const now = Date.now();
        if (now - lastEmit >= 200) {
          lastEmit = now;
          emitState();
        }
      };

      while (!job.stopRequested) {
        if (maxDeletes > 0 && job.stats.deleted >= maxDeletes) break;
        const q = `/channels/${encodeURIComponent(channelId)}/messages?limit=100${before ? `&before=${before}` : ""}`;
        const res = await discordRequest(q);
        if (res.aborted) return { status: "Stopped" };
        if (!res.ok) {
          addLog(`Could not read messages: ${res.error}`, "error");
          return { status: res.status === 401 ? "Stopped (invalid token)" : `Stopped (${res.error})` };
        }

        const batch = Array.isArray(res.data) ? res.data : [];
        if (batch.length === 0) break;

        for (const m of batch) {
          if (job.stopRequested) break;
          if (maxDeletes > 0 && job.stats.deleted >= maxDeletes) break;

          const idBig = bigIntSafe(m.id);
          if (filters.minIdBig !== null && idBig < filters.minIdBig) {
            return { status: dryRun ? `Done: ${job.stats.deleted} matched` : `Done: deleted ${job.stats.deleted}` };
          }

          job.stats.scanned += 1;
          if (!matchesFilters(m, filters)) {
            job.stats.skipped += 1;
            emitThrottled();
            continue;
          }

          if (dryRun) {
            job.stats.deleted += 1;
            const snippet = cleanText(m.content).slice(0, 46) || "[attachment]";
            addLog(`Would delete: "${snippet}"`, "info");
            emitThrottled();
            continue;
          }

          const outcome = await deleteOneMessage(channelId, m, delayMs);
          if (outcome === "aborted") return { status: "Stopped" };
          if (outcome === "unauthorized") return { status: "Stopped (invalid token)" };
          if (outcome === "deleted") {
            consecutiveFailures = 0;
          } else if (outcome === "failed") {
            consecutiveFailures += 1;
            if (consecutiveFailures >= 5) {
              return { status: "Stopped (5 consecutive failures)" };
            }
          }
          emitState();
        }

        emitState();
        before = batch[batch.length - 1].id;
        if (batch.length < 100) break;
        if (!(await sleepInterruptible(220))) return { status: "Stopped" };
      }

      if (job.stopRequested) return { status: "Stopped" };
      if (maxDeletes > 0 && job.stats.deleted >= maxDeletes) {
        return { status: `Done (limit ${maxDeletes})` };
      }
      return { status: dryRun ? `Done: ${job.stats.deleted} matched` : `Done: deleted ${job.stats.deleted}` };
    }

    async function startDeleteJob(rawOpts = {}) {
      if (job.running) return { ok: false, error: "Already running." };
      if (!sessionToken || !currentUser) {
        return { ok: false, error: "Connect with your token first." };
      }
      const channelId = String(rawOpts.channelId || "").trim();
      if (!/^\d{10,25}$/.test(channelId)) {
        return { ok: false, error: "Select a DM or paste a valid Channel ID." };
      }

      const dryRun = Boolean(rawOpts.dryRun);
      const delayMs = Math.max(350, Math.min(15000, Number(rawOpts.delayMs) || 650));
      const maxDeletes = Math.floor(Math.max(0, Number(rawOpts.maxDeletes) || 0));
      const keywordRaw = cleanText(rawOpts.keyword);
      const minId = dateToSnowflake(rawOpts.afterDate, false);
      const maxId = dateToSnowflake(rawOpts.beforeDate, true);
      const autoBackup = !dryRun && Boolean(rawOpts.backupFirst);
      let webhookUrl = "";

      if (autoBackup) {
        const v = validateWebhookUrl(rawOpts.webhookUrl);
        if (!v.ok) return { ok: false, error: v.error };
        webhookUrl = v.url;
      }

      const channelName = getChannelLabel(channelId);
      const filters = {
        keywordNorm: normalize(keywordRaw),
        minIdBig: minId ? bigIntSafe(minId) : null,
        maxIdBig: maxId ? bigIntSafe(maxId) : null,
      };

      job.running = true;
      job.paused = false;
      job.stopRequested = false;
      job.mode = dryRun ? "dryRun" : "delete";
      job.channelId = channelId;
      job.channelName = channelName;
      job.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
      job.startedAt = Date.now();
      job.logs = [];
      lastExport = null;

      emitState(dryRun ? "Scanning..." : "Deleting...");

      (async () => {
        try {
          if (autoBackup) {
            job.mode = "export";
            addLog(`Backing up "${channelName}"...`);
            emitState("Backing up...");
            const bk = await performBackup({
              channelId,
              channelName,
              dest: "webhook",
              format: rawOpts.backupFormat || "txt",
              webhookUrl,
            });
            if (!bk.ok) {
              addLog(bk.aborted ? "Stopped during backup. Nothing deleted." : `Backup failed: ${bk.error}`, bk.aborted ? "warn" : "error");
              emitState(bk.aborted ? "Stopped" : "Stopped (backup failed)");
              return;
            }
            job.mode = "delete";
            job.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
            emitState("Deleting...");
          }

          addLog(`${dryRun ? "Dry run" : "Deleting"} in "${channelName}"`);
          const res = await runDeleteViaHistory({ channelId, dryRun, maxDeletes, delayMs }, filters);

          if (res.status === "Stopped") addLog("Stopped.", "warn");
          else if (res.status?.startsWith("Done")) addLog(res.status, "ok");
          else if (res.status) addLog(res.status, "error");
          emitState(res.status || "Done");
        } finally {
          job.running = false;
          job.paused = false;
          job.stopRequested = false;
          emitState();
        }
      })();

      return { ok: true, mode: job.mode };
    }

    async function startExportJob(rawOpts = {}) {
      if (job.running) return { ok: false, error: "Already running." };
      if (!sessionToken || !currentUser) {
        return { ok: false, error: "Connect with your token first." };
      }
      const channelId = String(rawOpts.channelId || "").trim();
      if (!/^\d{10,25}$/.test(channelId)) {
        return { ok: false, error: "Select a DM or paste a valid Channel ID." };
      }
      const dest = rawOpts.dest === "download" ? "download" : "webhook";
      let webhookUrl = "";
      if (dest === "webhook") {
        const v = validateWebhookUrl(rawOpts.webhookUrl);
        if (!v.ok) return { ok: false, error: v.error };
        webhookUrl = v.url;
      }

      const channelName = getChannelLabel(channelId);
      job.running = true;
      job.paused = false;
      job.stopRequested = false;
      job.mode = "export";
      job.channelId = channelId;
      job.channelName = channelName;
      job.stats = { deleted: 0, skipped: 0, failed: 0, scanned: 0 };
      job.startedAt = Date.now();
      job.logs = [];
      lastExport = null;

      emitState("Exporting...");

      (async () => {
        try {
          const bk = await performBackup({
            channelId,
            channelName,
            dest,
            format: rawOpts.format === "json" ? "json" : "txt",
            webhookUrl,
          });
          if (bk.aborted) {
            addLog("Export stopped.", "warn");
            emitState("Stopped");
          } else if (!bk.ok) {
            addLog(bk.error || "Export failed.", "error");
            emitState("Stopped (export failed)");
          } else {
            emitState(
              dest === "download"
                ? `Done: saved ${bk.count}`
                : `Done: backed up ${bk.count}`
            );
          }
        } finally {
          job.running = false;
          job.paused = false;
          job.stopRequested = false;
          emitState();
        }
      })();

      return { ok: true, mode: "export" };
    }

    function togglePause() {
      if (!job.running) return { ok: false };
      job.paused = !job.paused;
      cancelActiveSleep();
      addLog(job.paused ? "Paused." : "Resumed.", "warn");
      emitState(job.paused ? "Paused" : job.mode === "export" ? "Exporting..." : "Deleting...");
      return { ok: true, paused: job.paused };
    }

    function stop() {
      if (job.running) {
        job.stopRequested = true;
        job.paused = false;
        cancelActiveSleep();
      }
      return { ok: true };
    }

    function takeLastExport() {
      const data = lastExport;
      lastExport = null;
      return data ? { ok: true, ...data } : { ok: false };
    }

    return {
      connectAndLoadDms,
      clearToken,
      startDeleteJob,
      startExportJob,
      togglePause,
      stop,
      getSnapshot,
      takeLastExport,
      _helpers: { cleanTokenInput, dateToSnowflake, validateWebhookUrl, formatTranscriptTxt, splitTextByBytes },
    };
  }

  if (typeof globalThis !== "undefined") globalThis.createApiEngine = createApiEngine;
  if (typeof module !== "undefined" && module.exports) module.exports = { createApiEngine };
})();
