# PRO SECURITY

**Developed by Muhammad Rizwan**

PRO SECURITY is an encrypted password manager for Chrome and Android. The same
encrypted vault works in the Chrome extension and the Android app, with backup
to your own Google Drive.

## Features

- Encrypted vault (master password, PIN and fingerprint unlock on Android)
- Autofill on real login forms only — never on payment, message or search fields
- Generate-password chip only on signup Set/Repeat password fields
- **Free and unlimited** credentials and TOTP (authenticator) codes — no limits, no premium lock
- TOTP code-only option on TOTP fields
- Secure notes with masked secrets
- Save prompt when you type a new credential
- Continue with Google: encrypted backup in your Google Drive app folder,
  synced only when your data changes
- Watchtower-style checks, CSV import, Travel Mode, encrypted sharing
- Auto-lock, clipboard auto-clear, Security Guard checks

## Install — Chrome extension

1. Download the extension zip from the Releases page and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.
4. Click the PRO SECURITY icon, create your vault or Continue with Google
   to restore your backup.

The extension works fully on its own — no desktop app is required.

## Install — Android APK

1. Download `PRO-SECURITY.apk` from the Releases page.
2. Install it (allow install from your browser/files app if Android asks).
3. Open the app, create your vault or Continue with Google to restore.
4. In Settings, set PRO SECURITY as the default autofill service so the
   "Verify to fill login" chip appears on login screens.

This is the first public release. Download the APK, install it, and
create your vault to get started.

## Privacy summary

- Your vault is encrypted on your device. The master password never leaves it.
- Google Drive backup stores only the encrypted vault file
  (`pro-security-vault-backup.json`) in Drive's private app folder.
- No analytics, no ads, no selling of data.
- Full details: [PRIVACY.md](PRIVACY.md)

## Documentation

- [USER-GUIDE.md](USER-GUIDE.md) — mukammal guide Roman Urdu mein:
  install, vault, Google backup, autofill chip, TOTP, notes,
  troubleshooting aur FAQ
- [PRIVACY.md](PRIVACY.md) — privacy policy: data kahan rehta hai,
  Google scopes, permissions, data deletion
- [OWNERSHIP.md](OWNERSHIP.md) — ownership aur copyright detail
- [TERMS.md](TERMS.md) — terms of use
- [SECURITY.md](SECURITY.md) — security model, encryption, honest
  limits, vulnerability reporting
- [CHANGELOG.md](CHANGELOG.md) — version history
  (Extension v2.6.1 · Android v3.3.18)

## Ownership

PRO SECURITY is the original work and property of **Muhammad Rizwan** —
"Developed by Muhammad Rizwan". The extension's DOM autofill system was
created by Muhammad Rizwan himself. Source is published for transparency
and personal review; no license to copy, modify, redistribute, or
rebrand is granted. Full detail: [OWNERSHIP.md](OWNERSHIP.md).

Your vault data is yours: it is encrypted on your device, there is no
PRO SECURITY server, and the developer cannot read or recover it.

## Repository layout

- `extension/` — Chrome extension source (Manifest V3)
- `android/` — Android app source (Flutter UI, native Android autofill)

## License

Copyright © 2026 Muhammad Rizwan. All rights reserved.
See [LICENSE](LICENSE) and [OWNERSHIP.md](OWNERSHIP.md).
