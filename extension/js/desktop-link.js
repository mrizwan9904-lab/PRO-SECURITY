/* PRO SECURITY — desktop auto-link decision (IDM-style).
   Pure function, unit-tested in tests/desktop-link.test.js.
   The extension pings the native host on startup/install and
   periodically; this decides what to do with the answer.
   Honest scope: this cannot stop the PC owner deleting a Chrome
   profile or booting Safe Mode. It makes sure the vault lives
   only in the desktop app, so deleting the profile neither
   deletes nor exposes it, and a fresh profile/extension copy
   cannot open it without desktop approval + PIN/master password. */
(function (root) {
  "use strict";
  function decideAutoLink(state) {
    var s = state || {};
    if (!s.hostReachable) return { action: "retry", linked: false };
    if (s.optOut) return { action: "status-only", linked: true };
    if (s.desktopMode) return { action: "linked", linked: true };
    if (s.hasLocalVault) return { action: "migrate", linked: true };
    /* Fresh profile / extension copy, no local vault: desktop
       mode from the start — vault only ever comes from the EXE
       after approval, never stored in this profile. */
    return { action: "enable-desktop-mode", linked: true };
  }
  root.ProSecurityDesktopLink = { decideAutoLink: decideAutoLink };
  if (typeof module !== "undefined" && module.exports)
    module.exports = root.ProSecurityDesktopLink;
})(typeof self !== "undefined" ? self : globalThis);
