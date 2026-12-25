# PRO SECURITY — Security Model

**Developer / Owner:** Muhammad Rizwan
**Versions:** Extension v2.6.1 · Android app v3.3.18

This document explains how PRO SECURITY protects your vault, what it
deliberately does not do, and how to report a security problem.

## 1. Zero-knowledge design

- There is **no PRO SECURITY server** and no developer account system.
- Your master password never leaves your device. It is used briefly in
  memory to derive the vault key and then discarded.
- The developer cannot read, reset, or recover your vault. This is by
  design, not a missing feature.

## 2. Encryption

- Vault contents (logins, TOTP secrets, secure notes, trash) are
  encrypted with **AES-256-GCM** (authenticated encryption — tampering
  with the ciphertext is detected).
- The vault key is derived from your master password with a
  deliberately slow key-derivation function: **PBKDF2-HMAC-SHA256 with
  a high iteration count** (600,000 iterations in the current Android
  scheme; the extension's current scheme uses **Argon2id**), with a
  random salt per vault. Slow derivation makes password guessing
  expensive.
- The same encrypted vault format works in the extension and the
  Android app, so both can use one Google Drive backup.

## 3. Google Drive backup

- Optional. When enabled, only the **encrypted** backup file
  (`pro-security-vault-backup.json`) is stored, in your Drive private
  app folder (`drive.appdata` scope). The app cannot access any other
  Drive file.
- Backup runs only when data changes. A backup belonging to a
  different vault is never silently overwritten.
- Google sign-in tokens are kept in memory for the session, not written
  into the vault or logs.

## 4. Unlock and verification rules

- Opening the app: fingerprint is called automatically (Android); PIN
  is the fallback; master password is required if PIN fails or after
  lockout.
- Showing or copying a password or TOTP code requires verification
  (fingerprint/PIN) first. TOTP codes hide again after viewing.
- Tapping an autofill suggestion requires verification before anything
  is filled.
- Auto-lock (default 15 minutes in the extension) and clipboard
  auto-clear (seconds) limit exposure on an unattended device.
- Repeated failed PIN attempts are counted and lead to lockout,
  after which the master password is required.

## 5. Autofill safety rules

These rules are strict and are not user-configurable:

- A chip appears **only** on a real login form, and **only** when a
  credential is saved for that exact app/site.
- **Never** on payment, card, IBAN/account, message/compose, or search
  fields.
- The Generate-password chip appears **only** on signup Set/Repeat
  password fields — never on a username field, never on login/current
  password fields — and a generated password is never pasted into a
  username field.
- On a TOTP/authenticator field, only the **code** option appears; on
  login fields, only the **login** option appears.
- Cross-origin iframes never receive the top site's credential.
- Saving a newly typed credential is offered via a save prompt; the
  typed password is not sent anywhere.

## 6. Honest limits

- **Master password forgotten = vault lost.** No recovery, no backdoor.
- **PIN weakness:** the PIN convenience unlock means a copy of the
  encrypted data taken from a stolen device/browser profile could be
  attacked offline against a 4–6 digit PIN far faster than against a
  strong master password. Use a **6-digit PIN** and a strong master
  password, and keep your device/profile protected.
- **Unlocked device:** malware or a person using your already-unlocked
  device can misuse an unlocked vault. Auto-lock and verification
  reduce, but do not eliminate, this risk.
- **Browser Lock** (extension) is a screen lock, not encryption of the
  whole browser profile.
- **Security Guard** checks vault health (weak/reused/old passwords).
  It is honestly **not an antivirus**.
- Screenshots inside the Android app are blocked by default; if you
  enable "Allow screenshots", you accept that risk. Never share
  screenshots showing passwords or your PIN.

## 7. What is never in this repository

- No signing keystore or keystore password. Official builds are signed
  with Muhammad Rizwan's private key, kept outside this repository.
- No client secrets, API keys, or user data. Public OAuth Client IDs
  in the code identify the app to Google; they are not secrets.

## 8. Reporting a security problem

If you find a vulnerability in PRO SECURITY:

1. Do **not** post it publicly with exploit details before reporting.
2. Contact **Muhammad Rizwan** through the email shown in the app's
   Settings / About section, with: affected version (extension/Android),
   steps to reproduce, and impact. Do not include your real passwords
   or vault file.
3. Allow reasonable time for a fix before public disclosure. Reports
   made in good faith are appreciated and will be credited with your
   permission.

Please do not test against other people's devices, accounts, or data.
