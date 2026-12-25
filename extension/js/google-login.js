/* PRO SECURITY extension — Google login helpers (pure, unit-tested).
   Login runs HERE, in the extension of the Chrome profile the user
   chose, via chrome.identity — the EXE never opens a new Chrome
   window for sign-in. The access token is handed to the desktop
   app over native messaging and kept only in memory there; it is
   never written to extension storage and never logged. */
(function (root) {
  "use strict";

  var SCOPES = [
    "https://www.googleapis.com/auth/drive.appdata",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
  ];

  /* Turn a chrome.identity failure into an exact, user-visible
     message. Cancel is named as cancel, never a generic error. */
  function classifyIdentityError(message) {
    var msg = String(message || "");
    if (/cancel|closed|dismiss|did not approve|user.*(denied|declined|approve)|access_denied/i.test(msg))
      return { code: "PS-GOOGLE-501", cancelled: true,
        message: "Google login cancel ho gaya — dobara Continue with Google dabao." };
    if (/no.*account|not signed in|sign.?in required|account.*not/i.test(msg))
      return { code: "PS-GOOGLE-502", cancelled: false,
        message: "Is Chrome profile mein koi Google account sign in nahi hai. " +
          "Pehle is profile mein Google account se sign in karo, phir dobara try karo." };
    if (/not supported|unavailable|identity.*(api|not)/i.test(msg))
      return { code: "PS-GOOGLE-503", cancelled: false, fallback: true,
        message: "chrome.identity is browser mein available nahi hai." };
    if (/oauth|client|scope|permission|blocked|invalid/i.test(msg))
      return { code: "PS-GOOGLE-504", cancelled: false,
        message: "Google ne login reject kar diya: " + msg +
          " — Google Console mein extension client aur Drive API check karo." };
    return { code: "PS-GOOGLE-505", cancelled: false,
      message: "Google login mukammal nahi hua: " + (msg || "unknown error") };
  }

  /* launchWebAuthFlow fallback URL (only if getAuthToken is
     unavailable). Redirect is the extension's chromiumapp.org
     origin — it must be registered on the OAuth client in Google
     Console, otherwise Google shows redirect_uri_mismatch and
     that exact error is surfaced to the user. */
  function buildWebAuthUrl(clientId, extensionId, interactive) {
    var q = new URLSearchParams({
      client_id: clientId,
      response_type: "token",
      redirect_uri: "https://" + extensionId + ".chromiumapp.org/",
      scope: SCOPES.join(" "),
    });
    if (!interactive) q.set("prompt", "none");
    return "https://accounts.google.com/o/oauth2/v2/auth?" + q.toString();
  }

  /* Parse the redirect fragment: {accessToken, expiresIn} or
     {error} with Google's exact error code preserved. */
  function parseWebAuthRedirect(url) {
    try {
      var hash = String(url || "").split("#")[1] || "";
      var p = new URLSearchParams(hash);
      if (p.get("error"))
        return { ok: false, error: p.get("error"),
          errorDescription: p.get("error_description") || "" };
      var token = p.get("access_token");
      if (!token) return { ok: false, error: "no_token" };
      return { ok: true, accessToken: token,
        expiresIn: Number(p.get("expires_in")) || 3600 };
    } catch (e) {
      return { ok: false, error: "bad_redirect" };
    }
  }

  /* A login request from the desktop app must be answered only by
     the profile it was addressed to. A different profile's
     extension refuses, naming both profiles — vaults and tokens
     never cross profiles. */
  function checkLoginTarget(request, ownProfile) {
    var targetId = request && request.targetProfileId;
    var ownId = ownProfile && ownProfile.profileId;
    if (targetId && ownId && targetId !== ownId) {
      return { ok: false, code: "PS-GOOGLE-506",
        message: "Ye Google login \"" +
          ((request && request.targetProfileLabel) || "doosri profile") +
          "\" ke liye tha, lekin jawab \"" +
          ((ownProfile && ownProfile.profileLabel) || "is profile") +
          "\" se aaya — profiles mix nahi hongi. Sahi profile chuno." };
    }
    var targetEmail = String((request && request.targetEmail) || "").toLowerCase();
    var ownEmail = String((ownProfile && ownProfile.profileEmail) || "").toLowerCase();
    if (!targetId && targetEmail && ownEmail && targetEmail !== ownEmail) {
      return { ok: false, code: "PS-GOOGLE-506",
        message: "Ye Google login " + targetEmail + " wali profile ke liye tha, " +
          "lekin ye profile " + ownEmail + " hai — profiles mix nahi hongi." };
    }
    return { ok: true };
  }

  root.ProSecurityGoogleLogin = {
    SCOPES: SCOPES,
    classifyIdentityError: classifyIdentityError,
    buildWebAuthUrl: buildWebAuthUrl,
    parseWebAuthRedirect: parseWebAuthRedirect,
    checkLoginTarget: checkLoginTarget,
  };
  if (typeof module !== "undefined" && module.exports)
    module.exports = root.ProSecurityGoogleLogin;
})(typeof self !== "undefined" ? self : globalThis);
