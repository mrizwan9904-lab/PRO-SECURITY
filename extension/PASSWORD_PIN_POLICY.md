# PRO SECURITY — Password & PIN Policy

**Last updated:** September 2, 2026

This document describes the rules PRO SECURITY enforces around your Master Password, PIN, and Browser Lock credentials, and the cryptography behind them. It's written to match the current code exactly, so it can be handed to a reviewer or a security-conscious user as-is.

## 1. Master Password (unlocks the Vault)

- **Minimum length: 8 characters.** Enforced on both initial setup and "Change Master Password."
- **Strength meter, not a hard rule beyond the minimum.** Every keystroke is scored 0–100 based on length, character variety (lower/upper/digit/symbol), and penalties for all-letters, all-digits, repeated characters (`aaa`, `111`), and common patterns (`123`, `password`, `qwerty`, `admin`, `letmein`, `welcome`, etc.). Shown as Very Weak / Weak / Fair / Strong / Very Strong. You can still choose a weak password past the 8-character floor — the meter is a nudge, not a block, since a hard complexity mandate would just push people toward `Password1!`-style patterns that satisfy the rule without being memorable or actually stronger.
- **Offline common/leaked-password check.** New passwords are checked against a bundled, truncated SHA-256-hashed list drawn from the well-known SecLists "10k most common passwords" set — entirely on-device, no network call, and not a live Have I Been Pwned lookup (that would mean sending password-derived data off the device, which conflicts with the zero-knowledge design). It flags passwords people reuse most often; it isn't a full breach-corpus match.
- **Never stored, in any form.** The Master Password exists only in memory for the moment it takes to derive the vault's encryption key. It is not written to disk, not logged, and not recoverable by the developer — only a saved Recovery Key or a working backup can get you back into the vault if it's forgotten.
- **Optional expiry reminder.** Under the "High" security preset, the dashboard nudges you to rotate the Master Password every 60 days (90 days under "Standard"). This is a reminder only, not an enforced expiry that locks you out.

## 2. PIN (quick-unlock)

- **Length: 4–6 digits**, your choice at setup.
- **Numeric only**, confirmed twice (must match) before it's enabled.
- The PIN wraps the same vault key as the Master Password, via a separate encrypted copy — it's a convenience unlock path, not a weaker parallel vault.
- Switching between "Use PIN instead" and "Use Master Password instead" is available on both unlock screens, and each screen's own attempt count/lockout state is preserved independently when you switch.

## 3. Browser Lock credentials (separate from the Vault)

Browser Lock supports PIN, password, pattern (4+ dots), authenticator app (TOTP), or fingerprint, independently configured from the Vault's Master Password/PIN. Its underlying secret is hashed with PBKDF2-HMAC-SHA256 (600,000 iterations) — never stored in plaintext.

## 4. Failed-attempt lockouts (brute-force protection)

Two independent escalating lockout tracks exist, both count consecutive failures and reset to zero on a successful unlock:

**Vault Master Password / PIN** (shared schedule, tracked separately per credential):
| Consecutive failures | Cooldown |
|---|---|
| 1 | 5 seconds |
| 2 | 30 seconds |
| 3–4 | 2 minutes |
| 5–9 | 15 minutes |
| 10+ | 1 hour |

**Browser Lock** (PIN/password/pattern/TOTP):
| Consecutive failures | Cooldown |
|---|---|
| 1–2 | none |
| 3–4 | 30 seconds |
| 5–9 | 2 minutes |
| 10+ | 15 minutes |

- **Offline CAPTCHA** (a self-drawn, Canvas-based distorted-character puzzle — no network request, no third-party service) is required starting at the **2nd** consecutive failed attempt, on every unlock surface: the quick-unlock gate, the main dashboard, and Browser Lock. Fingerprint unlock is exempt, since it can't be meaningfully scripted. This stops a script that's willing to sit out the timer from still brute-forcing blind.
- **Optional "Delete history on max failed attempts"** (off by default, on under the "High" security preset): after a configurable number of consecutive failures (default 10), Browser Lock clears the browser's history as a deterrent — this only ever *deletes* history, it never reads or transmits it (see `PRIVACY_POLICY.md`).
- Fingerprint (WebAuthn) attempts are handled by the OS/platform authenticator, not by this in-app counter.

## 5. Key derivation & encryption

- **Vault encryption:** AES-256-GCM, authenticated (tamper-evident) encryption for all Vault items, Notes, and Trash contents.
- **Key derivation:** PBKDF2-HMAC-SHA256. New vaults and new PINs are created with **600,000 iterations**, matching OWASP's current baseline recommendation. An existing vault always keeps unlocking with whichever iteration count it was actually created with — upgrading the app never re-derives (and never locks anyone out of) an existing vault.
- **Randomness:** all salts, IVs, and the Recovery Key are generated with `crypto.getRandomValues` (Web Crypto's CSPRNG) — never `Math.random()`.

## 6. Recovery Key

- Generated once, at vault setup: 16 characters from a 32-symbol alphabet (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`) that deliberately excludes visually ambiguous characters (`I`, `O`, `0`, `1`), formatted in `XXXX-XXXX-XXXX-XXXX` groups for easy transcription.
- This is the **only** way to regain vault access if the Master Password is forgotten — PRO SECURITY has zero knowledge of your Master Password and cannot reset or recover it for you. Store the Recovery Key somewhere safe and offline (not a screenshot in cloud photo sync, not a chat message to yourself).

## 7. Clipboard & session hygiene

- **Copied secrets auto-clear:** any password, TOTP code, card number, or CVV copied to the clipboard is automatically cleared after **30 seconds** (10 seconds under the "High" security preset), with a visible countdown.
- **Auto-lock on inactivity:** 15 minutes by default ("Standard" preset), 5 minutes under "High"; configurable, and can be set to lock on window minimize as well.
- **Panic Lock:** `Alt+Shift+L` instantly locks the browser from anywhere, without needing to open the extension.
- **Scheduled daily lock** is available as an additional always-on safeguard, independent of the idle timer.

## 8. What this policy does not cover

This document is about credential rules and brute-force protections. For what data is stored, where, and whether anything ever leaves your device, see `PRIVACY_POLICY.md`. For why each Chrome permission is requested, see `PERMISSIONS_JUSTIFICATION.md`.

## Contact

mrizwan9904@gmail.com
