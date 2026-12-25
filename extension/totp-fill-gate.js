// ---- PRO SECURITY: TOTP autofill gate ----
// A small popup window opened from the page's "Fill 2FA code" icon. Verifies
// the Vault PIN/Master Password, then asks the background script to compute
// the current code and send it back to the originating tab to fill in.

function shakeElement(elId) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.classList.remove("pvl-shake");
  void el.offsetWidth;
  el.classList.add("pvl-shake");
  setTimeout(() => el.classList.remove("pvl-shake"), 450);
}

const params = new URLSearchParams(location.search);
const targetDomain = params.get("domain") || "";
const targetTabId = params.get("tabId") || "";
const gateToken = params.get("gate") || "";

let gateMode = "password"; // 'password' | 'pin'
let expectedPinLength = null;
let submitInFlight = false;

const PVL_VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];

async function applyStoredTheme() {
  const stored = await new Promise((resolve) => chrome.storage.local.get(["dashboardTheme"], resolve));
  document.documentElement.setAttribute("data-theme", PVL_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : "lightgold");
}

let setupState = "pending"; // 'pending' | 'ready' | 'failed'
let setupPromise = null;
let desktopError = null;
const LOCK_STATUS_TIMEOUT_MS = Number(globalThis.__PS_LOCK_STATUS_TIMEOUT_MS) || 70000;
const SESSION_KEY_TIMEOUT_MS = Number(globalThis.__PS_SESSION_KEY_TIMEOUT_MS) || 10000;

function sendMessageTimeout(message, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; resolve({ __timeout: true }); } }, timeoutMs);
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const err = chrome.runtime.lastError;
        resolve(err ? { __error: err.message || String(err) } : res);
      });
    } catch (e) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ __error: String(e && e.message || e) });
    }
  });
}

async function setup() {
  applyStoredTheme();
  document.getElementById("domainLabel").textContent = targetDomain || "this site";

  // Desktop mode: fetch the encrypted vault from the EXE into session
  // storage first (approval inside the desktop app), otherwise a locked
  // desktop vault looks like "no vault set up" here.
  const lockStatus = await sendMessageTimeout({ action: "CHECK_LOCK_STATUS" }, LOCK_STATUS_TIMEOUT_MS);
  desktopError = (lockStatus && (lockStatus.desktopError ||
    (lockStatus.__timeout ? "Desktop app did not respond. Open PRO SECURITY desktop app, then click Fill Code again." : null))) || null;

  const isInit = await VaultManager.isVaultInitialized();
  if (!isInit) {
    setupState = "failed";
    showGateError(desktopError ||
      "No vault is configured in this Chrome profile yet. Open the PRO SECURITY extension popup to set up or restore your vault, then try again.");
    return;
  }

  // v2.4.30: this gate fully unlocks the vault session (SET_SESSION_KEY below),
  // so it must follow the SAME rules as vault-unlock-gate: the PIN is only
  // offered inside the "Master Password every N days / after Chrome restart"
  // window and while not locked out. Previously isPinConfigured() ignored the
  // window, letting an expired PIN unlock the vault from any page's 2FA icon.
  const pinAvailable = await VaultManager.isPinUnlockAvailable();
  gateMode = pinAvailable ? "pin" : "password";
  document.getElementById("gateLabel").textContent = pinAvailable ? "Enter Vault PIN" : "Enter Master Password";
  const input = document.getElementById("gateInput");
  input.inputMode = pinAvailable ? "numeric" : "text";
  input.autocomplete = pinAvailable ? "one-time-code" : "current-password";
  if (pinAvailable) {
    const meta = await VaultManager.getStoredMeta();
    expectedPinLength = Number(meta?.pinLength) || null;
  }
  setupState = "ready";
  input.focus();
  await refreshCaptchaVisibility();
}

function ensureSetup() {
  if (setupState === "ready") return Promise.resolve();
  if (!setupPromise) {
    setupState = "pending";
    setupPromise = setup()
      .catch((err) => {
        setupState = "failed";
        showGateError("Could not prepare unlock: " + String(err && err.message || err) +
          ". Close this window and click the 2FA icon again.");
      })
      .finally(() => { setupPromise = null; });
  }
  return setupPromise;
}

// CAPTCHA after repeated wrong attempts - same threshold/behaviour as vault-unlock-gate.
const CAPTCHA_THRESHOLD = 2;
let captcha = null;
async function refreshCaptchaVisibility() {
  const meta = await VaultManager.getStoredMeta();
  const attempts = gateMode === "pin" ? (meta.pinAttempts || 0) : (meta.mpAttempts || 0);
  const box = document.getElementById("captchaBox");
  if (attempts >= CAPTCHA_THRESHOLD) {
    box.classList.remove("hidden");
    if (!captcha) captcha = CaptchaEngine.create(document.getElementById("captchaCanvas"));
    else captcha.refresh();
    document.getElementById("captchaInput").value = "";
  } else {
    box.classList.add("hidden");
  }
}

function showGateError(text) {
  const el = document.getElementById("gateError");
  el.textContent = text;
  el.classList.remove("hidden");
}

async function submit() {
  if (submitInFlight) return;
  const value = document.getElementById("gateInput").value;
  if (!value) {
    showGateError(gateMode === "pin" ? "Enter your Vault PIN first." : "Enter your Master Password first.");
    document.getElementById("gateInput").focus();
    return;
  }
  submitInFlight = true;
  await ensureSetup();
  if (setupState !== "ready") {
    // setup() already showed the specific error; keep it visible.
    if (!document.getElementById("gateError").textContent)
      showGateError(desktopError || "Unlock is not ready yet. Try again.");
    submitInFlight = false;
    return;
  }

  try {
    // Enforce the timed lockout BEFORE checking the secret (it used to be
    // display-only: guesses kept being evaluated during a lockout).
    const stored = await VaultManager.getStoredMeta();
    if (gateMode === "password") {
      const gate = await VaultManager.isMpUnlockAllowed();
      if (!gate.allowed) { submitInFlight = false; showGateError(`Too many attempts. Try again in ${gate.waitSeconds} seconds.`); return; }
    } else if (stored.pinLockoutUntil && Date.now() < stored.pinLockoutUntil) {
      submitInFlight = false;
      showGateError(`Too many attempts. Try again in ${Math.ceil((stored.pinLockoutUntil - Date.now()) / 1000)} seconds.`);
      return;
    }
    if (captcha && !document.getElementById("captchaBox").classList.contains("hidden")) {
      if (!captcha.verify(document.getElementById("captchaInput").value)) {
        submitInFlight = false;
        showGateError("That did not match the CAPTCHA. Try again.");
        captcha.refresh();
        document.getElementById("captchaInput").value = "";
        return;
      }
    }
    let vaultKey;

    if (gateMode === "pin") {
      const pinSalt = new Uint8Array(stored.pinSalt);
      const pinIterations = await VaultManager.getPinIterations();
      const pinKey = await CryptoEngine.derivePinKey(value, pinSalt, pinIterations);
      vaultKey = await CryptoEngine.unwrapKey(stored.vaultKeyEncByPin, pinKey);
    } else {
      const salt = new Uint8Array(stored.salt);
      const mpIterations = await VaultManager.getMpIterations();
      const mpKey = await CryptoEngine.deriveMasterKey(value, salt, mpIterations);
      vaultKey = await CryptoEngine.unwrapKey(stored.vaultKeyEncByMP, mpKey);
    }

    await CryptoEngine.decrypt(stored.encryptedVault, vaultKey);

    const raw = await CryptoEngine.exportKeyRaw(vaultKey);
    const keyRes = await sendMessageTimeout({ action: "SET_SESSION_KEY", keyRaw: raw }, SESSION_KEY_TIMEOUT_MS);
    if (!keyRes || keyRes.__timeout || keyRes.__error || keyRes.status !== "UNLOCKED") {
      showGateError("PIN accepted, but the extension background did not confirm unlock" +
        (keyRes && keyRes.status ? " (" + keyRes.status + ")" : "") +
        ". Close this window and click the 2FA icon again.");
      submitInFlight = false;
      return;
    }
    if (gateMode === "pin") await VaultManager.resetPinAttempts();
    else { await VaultManager.recordMasterUnlock(); await VaultManager.markMPVerifiedThisSession(); }

    chrome.runtime.sendMessage(
      { action: "FILL_TOTP_FOR_DOMAIN", domain: targetDomain, tabId: targetTabId, gateToken },
      (res) => {
        if (!res || res.status !== "OK") {
          // Specific reasons instead of one generic message, so a failure is diagnosable.
          const status = res && res.status;
          const msg = status === "NOT_FOUND" ? "No saved 2FA code for this site."
            : status === "BAD_TOTP" ? "The saved 2FA secret is invalid. Re-enter it in the vault item."
            : status === "FORBIDDEN" ? "The page changed or this request expired. Close this and click the 2FA icon again."
            : status === "LOCKED" || status === "EMPTY" ? "Vault is locked. Try again."
            : "Couldn't fill the code." + (status ? ` (${status})` : "");
          showGateError(msg);
          submitInFlight = false;
          return;
        }
        window.close();
      }
    );
  } catch (err) {
    submitInFlight = false;
    if (gateMode === "pin") {
      const state = await VaultManager.incrementPinAttempts();
      const attempts = typeof state === "object" ? Number(state.attempts || 0) : Number(state || 0);
      const lockoutUntil = typeof state === "object" ? Number(state.pinLockoutUntil || 0) : 0;
      const waitSeconds = lockoutUntil > Date.now() ? Math.ceil((lockoutUntil - Date.now()) / 1000) : 0;
      const attemptsLeft = Math.max(0, VaultManager.MAX_PIN_ATTEMPTS - attempts);
      if (waitSeconds > 0) {
        document.getElementById("gateError").textContent = `Too many attempts. Try again in ${waitSeconds} seconds.`;
        if (attempts >= VaultManager.MAX_PIN_ATTEMPTS) {
          gateMode = "password";
          const input = document.getElementById("gateInput");
          document.getElementById("gateLabel").textContent = "Enter Master Password";
          input.inputMode = "text";
          input.autocomplete = "current-password";
          input.maxLength = -1;
        }
      } else {
        document.getElementById("gateError").textContent = `Incorrect PIN. ${attemptsLeft} attempt${attemptsLeft === 1 ? "" : "s"} left.`;
      }
    } else {
      const st = await VaultManager.incrementMpAttempts();
      const wait = st.mpLockoutUntil > Date.now() ? Math.ceil((st.mpLockoutUntil - Date.now()) / 1000) : 0;
      document.getElementById("gateError").textContent = wait > 0
        ? `Too many attempts. Try again in ${wait} seconds.`
        : `Incorrect Master Password. ${Math.max(0, VaultManager.MAX_MP_ATTEMPTS - st.attempts)} attempts left.`;
    }
    await refreshCaptchaVisibility();
    shakeElement("gateBox");
    document.getElementById("gateError").classList.remove("hidden");
    document.getElementById("gateInput").value = "";
    document.getElementById("gateInput").focus();
  }
}

// Bind handlers FIRST, before any async work, so Fill Code / Enter / Cancel
// always respond - even while desktop approval is still pending.
(function bindHandlers() {
  const input = document.getElementById("gateInput");
  document.getElementById("cancelBtn").addEventListener("click", () => window.close());
  document.getElementById("submitBtn").addEventListener("click", submit);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  input.addEventListener("input", () => {
    if (gateMode !== "pin") return;
    input.value = input.value.replace(/\D/g, "");
    if (expectedPinLength && input.value.length === expectedPinLength && !submitInFlight && setupState === "ready") submit();
  });
  document.getElementById("captchaRefreshBtn").addEventListener("click", () => { if (captcha) captcha.refresh(); });
  input.focus();
})();

ensureSetup();
