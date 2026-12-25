# PRO SECURITY — Privacy Policy

**Effective date:** 26 December 2026
**Developer / Owner:** Muhammad Rizwan
**Applies to:** PRO SECURITY Chrome extension (v2.6.1) and PRO SECURITY
Android app (v3.3.18)

PRO SECURITY is an offline-first, zero-knowledge password manager. There
is **no PRO SECURITY server**. The developer does not receive, store, or
have any way to read your passwords, notes, or master password.

## 1. What stays on your device

| Data | Where it lives | Sent anywhere? |
|---|---|---|
| Master password / PIN | Nowhere. Used briefly in memory to derive the encryption key, then discarded. Never written to disk in plain form. | No |
| Vault items (logins, TOTP secrets) | Encrypted storage on your device (browser local storage / app private storage), AES-256-GCM encrypted | No — unless you enable Google Drive backup (encrypted file only) |
| Secure notes | Same encrypted vault on your device | Same as above |
| Trash (deleted items, limited retention) | Encrypted, same vault | Same as above |
| Settings (auto-lock, clipboard timing, lock options) | Local storage on your device | No |
| Autofill diagnostics ("Last autofill check") | Local storage on your device — app/field type and result only, never field contents or passwords | No |

Your master password and PIN are **never transmitted anywhere** and
cannot be recovered by the developer. If you forget the master
password, the vault cannot be opened by anyone.

## 2. Google Drive backup (optional, off unless you connect)

If you choose **Continue with Google**, PRO SECURITY stores one file,
`pro-security-vault-backup.json`, in your own Google Drive private
app folder. Key facts:

- The file contains **ciphertext only** — your vault encrypted with a
  key derived from your master password. Google cannot read your
  passwords from it. The developer cannot read them either.
- The app folder is private to PRO SECURITY. The app cannot see, list,
  or touch any other file in your Drive.
- Backup happens **only when your data changes**, not continuously.
- If Drive already holds a backup of a *different* vault, the app will
  not silently overwrite it; it stops and tells you.
- Signing out of Google in the app stops backup. Your local vault keeps
  working offline.

### Google scopes used, and why

| Scope | Purpose |
|---|---|
| `drive.appdata` | Read/write the single encrypted backup file in the private app folder. Nothing else in your Drive is accessible. |
| `userinfo.email` | Show which Google account is connected, so you can confirm backup goes to the right account. |
| `userinfo.profile` | Show the connected account name/avatar in the app, for the same confirmation purpose. |

PRO SECURITY's use and transfer of information received from Google
APIs adheres to the
[Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy),
including the Limited Use requirements. Google account information is
used only to display the connected account inside the app; it is not
sold, shared, or used for advertising.

## 3. What PRO SECURITY never does

- No analytics, tracking, telemetry, or crash reporting that sends your
  data anywhere.
- No ads. No sale or sharing of personal data. No data brokers.
- No password is ever sent to any server. The only network activity is
  the optional Google Drive backup you explicitly enable, plus Google
  sign-in itself.
- Autofill offers a credential only on a real login form for the exact
  site/app where you saved it — never on payment, card, message, or
  search fields, and never where no credential is saved.
- The Generate-password chip appears only on signup Set/Repeat password
  fields, never in a username field.

## 4. Browsing / on-screen context

To do its job, PRO SECURITY reads limited context **on your device
only**, and never collects or transmits it:

- **Current site/app identity** (domain or app package) — to match
  autofill suggestions to the login form in front of you.
- **Form field types** (username, password, TOTP, payment, message,
  search) — to decide whether a chip may appear at all. Field contents
  you type are used only for the save prompt on your device.
- **Idle state** — to auto-lock the vault after inactivity.

## 5. Permissions explained

### Chrome extension

| Permission | Why it is needed |
|---|---|
| `storage`, `unlimitedStorage` | Store the encrypted vault and settings locally. |
| `identity` | Continue with Google sign-in for Drive backup. |
| `alarms`, `idle` | Auto-lock timing and lock on inactivity. |
| `clipboardWrite` | Copy a password/code when you tap copy; auto-cleared after a few seconds. |
| `notifications` | Show save/backup status messages. |
| `tabs` | Open/focus the dashboard and unlock screens. Tab titles/URLs are not collected. |
| `history` | Only for the opt-in Browser Lock feature that clears history after repeated failed unlock attempts. History is not read or transmitted. |
| `offscreen` | Background cryptographic/backup work without a visible window. |
| Host access (`<all_urls>`) | Autofill must work on the login page of any site where you saved a credential. Page content is processed locally and never transmitted. |

### Android app

| Permission | Why it is needed |
|---|---|
| Autofill service (`BIND_AUTOFILL_SERVICE`) | Show the "Verify to fill login/code" chip on login screens you choose. |
| `USE_BIOMETRIC` | Fingerprint unlock and verification before showing/copying a password or TOTP code. |
| `INTERNET` | Google sign-in and Drive backup only. |
| `CAMERA` | Scan a TOTP QR code when you add one. No photos are taken or stored. |
| `POST_NOTIFICATIONS` | Backup/save status notifications. |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | Keep autofill reliable on phones that aggressively kill background services. |

A permission-by-permission breakdown for the extension is also included
in `extension/PERMISSIONS_JUSTIFICATION.md`.

## 6. Data deletion

- **Delete an item:** it moves to Trash inside the encrypted vault and
  is permanently removed after the retention period, or immediately if
  you empty the Trash.
- **Delete everything on a device:** uninstall the app / remove the
  extension, or clear its storage. The local vault is gone with it.
- **Delete the Drive backup:** sign out of Google in the app to stop
  backup, and delete the app's data from your Google Account's
  third-party access / Drive app-data management. Because the backup is
  ciphertext, deleting it removes the only copy the app could restore
  from — make sure you no longer need it.
- The developer holds no copy of your data, so there is nothing for the
  developer to delete on request — deletion is entirely in your hands,
  by design.

## 7. Children

PRO SECURITY is a general-purpose password manager, not directed at
children under 13, and it does not knowingly collect any personal data
from anyone, including children. The vault contents are chosen and
controlled by the user on their own device.

## 8. Security summary

- Vault encryption: AES-256-GCM with a key derived from your master
  password using a deliberately slow key-derivation function
  (PBKDF2-HMAC-SHA256 with a high iteration count; Argon2id in the
  extension's current scheme).
- Auto-lock, clipboard auto-clear, verification before revealing or
  copying secrets, and strict autofill matching reduce everyday risk.
- Full model and its honest limits: [SECURITY.md](SECURITY.md).

## 9. Changes to this policy

If this policy changes, the updated version will be published with the
app/extension release and the effective date above will change. Material
changes to how data is handled will be noted in the changelog.

## 10. Contact

Questions about this policy: contact the developer, **Muhammad Rizwan**,
through the email shown in the app's Settings / About section
("Developed by Muhammad Rizwan").
