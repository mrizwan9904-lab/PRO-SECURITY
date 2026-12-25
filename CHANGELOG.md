# PRO SECURITY — Changelog

**Developed by Muhammad Rizwan**

## Final release — 26 December 2026

### Chrome Extension v2.6.1 (Final, standalone)

- Extension is fully standalone: no desktop/EXE app is required or
  contacted; dead desktop buttons and native-host errors removed.
- Moved to the dedicated PRO SECURITY Google project; Continue with
  Google (Drive backup/restore) uses the new extension client.
- Drive backup can no longer silently overwrite a different vault;
  conflicts and restore failures are shown clearly.
- Reset no longer erases the vault — it clears only Browser Lock keys.
- Saved passwords are no longer sent to pages without a user action;
  credential actions are blocked on insecure (http) pages.
- Generate-password chip only on signup Set/Repeat/Confirm fields —
  never on login, current-password, payment, OTP, or username fields.
- Auto-lock on by default (15 minutes) for new installs; lock applies
  everywhere, including open vault pages.
- PIN verification enforced consistently, with attempt counting and
  lockout on reveal.
- Storage failures are surfaced instead of false "Saved" messages;
  message handlers no longer hang the UI.
- Import keeps a recovery copy of the previous vault and cannot weaken
  security settings.
- Domain matching fixed for equivalent login domains (e.g. ChatGPT,
  Tuta, Filen, Facebook); cross-origin iframes never receive the top
  site's credential.
- DOM autofill system (created by Muhammad Rizwan) improved: better
  username pairing, shadow-DOM and SPA handling, dropdown placement,
  save-toast de-duplication.

### Android App v3.3.18

- Moved to the dedicated PRO SECURITY Google project (Android client
  registered by package + signing fingerprint); Continue with Google
  Drive backup/restore under the PRO SECURITY name.
- Gboard/keyboard autofill chip fixed: correct inline-suggestion specs,
  strict saved-credential matching rebuilt on unlock, accurate
  "Last autofill check" diagnostics in Settings.
- Filen login chip fixed (login screen no longer misread as signup);
  Tuta/Facebook login chips verified by the developer on device.
- TOTP fields show only "Verify to fill code"; login fields show only
  the login option.
- Field classification hardened: labels/headings no longer hide the
  real focused field; hidden signup forms no longer block login chips;
  payment/message/search fields never receive a chip.
- First public release: download the APK and extension zip from the
  Releases page, install, and create your vault.

### Documentation

- Added USER-GUIDE.md (Roman Urdu), PRIVACY.md, OWNERSHIP.md,
  TERMS.md, SECURITY.md, and this changelog.

## Earlier highlights

- **v3.3.x (Android):** Flutter rebuild with the previous design and
  improved UI/UX; Continue with Google + Drive sync with real
  Synced/Pending/Local status; strict match-metadata so a chip appears
  only for a saved credential; generator fills only classified
  password fields; Notes fixed with masked secrets; fingerprint
  auto-call on open with PIN/master-password fallbacks; verification
  before showing/copying passwords and TOTP codes.
- **v2.5.x (Extension):** save-toast for newly typed credentials;
  username-first login handling; Secure Unlock gate fixes (Enter/click
  always respond, visible errors); native-host error silencing;
  payment/message/search field guards.
- **v3.0–v3.2 (Android):** fresh Flutter app replacing the earlier
  build, same encrypted vault; security-audit fixes merged (secure
  window flags, background key derivation, auth lockout, clipboard
  auto-clear, trash/restore fixes).
- **App Lock removed (Dec 2026):** at the developer's direction, the
  accessibility-based App Lock/DomGuard was removed entirely so autofill
  works cleanly with standard permissions, like mainstream password
  managers.
- **Origins:** PRO SECURITY began as a Chrome extension with
  Muhammad Rizwan's own DOM autofill system, then grew to Android with
  one shared encrypted vault across both.
