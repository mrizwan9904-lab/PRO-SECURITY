// ---- PRO SECURITY: Secure Vault Unlock gate ----
// v2.5.39 fix: the Unlock button / Enter key could be completely dead with
// no error shown. Root causes fixed here:
//  1. Click/Enter handlers were bound only at the END of async init(), after
//     several awaits. In desktop mode init() first asked the background for
//     CHECK_LOCK_STATUS, which fetches the vault from the desktop app and
//     waits for approval inside the EXE (up to 60s) - the whole time the
//     buttons did nothing. Any throw before binding (or the "no vault"
//     early return) left them dead forever. Handlers are now bound first,
//     synchronously, and every failure shows a visible message.
//  2. submit() silently returned when the typed PIN length differed from
//     the stored pinLength, and the input was capped at that length - a
//     stale/wrong pinLength made unlock impossible with zero feedback.
//     The typed value is now always checked and errors are shown.
//  3. A hanging SET_SESSION_KEY message left the window stuck after a
//     correct PIN. It now has a timeout and its status is checked.

const params = new URLSearchParams(location.search);
const targetDomain = params.get('domain') || '';
const targetTabId = Number(params.get('tabId'));
let mode = 'pin';
let pinAvailable = false;
let expectedPinLength = null;
let submitInFlight = false;
let setupState = 'pending'; // 'pending' | 'ready' | 'failed' | 'unlocked'
let setupPromise = null;
let desktopError = null;

// Desktop approval inside the EXE can legitimately take a while; the
// background native request itself times out at 60s. (Overridable in tests.)
const LOCK_STATUS_TIMEOUT_MS = Number(globalThis.__PS_LOCK_STATUS_TIMEOUT_MS) || 70000;
const SESSION_KEY_TIMEOUT_MS = Number(globalThis.__PS_SESSION_KEY_TIMEOUT_MS) || 10000;

function el(id) { return document.getElementById(id); }
function showError(t) { const e = el('gateError'); e.textContent = t; e.classList.remove('hidden'); }
function clearError() { const e = el('gateError'); e.textContent = ''; e.classList.add('hidden'); }
function showStatus(t) { const e = el('gateStatus'); if (!e) return; e.textContent = t; e.classList.remove('hidden'); }
function clearStatus() { const e = el('gateStatus'); if (!e) return; e.textContent = ''; e.classList.add('hidden'); }

// CAPTCHA gate: once repeated wrong attempts have been made, require
// solving a locally-rendered CAPTCHA (js/captcha.js) before the next
// credential attempt is even checked - separate from, and in addition to,
// the escalating timed lockout. Threshold of 2 means it appears starting
// on the 3rd attempt, matching the point the timed lockout also starts
// escalating meaningfully (120s+).
const CAPTCHA_THRESHOLD = 2;
let captcha = null;

async function refreshCaptchaVisibility() {
  const meta = await VaultManager.getStoredMeta();
  const attempts = mode === 'pin' ? (meta.pinAttempts || 0) : (meta.mpAttempts || 0);
  const box = el('captchaBox');
  if (attempts >= CAPTCHA_THRESHOLD) {
    box.classList.remove('hidden');
    if (!captcha) captcha = CaptchaEngine.create(el('captchaCanvas'));
    else captcha.refresh();
    el('captchaInput').value = '';
  } else {
    box.classList.add('hidden');
  }
}

// chrome.runtime.sendMessage with a hard timeout: a background handler that
// never calls sendResponse must not hang this window forever.
function sendMessageTimeout(message, timeoutMs, onSlow) {
  return new Promise((resolve) => {
    let done = false;
    const slowTimer = onSlow ? setTimeout(() => { if (!done) onSlow(); }, Math.min(1200, timeoutMs / 4)) : null;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      if (slowTimer) clearTimeout(slowTimer);
      resolve({ __timeout: true });
    }, timeoutMs);
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (slowTimer) clearTimeout(slowTimer);
        const err = chrome.runtime.lastError;
        resolve(err ? { __error: err.message || String(err) } : res);
      });
    } catch (e) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (slowTimer) clearTimeout(slowTimer);
      resolve({ __error: String(e && e.message || e) });
    }
  });
}

function applyModeUI() {
  el('gateLabel').textContent = mode === 'pin' ? 'Enter Vault PIN' : 'Enter Master Password';
  const i = el('gateInput');
  i.inputMode = mode === 'pin' ? 'numeric' : 'text';
  i.autocomplete = mode === 'pin' ? 'one-time-code' : 'current-password';
  i.placeholder = mode === 'pin' ? 'Enter your PIN' : 'Enter your Master Password';
  const toggle = el('modeToggleBtn');
  if (toggle) {
    if (mode === 'pin') {
      toggle.textContent = 'Use Master Password instead';
      toggle.classList.remove('hidden');
    } else if (pinAvailable) {
      toggle.textContent = 'Use Vault PIN instead';
      toggle.classList.remove('hidden');
    } else {
      toggle.classList.add('hidden');
    }
  }
}

async function setup() {
  // Ask the background first: in desktop mode this fetches the encrypted
  // vault from the EXE (approval inside the desktop app) into session
  // storage, so isVaultInitialized() below can actually see it. Previously
  // the vault check ran first and a locked desktop vault looked like
  // "no vault configured" with dead buttons.
  const lockStatus = await sendMessageTimeout(
    { action: 'CHECK_LOCK_STATUS' },
    LOCK_STATUS_TIMEOUT_MS,
    () => showStatus('Waiting for the desktop app… if PRO SECURITY desktop is asking for approval, approve it there. If it is closed, open it, then click Unlock.')
  );
  clearStatus();
  if (lockStatus && lockStatus.isUnlocked) {
    // Already unlocked (PIN entered once at opening, or unlocked from
    // another surface while this window was opening): notify and close.
    setupState = 'unlocked';
    if (Number.isFinite(targetTabId)) chrome.tabs.sendMessage(targetTabId, { action: 'VAULT_UNLOCKED', domain: targetDomain }).catch(() => {});
    window.close();
    return;
  }
  desktopError = (lockStatus && (lockStatus.desktopError ||
    (lockStatus.__timeout ? 'Desktop app did not respond. Open PRO SECURITY desktop app, then click Unlock again.' : null) ||
    (lockStatus.__error ? 'Extension background did not respond (' + lockStatus.__error + '). Close this window and click the shield again.' : null))) || null;

  if (!(await VaultManager.isVaultInitialized())) {
    setupState = 'failed';
    showError(desktopError ||
      'No vault is configured in this Chrome profile yet. Open the PRO SECURITY extension popup to set up or restore your vault, then try again.');
    return;
  }
  pinAvailable = await VaultManager.isPinUnlockAvailable();
  mode = pinAvailable ? 'pin' : 'password';
  const meta = await VaultManager.getStoredMeta();
  expectedPinLength = Number(meta && meta.pinLength) || null;
  applyModeUI();
  setupState = 'ready';
  el('gateInput').focus();
  await refreshCaptchaVisibility();
}

function ensureSetup() {
  if (setupState === 'ready' || setupState === 'unlocked') return Promise.resolve();
  if (!setupPromise) {
    setupState = 'pending';
    setupPromise = setup()
      .catch((err) => {
        setupState = 'failed';
        showError('Could not prepare unlock: ' + String(err && err.message || err) +
          '. Close this window and click the shield again.');
      })
      .finally(() => { setupPromise = null; });
  }
  return setupPromise;
}

async function submit() {
  if (submitInFlight) return;
  const input = el('gateInput');
  const value = input.value;
  if (!value) {
    showError(mode === 'pin' ? 'Enter your Vault PIN first.' : 'Enter your Master Password first.');
    input.focus();
    return;
  }
  submitInFlight = true;
  const submitBtn = el('submitBtn');
  submitBtn.disabled = true;
  try {
    // If setup failed earlier (e.g. desktop app was closed), clicking
    // Unlock retries it instead of doing nothing.
    await ensureSetup();
    if (setupState === 'unlocked') return;
    if (setupState !== 'ready') {
      // setup() already showed the specific error; keep it visible.
      if (!el('gateError').textContent) showError(desktopError || 'Unlock is not ready yet. Try again.');
      return;
    }
    clearError();

    if (mode === 'password') {
      const gate = await VaultManager.isMpUnlockAllowed();
      if (!gate.allowed) { showError(`Too many attempts. Try again in ${gate.waitSeconds} seconds.`); return; }
    }
    if (captcha && !el('captchaBox').classList.contains('hidden')) {
      const captchaValue = el('captchaInput').value;
      if (!captcha.verify(captchaValue)) {
        showError('That did not match the CAPTCHA. Try again.');
        captcha.refresh();
        el('captchaInput').value = '';
        return;
      }
    }

    const meta = await VaultManager.getStoredMeta();
    if (mode === 'pin' && (!meta.pinSalt || !meta.vaultKeyEncByPin)) {
      // PIN was never set up on this device/profile: fall back visibly
      // instead of failing silently.
      pinAvailable = false;
      mode = 'password';
      applyModeUI();
      input.value = '';
      showError('Vault PIN is not set up on this device. Enter your Master Password instead.');
      input.focus();
      return;
    }
    if (mode === 'password' && (!meta.salt || !meta.vaultKeyEncByMP)) {
      showError(desktopError ||
        'Vault data is not available in this Chrome profile. Open the PRO SECURITY desktop app / extension popup and unlock there first.');
      return;
    }

    let key;
    try {
      if (mode === 'pin') {
        const k = await CryptoEngine.derivePinKey(value, new Uint8Array(meta.pinSalt), await VaultManager.getPinIterations());
        key = await CryptoEngine.unwrapKey(meta.vaultKeyEncByPin, k);
      } else {
        const k = await CryptoEngine.deriveMasterKey(value, new Uint8Array(meta.salt), await VaultManager.getMpIterations());
        key = await CryptoEngine.unwrapKey(meta.vaultKeyEncByMP, k);
      }
      await CryptoEngine.decrypt(meta.encryptedVault, key);
    } catch (credErr) {
      // Wrong PIN / Master Password: count the attempt and say so.
      if (mode === 'pin') {
        const st = await VaultManager.incrementPinAttempts();
        const n = typeof st === 'object' ? st.attempts : st;
        const wait = typeof st === 'object' && st.pinLockoutUntil ? Math.ceil((st.pinLockoutUntil - Date.now()) / 1000) : 0;
        if (wait > 0) showError(`Too many attempts. Try again in ${wait}s.`);
        else showError(`Incorrect PIN. ${Math.max(0, VaultManager.MAX_PIN_ATTEMPTS - n)} attempts left.`);
      } else {
        const st = await VaultManager.incrementMpAttempts();
        const wait = st.mpLockoutUntil ? Math.ceil((st.mpLockoutUntil - Date.now()) / 1000) : 0;
        if (wait > 0) showError(`Too many attempts. Try again in ${wait}s.`);
        else showError(`Incorrect Master Password. ${Math.max(0, VaultManager.MAX_MP_ATTEMPTS - st.attempts)} attempts left.`);
      }
      input.value = '';
      input.focus();
      await refreshCaptchaVisibility();
      return;
    }

    const raw = await CryptoEngine.exportKeyRaw(key);
    const res = await sendMessageTimeout({ action: 'SET_SESSION_KEY', keyRaw: raw }, SESSION_KEY_TIMEOUT_MS);
    if (!res || res.__timeout || res.__error || res.status !== 'UNLOCKED') {
      showError('PIN accepted, but the extension background did not confirm unlock' +
        (res && res.status ? ' (' + res.status + ')' : '') +
        '. Close this window and click the shield again.');
      return;
    }
    if (mode === 'pin') await VaultManager.resetPinAttempts();
    else { await VaultManager.recordMasterUnlock(); await VaultManager.markMPVerifiedThisSession(); }
    if (Number.isFinite(targetTabId)) chrome.tabs.sendMessage(targetTabId, { action: 'VAULT_UNLOCKED', domain: targetDomain }).catch(() => {});
    window.close();
  } catch (err) {
    // Never swallow: any unexpected failure is shown, not a dead button.
    showError('Unlock failed: ' + String(err && err.message || err));
  } finally {
    submitInFlight = false;
    submitBtn.disabled = false;
  }
}

// Bind handlers FIRST, before any async work, so Unlock / Enter / Cancel
// always respond - even while the desktop app approval is still pending.
(function bindHandlers() {
  const input = el('gateInput');
  el('cancelBtn').addEventListener('click', () => window.close());
  el('submitBtn').addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  input.addEventListener('input', () => {
    if (mode !== 'pin') return;
    input.value = input.value.replace(/\D/g, '');
    // Convenience auto-submit at the known PIN length. No maxLength cap and
    // no length gate in submit(): a stale pinLength must not trap the user.
    if (expectedPinLength && input.value.length === expectedPinLength && !submitInFlight && setupState === 'ready') submit();
  });
  el('captchaRefreshBtn').addEventListener('click', () => { if (captcha) captcha.refresh(); });
  const toggle = el('modeToggleBtn');
  if (toggle) toggle.addEventListener('click', async () => {
    await ensureSetup();
    if (setupState !== 'ready') return;
    mode = mode === 'pin' ? 'password' : 'pin';
    applyModeUI();
    clearError();
    input.value = '';
    input.focus();
    await refreshCaptchaVisibility();
  });
  input.focus();
})();

ensureSetup();
