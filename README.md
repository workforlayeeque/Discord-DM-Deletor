# Discord DM Deletor

A self-contained Manifest V3 Chrome extension that deletes **your own messages** in the currently open Discord DM tab through the normal browser UI.

- **100% local:** No external servers, no analytics, no data leaves your browser.
- **No token required:** Never reads, stores, or asks for your Discord token — it clicks Discord's own message actions menu and confirmation dialog.
- **Safe defaults:** Starts in **Dry Run** mode so you can verify what it matches before deleting anything.

## Install in Chrome

1. Clone or download this repository (`git clone https://github.com/workforlayeeque/Discord-DM-Deletor.git`).
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the cloned/extracted `Discord-DM-Deletor` folder.

## How to Use

1. Open [Discord Web](https://discord.com/channels/@me) and navigate to the DM you want to clean.
2. Click the **DM Deleter** extension icon in the Chrome toolbar to open the side panel.
3. Click **Check Page** to confirm the chat name, visible messages, and your detected display name.
4. *(Recommended)* Run with **Dry run** checked first — matched messages are outlined in yellow and logged without being deleted.
5. Uncheck **Dry run**, click **Delete Messages**, and confirm.
6. Keep the Discord tab visible while it runs (Chrome throttles background tabs). You can **Pause/Resume** or **Stop** at any time.

## Notes

- **Group DMs / servers:** Keep **Allow group DMs / server channels** off for 1-on-1 DMs. If enabled, fill in **Your display name / username** so it strictly skips everyone else's messages.
- **Rate limits & ToS:** Automated deletion on a user account technically violates Discord's Terms of Service. Keep the delay at **1500ms or higher** (default is `1500ms` + random jitter).
- **Layout changes:** If Discord updates its UI selectors and menus fail to open, the extension automatically stops after 5 consecutive failures.
