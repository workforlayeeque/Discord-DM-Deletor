# Discord DM Deletor

A self-contained Manifest V3 Chrome extension that deletes **your own messages** in the currently open Discord DM tab through the normal browser UI — with **Shift-delete**, fast skip handling, and optional **conversation backup** (Discord webhook or local `.txt`).

- **No user token required:** Never reads, stores, or asks for your Discord token — it clicks Discord's own message actions menu.
- **No hidden network calls:** Only makes a request if you explicitly paste a `https://discord.com/api/webhooks/...` URL and click **Send to Webhook** (webhook URLs are never saved to storage).
- **Safe defaults:** Starts in **Dry Run** mode so you can verify what it matches before deleting anything.

## Install in Chrome

1. Download **`Discord-DM-Deletor-v1.1.0.zip`** from the [Releases page](https://github.com/workforlayeeque/Discord-DM-Deletor/releases/latest) (recommended — `manifest.json` is at the ZIP root, so extracting it once gives you the ready-to-load folder with no double nesting).
   - *Alternative:* `git clone https://github.com/workforlayeeque/Discord-DM-Deletor.git`.
   - *(Note: GitHub's **Code → Download ZIP** adds an extra `Discord-DM-Deletor-main/` folder inside, which causes "Manifest file is missing" if you select the outer folder.)*
2. Right-click the ZIP → **Extract All…**
3. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the extracted folder directly.

## How to Use

1. Open [Discord Web](https://discord.com/channels/@me) and navigate to the DM you want to clean.
2. Click the **DM Deletor** extension icon in the Chrome toolbar to open the side panel.
3. Click **Check Page** to confirm the chat name, visible messages, and your detected display name.
4. *(Optional)* Back up the conversation first via **Send to Webhook** (uploads a `.txt` transcript attachment to your Discord webhook, splitting cleanly under 7 MB if huge) or **Save .txt** (local download).
5. *(Recommended)* Run with **Dry run** checked first — matched messages are outlined in yellow and logged without being deleted.
6. Uncheck **Dry run**, leave **Shift-delete** checked to skip confirmation dialogs, click **Delete Messages**, and confirm.
7. Keep Discord in its own visible Chrome window for max speed. You can **Pause/Resume** or **Stop** at any time.

## Expected Speed (v1.1.0, Shift-delete on)

Simulated 1,000-message DM (50/50 split, 20 lazy-loaded pages, 80ms delete latency):

| Delay setting | Rate | 1,000 total msgs (~500 mine) |
| --- | --- | --- |
| `300 ms` (min) | `~108 msg/min` | `~4m 30s` |
| `600 ms` | `~67 msg/min` | `~7m 15s` |
| `800 ms` (default) | `~54 msg/min` | `~9m 5s` |
| `1500 ms` | `~32 msg/min` | `~15m 21s` |

Dry run on 1,000 messages takes `~38 s`. Actual runs depend on Discord's latency and rate limits.

## Notes

- **Group DMs / servers:** Keep **Allow group DMs / server channels** off for 1-on-1 DMs. If enabled, fill in **Your display name / username** so it strictly skips everyone else's messages.
- **Rate limits & ToS:** Default delay is `800ms` (min `300ms`). Lower delays delete faster, though Discord may rate-limit (`429`) and the extension automatically backs off on failures. Automated deletion on a user account technically violates Discord's Terms of Service.
- **Layout changes:** If Discord updates its UI selectors and menus fail to open, the extension automatically stops after 5 consecutive failures.
