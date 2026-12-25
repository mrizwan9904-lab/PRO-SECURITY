# PRO SECURITY — Privacy Policy

**Last updated:** September 2, 2026
**Developer:** Muhammad Rizwan — mrizwan9904@gmail.com

## Summary

PRO SECURITY is an offline-first, zero-knowledge password manager and browser-lock extension. There is no PRO SECURITY server. Nothing you store in the extension — your Master Password, PIN, vault items, notes, or Browser Lock settings — is ever transmitted anywhere by the extension itself. Everything is encrypted (AES-256-GCM, Argon2id key derivation) and kept in your browser's local storage on your own device.

The only network activity the extension ever performs is the one you explicitly turn on: syncing your own already-encrypted backup file to your own Google Drive account.

## What data PRO SECURITY handles, and where it lives

| Data | Where it's stored | Sent anywhere? |
|---|---|---|
| Master Password / PIN | Nowhere — used for a moment in memory to derive an encryption key via Argon2id, then discarded. Never written to disk in any form. | No |
| Vault items (logins, cards, TOTP secrets) | `chrome.storage.local` on your device, AES-256-GCM encrypted | No, unless you turn on Google Drive backup (see below) |
| Secure Notes | `chrome.storage.local` on your device, encrypted with the same vault key | No, unless you turn on Google Drive backup |
| Browser Lock settings (PIN/password/pattern hash, lock schedule) | `chrome.storage.local` on your device | No |
| Trash (30-day retention) | `chrome.storage.local`, encrypted, same as the live items | No |
| Activity/autofill log | `chrome.storage.local` on your device | No |
| Local Backup Folder | A folder you pick on your own filesystem, via the File System Access API | No — this is a local, on-device write, not a network request |
| Encrypted Google Drive backup (optional) | Your own Google Drive account, in a hidden "app data" folder not visible in your normal Drive file list and not accessible to other apps | Yes, only if you enable this feature, and only the already-encrypted backup blob — never plaintext |
| Google account name/email/avatar (optional) | Read once via Google Sign-In to show "connected as ___" in the dashboard; not stored on any PRO SECURITY server (there isn't one) | Only to Google, as part of standard OAuth sign-in |

## Browsing data

PRO SECURITY reads limited, narrowly-scoped browsing context to do its job, and never collects or transmits it:

- **Current tab's URL/domain** — read to match autofill suggestions to the site you're on, and to link sticky notes to a page. Not logged or sent anywhere.
- **Browsing history** — the `history` permission is used only to optionally clear your browser's history on repeated failed unlock attempts (an opt-in Browser Lock security feature, "Delete history on max failed attempts"). PRO SECURITY does not read, collect, or transmit your browsing history.
- **Tabs** — used to open/focus/lock relevant windows (e.g., re-focusing the unlock screen, opening the Dashboard as a tab). Tab titles/URLs are not collected or transmitted.
- **Idle state** — used only to trigger auto-lock after inactivity.

## Google Drive sync — Limited Use disclosure

If you connect Google Drive, PRO SECURITY's use and transfer of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements:

- Only the `drive.appdata` scope is used to read/write your encrypted backup file, confined to a hidden app-data folder Google reserves for this extension. PRO SECURITY cannot see or touch any other file in your Drive.
- `userinfo.email` / `userinfo.profile` are used only to show which Google account is connected in the UI.
- Data obtained from Google APIs is never sold, never shared with third parties, never used for advertising, and never used to train any AI/ML model.
- No human at PRO SECURITY reads your Drive data. There is no server in between — sync happens directly from your browser to your Google account.

## What PRO SECURITY does not do

- No server that could receive, store, sell, or leak your data — there isn't one.
- No ads, no ad tracking, no analytics SDKs, no third-party trackers of any kind.
- No sale or sharing of user data with third parties.
- No use of your data to train AI or machine-learning models.
- No collection of browsing history, health, financial, or other sensitive personal data beyond what's described above.

## Data retention and deletion

Vault items, notes, and Browser Lock settings stay on your device until you delete them (they pass through a 30-day Trash first) or uninstall the extension, which removes all locally stored data. If you've enabled Google Drive backup, deleting the backup from the Backup panel — or disconnecting the Google account — removes the encrypted file from your Drive's app-data folder. Because PRO SECURITY is zero-knowledge, deleted or forgotten data (e.g., a lost Master Password with no Recovery Key saved) cannot be recovered by the developer.

## Children's privacy

PRO SECURITY is not directed at children and does not knowingly collect personal information from children.

## Changes to this policy

If this policy changes, the "Last updated" date above will change and, for material changes, the in-app Privacy Policy section (Dashboard → About) will be updated accordingly.

## Contact

Questions about this policy or your data: **mrizwan9904@gmail.com**

See also `PERMISSIONS_JUSTIFICATION.md` in this package for a permission-by-permission breakdown of why each Chrome extension permission is requested.


## Firewall log (v2.5.0)
The Firewall keeps a local event log (at most 200 entries) with the time, the website name (host only), and a reason code, plus a few counters. It never records page paths, search queries, passwords or page content, is never transmitted anywhere, and can be cleared at any time from Dashboard > Firewall. Website names saved in your vault are compared with visited addresses to detect look-alike phishing sites; those names are held in memory/session storage only and are cleared when the browser closes.
