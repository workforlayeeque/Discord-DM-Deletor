# Discord DM Deletor (v2.1.0)

A Manifest V3 Chrome extension to delete and back up **your own** Discord DMs — with **two modes**:

- **Background API Mode** — **No Discord tab needed.** Runs inside the extension's background worker with a live toolbar badge (`42`, `✓`, `!`), progress bar, ETA, DM picker, keyword & date filters, auto-backup, and full `429 Retry-After` handling. Close the Discord tab (and even the side panel) while it works.
- **UI Mode (No Token)** — Never touches or asks for your token. Deletes directly through Discord's browser UI with **Shift-delete**, Dry Run highlighting, keyword filter, and backup.

## Install in Chrome

1. Download **`Discord-DM-Deletor-v2.1.0.zip`** from the [Releases page](https://github.com/workforlayeeque/Discord-DM-Deletor/releases/latest) (recommended — `manifest.json` is at the ZIP root, so extracting it once gives you the ready-to-load folder with no double nesting).
   - *Alternative:* `git clone https://github.com/workforlayeeque/Discord-DM-Deletor.git`.
   - *(Note: GitHub's **Code → Download ZIP** adds an extra `Discord-DM-Deletor-main/` wrapper folder, which triggers "Manifest file is missing" if you select the outer folder.)*
2. Right-click the ZIP → **Extract All…**
3. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder directly.

## Mode 1: Background API (Close the Tab!)

1. Click the **DM Deletor** toolbar icon to open the side panel on the **Background API** tab.
2. Paste your Discord token and click **Connect & Load DMs**.
   - Held **only in RAM** inside the background worker — never saved to `chrome.storage`, never logged, wiped on **Clear** or when Chrome exits, and sent only to `https://discord.com/api/v9/...`.
3. Pick a DM from the dropdown (or paste a Channel ID).
4. Optionally set **Keyword**, **After / Before dates**, **Delay (ms)** (default `650ms`, min `350ms`), **Max delete**, or check **Backup to webhook before deleting**.
5. Run **Start Dry Run** first to preview the exact count, then uncheck **Dry run**, click **Delete Messages**, and confirm.
6. You can now **close the Discord tab and the side panel** — check the toolbar icon badge or reopen the panel anytime to watch progress, ETA, Pause, or Stop.

**Backup:** Choose `.txt` transcript or `.json` full export, then click **Webhook** (uploads as an attachment to your Discord webhook, auto-splitting under 7 MB) or **Save** (local download).

## Mode 2: UI (No Token)

1. Switch to the **UI (No Token)** tab inside the side panel.
2. Open a DM on [discord.com/channels/@me](https://discord.com/channels/@me) and click **Check**.
3. Run **Start Dry Run** first, then uncheck **Dry run** (leave **Shift-delete** checked to skip confirmation dialogs), click **Delete Messages**, and confirm.
4. Keep Discord in its own visible Chrome window for best speed.

## Expected Speed

| Mode | Delay | Rate | 500 own msgs |
| --- | --- | --- | --- |
| Background API | `650 ms` (default) | `~75–85 msg/min` | `~6–7 min` |
| Background API | `350 ms` (min) | `~110–130 msg/min` | `~4–5 min` |
| UI (Shift-delete) | `800 ms` (default) | `~54 msg/min` | `~9 min` |

Actual speed depends on Discord latency and `429` rate limits (handled automatically).

## Security & ToS

- **Permissions:** Only `activeTab`, `scripting`, `sidePanel`, `storage`, and `https://discord.com/*`. Zero analytics, zero third-party servers.
- **Credentials:** User tokens and webhook URLs are **never** persisted to disk or logged. Never share your token with anyone.
- **Only your messages:** Background API checks `author.id === currentUser.id` on every single delete and skips system messages.
- **Discord ToS:** Automated message deletion on a user account technically violates Discord's Terms of Service. Use at your own risk with reasonable delays.
