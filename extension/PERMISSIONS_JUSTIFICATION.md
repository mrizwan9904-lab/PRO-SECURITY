# PRO SECURITY — Permissions Justification

This document explains why each permission in `manifest.json` is requested. It's written for Chrome Web Store review and for anyone deciding whether to install the extension.

## Chrome permissions

| Permission | Why it's needed |
|---|---|
| `storage` | Stores the encrypted Vault, Notes, Browser Lock settings, and app preferences locally via `chrome.storage.local` / `chrome.storage.session`. Core to the extension's function. |
| `unlimitedStorage` | Vaults with many items, TOTP secrets, and rich-text Notes (including embedded images) can exceed the default `chrome.storage.local` quota. Without this, large vaults/notes would silently fail to save. |
| `clipboardWrite` | Lets "Copy password" / "Copy 2FA code" buttons put a value on your clipboard, with an automatic clipboard-clear countdown afterward. |
| `offscreen` | Runs backup sync (Google Drive / Local Backup Folder) and some cryptographic work in an offscreen document, since a Manifest V3 service worker can be terminated mid-task; keeps long-running or DOM-dependent operations (e.g., File System Access API calls) reliable. |
| `alarms` | Schedules the debounced (15-minute) backup trigger, the 30-minute backup safety-net check, and Browser Lock's auto-lock/scheduled-lock timers. `setTimeout` alone isn't reliable in a service worker that can be suspended. |
| `windows` | Used to open/focus/resize the standalone unlock gate and Dashboard windows, and to lock/re-focus the correct browser window for Browser Lock. |
| `tabs` | Used to open the Dashboard/Vault/Notes as tabs, detect the active tab's URL to match autofill to the current site, and re-focus the unlock screen. Tab content, titles, and browsing activity are not collected or transmitted. |
| `idle` | Detects user inactivity to trigger auto-lock after the interval you configure in Settings. |
| `history` | Used only for the opt-in Browser Lock feature "Delete history on max failed attempts" (`chrome.history.deleteAll()`), a deterrent against someone repeatedly guessing your lock credentials. PRO SECURITY does not read or transmit your browsing history — this permission is used exclusively to *clear* it, and only when you've enabled that setting and the failure threshold is hit. |
| `identity` | Used for Google Sign-In (`chrome.identity`) to connect your Google account for optional Drive backup and to show the connected account in the dashboard. No credentials are handled by PRO SECURITY directly — this uses Chrome's standard OAuth flow. |
| `notifications` | Shows native OS notifications for events like a completed backup, a failed sync, or a Browser Lock alert. |
| `host_permissions: <all_urls>` | Required for the content script (`content.js`) that detects login forms, offers autofill, and prompts to save new/changed passwords on any site you visit — a password manager needs to run on all pages to do this. It runs isolated in a closed Shadow DOM and only acts on form fields on the page you're currently viewing; it does not read other page content, and does not transmit page data anywhere. |

## OAuth scopes (Google Drive backup — optional feature)

| Scope | Why it's needed |
|---|---|
| `drive.appdata` | Lets the extension read/write **only** its own hidden app-data folder in your Drive, to store the encrypted vault backup. This scope cannot see or access any other file in your Drive. |
| `userinfo.email` | Shows which Google account is connected, so you can confirm the right account before syncing. |
| `userinfo.profile` | Shows your name/avatar in the "connected account" UI. |

These scopes are only requested if and when you choose to connect Google Drive from Backup settings — they are never requested at install time or used silently.

## What's deliberately *not* requested

PRO SECURITY does not request `bookmarks`, `downloads`, `geolocation`, `management`, `webRequest`, or any permission that would let it read other extensions, your downloads, or your location — none of these are needed for a password manager and browser lock, and requesting them would only widen the attack surface for no benefit.

## Questions

mrizwan9904@gmail.com — see also `PRIVACY_POLICY.md` for the full data-handling policy.


## Firewall (v2.5.0)
No permissions were added. The Firewall uses only permissions already declared: `tabs` (to read a tab's address change and show the warning page), `storage` (settings, log and in-memory saved-site names), `notifications` (flood alert) and the existing content-script/message channel. It does not use `webRequest` or `declarativeNetRequest`.
