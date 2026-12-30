# Discord DM Deletor (v3.0.0)

Minimal Manifest V3 Chrome extension to delete and back up **your own** Discord DMs directly in the background. **No Discord tab needed.**

## What's Fixed in v3.0.0

- **Reliable deletion engine:** Switched from Discord's flaky `/messages/search` endpoint (which can return `403`, `202`, or empty results on unindexed/new DMs) straight to direct `GET /messages?limit=100` history pagination.
- **Token input cleanup:** Automatically strips surrounding quotes (`"..."`) or `Bearer ` prefix when pasting a token.
- **Keepalive while connected:** Service worker stays awake as soon as you connect so Chrome doesn't drop your in-memory token after 30s of idle time.
- **Delete by default:** Removed the confusing default Dry Run trap (it's inside **Options & backup** if you want it; live deletion still asks for **Confirm** first).
- **Minimal UI:** Collapsed optional filters and backup into one expandable **Options & backup** drawer so the main panel fits cleanly in one view.

## Install

1. Download **`Discord-DM-Deletor-v3.0.0.zip`** from [Releases](https://github.com/workforlayeeque/Discord-DM-Deletor/releases/latest) (`manifest.json` is at the ZIP root — extract once and load directly).
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the extracted folder.

## Usage

1. Click the **DM Deletor** icon, paste your Discord token, and click **Connect**. (The token box clears and hides immediately; token stays in RAM only.)
2. Pick a DM (shows separate **Name** and **Username**).
3. Click **Delete My Messages** → **Confirm**.
4. Open **Options & backup** anytime for Channel ID override, keyword/date filters, delay, limit, dry run, or `.txt`/`.json` webhook/file backup.

## Security & ToS

- Minimal permissions: `sidePanel`, `storage` (UI prefs only), and `https://discord.com/*`.
- Deletes only messages where `author.id === currentUser.id`. Never saves tokens or webhook URLs.
- Automated deletion on a user account technically violates Discord's Terms of Service. Never share your token.
