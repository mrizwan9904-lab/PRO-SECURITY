/* PRO SECURITY v1.6.2 — theme fix */
// ---- PRO SECURITY: mini popup (toolbar icon) ----
// Shows only the essentials for the site you're currently on, plus quick
// copy actions. Everything else lives behind the dashboard: opening it
// asks for the Master Password / PIN once when the vault is locked, and
// never again while the session stays unlocked (copying a 2FA code keeps
// its own deliberate re-verification - see the gate below).
// Local-first operation: no analytics or unnecessary remote requests.

function shakeElement(elId) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.classList.remove("pvl-shake");
  void el.offsetWidth;
  el.classList.add("pvl-shake");
  setTimeout(() => el.classList.remove("pvl-shake"), 450);
}

/* ---------------- Ripple + micro-interactions ---------------- */
function bindRipples() {
  document.querySelectorAll(".ripple-host").forEach((el) => {
    if (el.dataset.rippleBound) return;
    el.dataset.rippleBound = "1";
    el.addEventListener("click", (e) => {
      const rect = el.getBoundingClientRect();
      const ripple = document.createElement("span");
      ripple.className = "ripple-el";
      const size = Math.max(rect.width, rect.height);
      ripple.style.width = ripple.style.height = size + "px";
      ripple.style.left = (e.clientX - rect.left - size / 2) + "px";
      ripple.style.top = (e.clientY - rect.top - size / 2) + "px";
      el.appendChild(ripple);
      setTimeout(() => ripple.remove(), 500);
    });
  });
}

const PVL_VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];

async function applyStoredTheme() {
  const stored = await new Promise((resolve) => chrome.storage.local.get(["dashboardTheme"], resolve));
  document.documentElement.setAttribute("data-theme", PVL_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : "lightgold");
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/* ---------------- Current site ---------------- */

function hostnameOf(rawUrl) {
  try { return new URL(rawUrl).hostname.replace(/^www\./, ""); } catch (e) { return ""; }
}

async function getActiveTabDomain() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const url = tabs && tabs[0] && tabs[0].url;
      resolve(url ? hostnameOf(url) : null);
    });
  });
}

async function loadCurrentSite() {
  const domainLabel = document.getElementById("siteDomainLabel");
  const subEl = document.querySelector(".site-sub");
  const avatarEl = document.getElementById("siteAvatar");
  const listEl = document.getElementById("siteLoginList");
  const domain = await getActiveTabDomain();

  if (!domain) {
    domainLabel.textContent = "This page";
    avatarEl.textContent = "–";
    subEl.textContent = "Nothing to check here";
    listEl.innerHTML = '<p class="hint">Nothing to check on this page.</p>';
    return;
  }
  domainLabel.textContent = domain;
  avatarEl.textContent = domain.replace(/^[a-z0-9]*\./, "").charAt(0) || domain.charAt(0);

  chrome.runtime.sendMessage({ action: "GET_LOGIN_LIST_FOR_DOMAIN", domain }, (res) => {
    if (!res || res.status === "LOCKED") {
      subEl.textContent = "Vault locked";
      listEl.innerHTML = `<p class="hint"><span class="icon-inline" aria-hidden="true">${PVL_ICON.lock}</span> Unlock the vault to see a saved login for this site.</p>`;
      return;
    }
    if (!res.items || res.items.length === 0) {
      subEl.textContent = "No saved login";
      listEl.innerHTML = '<p class="hint">No saved login for this site yet.</p>';
      return;
    }

    subEl.textContent = `${res.items.length} saved login${res.items.length === 1 ? "" : "s"}`;
    listEl.innerHTML = "";
    res.items.slice(0, 3).forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "site-login-row stagger-in";
      row.style.animationDelay = (idx * 0.04) + "s";
      row.innerHTML = `
        <div class="site-login-info">
          <div class="site-login-title">${escapeHtml(item.title)}</div>
          <div class="site-login-user">${escapeHtml(item.username || "")}</div>
        </div>
        <div class="site-login-actions">
          <button class="copy-pw-btn ripple-host" title="Copy password"><span class="icon-inline" aria-hidden="true">${PVL_ICON.key}</span></button>
          ${item.hasTotp ? `<button class="copy-totp-btn ripple-host" title="Copy 2FA code (asks for PIN)"><span class="icon-inline" aria-hidden="true">${PVL_ICON.shield_lock}</span></button>` : ""}
        </div>
      `;
      row.querySelector(".copy-pw-btn").addEventListener("click", () => {
        chrome.runtime.sendMessage({ action: "GET_LOGIN_SECRET", id: item.id, domain }, (secretRes) => {
          if (secretRes && secretRes.status === "OK") {
            chrome.runtime.sendMessage({ action: "COPY_TO_CLIPBOARD", text: secretRes.password, delaySeconds: 30 });
            flashCopied(row);
          }
        });
      });
      const totpBtn = row.querySelector(".copy-totp-btn");
      if (totpBtn) {
        totpBtn.addEventListener("click", () => {
          // 2FA codes are gated behind PIN/Master Password re-verification -
          // copying one is more sensitive than copying the password itself,
          // since it's a live second factor.
          openGate({ type: "totp", id: item.id, row, domain });
        });
      }
      listEl.appendChild(row);
    });
    bindRipples();
  });
}

function flashCopied(row) {
  const label = row.querySelector(".site-login-title");
  const original = label.textContent;
  label.innerHTML = `<span class="icon-inline" style="color:var(--success);" aria-hidden="true">${PVL_ICON.check_circle}</span> Copied!`;
  setTimeout(() => { label.textContent = original; }, 1200);
}

function loadLockStatus() {
  chrome.runtime.sendMessage({ action: "GET_LOCK_SUMMARY" }, (lockSummary) => {
    const lockEl = document.getElementById("stat-lock");
    const dotEl = document.getElementById("statusDot");
    if (!lockSummary) { lockEl.textContent = "—"; return; }
    if (!lockSummary.isSetUp) {
      lockEl.textContent = "Not set up";
      dotEl.style.background = "var(--text-muted)";
      dotEl.style.setProperty("--accent-dim", "transparent");
    } else {
      lockEl.textContent = lockSummary.autoLockMinutes > 0 ? `Armed (${lockSummary.autoLockMinutes}m)` : "Armed";
      dotEl.style.background = "var(--success)";
      dotEl.style.setProperty("--accent-dim", "rgba(34,197,94,0.45)");
    }
  });
}

function loadVaultStats() {
  chrome.runtime.sendMessage({ action: "GET_VAULT_SUMMARY" }, (summary) => {
    const totalEl = document.getElementById("stat-total");
    const weakEl = document.getElementById("stat-weak");
    const reusedEl = document.getElementById("stat-reused");
    if (!summary) return;
    totalEl.textContent = summary.totalLogins != null ? String(summary.totalLogins) : "–";
    weakEl.textContent = summary.isUnlocked === false ? "–" : String(summary.weakCount ?? 0);
    reusedEl.textContent = summary.isUnlocked === false ? "–" : String(summary.reused ?? 0);
  });
}

function bindGoogleLogin() {
  const btn = document.getElementById("continueGoogleBtn");
  const status = document.getElementById("googleLoginStatus");
  if (!btn || !status) return;
  chrome.runtime.sendMessage({ action: "HS_STATUS" }, (res) => {
    if (chrome.runtime.lastError || !res) {
      status.textContent = "Standalone extension — vault, autofill aur Google backup sab isi mein hai.";
      return;
    }
    const who = (res.profileLabel || "Chrome profile") +
      (res.googleEmail ? " (" + res.googleEmail + ")" : "");
    status.textContent = "Standalone extension · profile: " + who;
    if (res.lastGoogleLoginError)
      status.textContent += " · " + res.lastGoogleLoginError;
  });
  btn.addEventListener("click", () => {
    btn.disabled = true;
    status.textContent = "Google login ho raha hai…";
    chrome.runtime.sendMessage({ action: "DRIVE_CONNECT" }, (res) => {
      btn.disabled = false;
      if (chrome.runtime.lastError || !res || res.status !== "OK") {
        status.textContent = (res && (res.message || res.error)) ||
          "Google login mukammal nahi hua — dobara try karo.";
        return;
      }
      status.textContent = "Google login ho gaya ✓" +
        (res.email ? " — " + res.email : "") +
        res.restored ? " · Drive backup restore ho gaya ✓" : " · Drive backup connected ✓";
    });
  });
}

function bindLockNow() {
  document.getElementById("lockNowBtn").addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "LOCK_BROWSER_NOW" }, () => window.close());
  });
}

function bindHeaderActions() {
  document.getElementById("settingsBtn").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
  document.getElementById("moreBtn").addEventListener("click", () => openGate({ type: "dashboard" }));
}

/* ---------------- Shared PIN/password gate ----------------
 * Used for opening the full dashboard, copying a 2FA code, and completing a
 * Quick Add save that was tapped while the vault was locked.
 * pendingAction remembers which one triggered the gate so submitGate() knows
 * what to do once verification succeeds.
 *
 * v2.5.5: the PIN/Master Password is asked ONCE, when unlocking. If the
 * vault session is already unlocked, opening the dashboard (and saving)
 * must NOT ask again - openGate() checks the live session first and runs
 * the action straight away. Copying a 2FA code keeps its deliberate
 * re-verification, since a live second factor is more sensitive than
 * opening the dashboard or saving a login. Auto-lock is unchanged: once
 * the session key is cleared, the next action prompts again. */

let gateMode = "password"; // 'password' | 'pin' | 'none'
let pendingAction = null;
const GATE_CAPTCHA_THRESHOLD = 2; // CAPTCHA becomes mandatory from the 3rd credential attempt (after 2 failures).
const gateCaptchaState = { engine: null };
let gateLockoutTimer = null;

function formatGateCountdown(seconds) {
  const total = Math.max(0, Math.ceil(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function stopGateLockoutTimer() {
  if (gateLockoutTimer) { clearInterval(gateLockoutTimer); gateLockoutTimer = null; }
}

async function refreshGateLockoutUI() {
  stopGateLockoutTimer();
  const input = document.getElementById("gateInput");
  const submit = document.getElementById("gateSubmitBtn");
  const timer = document.getElementById("gateLockoutTimer");
  if (!input || !submit || !timer) return;

  const meta = await VaultManager.getStoredMeta();
  const lockoutUntil = gateMode === "pin" ? Number(meta.pinLockoutUntil || 0) : Number(meta.mpLockoutUntil || 0);

  const paint = () => {
    const remaining = Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000));
    if (remaining > 0) {
      input.disabled = true;
      submit.disabled = true;
      timer.textContent = `Try again in ${formatGateCountdown(remaining)}`;
      timer.classList.remove("hidden");
      return true;
    }
    input.disabled = false;
    submit.disabled = false;
    timer.textContent = "";
    timer.classList.add("hidden");
    stopGateLockoutTimer();
    return false;
  };

  if (paint()) gateLockoutTimer = setInterval(paint, 250);
}

async function refreshGateCaptcha() {
  const box = document.getElementById("gateCaptchaBox");
  const switchBtn = document.getElementById("gateSwitchBtn");
  const meta = await VaultManager.getStoredMeta();
  const attempts = gateMode === "pin" ? (meta.pinAttempts || 0) : (meta.mpAttempts || 0);
  const captchaRequired = attempts >= GATE_CAPTCHA_THRESHOLD;
  if (captchaRequired) {
    box.classList.remove("hidden");
    if (!gateCaptchaState.engine) gateCaptchaState.engine = CaptchaEngine.create(document.getElementById("gateCaptchaCanvas"));
    else gateCaptchaState.engine.refresh();
    document.getElementById("gateCaptchaInput").value = "";
  } else {
    box.classList.add("hidden");
    document.getElementById("gateCaptchaInput").value = "";
  }
  if (switchBtn) {
    if (gateMode === "pin") {
      switchBtn.textContent = "Use Master Password instead";
      switchBtn.classList.remove("hidden");
    } else if (gateMode === "password" && await VaultManager.isPinUnlockAvailable()) {
      switchBtn.textContent = "Use Vault PIN instead";
      switchBtn.classList.remove("hidden");
    } else switchBtn.classList.add("hidden");
  }
  await refreshGateLockoutUI();
}

async function isVaultSessionUnlocked() {
  try {
    const res = await new Promise((resolve) => chrome.runtime.sendMessage({ action: "CHECK_LOCK_STATUS" }, resolve));
    return !!(res && res.isUnlocked);
  } catch (_) {
    return false;
  }
}

// Runs the action a gate was opened for. Shared by the "already unlocked,
// no prompt needed" path and the "just verified at the gate" path so both
// behave identically.
async function performGateAction(action, pendingAccessAlerts = 0) {
  if (!action) return;
  if (action.type === "totp") {
    chrome.runtime.sendMessage({ action: "GET_LOGIN_TOTP_CODE", id: action.id, domain: action.domain }, (res) => {
      if (res && res.status === "OK") {
        chrome.runtime.sendMessage({ action: "COPY_TO_CLIPBOARD", text: res.code, delaySeconds: 30 });
        if (action.row) flashCopied(action.row);
      }
    });
  } else if (action.type === "addNew") {
    await launchAddNew(pendingAccessAlerts);
  } else if (action.type === "quickSave") {
    // The Quick Add fields are still filled in above the gate - retry the
    // exact save the user tapped, now that the session is unlocked, instead
    // of making them re-enter everything.
    await saveQuickLogin({ afterGate: true });
  } else {
    await launchDashboard(pendingAccessAlerts);
  }
}

async function openGate(action) {
  pendingAction = action;
  const isInit = await VaultManager.isVaultInitialized();
  if (!isInit) { gateMode = "none"; if (pendingAction.type === "dashboard" || pendingAction.type === "addNew") await launchDashboard(); return; }
  // Already unlocked this session: do not ask for the PIN/Master Password
  // again just to open the dashboard or finish a save. (2FA-code copying
  // deliberately still re-verifies - see the gate comment above.)
  if (action.type !== "totp" && await isVaultSessionUnlocked()) {
    pendingAction = null;
    await performGateAction(action);
    return;
  }
  document.getElementById("gateClosed").classList.add("hidden");
  document.getElementById("gateOpen").classList.remove("hidden");
  document.getElementById("gateError").classList.add("hidden");
  gateMode = (await VaultManager.isPinUnlockAvailable()) ? "pin" : "password";
  await updateGateMethodUI();
  await refreshGateCaptcha();
}

async function updateGateMethodUI() {
  const verb = pendingAction?.type === "totp" ? "copy the 2FA code" : pendingAction?.type === "addNew" ? "add a new login" : pendingAction?.type === "quickSave" ? "save this login" : "open the dashboard";
  const input = document.getElementById("gateInput");
  const label = document.getElementById("gateLabel");
  if (gateMode === "pin") {
    label.textContent = `Enter Vault PIN to ${verb}`; input.placeholder = "••••"; input.inputMode = "numeric"; input.autocomplete = "one-time-code";
  } else {
    label.textContent = `Enter Master Password to ${verb}`; input.placeholder = "••••••••"; input.inputMode = "text"; input.autocomplete = "current-password";
  }
  input.type = "password"; input.value = ""; input.focus();
}

async function switchGateMethod() {
  if (gateMode === "pin") gateMode = "password";
  else {
    if (!(await VaultManager.isPinUnlockAvailable())) {
      const e=document.getElementById("gateError"); e.textContent="Vault PIN is not currently available. Use your Master Password."; e.classList.remove("hidden"); return;
    }
    gateMode = "pin";
  }
  await updateGateMethodUI();
  await refreshGateCaptcha();
}

function verifyGateCaptcha() {
  const box=document.getElementById("gateCaptchaBox");
  if (box.classList.contains("hidden") || !gateCaptchaState.engine) return true;
  const input=document.getElementById("gateCaptchaInput");
  const ok=gateCaptchaState.engine.verify(input.value);
  if (!ok) { gateCaptchaState.engine.refresh(); input.value=""; }
  return ok;
}

function playGateSuccess() {
  return new Promise((resolve) => {
    const successEl=document.getElementById("gateSuccess"), check=document.getElementById("gateCheck");
    successEl.classList.remove("hidden"); check.classList.remove("hidden"); check.classList.remove("animate"); void check.offsetWidth; check.classList.add("animate");
    setTimeout(() => { successEl.classList.add("hidden"); check.classList.add("hidden"); resolve(); }, 650);
  });
}

function closeGate(cancelled = false) {
  stopGateLockoutTimer();
  document.getElementById("gateOpen").classList.add("hidden"); document.getElementById("gateClosed").classList.remove("hidden");
  document.getElementById("gateError").classList.add("hidden"); document.getElementById("gateCaptchaBox").classList.add("hidden"); document.getElementById("gateSwitchBtn").classList.add("hidden");
  if (cancelled && pendingAction && pendingAction.type === "quickSave") {
    // Nothing was saved and nothing is lost: the Quick Add fields keep
    // their values, so unlocking once and tapping Save again still works.
    setQuickAddStatus("Vault is still locked, so this login was not saved yet. Your entries are kept above — unlock once to save.", "error");
  }
  pendingAction=null;
}

async function launchDashboard(securityAlertCount = 0) {
  try {
    const st = await new Promise((res) =>
      chrome.storage.local.get(["highSecurityEnabled","desktopMode"], (v) => res(v || {})));
    if (st.highSecurityEnabled || st.desktopMode) {
      /* Standalone: desktopMode flag alone must not dead-end the
         Dashboard button when the EXE is not installed/linked.
         Only hand over to the EXE when it actually answers; otherwise
         open the extension's own dashboard (full standalone vault). */
      const opened = await new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v); } };
        setTimeout(() => finish(false), 4000);
        try {
          chrome.runtime.sendMessage({ action: "HS_OPEN_DESKTOP" }, (res) => {
            void chrome.runtime.lastError;
            finish(!!(res && res.ok));
          });
        } catch (e) { finish(false); }
      });
      if (opened) { window.close(); return; }
      /* EXE absent/not responding: fall through to extension dashboard. */
    }
  } catch (e) {}
  const q = securityAlertCount > 0 ? `?securityAlert=${encodeURIComponent(securityAlertCount)}` : "";
  chrome.tabs.create({
    url: chrome.runtime.getURL("dashboard.html") + q
  }, () => window.close());
}

// "Add New Login" goes through the same PIN/Master Password gate as the
// full Dashboard (adding a credential is just as sensitive as viewing the
// vault), then opens straight into the Add Credentials form instead of the
// vault list - no need to unlock again once there, since the gate above
// already primed the shared session key.
async function launchAddNew(securityAlertCount = 0) {
  const q = securityAlertCount > 0 ? `&securityAlert=${encodeURIComponent(securityAlertCount)}` : "";
  chrome.tabs.create({
    url: chrome.runtime.getURL("dashboard.html?action=add" + q)
  }, () => window.close());
}

async function launchNotes() {
  // Notes get their own lightweight, ungated tab (notes.html) - no Master
  // Password/PIN needed, since notes aren't vault data. Once that tab is
  // closed, the ONLY other way back into notes is through the full
  // Dashboard's "Notes" tab, which still sits behind the normal Dashboard
  // PIN/Master Password gate (see openDashboardBtn / openGate below) -
  // that policy is unchanged.
  chrome.tabs.create({
    url: chrome.runtime.getURL("notes.html")
  }, () => window.close());
}

// "Quick Sticky Note" creates the note instantly (no title/typing needed
// here - it just lives in Pro Notes ready to fill in) and opens it straight
// into its own small floating popup window (same as the window-icon float
// button inside Pro Notes) - NOT a full Chrome tab like Full Notes/Pro
// Notes use. Never prompts for a PIN/Master Password here: if the vault
// happens to already be unlocked this session, the note is saved
// permanently and encrypted like any other saved note; if it's locked,
// it's saved as a Temporary note instead (chrome.storage.session, memory-
// only) rather than either blocking on an unlock prompt or writing
// plaintext to disk. A small toast makes that fallback visible so it's
// never a silent surprise, and "Temporary" can be turned into "Saved"
// later from within Pro Notes once the vault is unlocked.
async function quickStickyNote() {
  const unlocked = await NotesManager.isUnlocked();
  const note = await NotesManager.create({ type: "sticky", temporary: !unlocked });
  if (!unlocked) {
    chrome.runtime.sendMessage({
      action: "SHOW_NOTIFICATION",
      title: "Saved temporarily",
      message: "Unlock the Password Vault to keep this note permanently."
    });
  }
  chrome.runtime.sendMessage({ action: "STICKY_OPEN", noteId: note.id });
  window.close();
}

function recordActivity(type, details = {}) {
  try { chrome.runtime.sendMessage({ action: "LOG_ACTIVITY", type, details }); } catch (_) {}
}

// Count failed access attempts that happened since the most recent successful
// browser/dashboard unlock. This is metadata only; no credential values are
// ever stored or passed to the alert.
async function getPendingAccessAlertCount() {
  try {
    const data = await Store.get(["activityLog"]);
    const log = Array.isArray(data.activityLog) ? data.activityLog : [];
    const lastSuccess = log.find(e => e && (e.type === "dashboard_unlock" || e.type === "unlock") && e.result !== "failed");
    const cutoff = Number(lastSuccess?.ts || 0);
    return log.filter(e => e && Number(e.ts) > cutoff && ["dashboard_unlock_failed", "dashboard_captcha_failed", "fail"].includes(e.type)).length;
  } catch (_) {
    return 0;
  }
}

async function submitGate() {
  const inputEl = document.getElementById("gateInput");
  const value = inputEl.value;
  if (!value || inputEl.disabled) return;
  if (gateMode === "password") {
    const gate = await VaultManager.isMpUnlockAllowed();
    if (!gate.allowed) {
      const e = document.getElementById("gateError");
      e.textContent = `Too many attempts. Try again in ${formatGateCountdown(gate.waitSeconds)}.`;
      e.classList.remove("hidden");
      await refreshGateLockoutUI();
      return;
    }
  }
  if (gateMode === "pin") {
    const meta = await VaultManager.getStoredMeta();
    if (meta.pinLockoutUntil && Date.now() < meta.pinLockoutUntil) {
      const e = document.getElementById("gateError");
      e.textContent = `Too many attempts. Try again in ${formatGateCountdown((meta.pinLockoutUntil-Date.now())/1000)}.`;
      e.classList.remove("hidden");
      await refreshGateLockoutUI();
      return;
    }
  }
  if(!verifyGateCaptcha()){ recordActivity("dashboard_captcha_failed", { method: gateMode, result: "failed" }); shakeElement("gateBox"); const e=document.getElementById("gateError"); e.textContent="That did not match the CAPTCHA. Try again."; e.classList.remove("hidden"); return; }
  if (document.getElementById("gateCaptchaBox") && !document.getElementById("gateCaptchaBox").classList.contains("hidden")) recordActivity("dashboard_captcha_passed", { method: gateMode, result: "passed" });

  const submitBtn=document.getElementById("gateSubmitBtn"), origLabel=submitBtn.innerHTML; submitBtn.disabled=true; submitBtn.classList.add("btn-busy"); submitBtn.innerHTML=`<span class="btn-spinner" aria-hidden="true"></span><span>Unlocking…</span>`;
  try {
    const stored=await VaultManager.getStoredMeta(); let vaultKey;
    if(gateMode === "pin"){ const k=await CryptoEngine.derivePinKey(value,new Uint8Array(stored.pinSalt),await VaultManager.getPinIterations()); vaultKey=await CryptoEngine.unwrapKey(stored.vaultKeyEncByPin,k); }
    else { const k=await CryptoEngine.deriveMasterKey(value,new Uint8Array(stored.salt),await VaultManager.getMpIterations()); vaultKey=await CryptoEngine.unwrapKey(stored.vaultKeyEncByMP,k); }
    await CryptoEngine.decrypt(stored.encryptedVault,vaultKey);
    const raw=await CryptoEngine.exportKeyRaw(vaultKey); await new Promise(r=>chrome.runtime.sendMessage({action:"SET_SESSION_KEY",keyRaw:raw},r));
    if(gateMode === "pin") await VaultManager.resetPinAttempts(); else { await VaultManager.recordMasterUnlock(); await VaultManager.markMPVerifiedThisSession(); }
    const pendingAccessAlerts = await getPendingAccessAlertCount();
    recordActivity("dashboard_unlock", { method: gateMode, result: "success", detail: "Dashboard access granted" });
    await playGateSuccess();
    const action=pendingAction; closeGate();
    await performGateAction(action, pendingAccessAlerts);
  } catch(err) {
    shakeElement("gateBox");
    recordActivity("dashboard_unlock_failed", { method: gateMode, result: "failed", detail: "Incorrect credential" });
    if(gateMode === "pin"){
      const st=await VaultManager.incrementPinAttempts(), left=Math.max(0,VaultManager.MAX_PIN_ATTEMPTS-st.attempts);
      const e=document.getElementById("gateError"); e.textContent=left<=0?"Too many failed PIN attempts. Use your Master Password instead.":`Incorrect PIN. ${left} attempt${left===1?"":"s"} left.`;
      if(left<=0) gateMode="password";
    } else {
      const st=await VaultManager.incrementMpAttempts(), wait=st.mpLockoutUntil?Math.ceil((st.mpLockoutUntil-Date.now())/1000):0;
      const e=document.getElementById("gateError"); e.textContent=wait>0?`Incorrect Master Password. Locked for ${wait}s.`:`Incorrect Master Password. ${Math.max(0,VaultManager.MAX_MP_ATTEMPTS-st.attempts)} attempts left.`;
    }
    document.getElementById("gateError").classList.remove("hidden"); document.getElementById("gateInput").value="";
    await updateGateMethodUI(); await refreshGateCaptcha();
  } finally { submitBtn.disabled=false; submitBtn.classList.remove("btn-busy"); submitBtn.innerHTML=origLabel; }
}


async function showPendingSecurityAlertToast() {
  try {
    const data = await Store.get(["pendingSecurityAlertCount"]);
    const count = Number(data.pendingSecurityAlertCount || 0);
    if (count <= 0) return;
    const toast = document.getElementById("securityAlertToast");
    const text = document.getElementById("securityAlertToastText");
    if (!toast || !text) return;
    text.textContent = `${count} failed access attempt${count === 1 ? "" : "s"} detected. No access was granted.`;
    toast.classList.add("show");
    await Store.set({ pendingSecurityAlertCount: 0 });
    clearTimeout(window.__securityAlertToastTimer);
    window.__securityAlertToastTimer = setTimeout(() => toast.classList.remove("show"), 7000);
  } catch (_) {}
}

function bindNotesQuickRow() {
  document.getElementById("quickStickyBtn").addEventListener("click", quickStickyNote);
}

function normalizeQuickUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value) ? value : "https://" + value;
}

function extractQuickTotpSecret(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^otpauth:\/\//i.test(raw)) {
    try { return (new URL(raw).searchParams.get("secret") || "").replace(/\s+/g, "").toUpperCase(); } catch (_) { return raw; }
  }
  return raw.replace(/\s+/g, "").toUpperCase();
}

function setQuickAddStatus(message, type = "") {
  const el = document.getElementById("qaStatus"); if (!el) return;
  el.textContent = message || "";
  el.className = "qa-status" + (message ? "" : " hidden") + (type ? ` ${type}` : "");
}

async function prefillQuickAddFromActiveSite() {
  const urlEl=document.getElementById("qaUrl"), titleEl=document.getElementById("qaTitle"); if (!urlEl) return;
  try {
    const tabs=await new Promise(resolve=>chrome.tabs.query({active:true,currentWindow:true},resolve));
    const url=tabs?.[0]?.url||"";
    if (/^https?:\/\//i.test(url)) { urlEl.value=url; if (!titleEl.value) titleEl.value=hostnameOf(url); }
  } catch (_) {}
}

function closeQuickAddView() {
  document.getElementById("quickAddView")?.classList.add("hidden");
  document.getElementById("quickAddClosed")?.classList.remove("hidden");
  document.getElementById("gateClosed")?.classList.remove("hidden");
  setQuickAddStatus("");
}

async function openQuickAddView() {
  recordActivity("quick_add_opened", { source: "mini_popup" });
  document.getElementById("gateClosed")?.classList.add("hidden");
  document.getElementById("quickAddClosed")?.classList.add("hidden");
  document.getElementById("quickAddView")?.classList.remove("hidden");
  setQuickAddStatus(""); await prefillQuickAddFromActiveSite();
  document.getElementById("qaTitle")?.focus();
}

async function saveQuickLogin({ afterGate = false } = {}) {
  const title=document.getElementById("qaTitle").value.trim();
  const url=normalizeQuickUrl(document.getElementById("qaUrl").value);
  const username=document.getElementById("qaUsername").value.trim();
  const password=document.getElementById("qaPassword").value;
  const confirm=document.getElementById("qaConfirm").value;
  const totp=extractQuickTotpSecret(document.getElementById("qaTotp").value);
  const tags=document.getElementById("qaTags").value.split(",").map(x=>x.trim()).filter(Boolean);
  const notes=document.getElementById("qaNotes").value;
  const favorite=document.getElementById("qaFavorite").checked;
  if(!title) return setQuickAddStatus("Please enter a title.","error");
  if(!username) return setQuickAddStatus("Username / email is required.","error");
  if(!password) return setQuickAddStatus("Password is required.","error");
  if(password!==confirm){setQuickAddStatus("Password and Confirm Password do not match.","error");document.getElementById("qaConfirm").focus();return;}
  const btn=document.getElementById("qaSaveBtn"); btn.disabled=true; btn.classList.add("btn-busy"); setQuickAddStatus("Saving encrypted login…");
  try {
    const res=await new Promise(resolve=>chrome.runtime.sendMessage({action:"SAVE_LOGIN_FULL",data:{title,url,username,password,totp,tags,notes,favorite}},resolve));
    if(res?.status==="SAVED"){
      recordActivity("login_added", { title, itemType: "login", source: "mini_popup" });
      setQuickAddStatus("Login saved successfully.","success"); loadVaultStats();
      ["qaTitle","qaUrl","qaUsername","qaPassword","qaConfirm","qaTotp","qaTags","qaNotes"].forEach(id=>{const e=document.getElementById(id);if(e)e.value=""}); document.getElementById("qaFavorite").checked=false;
      setTimeout(closeQuickAddView,650);
    } else if(res?.status==="LOCKED" && !afterGate){
      // Locked: ask for the PIN/Master Password ONCE, right here, and let
      // the gate finish this exact save on success (performGateAction ->
      // saveQuickLogin({ afterGate: true })). The fields stay filled in,
      // so nothing the user typed is lost. While unlocked this branch is
      // never reached and Save never prompts.
      setQuickAddStatus("Vault is locked. Enter your PIN once below and this login will save automatically.","error");
      await openGate({ type: "quickSave" });
    } else if(res?.status==="LOCKED") setQuickAddStatus("Vault is still locked, so this login was not saved. Your entries are kept above — unlock once, then tap Save again.","error");
    else setQuickAddStatus(res?.message||"Could not save this login.","error");
  } catch(_){setQuickAddStatus("Could not save this login. Please try again.","error");}
  finally{btn.disabled=false;btn.classList.remove("btn-busy");}
}

function bindQuickAdd(){
  document.getElementById("quickAddBtn")?.addEventListener("click",openQuickAddView);
  document.getElementById("quickAddClose")?.addEventListener("click",closeQuickAddView);
  document.getElementById("qaCancelBtn")?.addEventListener("click",closeQuickAddView);
  document.getElementById("qaSaveBtn")?.addEventListener("click",()=>saveQuickLogin());
  document.getElementById("qaGenBtn")?.addEventListener("click",()=>{const pw=CryptoEngine.generatePassword({length:20,uppercase:true,lowercase:true,numbers:true,symbols:true});document.getElementById("qaPassword").value=pw;document.getElementById("qaConfirm").value=pw;setQuickAddStatus("Strong password generated.","success");});
  document.getElementById("qaConfirm")?.addEventListener("input",()=>{const c=document.getElementById("qaConfirm"),p=document.getElementById("qaPassword");c.classList.toggle("qa-match",!!c.value&&c.value===p.value);c.classList.toggle("qa-mismatch",!!c.value&&c.value!==p.value);});
}

function bindGate() {
  document.getElementById("openDashboardBtn").addEventListener("click", () => openGate({ type: "dashboard" }));
  document.getElementById("gateCancelBtn").addEventListener("click", () => closeGate(true));
  document.getElementById("gateSubmitBtn").addEventListener("click", submitGate);
  document.getElementById("gateSwitchBtn").addEventListener("click", switchGateMethod);
  document.getElementById("gateCaptchaRefreshBtn").addEventListener("click", () => {
    if (gateCaptchaState.engine) gateCaptchaState.engine.refresh();
  });
  document.getElementById("gateCaptchaInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitGate();
  });
  document.getElementById("gateInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitGate();
  });
}

(async function init() {
  applyStoredTheme();
  const yearEl = document.getElementById("footerYear");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const isInit = await VaultManager.isVaultInitialized();
  if (!isInit) {
    // Vault (Master Password/PIN) isn't set up yet, but Notes are not vault
    // data - they shouldn't be blocked behind that setup. Show a trimmed
    // popup with Notes available immediately, and a separate button to set
    // up the Vault/Browser Lock whenever the user wants that.
    document.querySelector(".mini-shell").innerHTML = `
      <header class="ps-header">
        <div class="ps-brand">
          <span class="ps-shield-wrap"><span class="icon-inline ps-shield-icon" aria-hidden="true">${PVL_ICON.shield}</span></span>
          <span class="ps-brand-text">PRO SECURITY</span>
        </div>
      </header>
      <div class="notes-quick-row stagger-in" style="margin-top:4px;">
        <button class="btn-outline ripple-host" id="quickStickyBtn" title="Add a quick sticky note">
          <svg class="pn-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="8.5" cy="3.4" r="1" fill="currentColor"/><circle cx="12" cy="3.4" r="1" fill="currentColor"/><circle cx="15.5" cy="3.4" r="1" fill="currentColor"/><path d="M6 5.6C6 4.77157 6.67157 4.1 7.5 4.1H16.5C17.3284 4.1 18 4.77157 18 5.6V19.5C18 20.3284 17.3284 21 16.5 21H7.5C6.67157 21 6 20.3284 6 19.5V5.6Z" stroke="currentColor" stroke-width="1.4"/><path d="M8.75 10.25H15.25" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M8.75 13H15.25" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M8.75 15.75H12.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>
          <span>Quick Sticky Note</span>
        </button>
      </div>
      <div class="first-run-msg" style="padding:16px 4px 6px;">
        Vault isn't set up yet
      </div>
      <button class="btn-primary ripple-host" id="setupVaultBtn" style="width:100%;">
        <span>Set Up Master Password / PIN</span>
        <span class="icon-inline" aria-hidden="true">${PVL_ICON.arrow_forward}</span>
      </button>
      <p class="hint">Only needed for the Password Vault &amp; Browser Lock — not for Notes</p>
      <div class="footer">
        <div class="footer-name">Developed by Muhammad Rizwan</div>
        <div class="footer-email">mrizwan9904@gmail.com</div>
        <div class="footer-copyright">&copy; <span id="footerYear">${new Date().getFullYear()}</span> Muhammad Rizwan. All rights reserved.</div>
      </div>`;
    bindNotesQuickRow();
    bindRipples();
    document.getElementById("setupVaultBtn").addEventListener("click", launchDashboard);
    return;
  }

  loadCurrentSite();
  loadLockStatus();
  loadVaultStats();
  bindGoogleLogin();
  bindLockNow();
  bindHeaderActions();
  bindGate();
  bindQuickAdd();
  bindNotesQuickRow();
  bindRipples();
  const alertClose = document.getElementById("securityAlertToastClose");
  if (alertClose) alertClose.addEventListener("click", () => document.getElementById("securityAlertToast")?.classList.remove("show"));
  showPendingSecurityAlertToast();
})();

