# Discord DM Deletor (v2.2.0)

A single-screen Manifest V3 Chrome extension to delete and back up **your own** Discord DMs directly in the background. **No Discord tab needed** and you can tab out or close the side panel while it runs.

## Highlights

- **Single-screen Background API:** Runs in the extension's MV3 service worker with a live progress bar, ETA, and toolbar icon badge (`42`, `OK`, `!`).
- **Hidden token handling:** Paste your token once into a masked `password` box. It clears immediately on connect, stays **strictly in RAM**, is never saved to storage, never logged, and never sent anywhere except `https://discord.com/api/v9/...`. Once connected, the token box is hidden completely.
- **Separate Name & Username display:** Dedicated slots for **Your Name / Your Username** and **Person Name / Username** (or **Group Name / Members** for group DMs).
- **Accessible XIAS-based UI:** Custom keyboard-navigable listboxes (no native `<select>`), WCAG 2.2 AA contrast verified, dark scrollbars, inline SVG icons, and `prefers-reduced-motion`.
- **Filters & Backup:** Keyword, **After / Before** dates, **Delay (ms)** (`650ms` default, `350ms` min), **Max delete**, **Dry run**, `.txt` / `.json` export (local save or Discord webhook, auto-split under 7 MB), and **Backup to webhook first** (aborts deletion if backup fails).

## Install in Chrome

1. Download **`Discord-DM-Deletor-v2.2.0.zip`** from the [Releases page](https://github.com/workforlayeeque/Discord-DM-Deletor/releases/latest) (recommended: `manifest.json` sits at the ZIP root so extracting once gives you the ready-to-load folder with no double nesting).
   - *Alternative:* `git clone https://github.com/workforlayeeque/Discord-DM-Deletor.git`.
2. Right-click the ZIP → **Extract All…**
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the extracted folder.

## How to Use

1. Click the **DM Deletor** icon in Chrome's toolbar.
2. Paste your Discord token and click **Connect & Load DMs**. (The box hides and clears itself immediately.)
3. Pick a DM from the dropdown (or paste a Channel ID).
4. Set optional filters or webhook backup, run **Start Dry Run** first to check the count, then uncheck **Dry run**, click **Delete Messages**, and confirm.
5. You can now tab out, minimize, or close the Discord tab and side panel. Click **Disconnect** anytime to wipe the token from RAM.

## Permissions & Security

- **Minimal permissions:** `sidePanel`, `storage` (UI preferences only), and `https://discord.com/*`. No content scripts injected into web pages.
- **Own messages only:** Verifies `author.id === currentUser.id` on every delete and skips system messages.
- **ToS note:** Automated message deletion on a user account technically violates Discord's Terms of Service. Never share your token.
