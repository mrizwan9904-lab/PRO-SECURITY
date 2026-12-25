# PRO SECURITY Extension v2.6.1 — Final Standalone

Developed by Muhammad Rizwan. Standalone Chrome extension: encrypted vault, autofill, TOTP, notes, Google Drive backup (appDataFolder, ciphertext only). No desktop/EXE app required. DOM autofill system by Muhammad Rizwan.

---

# PRO SECURITY — v2.5.5

## v2.5.5 — Fixed: PIN asked again on Save / login not saved
Report: with a Vault PIN set, adding a password and tapping Save asked for the PIN again and the data did not save. The rule now is: **enter the PIN (or Master Password) once when unlocking; while the session stays unlocked, saving and opening the dashboard never ask again. A locked vault (including after auto-lock) still requires the PIN/Master Password.**
Root causes found and fixed:
- **Popup gate never checked the existing session.** `popup-mini.js` `openGate()` showed the PIN/Master Password prompt on every "Open Full Dashboard" tap, even when the vault was already unlocked in this browser session. It now checks `CHECK_LOCK_STATUS` first and opens straight away while unlocked. Copying a 2FA code keeps its deliberate re-verification.
- **Quick Add save stranded the login when locked.** Tapping "Save Login" in the mini popup while locked only showed "unlock the vault once, then save again" — and unlocking via the dashboard closed the popup, losing everything typed. Save now opens the PIN gate inline, once, and completes that exact save automatically after verification, with the fields untouched. Cancelling keeps the entries and says plainly that nothing was saved yet.
- **Page "Save password" toast dropped the login when locked.** It said "unlock first, then try again" and timed out after 30 s. It now opens the secure unlock gate once and retries the same save automatically on `VAULT_UNLOCKED`, keeping the toast alive meanwhile.
- **Unlock gate re-prompted while already unlocked.** `background.js` `handleOpenVaultUnlockGate()` always opened the gate window, and `vault-unlock-gate.js` always asked, even if the session was already unlocked. Both now check first and simply notify the tab/close.
- **A newly set PIN was never offered.** Creating the vault and saving/updating a PIN (which verifies the Master Password) never recorded "Master Password verified this session", so `isPinUnlockAvailable()` kept refusing the PIN that had only just been set. Both flows now record it truthfully.
- Unchanged: locked state still requires PIN/Master Password, auto-lock/panic/scheduled lock still clear the session key, PIN re-entry window and lockout/CAPTCHA rules are untouched, and no save path was made to work while locked.

## v2.5.4 — Fixed: "Save password" toast not appearing after login
Root causes found and fixed (verified by simulating three login layouts against the old and new `content.js`: old build showed no toast on any; new build shows it on all):
- **"Forgot password?" blocked saving.** The capture check searched the whole form's visible text for "forgot/reset/new password", so almost every real login form (which has a "Forgot password?" link) was treated as a password-reset form and never captured. It now looks only at the form's `action`/`name`/`id` and the page path.
- **Forms without a `<form>` tag (single-page apps) were rejected** unless the password field had `autocomplete="current-password"`. They are now captured.
- **Password-only / multi-step logins were rejected.** Background required a non-empty username, so step-2 "enter password" pages never stashed. The last username typed on the page is now remembered in memory (never written to page storage) and an empty username is accepted.
- **Values are snapshotted at click/submit time** instead of on the next tick, so pages that clear or remove the fields instantly no longer lose the password.
- A second re-check at 7 s covers slow logins/redirects; `showSaveToast` no longer throws if the shadow UI cannot be created.
- Note: the v2.5.3 changelog entry was missing from this file (manifest said 2.5.3, README said 2.5.2).

## v2.5.2 — Firewall address checker explains what it compared against
- "Looks fine" now says how many vault sites the address was compared with, so a clean result is not mistaken for "protection is off" (look-alike warnings only fire for look-alikes of sites that are actually saved in the vault).

## v2.5.1 — Fixed: Firewall tab showed only a thin strip
- `dashboard.css` gives full-height iframe panels (Vault, Generator, Notes, Trash, Browser Lock) special rules (`padding:0; height:100%`) by panel id. The new `#panel-firewall` was missing from those lists, so its frame collapsed to a short strip. Added it to all three rules.

## v2.5.0 — New: Firewall (new dashboard tab, no new browser permissions)
A Chrome extension cannot be an operating-system firewall, so this protects what an extension can: your vault and you from malicious or fake pages. Logic lives in `js/firewall.js` (pure functions, unit-tested), wired into `background.js`; UI is the **Firewall** tab (`firewall.html` / `firewall-panel.js`) and the warning page `firewall-block.html`.
- **Page request guard (message firewall).** Pages' content scripts are now *default-deny*: they may only use the small autofill/save API (the existing `CONTENT_PRIVILEGED_ACTIONS`). Added a 100 KB size cap and per-tab rate limits (e.g. 15 secret fetches/min, 6 gate pop-ups/min). Extension pages are never limited.
- **Flood lock.** If one tab trips the limits 3 times within 10 minutes the vault session is locked, a notification is shown and the event is logged.
- **No autofill on http:// pages.** Saved logins and 2FA codes are never handed to a page that is not HTTPS (localhost/private addresses and your trusted sites excepted). The in-page menu explains why.
- **Address guard.** Your **block list** (sites + subdomains) opens a block page instead of the site. **Look-alike warnings** compare the address with the sites saved in your vault - homoglyph twins (`paypa1.com`), one-letter typos, saved name inside another domain (`paypal-secure-login.com`), saved domain used as a prefix (`paypal.com.evil.net`) - plus punycode and public raw-IP addresses. The warning page offers *Back to safety*, *Continue anyway (this session)* and *Always trust this site*.
- **Trusted sites list**, **address checker** ("what would the Firewall do with this site?"), live **stats** and an **event log** (domain + reason only; never paths, queries or credentials; capped at 200 entries).
- **Privacy:** the saved-site names used for look-alike checks are kept in memory / `chrome.storage.session` only (cleared when the browser closes), never written to persistent storage, so the vault stays zero-knowledge.
- **Honest limits (also shown in the panel):** the address guard acts when a tab's address changes - without the `webRequest`/`declarativeNetRequest` permissions it cannot cancel the very first network request like a network-level blocker; look-alike checks need the vault unlocked at least once per browser session; rate-limit counters live in service-worker memory and reset if Chrome restarts the worker; the block/trusted lists are not yet part of the backup file.
- Verified: 53 unit checks on the decision logic and a 22-check simulation that loads the real `background.js` against a mock Chrome (message guard, rate limit, flood lock, navigation redirects, trust-once, regression of the 2FA gate fix).

## v2.4.30 — Full audit: lost-update fix, 2FA gate hardening, TOTP + generator fixes
Audit scope: syntax of every JS file, tag balance / duplicate IDs / missing references in every HTML page, manifest paths, message actions vs handlers, then a manual review of crypto, vault, TOTP, lock and autofill code. Structural checks were clean; the issues below were real logic bugs.
- **Fixed (data loss): Vault page overwrote newer changes.** `vault.js` re-encrypts its in-memory copy on every save. If the background worker had changed the vault meanwhile (a login auto-saved from the page toast, autofill history, trash restore, a second vault tab), the next save wrote the stale copy back and erased those changes. The page now refreshes its copy whenever the stored vault is changed by anyone else (its own recent writes are recognised and ignored).
- **Fixed (security): 2FA PIN gate (`totp-fill-gate`) was weaker than the vault unlock gate.** It (a) offered the PIN even after the "Master Password every N days / after Chrome restart" window had expired, yet it fully unlocks the vault session; (b) showed the lockout timer but kept evaluating guesses during a lockout; (c) never counted wrong Master Password attempts; (d) had no CAPTCHA. It now uses `isPinUnlockAvailable()`, enforces PIN/MP lockouts before checking, counts MP failures and shows the CAPTCHA after 2 failures - identical to `vault-unlock-gate`.
- **Improved: 2FA fill errors are specific** (expired request, locked vault, invalid secret, not found) instead of one generic "Couldn't fill the code".
- **Fixed: TOTP secrets containing hyphens/spaces** (e.g. `ABCD-EFGH-...`) made `generateTOTP` return `"ERROR"`, which the fill path reported as success while filling nothing. Secrets are normalised first, and the background now returns `BAD_TOTP` if no 6-digit code could be produced.
- **Fixed: random password generator** could lose a required character class in short lengths (it overwrote the first character after moving a letter there). It now only moves a letter to the front. Verified over 80,000 generated passwords: length, all classes and a leading letter always hold.
- **Fixed: passphrase generator** could put its "uppercase letter" on a `-` separator (no uppercase at all). It now picks a letter position. Verified over 66,000 passphrases.
- **Known limitations (not changed):** TOTP codes are always 6 digits / 30 s / SHA-1 (services using 8 digits, SHA-256 or 60 s will show wrong codes); the passphrase generator draws from a 78-word list (about 35 bits) - fine for casual accounts, use Random mode for important ones; the 2FA icon only works on the top-level page, not inside iframes.

## v2.4.29 — Fixed "Couldn't fill the code" (2FA popup) + duplicate lock window on Chrome start
- **Fixed: 2FA autofill popup always said "Couldn't fill the code".** The PIN popup (`totp-fill-gate`) sends `FILL_TOTP_FOR_DOMAIN`, but `background.js` read the tab id/domain from the *sender* - which is the popup window itself, not the website tab. The one-time gate token was stored for the website tab, so the lookup never matched and every fill returned `FORBIDDEN`. For messages from our own extension page, the background now takes the target tab/domain from the request; the one-time gate token plus the live tab-URL re-checks still authorise the fill. Content-script senders are unchanged.
- **Hardened: the 2FA gate token now lives in `chrome.storage.session`** instead of an in-memory Map, so an MV3 service-worker restart while you type the PIN can no longer invalidate it.
- **Fixed: two lock windows opened when Chrome started** (one stayed hidden behind the restored browser and asked for the password again). `lockSequence()` now takes its `isLocking` flag synchronously (before any `await`), releases it in a `finally`, and skips creating a new lock window if one is already open (also survives service-worker restarts). `lock.js` additionally closes any other leftover lock window after a successful unlock.
- **Fixed:** the "no saved windows" unlock path called `chrome.storage.session.remove(callback)` without a key; it now removes `savedWindows` properly.

## v2.4.25 — Tab row rounding matched to the rest of the UI (one consistent design scheme)
- The top nav (`.top-tabs` / `.nav-item`) no longer uses a full stadium/pill shape (999px) — it now uses the same rounded-rect scale the rest of the extension already uses everywhere else: `--ui-radius` (12px) for the bar itself, `--ui-radius-sm` (9px) for each tab, same as buttons and the subnav.
- Removed the decorative gold "rivet dot" end-caps — nothing else in the UI has that ornament, so it was inconsistent.
- Everything else from the last two releases is unchanged: icon-only by default, expand-on-hover, locks open on click, tight single-row spacing, no visible horizontal scrollbar.

## v2.4.24 — Browser Lock settings: unlock method is now 5 direct-pick cards
- **Settings > Browser Lock** no longer has a single "Current unlock method — Manage" button. It now shows all 5 methods as cards — **PIN, Password, Pattern, Fingerprint, TOTP**, in that order — matching the same visual language as the existing stat cards (same `--key-bg`/`--key-border`/`--accent` theme variables, so it automatically matches whichever of the 8 themes is active).
- The currently active method's card is highlighted with an accent border and a small checkmark badge.
- Tapping any card (active or not) opens the same secure popup flow as before — it still requires verifying the *current* credential first — but now jumps straight into enrolling the tapped method afterward instead of landing back on a generic "choose a method" screen.
- The Fingerprint card is automatically greyed out on devices with no fingerprint sensor set up, same detection `lock.html`'s own enroll screen already used (`js/webauthn.js`, now shared by the settings panel too).
- Internal: added a `?method=` param to the `lock.html?flow=reset` popup URL so it knows which card to preselect once verification succeeds; verification itself is never skipped.

## v2.4.23 — Tab row: back to icon-only + hover/click expand, tighter spacing, no scrollbar
- **Restored the icon-only collapse behavior** on the pill-style tab row from v2.4.22: tabs show icon-only by default, expand to reveal their label on hover, and stay expanded ("locked open") once clicked — same interaction as before the pill redesign.
- **Reduced padding/spacing** across the capsule bar and each tab so all 11 tabs comfortably fit in a single row.
- **Removed the horizontal scrollbar** that appeared under the tab row — the capsule now sizes to fit one row and the scrollbar is hidden (kept scrollable as a safety net on very narrow widths, just without a visible scrollbar track).

## v2.4.22 — Top nav redesigned as a single capsule/pill tab row
- **Redesigned.** The Dashboard's top navigation (`.top-tabs`) is now one continuous rounded "pill" bar holding all tabs together, instead of separate bordered nav-groups. The active tab renders as a solid theme-colored filled pill (icon + label in `--on-gold`), matching the reference mockup's look.
- **Removed the icon-only collapse-on-hover behavior** — every tab's label now stays visible at all times inside the capsule, so the row reads the same whether idle or active.
- Purely visual: no panels, `data-panel` routing, JS behavior, or existing theme colors/variables were changed — the pill automatically follows whichever theme (Black Gold, Midnight, Cyber Green, Purple, Red, Light Gold, Orange Metallic, Silver Metallic) is active, since it's built entirely from the existing `--gold` / `--card` / `--border` variables.

## v2.4.7 — Login History now shows what actually changed in the Vault, not just autofills
- **Added.** The Dashboard's "Login History & Unlock/Attempt Log" (Security tab) previously only logged autofill usage ("Used X to fill a login"). It now also logs when a vault item is **added**, **edited**, or **moved to Trash** - e.g. "Added new login "Facebook"", "Updated card "HBL Debit"", "Moved "Old Wifi Password" to Trash". Bulk-delete shows a single combined entry ("Moved 3 item(s) to Trash").
  - This stays fully zero-knowledge: these entries live inside the vault's own encrypted `history` array (`vault.js`'s new `pushVaultHistoryEntry()`) - the exact same array `background.js` already used for autofill entries - so they're only ever readable once the vault is unlocked, never touch a plaintext log, and are capped at 300 entries like autofill history already was.
  - The "Autofills used" stat card on the Security tab still counts only genuine autofill entries (unaffected by the new add/edit/delete entries mixed into the same timeline).
  - "Clear Activity Log" still clears all of it, same as before.

## v2.4.6 — "Change Folder" option next to Local Backup's "Reconnect Access"
- **Added.** When the Local Backup Folder's access has expired (Backup tab → Local Backup Folder → "Folder access expired"), there's now a "Change Folder" button next to "Reconnect Access". "Reconnect Access" re-grants permission to the *same* folder; "Change Folder" opens the folder picker and switches future backups to a *different* folder instead - useful if the original folder was on a drive that's no longer available, renamed, or moved.

## v2.4.5 — Popup UX cleanup + Browser Lock PIN dots bug + Security tab double scrollbar
- **Removed the "Open Pro Notes" icon button from the popup.** It sat next to "Quick Sticky Note" and duplicated the same destination reachable from the Dashboard's Notes tab; "Quick Sticky Note" now fills the full row on its own.
- **New: "Add New Login" quick-add from the popup.** Sits under "Open Full Dashboard", behind the same PIN/Master Password gate. On success it opens the Dashboard straight into the Vault tab with the Add Credentials form already open (`dashboard.html?action=add` → `vault.html?action=add`, consumed once via `AUTO_ADD_MODE`/`window.__pvlOpenAddItemForm`), instead of landing on the vault list first.
- **Fixed: Browser Lock PIN "Manage"/"Reset method" screen always showed 4 dots.** `lock.js`'s `configureVerifyOld()` (the "Verify it's you first" screen reached from Browser Lock Settings → *[Method] — Manage*) hard-coded `maxLen = 4` for PIN verification instead of reading the actual configured `pinLength` from storage, so a 5- or 6-digit PIN always rendered as only 4 dots and made the true final digit invisible. Now reads `pinLength` from `Store`, matching the pattern already used correctly on the main lock screen.
- **Fixed: Security tab (Dashboard) showed two scrollbars.** The embedded Security settings iframe (`settings-panel.html#security`) sat inside a hard-coded `height: 620px` box; once the "Security Level" presets pushed the content taller than that, the iframe grew its own internal scrollbar right beside the Dashboard's real one. The iframe now auto-resizes to its actual content height (`resizeSecurityFrame()` in `dashboard.js`, re-measured via `ResizeObserver` whenever the panel's content changes size), so only the single outer scrollbar remains.

## v2.4.4 — Backup panel silently broken: FORBIDDEN on every Dashboard-only action
- **Root cause found.** `background.js`'s `isExtensionPageSender(sender)` rejected any sender with `sender.tab` set, on the assumption that an extension page's message would never come from a tab. That's wrong for this app's own architecture: Dashboard, Vault, Notes, and the unlock gates all open as full browser tabs, and Chrome populates `sender.tab` for **any** page loaded inside a tab, extension pages included — only the toolbar popup (`popup-mini.html`) truly lacks `sender.tab`. So every message the Dashboard tab sent for an `EXTENSION_ONLY_ACTIONS` action — `DRIVE_GET_STATUS`, `LOCAL_BACKUP_GET_STATUS`, `LOCAL_BACKUP_CONNECT`, `DRIVE_SYNC_NOW`, `LOCAL_BACKUP_SYNC_NOW`, `EXPORT_FULL_BACKUP`, `IMPORT_FULL_BACKUP`, and others — silently came back `{ status: 'FORBIDDEN' }` instead of real data. The Backup panel's UI code treats a status object without a `.connected` field as "unknown," so both the Google Drive Sync and Local Backup Folder sections stayed stuck on their disconnected view (in Drive's case, that view has no button at all) even when actually connected.
- **Fixed**: `isExtensionPageSender()` now trusts based on the sender's `chrome-extension://` URL alone, regardless of whether `sender.tab` is set. `isTrustedContentSender()` already requires an `http(s)` URL, so the two checks remain mutually exclusive — a real content script on a website still can't pass as an extension page, and vice versa.
- This also fixes the same silent-FORBIDDEN failure for any other Dashboard/Vault-tab-initiated action in the same trust tier (e.g. `GET_VAULT_TRASH`, `GET_VAULT_HISTORY`, password-generator calls made from the Vault tab) — not just Backup.

## v2.4.3 — Security review: DOM/XSS audit + missing Privacy Policy files
- **Added `PASSWORD_PIN_POLICY.md`** at the package root — documents the Master Password (8-char minimum, strength meter, offline common-password check), PIN (4–6 digits), Browser Lock credential rules, both escalating lockout schedules (Vault: 5s→30s→2m→15m→1h; Browser Lock: 30s→2m→15m), the 2-failed-attempt CAPTCHA gate, PBKDF2-HMAC-SHA256 (600,000 iterations) key derivation, Recovery Key format, and clipboard/session hygiene defaults — matched exactly to the current code so it can be handed to a reviewer as-is.
- **Added `PRIVACY_POLICY.md` and `PERMISSIONS_JUSTIFICATION.md`** at the package root. Both `dashboard.html`'s in-app "Privacy Policy" section and `README.md` already referenced these files ("see the `PRIVACY_POLICY.md` and `PERMISSIONS_JUSTIFICATION.md` files included with this extension") but they didn't actually exist in the package — the in-app link and Chrome Web Store submission had nothing to point to. Added a full data-handling privacy policy (including a Google API Services "Limited Use" disclosure for the Drive backup scope) and a permission-by-permission justification for every entry in `manifest.json`.
- **Fixed (stored self-XSS via vault item title).** `showUndoToast()` in `vault.js` builds the "Item moved to Trash" toast with `toast.innerHTML = `"${item.title}" moved to Trash``. `item.title` is free-text the user can set to anything, including HTML/script markup, and it was going into `innerHTML` completely unescaped at both call sites (item-detail delete, item-card delete) — unlike every other place in `vault.js` that renders `item.title`, which already runs it through `escapeHtmlPopup()`. A title like `<img src=x onerror=alert(document.cookie)>` would execute inside the privileged vault page (access to `chrome.storage`, the unlocked vault key, `chrome.runtime` messaging, clipboard, etc.) the moment the item was deleted. **Fixed**: both call sites now pass `item.title` through `escapeHtmlPopup()`, matching the vault-list rendering.
- **Fixed (missing postMessage origin check).** `settings-panel.js`'s `window.addEventListener('message', ...)` handler (theme sync + scroll-to-section) was the one message listener in the codebase that didn't check `e.origin` before acting on `e.data`, unlike the equivalent listeners in `dashboard.js`, `vault.js`, and `notes.js`, which all guard with `if (e.origin !== location.origin) return;`. Low practical impact today (the payload only sets a theme attribute or scrolls to an element by id), but it's an inconsistent trust boundary on a page that's reachable as its own tab (`options_ui`, `open_in_tab: true`). **Fixed**: added the same `location.origin` check as the other three listeners.
- **Reviewed, no change needed**: swept all 129 `innerHTML` assignments across the extension for unescaped user-controlled data (vault items, notes, tags, folder names, autofill candidates). Everything else already escapes correctly — `content.js`'s page-injected UI already runs in an isolated Shadow DOM and escapes autofill candidate text; `notes.js` sanitizes rich-text content once at save time via `sanitizeRichHtml()` before it's ever re-inserted; `background.js`'s message boundary already validates `sender.id`/`sender.url` per action tier. No use of `eval`, `new Function`, or `document.write` anywhere in the codebase; all cryptographic randomness correctly uses `crypto.getRandomValues` (the only `Math.random()` calls are cosmetic — lock-screen particles and CAPTCHA visual noise).

## Project structure
- `background.js` — MV3 service worker and privileged message boundary.
- `shared/` — reusable crypto, vault, notes, icons, theme, and password-visibility modules loaded by extension pages and the service worker.
- `js/` — focused utility/service modules (storage, CAPTCHA, TOTP, WebAuthn, local backup, QR).
- `css/` — shared visual/security theme layers.
- Root HTML/JS files — feature entry points for Dashboard, Vault, Notes, Browser Lock, Backup, gates, popup, and sticky notes.
- `data/` — static security data.

## Backup reliability
- Change-triggered backup remains debounced by 15 minutes.
- A 30-minute safety-net alarm now checks connected auto-backup destinations while Chrome is running.
- Content hashing prevents the 30-minute check from rewriting unchanged backups.
- Drive sync is serialized to prevent concurrent sync races.

## v2.3.56 — "Clear Browser Lock log" button didn't clear login-fill entries
- **Bug fix.** The Login History panel merges two sources into one list: the Browser Lock unlock/attempt log (`activityLog` in `chrome.storage.local`) and the Vault's login-fill/autofill history (read via `GET_VAULT_HISTORY`). The "Clear Browser Lock log" button only cleared `activityLog`, so when most or all visible rows were `Used "..." to fill a login` entries (Vault autofill history), clicking the button appeared to do nothing.
- **Fixed**: renamed to "Clear Activity Log" and it now also sends `CLEAR_VAULT_HISTORY` (an existing `background.js` handler that was already implemented but never called from the dashboard) alongside clearing `activityLog`, so the whole list actually empties. Requires the Vault to be unlocked to clear its half of the log, same as any other vault write.

## v2.3.48 — Switch between PIN and Master Password from either unlock screen
- The PIN quick-unlock screen already had "Use Master Password instead". Added the reverse: a "Use PIN instead" link on the Master Password screen, shown only when a PIN is actually configured on this device.
- Switching either direction correctly re-checks and shows/hides that screen's CAPTCHA box based on its own current attempt count (v2.3.47's CAPTCHA gate), so failed-attempt state carries over correctly instead of resetting when you switch methods.

## v2.3.47 — Shadow DOM isolation + offline CAPTCHA against scripted brute-force
- **Shadow DOM isolation for page-injected UI.** The autofill icon, dropdown, and save/update-password toast that `content.js` shows on a visited page were injected directly into the page's own DOM, styled via light-DOM `ppm-*` classes (applied through manifest `content_scripts.css`). A malicious page's own CSS could target those same class names to hide, reposition, or overlay this UI - a real clickjacking risk on a password manager's autofill/save prompts. All three now render inside a single closed Shadow DOM host instead: page CSS/JS can no longer select, read, or restyle anything inside it. `content.css` is now loaded via `web_accessible_resources` and linked inside the shadow root instead of being globally injected. Fixed one related edge case along the way: the "click outside closes the dropdown" listener used `element.contains(e.target)`, which breaks under a closed shadow root's event retargeting - switched to `event.composedPath()`.
- **New: offline CAPTCHA on repeated failed unlock attempts.** Added `js/captcha.js` - a small, fully self-contained CAPTCHA drawn with the Canvas 2D API (distorted characters, noise lines/speckle), no network request or third-party service, consistent with the offline-first design. After 2 wrong attempts (matching where the existing timed lockout also starts escalating past 120s), the relevant screen now requires solving this CAPTCHA before the next credential attempt is even checked - a program that can wait out a timer still can't read a distorted image. Wired into all three unlock surfaces: the quick-unlock gate (PIN + Master Password), the main dashboard (Unlock Vault + PIN quick-unlock), and Browser Lock (PIN/TOTP, password, pattern; fingerprint is left ungated since it can't be meaningfully scripted). This supplements the attempt-lockout from v2.3.46, it doesn't replace it.
- **Bug fix found while wiring this up**: the main dashboard's PIN quick-unlock (`attemptPinUnlock` in `vault.js`) compared the return value of `incrementPinAttempts()` - an object `{ attempts, pinLockoutUntil }` - directly against `MAX_PIN_ATTEMPTS` as if it were a plain number, so the "too many attempts, Master Password required" fallback silently never triggered from this screen. Fixed to read `.attempts`, matching how `vault-unlock-gate.js` already handled it correctly.

## v2.3.46 — Security review fixes: PIN lockout bypass + Master Password now rate-limited
- **Bug fix (PIN lockout bypass)**: `pinLockoutUntil` was being written to storage on every failed PIN attempt (with an escalating 5s → 30s → 120s → 900s → 3600s cooldown) but `getStoredMeta()` never included it in the keys it read back - so `isPinUnlockAvailable()`/`isPinConfigured()` always saw it as `undefined` and never enforced the cooldown. Closing and reopening the quick-unlock popup silently skipped the wait. `pinAttempts` itself was read correctly (so the 10-attempt hard cap still worked), just not the escalating per-attempt cooldown before that cap. Fixed by adding `pinLockoutUntil` to the fetched keys.
- **New: Master Password now has the same attempt-lockout as the PIN.** Previously only Browser Lock (a separate PIN/password gate in `lock.js`) and the quick-unlock PIN had brute-force lockout; the Master Password itself - which unwraps the vault key directly - had no attempt tracking at all, in either the main dashboard unlock or the quick-unlock gate. Added `mpAttempts`/`mpLockoutUntil` with the identical escalating schedule, wired into both unlock paths. Argon2id's per-attempt cost was already a real deterrent, but there was no cooldown or hard cap on top of it.

## v2.3.45 — Local Backup Folder: one-click "Reconnect Access" after Chrome restarts
- **Root cause**: Chrome resets a `FileSystemDirectoryHandle`'s granted write permission back to "prompt" every time the browser fully closes and reopens - this is a Chrome security behavior for the File System Access API, not something an extension can override or persist through. The handle itself (which folder was picked) survives fine in IndexedDB across restarts; only the permission grant is gone. Background auto-sync (`offscreen.js`) already detected this correctly and returned a clear `PERMISSION_DENIED` error, but the dashboard only surfaced that as a plain error alert with no actual way to fix it short of Disconnect + picking the folder from scratch again via Connect.
- **Fixed**: the Backup panel now checks permission on load and, when it's been reset, shows a "Reconnect Access" button in place of "Sync Now". Clicking it calls `requestPermission()` on the *same* stored folder handle from inside the click (a valid user gesture, unlike the background timer), so Chrome's native one-click grant prompt appears for the folder already on file - no re-browsing to find and re-pick the same folder.

## v2.3.44 — TOTP secret extraction now handles "Key: XXX" descriptive exports
- **Bug fix.** `extractTotpSecret()` only recognized a bare base32 secret or a full `otpauth://` migration URI. Some tools export TOTP entries as a single descriptive line instead - e.g. `Authentication Type: totp  Label: ...  Key: BH24YU7GTUAWRS5O  Service: ...  Digits: 6  Time Interval: 30s` - and that whole line was being stored as the "secret" verbatim, which fails base32 validation and shows as a red "ERROR" code in the vault list instead of a working 6-digit code.
- **Fixed**: when the pasted value contains whitespace or a colon (a bare secret never does), the extractor now pulls the value following `Key:` if it looks like a real base32 secret. Bare secrets and `otpauth://` URIs are matched and handled exactly as before - untouched.
- Applies both to manually pasting a TOTP secret into the vault form and to CSV import.
- **Note**: this only prevents the problem going forward. An entry added before this fix (with the descriptive text already stored as its secret) needs its TOTP field re-entered once - open the entry, replace the field with just the key from that "Key: ..." export, and save.

## v2.3.43 — "Continue with Google" now auto-restores an existing Drive backup
- **Behavior change**, following straight from v2.3.42's Restore from Drive button. On a genuinely fresh install (no local vault yet) where "Continue with Google" finds an existing backup already sitting in Drive from a previous install/device, it's now pulled down and restored automatically — no manual "Restore from Drive" click needed. The dashboard reloads straight into the restored vault.
- **Still fully non-destructive** if a local vault already exists on this device: connecting Drive in that case behaves exactly as before (uploads the current local state, never silently overwrites it). The manual "Restore from Drive" button from v2.3.42 stays available for that case, or to re-pull a newer backup on demand.

## v2.3.42 — Fixed: no way to actually restore a Google Drive backup
- **Bug fix.** The `driveRestoreFromDrive()` backend function (pulls the backup down from Drive and imports it, same path as manual file restore) has existed since Drive Sync shipped, but the Backup panel never had a button wired to call it — only "Sync Now" (local → Drive) and the Local Backup Folder "Choose Folder" flow existed. This meant a fresh install with Google Drive connected would show a real, existing Drive backup as if it didn't exist, since nothing in the UI could pull it down.
- **Fixed**: added a "Restore from Drive" button under Google Drive Sync in the Backup panel, next to Sync Now. Same confirmation-modal-then-reload flow as the manual "Restore Backup" file picker — non-destructive to Notes (merged in), but replaces vault + Browser Lock settings on this device with the Drive copy.

## v2.3.41 — "Decrypting your vault…" text under the unlock animation
- The Face ID-style ring + checkmark success animation shown right after Master Password/PIN unlock now has a small subtext underneath: "Decrypting your vault…", visible for the same ~0.9s transition window before the vault content appears. Matches the moment it's describing — vault content actually gets loaded right after this animation finishes.

## v2.3.40 — Fixed: Ordinary Use No Longer Counts as a "Change"
- **Bug fix.** The change-triggered backup (v2.3.36) was watching *every* Browser Lock storage key, including ones that update during normal use rather than a deliberate setting change: `activityLog` (logs every lock/unlock), `failedAttempts`, `totalFails`, `lockoutUntil`, `savedWindows`. This meant simply locking/unlocking the browser — not editing anything — could arm the 15-minute backup timer, and could also make the new Backup Status indicator (v2.3.39) show "pending" indefinitely even with nothing meaningful to back up.
- **Fixed both places**: these five usage-state keys are now excluded from (1) the change-trigger listener and (2) the content hash the Backup Status indicator compares against.
- **Real changes still trigger normally** — vault edits, notes, and actual settings changes (PIN/password, auto-lock timing, scheduled lock, etc.) all still arm the debounce and affect the status as before. Only passive use (viewing the vault, browsing the dashboard, locking/unlocking) is now correctly ignored.

## v2.3.39 — Backup Status Indicator (red/green, with detail)
- **New: "Backup Status" section** at the top of the Backup panel, above Storage Usage. A single dot shows the overall picture at a glance:
  - 🟢 Green — the latest vault/notes/Browser Lock changes are already backed up everywhere that's connected.
  - 🔴 Red — something isn't backed up yet: either an active error/offline state, or a change that hasn't been picked up by the 15-minute debounce yet.
  - Gray — no backup destination connected at all.
- **Per-destination breakdown underneath**, always showing both Google Drive and Local Backup Folder regardless of which one(s) you actually use:
  - Not connected → shown plainly as "Not connected", no color-coded alarm.
  - Connected + up to date → green dot, "Last changes are backed up", plus how long ago it last synced.
  - Connected + pending/error → red dot, the specific reason (e.g. "Waiting for internet connection…", an auth error, or "Newer changes not backed up yet" while the debounce timer is still counting down).
- **How "backed up" is determined**: reuses the same content hash already used for the change-detection/skip logic (v2.3.36) — so this reflects the *actual* vault content, not just whether a sync attempt happened to run recently.
- Refreshes automatically whenever you open the Backup panel, and immediately after any connect/disconnect/Sync Now action for either destination — no manual refresh needed.

## v2.3.38 — No More Error Notification for Plain "No Internet" (Drive)
- **Internet down ≠ a real error anymore.** If a Drive sync attempt fails simply because there's no connection (either detected upfront via `navigator.onLine`, or a network failure mid-request), PRO SECURITY no longer fires the "Backup sync stopped working" notification. Genuine problems that need your attention (expired Google access, permission issues) still notify as before — this change is specifically for plain connectivity.
- **Your data was never at risk either way** — the vault, notes, and settings always live safely in `chrome.storage.local` regardless of Drive's state; only the Drive *copy* is briefly behind while offline.
- **Auto-retries the moment you're back online.** A new `online` listener in the background service worker fires an immediate Drive sync retry as soon as Chrome detects connectivity is restored — no need to wait for your next edit. (Local Backup Folder writes aren't affected, since they don't need internet.)
- **Belt-and-suspenders:** even if that instant retry is missed (e.g. the service worker was asleep), the very next vault/notes/settings change still triggers a retry automatically, exactly as any other previously-failed sync already did.
- The Backup panel's status line still quietly shows "Waiting for internet connection…" if you check it — informational only, never a popup.
- Manually pressing Sync Now while offline now shows a plain "no internet right now, will sync automatically" message instead of a scary "Sync failed" error.

## v2.3.37 — Removed the 30-Minute Periodic Timer (change-triggered only, now)
- **The 30-minute periodic timer is gone.** Auto-backup (both Drive and the Local Backup Folder) is now driven *only* by the 15-minute change-triggered debounce added in v2.3.36 — no more "just because 30 minutes passed" ticks.
- Nothing else changes: the debounce still resets on every new edit (one write, 15 minutes after the *last* change — not per keystroke), a destination with a previous failure still gets retried automatically on the next change, `chrome.alarms` still survives a full browser restart so a pending 15-minute countdown isn't lost, and Manual Sync Now buttons still always force a fresh write regardless of any of this.
- Backup panel wording updated to say "about 15 minutes after you make a change" instead of "every 30 minutes."

## v2.3.36 — Change-Triggered Backup (15-min debounce, on top of the 30-min timer)
- **Faster backups after real edits.** Previously the only trigger was the 30-minute timer. Now, whenever the vault, saved notes, or Browser Lock settings actually change, a one-time 15-minute debounce timer arms itself — if nothing else changes in that window, a backup runs then, well before the next scheduled 30-minute tick.
- **Debounced, not per-edit.** Each further change before the 15 minutes are up simply pushes the timer back another 15 minutes, so typing out a long note (many small saves) still results in exactly one backup write, 15 minutes after the *last* edit — not one write per keystroke/save.
- **Zero added polling.** This listens passively to `chrome.storage.onChanged` for the exact set of keys that make up the backup content (vault, notes/folders, Browser Lock settings) — no extra periodic checking, and it deliberately ignores its own bookkeeping keys (last-synced timestamps/hashes) so it can never re-trigger itself.
- **The 30-minute timer stays as-is**, as a safety net (e.g. if the browser closes before the 15-minute debounce fires) — both timers reuse the same hash-gated `runAutoBackupCycle()`, so all the earlier guarantees still hold: same file every time, silent skip if no destination is connected, and a destination that previously failed is retried automatically.

## v2.3.35 — Local Backup Folder (auto-updating, alongside Google Drive)
- **New: Backup → "Local Backup Folder".** Pick any folder on this device (or an external drive) via Chrome's folder picker, and PRO SECURITY keeps one backup file there updated automatically — no Google account required. Works independently of, and at the same time as, Google Drive Sync.
- **Shared 30-minute auto-backup timer.** Google Drive Sync and the Local Backup Folder now run off one combined background timer instead of Drive having its own: every ~30 minutes, whichever destination(s) are connected get updated — Drive only, folder only, both, or neither (silently skipped, no error shown) if nothing is connected yet.
- **Same file, every time.** Both destinations always overwrite the same single backup file (`pro-security-vault-backup.json`) — no timestamped duplicates pile up in Drive or in the folder.
- **Change-aware auto-sync.** The automatic 30-minute cycle now skips writing to a destination if nothing in the vault/notes/Browser Lock settings has actually changed since that destination's last successful sync — avoids pointless disk/network writes on unchanged data. A destination that previously failed (e.g. permission revoked, token expired) is always retried on the next tick regardless of the data hash, so a fixed problem doesn't have to wait for new data to recover.
- **Manual "Sync Now" buttons are untouched.** Both Drive's and the new Local Backup Folder's Sync Now buttons always force a fresh write, same as before — the change-detection skip only applies to the unattended timer.
- **Survives restarts.** The shared timer re-arms itself on every browser startup if either destination has auto-sync turned on, the same way Drive's did before.
- Implementation note: writing to a local folder needs a real document (the File System Access API isn't available to the background service worker), so local writes are delegated to the existing offscreen document, reusing the same pattern as the secure-clipboard auto-clear feature. The chosen folder's handle is persisted in IndexedDB so it survives browser restarts without re-prompting, as long as its permission is still granted.

## v2.3.26 — Notes: .docx Export Now Matches Editor Formatting
- **Fixed: font-size changes (A− / A+) made in the note editor were completely lost on .docx export.** Word always got the default 11pt regardless of what size the text actually was in the note. The exporter now reads the real rendered font size for every run and writes it into the Word file.
- **Fixed: line spacing didn't match the editor.** The note editor uses 1.65 line spacing at ~11pt body text; the exported document now sets the same 1.65 line spacing and base font size as document defaults, instead of Word's own default (single-spacing, 8pt-after-paragraph Calibri look).
- **Fixed: Heading 1/2/3 sizes and spacing now match the editor's actual heading sizes** (18pt/15pt/13pt with proportional before/after spacing) instead of Word's generic heading defaults, so headings look the same size relative to body text as they do in the note.
- The note's title (top of the exported document) keeps its own larger, fixed size independent of these heading-style changes.

## v2.3.25 — Notes Toolbar: Colors Box Actually Flush Now
- The v2.3.24 fix left a small residual gap. Zeroed out the remaining padding and re-tuned the negative margin so the text-color and highlight-color controls now sit fully flush against each other with no visible seam.

## v2.3.24 — Notes Toolbar: Colors Box Fully Merged
- **Closed the visible gap between the two color swatches inside the "Colors" box.** The text-color and highlight-color controls now sit flush together as one seamless box (no seam/border line or empty space between them), instead of two boxes with a small visible gap.

## v2.3.23 — Notes Toolbar: Tighter Spacing, No More Scrollbar
- **Reduced spacing across the board**: smaller gaps between category boxes, smaller box padding, smaller buttons/selects/color swatches (24px→22px on narrow screens) — the whole toolbar now needs meaningfully less width.
- **Merged the two "Colors" boxes (text color + highlight) into a single visual box** instead of two separate bordered boxes sitting side by side, removing the extra border/padding overhead that was making the row wider than necessary.
- Net effect: the toolbar fits in one line without a horizontal scrollbar on normal window widths; it only appears as a last resort on very narrow windows, using the slim themed scrollbar from v2.3.20.

## v2.3.22 — Notes Toolbar: Bordered Category Boxes, Labels No Longer Overlap
- **Each toolbar category (Font, Text, Colors, Paragraph, Insert & tools) is now a distinct bordered box** with a subtle rounded outline and tinted background, so the categories are visually separated at a glance.
- **The category label now sits in its own reserved space at the top-left of each box**, above the buttons — it no longer overlaps or renders behind the icons/dropdowns like in v2.3.20/21.
- Toolbar is very slightly taller than before to make room for the label row, still a single horizontal line.

## v2.3.21 — Notes Toolbar: Fixed Broken Hover Label
- **Removed the custom group-name hover tooltip added in v2.3.20** — it rendered broken/overlapping text (e.g. "PARAGRAPH" garbled over the paragraph-style button) because it was clipped by the toolbar's horizontal-scroll container.
- Each tool group (Font, Text, Colors, Paragraph, Insert & tools) now uses a plain native `title` attribute instead, so hovering blank space in a group shows a normal, correctly-positioned browser tooltip with the group name; hovering an individual button still shows that button's own tooltip (e.g. "Bold", "Italic") as before.

## v2.3.20 — Notes Toolbar: Compact Fit + Themed Scrollbar
- **Tightened the toolbar layout to avoid/minimize the horizontal scrollbar.** Buttons shrunk 30px→26px, selects narrowed, gaps and group padding reduced, so the full Font/Text/Colors/Paragraph/Insert-&-tools row now needs noticeably less width to fit on one line.
- **Group name labels (Font, Text, Colors, Paragraph, Insert & tools) moved from permanent inline text to a small hover tooltip** above each group — same discoverability, without eating up horizontal space in the row.
- **If the window is still too narrow to fit everything, the scrollbar is now a slim, theme-colored bar** (5px, rounded, matches the app's border color) instead of the default bulky OS scrollbar, so it looks intentional rather than broken.
- Extra-narrow screens (<900px) get an additional size step (24px buttons, narrower selects) to further reduce the chance of scrolling.

## v2.3.19 — Notes Toolbar: True Single-Row Fix
- **Fixed: Notes rich-text toolbar wasn't actually rendering as a single row.** The v2.3.18 compact/categorized toolbar CSS collapsed the two toolbar rows into one flex container (`#richToolbar`) but never overrode the base `.pn-toolbar` rule's `flex-direction: column`, so the tool groups were still stacking vertically instead of sitting side-by-side.
- `#richToolbar` now explicitly forces `display:flex; flex-direction:row; flex-wrap:nowrap; align-items:center`, so all tool groups (Font, Text, Colors, Paragraph, Insert & tools) sit in one horizontal, horizontally-scrollable row as intended.

## v2.3.1 — White Gold Default Theme

- **Changed default theme to White Gold (`lightgold`).** Fresh installs and extension surfaces with no saved theme now open in the white-and-gold design. Users who have explicitly selected another theme keep their saved choice.


## v2.2.7 — Add/Edit Form: Password Generator + Confirm Password
- Add/Edit Credentials form: added an icon-only "Generate password" button next to the Password field, with a hover tooltip and a small popover menu.
- The popover offers two generation modes, matching the on-page autofill generator: **Random Password** (mixed letters/numbers/symbols) and **Passphrase** (memorable dictionary-word phrase).
- Added a new **Confirm Password** field under Password. Generating a password now fills both fields with the same value automatically, so there's nothing to retype.
- Live match/mismatch feedback under Confirm Password (green check / red warning) as you type.
- BUGFIX: Save is now blocked with a clear alert if Password and Confirm Password don't match, preventing a mistyped password from silently being saved.
- Editing an existing login pre-fills Confirm Password with the saved value, so unrelated edits (tags, notes, favorite) aren't blocked by a re-type prompt.
- Standalone Generator tab: added the same Random Password / Passphrase mode toggle, with the character-type checkboxes hidden while in Passphrase mode (they don't apply there).
- Bug audit pass: re-validated JS syntax, HTML tag balance, CSS brace balance, and confirmed no duplicate element IDs across vault.html.

## v2.1.0 Audit Fixes
- Removed remote Google font requests from extension pages.
- Fixed missing Vault Unlock Gate stylesheet reference and restored consistent password visibility controls.
- Replaced remaining clock-diagnostic icon-font fallback with inline SVG.
- Fixed TOTP PIN failed-attempt handling to support progressive lockout state objects.
- Rechecked local references, JavaScript syntax, manifest JSON, TOTP RFC vector and package integrity.

PRO SECURITY v1.6.7 — Trash/UI/icon hardening

## v1.6.5 — Notes Create Bug Fix

- **Fixed: idle auto-lock honored the wrong timeout.** Browser Lock used a hard-coded 60-second Chrome idle threshold, so selecting 5/15/30 minutes could lock after about one minute. The idle threshold now follows the selected setting and updates live when the setting changes.
- **Fixed: startup/update Browser Lock could leave the Password Vault unlocked.** Every actual Browser Lock sequence now clears the vault session key, including startup and update locks.
- **Fixed: subdomain matching could be overly broad.** Credentials saved specifically for `login.example.com` are no longer offered on the broader `example.com`; parent-domain credentials may still match their subdomains.
- **Fixed: TOTP retrieval lacked an origin check.** Toolbar TOTP retrieval now requires the current site domain and uses the same fail-closed matching rule as password-secret retrieval.

## v1.6.2 — New Theme: Orange Metallic

- **New 7th theme: "Orange Metallic"** (Settings → Theme) - a warm, light neutral background (off-white/cream) with a vivid orange accent, inspired by modern fintech-app aesthetics (soft neutral surfaces, a bold single brand color). Applied consistently across the Dashboard, Vault, Notes, Browser Lock screen, the toolbar popup, and the content-script autofill UI.
- **The existing "metallic" gradient treatment** (`css/metallic-theme.css`) already derives its glossy button/card gradients from whichever accent color is active, so buttons and cards in the new theme automatically pick up a soft metallic-orange sheen with no extra per-icon work needed.
- **The orange accent is fully customizable** like every other theme, via the existing Custom Accent Color picker (Settings → Custom Accent Color) - pick this theme as a base, then override the accent to any shade, with automatic contrasting text (see v1.6.1).
- Registered the new theme everywhere a page independently validates the theme name (7 separate files each kept their own small validation list) so it's recognized consistently instead of silently falling back to Light Gold on some pages.

## v1.6.1 — Theme/Contrast Bug Fixes

- **Fixed: sticky note toolbar icons were invisible.** `sticky-popup.css` colored the pin/float-window/more-menu icons with `var(--accent)` - the active THEME's accent color - instead of a color guaranteed to contrast against the note's own background. Whenever the theme's accent happened to be close to the note's color (e.g. a green accent on a green note), the icons rendered essentially the same color as their background and disappeared. Now uses the same dark, always-readable tone (`var(--card-bg)`) every other control in that toolbar already used.
- **Fixed: the "New Note" FAB on the Notes tab could silently do nothing.** If the Password Vault had never been unlocked this session, clicking "Full Note" or "Sticky" would fail deep in the encrypted-write path with no visible feedback - it just looked broken. It now checks the vault's unlock state up front and shows the existing "Notes are locked" screen immediately, and any other unexpected failure now shows a clear error message instead of failing silently.
- **Fixed: Custom Accent Color could make text unreadable across the Vault, Notes, and elsewhere.** Buttons and active-tab styles that render text on top of the accent color (e.g. the Vault's primary buttons, Notes' active filter pills) assumed the accent was always dark enough for light text - which is only true for the built-in themes' hand-picked colors, not an arbitrary custom one. A light or bright custom accent (like the green seen in the screenshots) could make that text nearly invisible. Custom Accent Color now computes a proper contrasting text color (black or white, via WCAG relative luminance) alongside whichever color is picked, and every affected button/tab style was updated to use it.

## v1.6.0

Version bump marking this batch of changes (Tasks removal, Notes encryption, dashboard simplification, and the auto-lock/password-generator bug fixes below) as a stable milestone release.

## v1.5.14 — Password Generator Bug Fix + More Cleanup

- **Fixed: Password Generator was completely missing from the Vault tab.** Its mounting code (`initGeneratorCard()`) looked for a `#genCardHost` container div that didn't actually exist anywhere in `vault.html` - so the generator card silently failed to render every time, with no error. Added the missing container; the compact Generator card (with the dice icon, strength label, and gear/refresh controls) is back at the top of the Vault list.
- **Removed an empty, dead "Notes" heading in Settings** that had no content under it (visible as a heading with nothing following it, right before Theme) - leftover markup from an earlier edit. Removed both the heading and its now-pointless subnav entry.
- **Reordered the Security tab**: Login History & Unlock/Attempt Log now sits at the very bottom, after Security Report and Security Settings, instead of interrupting the flow partway down.

## v1.5.13 — Simpler Dashboard Home + New About Tab

**Home tab simplified:** trimmed from 11 stat cards + a full activity log + a report button all on one scroll, down to 4 cards (Security Score, Saved Passwords, a single combined "Needs Fixing" count, Browser Lock Status), the Needs Attention list, and Recently Used. That's it.

**Moved to the Security tab** (which used to be just a settings iframe): the 4-way Password Health breakdown (Weak / Common-Leaked / Reused / Due for Update), the Browser Lock activity stats (unlocks/fails/autofills/autolocks), the full Login History & Attempt Log, and the "Generate Report" button. The existing Security Level/Vault Security/Lock Authentication/Encryption settings are still there too, now under their own "Security Settings" section at the bottom of the same tab instead of being the only thing on it.

**New About tab:** version number, a short zero-knowledge summary, developer contact, and in-app Privacy Policy + Terms & Conditions sections (full detail in `PRIVACY_POLICY.md` and `PERMISSIONS_JUSTIFICATION.md`, included at the package root) - so that information is reachable from inside the extension itself, not just as files in the package.

## v1.5.12 — Removed the Vault's Own Idle Auto-Lock

- **Removed the Password Vault's separate, precise idle auto-lock** (the `chrome.alarms`-based timer that re-locked just the Vault after N minutes of inactivity, plus the "🔒 Auto-locks in M:SS" countdown added to the Dashboard header in v1.5.7).
- **Browser Lock's own idle-lock is untouched** - the "Lock when idle" setting (Settings → Browser Lock) still works exactly as before, still uses `chrome.idle` to detect system inactivity, and still triggers a full Browser Lock (closes windows, shows the PIN/password screen, and locks the Vault along with everything else) when it fires. Only the Vault's *separate*, faster, alarm-driven relock is gone.
- The Vault now only locks when: Browser Lock triggers (idle, scheduled, panic shortcut, or manual "Lock Browser Now"), or "Lock Vault Now" is used directly from the Security tab.
- Removed the now-unused `GET_AUTO_LOCK_COUNTDOWN` message, the `resetAutoLock()`/`ppmAutoLock` alarm machinery, and the Notes-activity ping (`notes-lib.js`) added in v1.5.11 specifically to keep that alarm honest - none of it has a reason to exist anymore.

## v1.5.11 — Storage Cleanup + Bug Audit

**Storage cleanup:**
- Removed an orphaned `notifyTaskReminders` default that was still being written to `chrome.storage.local` on every install/update even after Tasks was fully removed in v1.5.9.
- Removed unused `pvlIcon()` helper in `icons.js` (defined, never called — every icon insert already embeds the SVG directly).

**Bug fixed — Vault auto-lock timer ignored Notes activity:** Encrypted Notes (Pro Notes, the floating sticky window, Notes trash) read/write `chrome.storage.session` directly for speed rather than going through `background.js`'s message actions. That meant actively reading or editing an encrypted note never reset the Vault's idle auto-lock countdown — the timer kept ticking down in the background and could lock the vault mid-edit even while someone was actively using vault-protected data. Fixed with a lightweight, throttled activity ping from `notes-lib.js` back to the same `resetAutoLock()` heartbeat the rest of the extension already uses.

## v1.5.10 — Notes Are Now Encrypted

Notes were previously stored as plain, readable JSON in `chrome.storage.local` - unlike the Password Vault, which has always been AES-256-GCM encrypted. This closes that gap.

- **Saved notes, the Notes trash, and folder names are now encrypted at rest** with the same AES-256-GCM key as the Password Vault (via the same in-session key already shared between Vault/Lock, `chrome.storage.session`). No second password - Notes simply becomes accessible whenever the Vault is unlocked this browser session, and locked whenever the Vault is.
- **Existing plaintext notes migrate automatically**, the first time they're read with the vault unlocked - no manual export/import needed.
- **Temporary notes stay as they were** (`chrome.storage.session`, memory-only, cleared when the browser fully closes) - deliberately unencrypted since they're already low-risk and short-lived, and this is what keeps "Quick Sticky Note" from the toolbar popup instant with no unlock prompt.
- **"Quick Sticky Note" now checks the vault's unlock state**: if the vault is already unlocked this session, the note saves permanently and encrypted, same as before. If it's locked, the note saves as Temporary instead (with a small notification explaining why) rather than either blocking on an unlock prompt or writing plaintext to disk. It can be converted to a permanent, encrypted note later from within Pro Notes.
- **Pro Notes, the floating sticky window, and the Notes folder in Trash** all show a clear "Notes are locked - unlock the Password Vault" screen when the vault is locked, instead of erroring or showing nothing.
- **Backup & Restore**: exported backups now carry the notes/folder ciphertext directly (same as the Vault's own export) rather than decrypting them - exporting never requires the vault to be unlocked. Restoring a full backup (including vault credentials) replaces notes+folders as a matched set; importing notes without also restoring the vault requires the vault to be unlocked, since merging requires decrypting both sides with the same key. Older (pre-1.5.10) plaintext backups are still supported on import.

## v1.5.9 — Tasks Feature Removed

- **Removed the entire Tasks feature**: the Tasks tab/panel, its Home-screen widget, task reminder notifications and their background alarm system, the onboarding Tour's Tasks step, and all Tasks mentions in Settings and Backup/Restore.
- Deleted `tasks.html`, `tasks.js`, `tasks-lib.js`, `tasks.css`.
- **Trash** is now Password Vault + Notes only (was Vault + Notes + Tasks) — the Tasks folder and its restore/permanently-delete logic were removed from `trash.js`/`trash.html`.
- **Backup & Restore**: exported/imported backup files no longer include a `tasks`/`taskLists` section. Older backups that still have one are simply ignored on import — restoring an old backup won't error out, it just won't bring Tasks back.
- `background.js` no longer imports `tasks-lib.js` or registers any task-reminder alarms/message handlers.

## v1.5.8 — Full SVG Icon System (Material Symbols Removed)

- **Removed the Google Material Symbols web font entirely.** It was being loaded remotely from `fonts.googleapis.com`/`fonts.gstatic.com` on 9 pages, which directly contradicted the old offline-only claim shown in the popup — and would render blank if the person really was offline. All Material Symbols usage is now a hand-drawn inline SVG.
- **New shared icon library:** `icons.js` (`PVL_ICON`), 50+ SVGs (24x24, `stroke="currentColor"`, sized via `.icon-svg { width:1em;height:1em }` so no other layout/CSS had to change) covering every icon previously pulled from the web font — settings, search, trash, tag, key, lock, shield, eye/visibility toggle, star/favorite, checklist, and more. Included on every page that needs it: Dashboard, Vault, Popup, Lock, Notes, Settings, Tasks, and the Welcome/onboarding page.
- **`content.js` (the part that runs on every website you visit) gets its own small self-contained icon set** (`CS_ICON`) instead of depending on `icons.js`, since content scripts can't reach the extension's other files - keeps it fully self-sufficient offline.
- **Replaced every UI emoji used as an icon** (🔑🔒📋🗑️✏️👤💳⚠️★☆👁️📌🪟📄🖍🙂🙈🖼🧩🎉 and others) across Vault, Notes, Tasks, Settings, the onboarding Tour, and the Welcome page with the matching SVG. Genuine content — like the emoji picker inside Notes for your own sticky notes — was deliberately left untouched; only interface icons were converted.
- Dynamic icon swaps (password show/hide toggle, confirm-dialog warning/help icon, favorite star fill) now swap real SVG markup instead of a Material Symbols ligature name.

## v1.5.7 — UI/UX Improvements Pass

- **Undo toast for delete:** moving a login/card/note to Trash (single item, right-click, or bulk-select) now shows a bottom "Item moved to Trash · UNDO" toast for 6s, restoring it in place without a trip to the Trash tab. Nothing changes about Trash's own 30-day retention — this is purely a faster undo path for the "oops" case.
- **Busy state on unlock:** Master Password unlock, Quick PIN unlock, and the popup's PIN re-verify gate all now show a spinner + "Unlocking…" on their buttons while Argon2id key derivation runs, instead of looking frozen for a few hundred ms.
- **"/" search shortcut:** pressing `/` anywhere on the Vault view (when not already typing in a field) jumps focus straight to the search box.
- **Security Score ring:** the Dashboard's Security Score stat is now a circular gauge (green/amber/red by score) instead of a bare percentage.
- **Password age indicator:** vault list items show "Changed Xd/Xmo/Xy ago" under logins that have a tracked `passwordUpdatedAt`.
- **Autofill dropdown context:** when a site has more than one saved login, the autofill dropdown now shows a relative "3d/2mo" age next to each, and the list is sorted most-recently-changed first, making it easier to pick the right one (see the duplicate-login case fixed for the Save/Update prompt in v1.5.6).
- **Auto-lock countdown:** the Dashboard header now shows a live "🔒 Auto-locks in M:SS" readout next to "Lock Browser Now", turning red in the last 60s, sourced from the existing background auto-lock alarm.
- **Density setting:** new Comfortable/Compact toggle in Dashboard > Settings > Density. Compact tightens Vault list-row padding and Dashboard stat-card sizing for people with large vaults who want more on screen at once.
- **Custom accent color:** new color picker in Dashboard > Settings > Custom Accent Color, overriding the active theme's highlight color (`--gold`/`--accent`) across all extension pages via `theme-sync.js`, with a "Reset to Theme Default" button.
- **Accessibility:** added a global `:focus-visible` outline rule across the Dashboard, Vault, and popup UI (and a page-scoped version inside injected content-script UI, so it never leaks onto host webpages) for clearer keyboard navigation.

## v1.5.6 — Save-Password Prompt: "Save as New" Option

- **Changed:** when the auto-save toast detects the typed username already has a saved login for the site (i.e. it's about to offer an "Update"), it now shows two positive actions side by side instead of one: **Update** (overwrite the existing saved password) and **Save as New** (keep the old login untouched and add this as a separate entry) — plus **Ignore**. Previously that case only offered a single "Update" button, which silently overwrote the old password with no way to keep both.
- Added a new background message `SAVE_AS_NEW_LOGIN`, handled by `handleSaveAsNewLogin()`, which always appends a fresh vault item instead of merging into the existing same-username match.
- No change to the plain "new login, no existing match" case — it still shows the original **Save** / **Ignore** pair.

## v1.5.5 — Theme Fix

- **Fixed:** the popup's "Active Site" card stayed solid black in every theme, including White Gold — `--card-2` (its background) was only ever defined in the default Black & Gold theme and never overridden by the other five theme blocks, so it never actually followed the selected theme. Now every theme (Midnight, Cybergreen, Purple, Red, White Gold) defines its own `--card-2`.
- **Fixed:** the same card's border color (`--accent-dim`) was hardcoded to the default theme's gold regardless of which theme was active. It now derives from `--gold` via `color-mix()`, so it automatically follows the current theme (and any theme added later) instead of needing a manual override each time.

## v1.5.4 — Audit Fixes & Font Update

- **Fixed:** vault used to force auto-lock exactly 15 minutes after every unlock regardless of activity, with no setting to change it. Auto-lock now reuses the existing "Idle auto-lock" minutes setting and resets on every vault-touching action, so it only fires after genuine inactivity.
- **Fixed:** triggering Browser Lock (idle timeout, panic-lock shortcut, or scheduled lock) never actually locked the Password Vault's own session — it stayed decrypted behind the lock screen. Locking the browser now always locks the vault too.
- **Fixed:** the `GET_LOGIN_SECRET` autofill domain check failed open if no domain was supplied; it now fails closed.
- **Fixed:** the content-script autofill icon's reposition timer used to run forever per detected field, even after the field left the page — a growing memory/CPU leak on SPA sites (Gmail, chat apps, dashboards) the longer a tab stayed open. It now tears itself down when its field is gone.
- **Fixed:** new vault items (logins/cards/notes) were assigned a plain `Date.now()` id while other paths already jittered it to avoid collisions; items created in the same millisecond could silently overwrite each other. All item-creation paths now use the same jittered id generator.
- **Changed:** UI font updated to Trebuchet MS (with the previous Inter/Segoe UI stack kept as fallback) across all pages.
- See `docs/AUDIT_REPORT.md` for the full audit, including flagged-but-not-yet-applied items (Notes/Tasks are not currently encrypted at rest — three implementation options are laid out there pending a decision).

## v1.5.2 — Stability & UI Hardening

- Fixed the Password Vault floating Add (+) button being rendered as a solid metallic/gold circle with a low-contrast or invisible icon.
- Hardened all Vault FAB geometry, focus states, animation and ARIA state.
- Password generation now uses cryptographically secure random selection with rejection sampling; `Math.random()` is no longer used for generated passwords.
- Added rich-note HTML sanitization to block scripts, event handlers, unsafe URLs and remote image payloads while preserving normal formatting.
- Strengthened local note/task identifiers with Web Crypto randomness.
- Existing Spell Check removal remains in place.

## v1.5.1 — Spell Check Removal

- Removed the Pro Notes spell-check feature and its Settings toggle.
- Disabled native browser spell checking in Full Notes and Sticky Notes.
- Removed the `notesSpellcheck` preference and related runtime messaging.

# PRO SECURITY — v1.4.0

Version 1.4.0 focuses on password usability, theme consistency, Master Password management, and a cross-module UI/security audit.

# PRO SECURITY (merged extension)

This combines **Pro Password Manager** and **Pro Browser Lock** into one extension.

## Latest update

### 1. Multi-select bulk actions
Password Vault now has a "Select" mode (checkbox icon next to the category
filter). While active, each item gets a checkbox and a bulk-action bar
appears with **Add Tag**, **Favorite**, and **Delete** — applied to every
selected item at once, across logins/cards/notes.

### 2. Real duplicate-credential detection
Added a proper "⚠️ Duplicates" filter. A duplicate is defined as **same
username AND same password** — not "same website", since one site can
legitimately have multiple different accounts (exactly the edge case you
flagged). Two accounts on the same site with different credentials are
never flagged; two entries anywhere with the exact same username+password
are. This is separate from the existing "password reuse" metric, which
still tracks the same password used across different accounts (a different,
still-useful signal).

### 3. Full 6-theme system
Replaced the old 2-option (Gold/High Contrast) theme with all 6 themes from
your spec, using your exact color values:
- 🏆 **Black Gold** (default)
- 🌙 **Midnight Blue**
- 💚 **Cyber Green**
- 💜 **Dark Purple**
- ❤️ **Dark Red**
- ☀️ **White Gold** (light mode)

Applied consistently across every surface: dashboard, Password Vault, lock
screen, Browser Lock settings, mini popup, and the 2FA-fill gate. Along the
way, fixed real bugs this surfaced:
- Buttons/selects/inputs in a few places had **hardcoded dark colors**
  (`#0D0D0D`) instead of theme variables - these would have looked visibly
  broken on the White Gold light theme. Fixed everywhere found.
- The **lock screen itself never actually applied the saved theme** - it
  only listened for a `postMessage` that never arrives when it's opened
  directly (which is how it's opened 99% of the time, via the actual lock
  sequence, not through an iframe). It was stuck on Black Gold regardless
  of what was selected. Fixed: it now reads and applies the stored theme
  directly on load, same for the standalone Browser Lock settings page.
- A couple of gradient/key colors were hardcoded to a gold-specific shade;
  switched to `color-mix()` so they adapt to whichever theme is active.
- Added the spec's UI polish: 150-200ms hover transitions and subtle
  elevation on cards/buttons.

## Earlier rounds (still in place)
- TOTP import bug fixed (Proton Pass otpauth:// URIs now parsed correctly).
- Clipboard write/clear fixed (execCommand, not the Clipboard API - offscreen
  documents can't use navigator.clipboard due to focus requirements).
- Clock-drift diagnostic in Security tab.
- Back button on every Vault sub-view.
- Master Password required first each browser session, PIN after.
- CSV/JSON import from other password managers, password-protected backups,
  common-password check, Pattern Lock, PBKDF2 PIN hashing, and more - see
  git history / prior notes for the full list.

## Loading it
1. Go to `chrome://extensions`
2. Enable Developer Mode
3. "Load unpacked" → select this folder

## OTP-field detection significantly broadened
The old detector only matched `autocomplete="one-time-code"` (almost no real
sites set this) or exact-parent groups of single-digit boxes - which is why
the "Fill 2FA code" icon mostly wasn't showing up. Now also matches:
- Any single plain input whose id/name/placeholder/aria-label/class, an
  associated `<label>`, or a nearby heading/paragraph mentions OTP-related
  keywords (otp, 2fa, totp, verification, authenticator, security code,
  passcode, token, mfa) - this is the most common real-world pattern and was
  previously not detected at all.
- Segmented single-digit boxes now group by the nearest shared ancestor that
  doesn't also contain unrelated inputs (not just the exact immediate
  parent), catching more markup variations.
This is a heuristic tuned to favor catching real 2FA fields over avoiding
rare false positives, since the failure mode of a false positive is just
"the icon shows and clicking it says no saved code" - harmless.

## Segmented OTP-box detection fixed (e.g. MEGA's 6-box 2FA field)
Root cause: the detector required the HTML `maxlength="1"` attribute to be
present on each box. Many real segmented-OTP implementations (MEGA's
included) enforce single-character entry via JavaScript instead of ever
setting that attribute, so they were invisible to the old detector - that's
why Gmail-style single-field OTP worked but MEGA's box layout didn't.

Now: if `maxlength="1"` isn't set, it falls back to visual width (a real
digit box is narrow, ~64px or less) as the shape signal, combined with
checking whether the group's container has nearby text matching OTP
keywords (verification, 2FA, authenticator, etc. - e.g. MEGA's own "Two-
factor authentication (2FA)" heading) as a context signal, so it doesn't
accidentally grab unrelated clusters of narrow inputs.

## Dashboard restructured: left sidebar → top tab bar
Per feedback, navigation moved from a left sidebar to a horizontal top tab
bar (Home / Pro Password Vault / Pro Browser Lock / Security / Backup /
Settings), with "Lock Browser Now" always visible on the right. A slim
sub-tab strip below the main tabs shows the relevant sub-items for whichever
tab is active (e.g. Search/Categories/Tags/Import-Export under Password
Vault). The footer moved from the bottom of the old sidebar to a slim bar
across the full width at the very bottom of the window. Home still shows
both Password Manager and Browser Lock stats together, unchanged. The
toolbar icon opens a small popup gate first; once verified, the dashboard
now opens in its own full browser tab (previously a fixed-size popup
window), so the wider layout has room to breathe.

## Bug audit pass
- Removed two unused/redundant manifest permissions (`scripting` - never
  called anywhere; `activeTab` - fully redundant given `<all_urls>` host
  permissions already grants everything it would).
- Removed dead code: `IMPORT_BACKUP` message handler and its function,
  orphaned since the old vault-only "Local Backup File" export/import was
  superseded by the unified Backup tab.
- Fixed a stale code comment (`authMethod` doc comment hadn't been updated
  to include `'pattern'` since Pattern Lock was added).
- Systematically checked: no duplicate function/variable declarations
  anywhere, no cross-file global-scope collisions between shared library
  scripts loaded together on the same page, every element ID referenced in
  JS exists in its HTML, every message action sent has a real handler, no
  inline `<script>` tags (CSP-safe), and all asset references resolve.

## Google Drive Backup Sync — setup required before this works
The Backup tab now has a "Google Drive Sync" section (Connect Google Drive,
Auto-sync, Sync Now, Automatic Drive restore). This uses `chrome.identity` +
Google's own OAuth consent popup — no custom login screen was built, it's
the real Google "Allow access" window, same as any other app.

`manifest.json`'s `oauth2.client_id` is set to the Chrome Extension OAuth
client of the PRO SECURITY Google Cloud project
(`seventh-circle-518821-q5`):
`963774147778-3u4i4qkj53itk7ehp962e13i87s3b1e0.apps.googleusercontent.com`
(public Client ID only — no client secret is used or embedded).
The OAuth consent screen is External / **Testing** (not published yet), so
only the configured test user can sign in with Google until it is published.
For reference, the original setup steps were:

1. Go to console.cloud.google.com, create a project (or use an existing one).
2. Enable the **Google Drive API** (APIs & Services → Library).
3. APIs & Services → OAuth consent screen: set it up in **Testing** mode,
   add your own Google account under "Test users" (no Google review needed
   for personal/unpublished use).
4. Load this extension unpacked (chrome://extensions → Developer mode →
   Load unpacked) and copy its **Extension ID** from that page.
5. APIs & Services → Credentials → Create Credentials → OAuth client ID →
   type **Chrome Extension** → paste the Extension ID from step 4.
6. Copy the generated Client ID into `manifest.json`, replacing
   the generated Client ID (already done in `manifest.json` for v2.6.1).
7. Reload the extension. "Connect Google Drive" will now pop Google's real
   account picker + consent screen.

**What gets uploaded:** the exact same encrypted payload as the manual
"Export All" button — vault ciphertext wrapped by your Master Password's
PBKDF2 key. Google never sees your Master Password or plaintext vault.
It's stored in Drive's hidden `appDataFolder` (the `drive.appdata` scope),
so it won't show up in the user's regular Drive file list.

**Auto-sync:** re-uploads every ~30 minutes via `chrome.alarms` while
turned on, plus once immediately after connecting, plus on-demand via
"Sync Now". It does not sync on every single keystroke/edit — this keeps
API usage minimal and avoids fighting Drive's per-user rate limits.

## v1.5.0 — UX Structure & Navigation Cleanup

- Removed the v1.4.2 CSS-only 3D visual layer across the extension.
- Restored the flatter, faster interface with stable layout positioning.
- Grouped primary navigation into Workspace, Protection, Data, and System.
- Kept the emergency Browser Lock action anchored to the left rail.
- Reduced navigation wrapping and improved keyboard focus states.
- Preserved the centralized theme and metallic system from v1.4.1.


## v1.5.0 — Theme Picker & Settings Cleanup

- Fixed theme picker swatches so each theme displays its own true accent color.
- Black Gold now always shows the gold swatch instead of inheriting the active theme accent.
- Light Gold now uses an explicit gold swatch as well.
- Removed the Language setting and language selector from Settings.
- Removed language preference storage; Browser Lock now uses a single English UI.
- Removed obsolete language/i18n switching code and related tour copy.
- Preserved compact UI, high-contrast typography, theme lighting, centralized theme sync, and click-only FAB behavior.


### v1.6.5 — Sticky + Trash + Metallic UI Fix
- Hardened rich-text sanitization against null parser-body lifecycle races.
- Removed duplicate Trash script loading.
- Applied a consistent metallic visual treatment across all themes and Trash.


## v2.2.1 fixes
- Autofill now dispatches input/change/keyup notifications for site-side validation.
- Password-field overlays use unique field IDs and duplicate initialization protection.
- Generated passwords use conservative common symbols and prefer a leading letter when possible.


## v2.3.50 reliability fixes
- CAPTCHA is mandatory after 3 failed credential attempts and shows a live lockout countdown.
- Google/Drive connection health is checked non-interactively on dashboard startup.
- Drive/local Sync Now now fail clearly when disconnected.
- Re-enabling backup auto-sync performs an immediate sync attempt.
- Local backup permission-check failures now surface the Reconnect Access action.


## v2.3.53 — Global Theme Text Contrast
Dark themes use white UI text; light themes use black UI text across headings, subtitles, labels, controls and descriptions.
