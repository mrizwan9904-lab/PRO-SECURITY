/**
 * Pro Vault & Lock - Combined Background Service Worker
 * Half A: Password Vault session/auto-fill/auto-save/clipboard messaging (from Pro Password Manager).
 * Half B: Browser Lock idle-detection / startup-lock / activity logging (from Pro Browser Lock).
 * Both halves keep their own storage keys (chrome.storage.local: encryptedVault/salt/... vs
 * authMethod/savedWindows/...) so there is no collision between the two feature sets.
 */

importScripts("shared/crypto.js", "shared/vault-lib.js", "shared/notes-lib.js", "js/storage.js", "js/utils.js", "js/firewall.js", "js/desktop-link.js", "js/google-login.js");

// PRO SECURITY Firewall (js/firewall.js). Settings load asynchronously; until they
// do, the safe defaults (everything on) apply.
const firewallReady = Firewall.init();

/* =========================================================================
 * HALF A — Password Vault (unchanged behavior from Pro Password Manager)
 * ========================================================================= */

let activeVaultKey = null; // in-memory cache of the unwrapped vaultKey (fast path)
const SCHEDULED_LOCK_ALARM = "proSecurityScheduledLock";
const WEEKLY_CHECKUP_ALARM = "proSecurityWeeklyCheckup";
const ACTIVITY_RETENTION_ALARM = "proSecurityActivityRetention";
// The 30-minute periodic timer was removed - backup is now purely
// change-triggered (see CHANGE_BACKUP_ALARM below). There's no periodic
// safety-net anymore: a backup only ever runs after something actually
// changed, debounced by 15 minutes.
// Whenever the vault, notes, or Browser Lock settings actually change, this
// ONE-TIME alarm is (re)armed for 15 minutes out. Every further change
// before it fires just pushes it back another 15 minutes (chrome.alarms.create
// with the same name replaces the pending alarm), so a burst of edits - e.g.
// typing out a note - only results in a single write, 15 minutes after the
// LAST edit, not one write per keystroke. chrome.alarms persist across
// browser restarts, so a pending debounce survives a restart too.
const CHANGE_BACKUP_ALARM = "proSecurityChangeBackup";
const CHANGE_BACKUP_DEBOUNCE_MINUTES = 15;
// Safety-net backup: while Chrome is running, periodically verify that any
// connected auto-backup destination is current. The content hash prevents
// unnecessary writes, so this is a health check rather than a blind upload.
const PERIODIC_BACKUP_ALARM = "proSecurityPeriodicBackup";
const PERIODIC_BACKUP_INTERVAL_MINUTES = 30;
// Exactly the chrome.storage.local keys that feed handleExportFullBackup()'s
// payload (vault + notes/folders + Browser Lock settings). Anything outside
// this list (e.g. our own driveLastSyncedHash/localBackupLastSyncAt bookkeeping)
// is deliberately ignored so the backup writer never re-triggers itself.
// Browser Lock keys that change during ordinary USE (a lock, an unlock, a
// failed attempt, restoring saved tabs) rather than a deliberate SETTING
// change - these are deliberately excluded below, so just using the
// extension never counts as a "change" worth backing up. Everything else
// in DEFAULTS (auth method, PIN/password hash, auto-lock minutes, etc.) is
// an actual setting and stays watched.
const VOLATILE_LOCK_KEYS = new Set(["activityLog", "failedAttempts", "totalFails", "lockoutUntil", "savedWindows"]);
const CHANGE_BACKUP_WATCHED_KEYS = new Set([
  "encryptedVault", "salt", "vaultKeyEncByMP", "pbkdf2Iterations",
  NotesManager.LOCAL_KEY, NotesManager.FOLDERS_KEY,
  ...Object.keys(DEFAULTS).filter((k) => !VOLATILE_LOCK_KEYS.has(k))
]);

const PENDING_SAVE_TTL_MS = 3 * 60 * 1000; // how long a captured login is held before it's discarded
let vaultWriteQueue = Promise.resolve();
function withVaultWriteLock(fn) {
  const run = vaultWriteQueue.then(fn, fn);
  vaultWriteQueue = run.catch(() => {});
  return run;
}
async function getSessionSavedWindows() {
  return new Promise(resolve => chrome.storage.session.get(["savedWindows"], r => resolve(r.savedWindows || [])));
}
async function setSessionSavedWindows(value) {
  return new Promise((resolve, reject) => chrome.storage.session.set({savedWindows:value}, () => { const e=chrome.runtime.lastError; e?reject(new Error(e.message)):resolve(); }));
}
async function removeSessionSavedWindows() { return new Promise(resolve => chrome.storage.session.remove(["savedWindows"], resolve)); }

// -------------------------------------------------------------------------
// Message security boundary
// -------------------------------------------------------------------------
// MV3 message handlers are an extension-wide privileged API. Keep the trust
// decision in one place so a future handler cannot accidentally expose vault
// material to an untrusted sender. Content-script requests must come from a
// real tab; extension-page requests must originate from this extension.
function isTrustedExtensionSender(sender) {
  return !!sender && sender.id === chrome.runtime.id;
}

function isExtensionPageSender(sender) {
  // Any of this extension's own pages is trusted here - the toolbar popup
  // (no associated tab), AND pages opened as their own full tab (Dashboard,
  // Vault, Notes, Settings, unlock gates) which DO have sender.tab set,
  // since Chrome populates sender.tab for any page loaded inside a tab,
  // extension pages included. Excluding tab-having senders here (as a
  // previous version of this check did) silently rejected every message
  // from Dashboard/backup with FORBIDDEN, since Dashboard always runs as a
  // full tab. The chrome-extension:// URL check below is what actually
  // keeps this scoped to the extension's own pages - isTrustedContentSender
  // already requires an http(s) URL, so the two checks stay mutually
  // exclusive regardless of sender.tab.
  if (!isTrustedExtensionSender(sender)) return false;
  const url = String(sender.url || '');
  return url === chrome.runtime.getURL('') || url.startsWith(chrome.runtime.getURL(''));
}

function isTrustedContentSender(sender) {
  if (!isTrustedExtensionSender(sender) || !sender.tab) return false;
  const url = String(sender.url || sender.tab.url || '');
  return /^https?:\/\//i.test(url);
}

function senderTabId(sender) {
  return sender && sender.tab && Number.isInteger(sender.tab.id) ? sender.tab.id : null;
}

async function senderTabDomain(sender) {
  // Frame origin, not top-tab: with all_frames, a cross-origin iframe must
  // only ever receive its OWN origin's credentials.
  if (sender && /^https?:\/\//i.test(String(sender.url || ''))) return hostnameOf(sender.url);
  const tabId = senderTabId(sender);
  if (tabId === null) return null;
  try {
    const tab = await chrome.tabs.get(tabId);
    return hostnameOf(tab && tab.url);
  } catch (_) {
    return null;
  }
}
async function effectiveDomain(sender, requestedDomain) {
  if (isTrustedContentSender(sender)) return senderTabDomain(sender);
  if (isExtensionPageSender(sender)) {
    const domain = hostnameOf(requestedDomain);
    return domain || null;
  }
  return null;
}

function validRawSessionKey(keyRaw) {
  if (typeof keyRaw !== 'string' || keyRaw.length < 32 || keyRaw.length > 1024) return false;
  return /^[A-Za-z0-9+/=_-]+$/.test(keyRaw);
}

const CONTENT_PRIVILEGED_ACTIONS = new Set([
  'GET_LOGIN_LIST_FOR_DOMAIN', 'CHECK_EXISTING_LOGIN', 'GET_LOGIN_SECRET',
  'GET_LOGIN_TOTP_CODE', 'OPEN_TOTP_FILL_GATE', 'FILL_TOTP_FOR_DOMAIN',
  'GENERATE_PASSWORD', 'GENERATE_PASSPHRASE', 'STASH_PENDING_SAVE',
  'GET_PENDING_SAVE_FOR_DOMAIN', 'DISMISS_PENDING_SAVE', 'SAVE_NEW_LOGIN',
  'UPDATE_EXISTING_LOGIN', 'SAVE_AS_NEW_LOGIN', 'SAVE_LOGIN_FULL', 'OPEN_VAULT_UNLOCK_GATE'
]);

const SESSION_KEY_ACTIONS = new Set(['SET_SESSION_KEY', 'GET_SESSION_KEY']);
const EXTENSION_ONLY_ACTIONS = new Set([
  'UNLOCK_WITH_PIN', 'LOCK_VAULT', 'GET_VAULT_SUMMARY', 'GET_VAULT_TRASH',
  'RESTORE_VAULT_TRASH_ITEM', 'DELETE_VAULT_TRASH_ITEM', 'EMPTY_VAULT_TRASH',
  'CHECK_COMMON_PASSWORD', 'LOCK_BROWSER_NOW', 'GET_LOCK_SUMMARY', 'SHOW_NOTIFICATION',
  'EXPORT_FULL_BACKUP', 'IMPORT_FULL_BACKUP', 'GET_VAULT_HISTORY', 'CLEAR_VAULT_HISTORY', 'LOG_ACTIVITY', 'CLEAR_ACTIVITY_LOG',
  'DRIVE_CONNECT', 'DRIVE_DISCONNECT', 'DRIVE_SYNC_NOW', 'DRIVE_RESTORE',
  'DRIVE_GET_STATUS', 'DRIVE_CHECK_CONNECTION', 'DRIVE_SET_AUTOSYNC',
  'LOCAL_BACKUP_CONNECT', 'LOCAL_BACKUP_DISCONNECT', 'LOCAL_BACKUP_SET_AUTOSYNC',
  'LOCAL_BACKUP_SYNC_NOW', 'LOCAL_BACKUP_GET_STATUS', 'BACKUP_GET_OVERALL_STATUS',
  'STICKY_OPEN', 'STICKY_PIN', 'STICKY_UNPIN',
  'FIREWALL_GET_STATE', 'FIREWALL_UPDATE', 'FIREWALL_TEST_URL'
]);
const TOTP_GATE_TTL_MS = 2 * 60 * 1000;
// v2.4.29: gates live in chrome.storage.session (not a plain Map) so an MV3
// service-worker restart while the user is typing the PIN can't lose the token.
const TOTP_GATES_KEY = "pendingTotpGates";
let driveSyncQueue = Promise.resolve();
function withDriveSyncLock(fn) {
  const run = driveSyncQueue.then(fn, fn);
  driveSyncQueue = run.catch(() => {});
  return run;
}
function randomToken(bytes = 24) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}
async function rememberTotpGate(tabId, domain) {
  const token = randomToken();
  const res = await chrome.storage.session.get([TOTP_GATES_KEY]);
  const gates = res[TOTP_GATES_KEY] || {};
  const now = Date.now();
  Object.keys(gates).forEach((k) => { if (!gates[k] || gates[k].expiresAt < now) delete gates[k]; });
  gates[String(tabId)] = { token, domain, expiresAt: now + TOTP_GATE_TTL_MS };
  await chrome.storage.session.set({ [TOTP_GATES_KEY]: gates });
  return token;
}
async function consumeTotpGate(tabId, token, domain) {
  const key = String(tabId);
  const res = await chrome.storage.session.get([TOTP_GATES_KEY]);
  const gates = res[TOTP_GATES_KEY] || {};
  const gate = gates[key];
  delete gates[key];
  await chrome.storage.session.set({ [TOTP_GATES_KEY]: gates });
  if (!gate || gate.expiresAt < Date.now() || gate.token !== token || gate.domain !== domain) return false;
  return true;
}


/* =========================================================================
 * FIREWALL glue (decision logic lives in js/firewall.js and is unit-tested)
 * ========================================================================= */
let fwSavedHostsCache = { ts: 0, hosts: [] };
const FW_SAVED_HOSTS_TTL_MS = 60 * 1000;
// Hostnames of the sites saved in the vault, used only to spot look-alike
// phishing domains. Kept in memory / chrome.storage.session (cleared when the
// browser closes) - never written to persistent storage, so the vault's
// zero-knowledge property is unchanged.
async function getFirewallSavedHosts() {
  const now = Date.now();
  if (now - fwSavedHostsCache.ts < FW_SAVED_HOSTS_TTL_MS) return fwSavedHostsCache.hosts;
  try {
    const key = await getActiveVaultKey();
    if (!key) {
      const r = await chrome.storage.session.get(['fwSavedHosts']);
      return Array.isArray(r.fwSavedHosts) ? r.fwSavedHosts : fwSavedHostsCache.hosts;
    }
    const vault = await decryptCurrentVault();
    const hosts = Array.from(new Set(((vault && vault.logins) || []).map((i) => Firewall.normalizeHost(i.url)).filter(Boolean)));
    fwSavedHostsCache = { ts: now, hosts };
    await chrome.storage.session.set({ fwSavedHosts: hosts });
    return hosts;
  } catch (e) {
    return fwSavedHostsCache.hosts;
  }
}

const fwLastLogged = new Map(); // throttle: one log line per tab+code per 30 s (a flood must not flood the log)
function fwShouldLog(tabKey, code, windowMs = 30000) {
  const k = tabKey + '|' + code;
  const now = Date.now();
  if (now - (fwLastLogged.get(k) || 0) < windowMs) return false;
  if (fwLastLogged.size > 500) fwLastLogged.clear();
  fwLastLogged.set(k, now);
  return true;
}

function fwHostOf(url) { return Firewall.normalizeHost(url); }

function handleFirewallDenial(verdict, ctx) {
  const host = fwHostOf(ctx.tabUrl);
  if (verdict.autofill) {
    if (fwShouldLog(ctx.tabId, verdict.code)) Firewall.record('autofill_denied', verdict.code, host, ctx.action).catch(() => {});
    return;
  }
  if (fwShouldLog(ctx.tabId, verdict.code)) Firewall.record('message_denied', verdict.code, host, ctx.action).catch(() => {});
  if (verdict.flood && fwShouldLog(ctx.tabId, 'FLOOD', 5 * 60 * 1000)) {
    Firewall.record('flood', 'FLOOD_LOCK', host, 'vault session locked').catch(() => {});
    handleLockVault().catch(() => {});
    chrome.notifications.create('fw_flood_' + Date.now(), {
      type: 'basic', iconUrl: 'icons/icon128.png', priority: 2,
      title: 'PRO SECURITY Firewall - vault locked',
      message: `A page${host ? ' (' + host + ')' : ''} sent an unusual burst of vault requests. The vault was locked as a precaution.`
    });
  }
}

// Navigation guard: acts when a tab's address changes (see js/firewall.js for the honest limits).
async function fwGuardNavigation(tabId, url) {
  if (!/^https?:/i.test(url || '')) return;
  await firewallReady;
  const settings = Firewall.getSettings();
  if (!settings.enabled || !settings.navGuard) return;
  const host = fwHostOf(url);
  let verdict = Firewall.evaluateNavigationNow(url, []);                       // cheap pass: lists, IP, punycode
  if (verdict.action === 'allow' && verdict.code === 'CLEAN' && settings.lookalikeProtection) {
    verdict = Firewall.evaluateNavigationNow(url, await getFirewallSavedHosts()); // look-alike pass (needs vault hosts)
  }
  if (verdict.action === 'allow') return;
  if (verdict.action === 'warn' && await Firewall.isTrustedOnce(host)) return;
  const type = verdict.action === 'block' ? 'nav_block' : 'nav_warn';
  if (fwShouldLog('nav:' + host, verdict.code, 5000)) Firewall.record(type, verdict.code, host, verdict.matched || '').catch(() => {});
  const page = chrome.runtime.getURL('firewall-block.html') +
    `?m=${verdict.action}&c=${encodeURIComponent(verdict.code)}&u=${encodeURIComponent(url)}` +
    (verdict.matched ? `&x=${encodeURIComponent(verdict.matched)}` : '');
  try { await chrome.tabs.update(tabId, { url: page }); } catch (e) { /* tab closed meanwhile */ }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo && changeInfo.url) fwGuardNavigation(tabId, changeInfo.url).catch(() => {});
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const action = request && request.action;
  if (!isTrustedExtensionSender(sender)) {
    sendResponse({ status: 'FORBIDDEN' });
    return false;
  }
  // Firewall message guard: default-deny + size cap + rate limit for page (content-script)
  // senders, http-page autofill block, flood -> vault lock. Extension pages are exempt.
  {
    let size = 0;
    try { size = JSON.stringify(request || {}).length; } catch (e) { size = Number.MAX_SAFE_INTEGER; }
    const fwCtx = {
      action, size,
      isContent: isTrustedContentSender(sender),
      isExtensionPage: isExtensionPageSender(sender),
      contentAllowed: CONTENT_PRIVILEGED_ACTIONS,
      tabId: sender.tab ? sender.tab.id : -1,
      tabUrl: sender.tab ? String(sender.tab.url || '') : ''
    };
    const fwVerdict = Firewall.checkMessageNow(fwCtx);
    if (!fwVerdict.allow) {
      handleFirewallDenial(fwVerdict, fwCtx);
      sendResponse(fwVerdict.autofill ? { status: 'FIREWALL', reason: fwVerdict.code, items: [] } : { status: 'FORBIDDEN', reason: 'FIREWALL' });
      return false;
    }
  }
  if (CONTENT_PRIVILEGED_ACTIONS.has(action) && !isTrustedContentSender(sender) && !isExtensionPageSender(sender)) {
    sendResponse({ status: 'FORBIDDEN' });
    return false;
  }
  if (SESSION_KEY_ACTIONS.has(action) && !isExtensionPageSender(sender)) {
    sendResponse({ status: 'FORBIDDEN' });
    return false;
  }
  if (EXTENSION_ONLY_ACTIONS.has(action) && !isExtensionPageSender(sender)) {
    sendResponse({ status: 'FORBIDDEN' });
    return false;
  }

  switch (request.action) {
    case "SET_SESSION_KEY":
      if (!validRawSessionKey(request.keyRaw)) { sendResponse({ status: "INVALID_KEY" }); return false; }
      handleSetSessionKey(request.keyRaw).then(() => sendResponse({ status: "UNLOCKED" })).catch(() => sendResponse({ status: "ERROR" }));
      return true;

    case "CHECK_LOCK_STATUS":
      // v2.5.39: always sendResponse. Previously a rejected
      // hsFetchVaultToSession()/getActiveVaultKey() left the message port
      // open forever, so the Secure Vault Unlock window hung in init()
      // with dead Unlock/Enter buttons and no error. The desktop fetch
      // error is now reported so the gate can show it.
      hsFetchVaultToSession()
        .then((fetchRes) => getActiveVaultKey().then((key) => sendResponse({
          isUnlocked: key !== null,
          desktopError: fetchRes && !fetchRes.ok ? (fetchRes.error || "Open PRO SECURITY desktop app and unlock it.") : null,
        })))
        .catch(async () => {
          /* Standalone (no EXE / not desktopMode): a background hiccup
             must not blame a desktop app the user may not even have. */
          const s = await hsSettings().catch(() => ({ desktopMode: false }));
          sendResponse({
            isUnlocked: false,
            desktopError: s.desktopMode
              ? "Desktop app not responding. Open PRO SECURITY desktop app, then try again."
              : null,
          });
        });
      return true;

    case "GET_SESSION_KEY":
      chrome.storage.session.get(["sessionVaultKeyRaw"], (res) => {
        sendResponse({ keyRaw: res.sessionVaultKeyRaw || null });
      });
      return true;

    case "UNLOCK_WITH_PIN":
      handleUnlockWithPin(request.pin).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "OPEN_VAULT_UNLOCK_GATE":
      handleOpenVaultUnlockGate(request.domain, sender.tab ? sender.tab.id : null);
      sendResponse({ status: "OPENED" });
      return true;

    case "LOCK_VAULT":
      handleLockVault().then(() => sendResponse({ status: "LOCKED" }));
      return true;

    case "COPY_TO_CLIPBOARD":
      handleSecureClipboardCopy(request.text, request.delaySeconds).then(() => {});
      sendResponse({ status: "COPIED" });
      break;

    // ---- Auto-Fill ----
    case "GET_LOGIN_LIST_FOR_DOMAIN":
      effectiveDomain(sender, request.domain).then(domain => handleGetLoginList(domain)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "CHECK_EXISTING_LOGIN":
      effectiveDomain(sender, request.domain).then(domain => handleCheckExistingLogin(domain, request.username, request.password)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "GET_LOGIN_SECRET":
      effectiveDomain(sender, request.domain).then(domain => withVaultWriteLock(() => handleGetLoginSecret(request.id, domain))).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "GET_LOGIN_TOTP_CODE":
      effectiveDomain(sender, request.domain).then(domain => handleGetLoginTotpCode(request.id, domain)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Content-script 2FA-field autofill (PIN-gated) ----
    case "OPEN_TOTP_FILL_GATE":
      senderTabDomain(sender).then(async (domain) => {
        if (!domain) return sendResponse({ status: "FORBIDDEN" });
        const token = await handleOpenTotpFillGate(domain, senderTabId(sender));
        sendResponse({ status: token ? "OPENED" : "FORBIDDEN", gateToken: token || null });
      }).catch(() => sendResponse({ status: "FORBIDDEN" }));
      return true;

    case "FILL_TOTP_FOR_DOMAIN":
      {
        // v2.4.29 FIX ("Couldn't fill the code"): this message is sent by the
        // small totp-fill-gate popup WINDOW, not by the page. senderTabId()/
        // senderTabDomain() therefore describe the popup itself (its own tab id,
        // and the chrome-extension:// host), which never matches the gate that
        // was stored for the ORIGINAL page tab - so every fill came back
        // FORBIDDEN. When the sender is our own extension page, take the target
        // tab/domain from the request instead; the one-time gate token (bound to
        // that tab + domain) and the live tab-URL re-checks in
        // handleFillTotpForDomain still authorise it. Content-script senders keep
        // using their own sender tab, as before.
        const fromExtensionPage = isExtensionPageSender(sender);
        const tabId = fromExtensionPage ? Number(request.tabId) : senderTabId(sender);
        const domainPromise = fromExtensionPage
          ? Promise.resolve(hostnameOf(request.domain))
          : senderTabDomain(sender);
        domainPromise
          .then(domain => handleFillTotpForDomain(domain, tabId, request.gateToken))
          .then(sendResponse)
          .catch(() => sendResponse({ status: "ERROR" }));
        return true;
      }

    case "GENERATE_PASSWORD":
      sendResponse({ password: CryptoEngine.generatePassword(request.options || {}) });
      break;
    case "GENERATE_PASSPHRASE":
      sendResponse({ password: CryptoEngine.generatePassphrase(request.options || {}) });
      break;

    // ---- Auto-Save ----
    case "STASH_PENDING_SAVE":
      senderTabDomain(sender).then(domain => {
        const data = request.data || {};
        if (!domain || !validatePendingSaveCandidate(data, domain)) return sendResponse({ status: "INVALID" });
        handleStashPendingSave({ ...data, url: data.url, domain }).then(() => sendResponse({ status: "STASHED" }));
      });
      return true;

    case "GET_PENDING_SAVE_FOR_DOMAIN":
      effectiveDomain(sender, request.domain).then(domain => handleGetPendingSave(domain)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DISMISS_PENDING_SAVE":
      chrome.storage.session.remove("pendingSaveCandidate", () => sendResponse({ status: "DISMISSED" }));
      return true;

    case "SAVE_NEW_LOGIN":
      withVaultWriteLock(() => handleSaveNewLogin(request.data)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "UPDATE_EXISTING_LOGIN":
      withVaultWriteLock(() => handleUpdateExistingLogin(request.data, request.targetId)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "SAVE_AS_NEW_LOGIN":
      withVaultWriteLock(() => handleSaveAsNewLogin(request.data)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "SAVE_LOGIN_FULL":
      withVaultWriteLock(() => handleSaveLoginFull(request.data)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Combined "Home" dashboard summary (vault side) ----
    case "GET_VAULT_SUMMARY":
      handleGetVaultSummary().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Unified Trash tab: Vault's side (encrypted, so only readable/
    // restorable while unlocked - see handleGetVaultTrash's comment) ----
    case "GET_VAULT_TRASH":
      handleGetVaultTrash().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;
    case "RESTORE_VAULT_TRASH_ITEM":
      withVaultWriteLock(() => handleRestoreVaultTrashItem(request.itemId)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;
    case "DELETE_VAULT_TRASH_ITEM":
      withVaultWriteLock(() => handleDeleteVaultTrashItem(request.itemId)).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;
    case "EMPTY_VAULT_TRASH":
      withVaultWriteLock(() => handleEmptyVaultTrash()).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Local common/weak-password check (offline, no network calls) ----
    case "CHECK_COMMON_PASSWORD":
      isCommonPassword(request.password).then((isCommon) => sendResponse({ isCommon }));
      return true;

    // ---- Half B: Browser Lock quick actions from the dashboard ----
    case "LOCK_BROWSER_NOW":
      lockSequence("manual").then(() => sendResponse({ status: "LOCKED" }));
      return true;

    case "GET_LOCK_SUMMARY":
      handleGetLockSummary().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // Small on-device toast for cases like quickStickyNote()'s "saved
    // temporarily" fallback - popup-mini.js's own window closes itself
    // right after firing this, so a notification is the only way the
    // person actually sees the message.
    // ---- Firewall panel (extension pages only - listed in EXTENSION_ONLY_ACTIONS) ----
    case "FIREWALL_GET_STATE":
      firewallReady.then(() => Firewall.getState()).then(sendResponse).catch(() => sendResponse({ status: "ERROR" }));
      return true;

    case "FIREWALL_UPDATE":
      firewallReady.then(() => Firewall.applyUpdate(request.op, request.value)).then(sendResponse).catch(() => sendResponse({ status: "ERROR" }));
      return true;

    case "FIREWALL_TEST_URL":
      firewallReady.then(async () => {
        const url = String(request.url || "").trim();
        const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : "https://" + url;
        const hosts = await getFirewallSavedHosts();
        const settings = Firewall.getSettings();
        return {
          url: withProto,
          navigation: Firewall.evaluateNavigation(withProto, settings, hosts),
          autofill: Firewall.evaluateAutofill(withProto, settings),
          savedSitesChecked: hosts.length
        };
      }).then(sendResponse).catch(() => sendResponse({ status: "ERROR" }));
      return true;

    case "SHOW_NOTIFICATION":
      chrome.notifications.create("info_" + Date.now(), {
        type: "basic",
        iconUrl: "icons/icon128.png",
        title: request.title || "PRO SECURITY",
        message: request.message || "",
        priority: 0
      });
      sendResponse({ ok: true });
      return true;

    // ---- Unified Backup tab: one file covers both Vault + Browser Lock ----
    case "LOG_ACTIVITY":
      logActivity(request.type, request.details || {}).then(() => sendResponse({ status: "OK" }));
      return true;

    case "CLEAR_ACTIVITY_LOG":
      Store.set({ activityLog: [], clearVaultHistoryPending: true }).then(async () => {
        const result = await handleClearVaultHistory();
        if (result && result.status === "OK") await Store.set({ clearVaultHistoryPending: false });
        sendResponse({ status: "OK" });
      });
      return true;

    case "EXPORT_FULL_BACKUP":
      handleExportFullBackup().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "IMPORT_FULL_BACKUP":
      handleImportFullBackup(request.payload).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Unified Activity tab: Vault login history + Browser Lock log ----
    case "GET_VAULT_HISTORY":
      handleGetVaultHistory().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Half C: Google Drive backup sync ----
    case "DRIVE_CONNECT":
      driveConnect().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DRIVE_DISCONNECT":
      driveDisconnect().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DRIVE_SYNC_NOW":
      driveSyncNow().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DRIVE_RESTORE":
      driveRestoreFromDrive().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DRIVE_GET_STATUS":
      driveGetStatus().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DRIVE_CHECK_CONNECTION":
      driveCheckConnection().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "DRIVE_SET_AUTOSYNC":
      driveSetAutoSync(request.enabled).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    // ---- Half D: Local Backup Folder sync (File System Access API) ----
    case "LOCAL_BACKUP_CONNECT":
      localBackupConnect(request.folderName).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "LOCAL_BACKUP_DISCONNECT":
      localBackupDisconnect().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "LOCAL_BACKUP_SET_AUTOSYNC":
      localBackupSetAutoSync(request.enabled).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "LOCAL_BACKUP_SYNC_NOW":
      localBackupSyncNow().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "LOCAL_BACKUP_GET_STATUS":
      localBackupGetStatus().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "BACKUP_GET_OVERALL_STATUS":
      computeBackupOverallStatus().then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "CLEAR_VAULT_HISTORY":
      withVaultWriteLock(() => handleClearVaultHistory()).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "STICKY_OPEN":
      handleStickyOpen(request.noteId).then(sendResponse).catch((e) => sendResponse({ status: "ERROR", message: String((e && e.message) || e) }));
      return true;

    case "STICKY_PIN":
      handleStickyPin(request.windowId).then(() => sendResponse({ status: "PINNED" }));
      return true;

    case "STICKY_UNPIN":
      handleStickyUnpin(request.windowId).then(() => sendResponse({ status: "UNPINNED" }));
      return true;

    default:
      return false;
  }
  return true;
});

/* =========================================================================
 * STICKY NOTES — floating popup windows + "pin above other Chrome windows"
 * ========================================================================= */

const STICKY_PINNED_KEY = "pinnedStickyWindows"; // session-only, resets on browser close
const STICKY_WINDOW_MAP_KEY = "stickyWindowMap"; // noteId -> windowId, so re-opening focuses the existing window

async function getPinnedStickyWindows() {
  const res = await chrome.storage.session.get([STICKY_PINNED_KEY]);
  return Array.isArray(res[STICKY_PINNED_KEY]) ? res[STICKY_PINNED_KEY] : [];
}
async function setPinnedStickyWindows(list) {
  await chrome.storage.session.set({ [STICKY_PINNED_KEY]: list });
}
async function getStickyWindowMap() {
  const res = await chrome.storage.session.get([STICKY_WINDOW_MAP_KEY]);
  return res[STICKY_WINDOW_MAP_KEY] || {};
}
async function setStickyWindowMap(map) {
  await chrome.storage.session.set({ [STICKY_WINDOW_MAP_KEY]: map });
}

// Opens a note in its own small "popup" type window (no tabs/toolbar - this
// is what gives it the toast/sticky-note feel). If that note already has a
// window open, focuses it instead of creating a duplicate.
async function handleStickyOpen(noteId) {
  if (!noteId) return { error: "missing noteId" };
  const map = await getStickyWindowMap();

  if (map[noteId]) {
    try {
      await chrome.windows.update(map[noteId], { focused: true });
      return { windowId: map[noteId] };
    } catch (e) {
      delete map[noteId]; // window was closed some other way - fall through and recreate
    }
  }

  const win = await chrome.windows.create({
    url: chrome.runtime.getURL(`sticky-popup.html?id=${encodeURIComponent(noteId)}`),
    type: "popup",
    width: 300,
    height: 340,
    focused: true,
  });
  map[noteId] = win.id;
  await setStickyWindowMap(map);
  return { windowId: win.id };
}

async function handleStickyPin(windowId) {
  if (!windowId) return;
  const pinned = await getPinnedStickyWindows();
  if (!pinned.includes(windowId)) {
    pinned.push(windowId);
    await setPinnedStickyWindows(pinned);
  }
}

async function handleStickyUnpin(windowId) {
  if (!windowId) return;
  const pinned = await getPinnedStickyWindows();
  await setPinnedStickyWindows(pinned.filter((id) => id !== windowId));
}

// "Pin" can't be true OS-level always-on-top - Chrome extensions have no API
// for that, it's outside the browser's control. What we CAN do: whenever
// focus moves to any other Chrome window, immediately refocus the pinned
// sticky window(s) so they stay on top of your other Chrome windows/tabs.
chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  const pinned = await getPinnedStickyWindows();
  if (!pinned.length) return;
  for (const wid of pinned) {
    if (wid === windowId) continue;
    try {
      await chrome.windows.update(wid, { focused: true });
    } catch (e) {
      await handleStickyUnpin(wid); // window no longer exists
    }
  }
});

// Clean up bookkeeping when a sticky window (pinned or not) is closed.
chrome.windows.onRemoved.addListener(async (windowId) => {
  await handleStickyUnpin(windowId);
  const map = await getStickyWindowMap();
  const noteId = Object.keys(map).find((k) => map[k] === windowId);
  if (noteId) {
    delete map[noteId];
    await setStickyWindowMap(map);
  }
});

// ---- Scheduled Lock: locks at a fixed clock time every day, independent
// of the idle-based auto-lock above. chrome.alarms doesn't understand
// "daily at 23:00" directly, so we compute the next occurrence of that
// time (today if it hasn't passed yet, otherwise tomorrow) and then repeat
// every 24h from there with periodInMinutes.
function armScheduledLock(timeStr) {
  const [h, m] = (timeStr || "23:00").split(":").map(Number);
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h || 0, m || 0, 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  chrome.alarms.clear(SCHEDULED_LOCK_ALARM, () => {
    chrome.alarms.create(SCHEDULED_LOCK_ALARM, { when: next.getTime(), periodInMinutes: 24 * 60 });
  });
}
function disarmScheduledLock() {
  chrome.alarms.clear(SCHEDULED_LOCK_ALARM);
}
// Re-arm on every service-worker start if the setting is on (alarms don't
// survive a full browser restart, only a worker restart - same reasoning
// as the Drive auto-sync alarm below).
chrome.storage.local.get(["scheduledLockEnabled", "scheduledLockTime"], (data) => {
  if (data.scheduledLockEnabled) armScheduledLock(data.scheduledLockTime);
});
// React live if the setting changes while the worker is already running.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.scheduledLockEnabled || changes.scheduledLockTime) {
    chrome.storage.local.get(["scheduledLockEnabled", "scheduledLockTime"], (data) => {
      if (data.scheduledLockEnabled) armScheduledLock(data.scheduledLockTime);
      else disarmScheduledLock();
    });
  }
});

async function runActivityRetentionCleanup() {
  try {
    await pruneActivityLog();
    const key = await getActiveVaultKey();
    if (!key) return;
    const { activityRetentionDays } = await Store.get(['activityRetentionDays']);
    const days = Number(activityRetentionDays);
    if (!(days > 0)) return;
    const vault = await decryptCurrentVault();
    if (!vault || !Array.isArray(vault.history)) return;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const before = vault.history.length;
    vault.history = vault.history.filter((e) => Number(e.timestamp) >= cutoff);
    if (vault.history.length !== before) {
      const encrypted = await CryptoEngine.encrypt(vault, key);
      await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
    }
  } catch (e) { console.warn('Activity retention cleanup skipped:', e && e.message); }
}

function armActivityRetentionAlarm() {
  chrome.alarms.get(ACTIVITY_RETENTION_ALARM, (a) => { if (!a) chrome.alarms.create(ACTIVITY_RETENTION_ALARM, { periodInMinutes: 24 * 60 }); });
}
armActivityRetentionAlarm();
runActivityRetentionCleanup();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SCHEDULED_LOCK_ALARM) {
    lockSequence("scheduled");
  }
  if (alarm.name === PERIODIC_BACKUP_ALARM) {
    runAutoBackupCycle(false).catch((e) => console.log("Periodic backup check skipped:", e && e.message));
  }
  if (alarm.name === CHANGE_BACKUP_ALARM) {
    // Fires once, 15 minutes after the last watched change. Still
    // hash-gated (skips a destination with nothing new to write) and skips
    // entirely if neither destination is connected.
    runAutoBackupCycle(false).catch((e) => console.log("Change-triggered backup skipped:", e && e.message));
  }
  if (alarm.name === WEEKLY_CHECKUP_ALARM) {
    runWeeklyCheckup();
  }
  if (alarm.name === ACTIVITY_RETENTION_ALARM) {
    runActivityRetentionCleanup();
  }
});

// Watches for actual vault/notes/Browser Lock content changes (from ANY
// page - vault.js, notes.js, dashboard.js, trash.js, settings-panel.js all
// write straight to chrome.storage.local) and, if either backup destination
// is connected with auto-sync on, arms/resets the 15-minute debounce alarm
// above. This is the ONLY thing that triggers an automatic backup now -
// without a change, nothing runs, ever.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  const touchedWatchedKey = Object.keys(changes).some((k) => CHANGE_BACKUP_WATCHED_KEYS.has(k));
  if (!touchedWatchedKey) return;

  chrome.storage.local.get(["driveAutoSyncOn", "localBackupAutoSyncOn"], (data) => {
    if (data.driveAutoSyncOn || data.localBackupAutoSyncOn) {
      chrome.alarms.create(CHANGE_BACKUP_ALARM, { delayInMinutes: CHANGE_BACKUP_DEBOUNCE_MINUTES });
    }
  });
});

// ---- Weekly Checkup: one consolidated notification (not several separate
// ones - avoids nagging) covering things that are easy to forget about
// since they don't come up in normal day-to-day use. ----
async function runWeeklyCheckup() {
  // Throttle checkups independently of the alarm. MV3 service workers can
  // restart frequently; this prevents repeated OS notifications if an alarm
  // fires more than once or is recreated during a restart.
  const { checkupIntervalDays, lastWeeklyCheckupAt } = await Store.get([
    "checkupIntervalDays", "lastWeeklyCheckupAt"
  ]);
  const intervalMs = Math.max(1, Number(checkupIntervalDays) || 7) * 24 * 60 * 60 * 1000;
  if (lastWeeklyCheckupAt && (Date.now() - lastWeeklyCheckupAt) < intervalMs) return;

  const data = await Store.get(["authMethod", "recoveryKeyHash", "passwordExpiryDays"]);
  const driveStatus = await new Promise((resolve) =>
    chrome.storage.local.get(["driveConnected", "lastManualExportAt"], resolve)
  );
  const meta = await VaultManager.getStoredMeta();
  const hasVault = !!meta.encryptedVault;

  const issues = [];

  if (hasVault && !driveStatus.driveConnected) {
    const daysSinceExport = driveStatus.lastManualExportAt
      ? (Date.now() - driveStatus.lastManualExportAt) / 86400000
      : Infinity;
    if (daysSinceExport >= 7) {
      issues.push("No Google account connected — back up your vault manually from the Backup tab");
    }
  }

  if (data.authMethod && !data.recoveryKeyHash) {
    issues.push("You haven't set a Recovery Key yet — you could get permanently locked out");
  }

  // Only checkable while the vault happens to be unlocked right now -
  // skip silently otherwise rather than prompting for the Master Password
  // just to run a background check.
  if (data.passwordExpiryDays > 0) {
    const key = await getActiveVaultKey();
    if (key) {
      const summary = await handleGetVaultSummary();
      if (summary.oldCount > 0) {
        issues.push(`${summary.oldCount} saved password(s) haven't been changed in a while`);
      }
    }
  }

  if (issues.length === 0) return;

  const { notifyWeeklyCheckup } = await Store.get(["notifyWeeklyCheckup"]);
  if (notifyWeeklyCheckup === false) return;

  // Record the last displayed checkup and use a stable notification ID so a
  // repeated event updates the existing notification instead of stacking.
  await Store.set({ lastWeeklyCheckupAt: Date.now() });
  chrome.notifications.create("weekly_checkup", {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "PRO SECURITY — Weekly checkup",
    message: issues.length === 1 ? issues[0] : `${issues[0]} (+${issues.length - 1} more — open the app for details)`,
    priority: 1,
  });
}

// Runs every N days (user-configurable via Settings > Notifications,
// "checkupIntervalDays" - default 7). Also do one check ~2 minutes after
// every browser startup so a long-running cadence still eventually gets
// checked even on a machine that isn't always on (chrome.alarms with
// periodInMinutes will fire late, not early, so this covers gaps).
async function armWeeklyCheckupAlarm(forceReset = false) {
  const { checkupIntervalDays } = await Store.get(["checkupIntervalDays"]);
  const days = Math.max(1, Number(checkupIntervalDays) || 7);

  // Do not recreate the alarm every time the Manifest V3 service worker wakes.
  // Recreating it resets the 2-minute delay and can cause repeated checkups.
  const existingAlarm = await chrome.alarms.get(WEEKLY_CHECKUP_ALARM);
  if (existingAlarm && !forceReset) return;
  if (forceReset) await chrome.alarms.clear(WEEKLY_CHECKUP_ALARM);
  chrome.alarms.create(WEEKLY_CHECKUP_ALARM, { delayInMinutes: 2, periodInMinutes: days * 24 * 60 });
}
armWeeklyCheckupAlarm();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.checkupIntervalDays) armWeeklyCheckupAlarm(true);
});

chrome.notifications.onClicked.addListener((notificationId) => {
  chrome.notifications.clear(notificationId);
  if (notificationId.startsWith("weekly_checkup_")) {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#backup") });
  } else if (notificationId.startsWith("lockout_")) {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#home") });
  } else if (notificationId.startsWith("drive_error_")) {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html#backup") });
  }
});

// ---- Panic Lock: a keyboard shortcut (see manifest.json "commands") that
// locks the browser instantly from anywhere, without needing the dashboard
// open first. Reuses the exact same lock sequence as "Lock Browser Now".
chrome.commands.onCommand.addListener((command) => {
  if (command === "panic-lock") {
    handleLockVault();
    chrome.storage.session.remove(["pendingSaveCandidate"]);
    copyAndScheduleClear("", 0);
    lockSequence("manual");
  }
});

async function handleSetSessionKey(keyRaw) {
  const epoch = lockEpoch;
  if (!validRawSessionKey(keyRaw)) throw new Error('Invalid session key');
  const hs = await hsApprove('unlock the vault');
  if (!hs.approved) throw new Error(hs.error || 'Desktop approval denied');
  const imported = await CryptoEngine.importKeyRaw(keyRaw);
  if (epoch !== lockEpoch) throw new Error('Vault was locked during unlock');
  activeVaultKey = imported;
  await chrome.storage.session.set({ sessionVaultKeyRaw: keyRaw });
}

let lockEpoch = 0;
async function handleLockVault() {
  lockEpoch++;
  activeVaultKey = null;
  await chrome.storage.session.remove(["sessionVaultKeyRaw", "pendingSaveCandidate", TOTP_GATES_KEY, "mpVerifiedThisSession"]);
  try { chrome.runtime.sendMessage({ action: "VAULT_LOCKED" }).catch(() => {}); } catch (e) {}
}

async function getActiveVaultKey() {
  if (activeVaultKey) return activeVaultKey;
  const res = await chrome.storage.session.get(["sessionVaultKeyRaw"]);
  if (!res.sessionVaultKeyRaw) return null;
  try {
    activeVaultKey = await CryptoEngine.importKeyRaw(res.sessionVaultKeyRaw);
    return activeVaultKey;
  } catch (e) {
    return null;
  }
}

async function handleUnlockWithPin(pin) {
  const epoch = lockEpoch;
  if (!pin) return { status: "WRONG_PIN" };
  const fetched = await hsFetchVaultToSession();
  if (!fetched.ok) return { status: "DESKTOP_LOCKED", error: fetched.error };
  const hsPin = await hsApprove('unlock the vault');
  if (!hsPin.approved) return { status: "DESKTOP_LOCKED", error: hsPin.error };

  const available = await VaultManager.isPinUnlockAvailable();
  if (!available) return { status: "PIN_UNAVAILABLE" };

  const meta = await VaultManager.getStoredMeta();
  try {
    const pinSalt = new Uint8Array(meta.pinSalt);
    const pinIterations = await VaultManager.getPinIterations();
    const pinKey = await CryptoEngine.derivePinKey(pin, pinSalt, pinIterations);
    const vaultKey = await CryptoEngine.unwrapKey(meta.vaultKeyEncByPin, pinKey);
    await CryptoEngine.decrypt(meta.encryptedVault, vaultKey);

    if (epoch !== lockEpoch) return { status: "LOCKED" };
    activeVaultKey = vaultKey;
    const raw = await CryptoEngine.exportKeyRaw(vaultKey);
    await chrome.storage.session.set({ sessionVaultKeyRaw: raw });
    await VaultManager.resetPinAttempts();
    return { status: "OK" };
  } catch (err) {
    const attemptState = await VaultManager.incrementPinAttempts();
    const attempts = typeof attemptState === "object" ? attemptState.attempts : attemptState;
    const attemptsLeft = Math.max(0, VaultManager.MAX_PIN_ATTEMPTS - attempts);
    const retryAfterMs = typeof attemptState === "object" && attemptState.pinLockoutUntil ? Math.max(0, attemptState.pinLockoutUntil - Date.now()) : 0;
    return { status: retryAfterMs > 0 ? "PIN_LOCKED" : "WRONG_PIN", attemptsLeft, retryAfterMs };
  }
}

async function handleSecureClipboardCopy(text, requestedDelay) {
  const hsCopy = await hsApprove('copy a secret');
  if (!hsCopy.approved) return;
  const settings = await Store.get(["clipboardClearSeconds", "securityLevel"]);
  const configured = Number(settings.clipboardClearSeconds) || 30;
  const delay = settings.securityLevel === "high" ? Math.min(configured, 10) : configured;
  return copyAndScheduleClear(text, Math.min(60, Math.max(5, delay)));
}

async function handleOpenVaultUnlockGate(domain, tabId) {
  if (!tabId) return;
  // v2.5.5: never re-prompt for the PIN/Master Password while the vault
  // session is already unlocked (e.g. it was unlocked from the popup or
  // dashboard after the page rendered its "locked" state, or a save toast
  // asked for the gate). Just tell the tab it can proceed. A genuinely
  // locked vault (including after auto-lock clears the session key) still
  // gets the gate window below.
  if (await getActiveVaultKey()) {
    chrome.tabs.sendMessage(tabId, { action: "VAULT_UNLOCKED", domain: domain || "" }).catch(() => {});
    return;
  }
  const url = chrome.runtime.getURL(`vault-unlock-gate.html?domain=${encodeURIComponent(domain || "")}&tabId=${tabId}`);
  chrome.windows.create({ url, type: "popup", width: 380, height: 330 });
}

async function copyAndScheduleClear(text, delaySeconds) {
  try {
    await setupOffscreenDocument("offscreen.html");
    chrome.runtime.sendMessage({
      action: "WRITE_CLIPBOARD",
      text: text,
      delaySeconds: delaySeconds
    });
  } catch (err) {
    console.error("Clipboard operation failed:", err);
  }
}

async function setupOffscreenDocument(path) {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: path,
    // Single offscreen document shared by two unrelated features (secure
    // clipboard auto-clear, and the Local Backup Folder writer below) -
    // both reasons are declared up front since only one offscreen document
    // can exist at a time and reasons can't be amended after creation.
    reasons: ['CLIPBOARD', 'LOCAL_STORAGE'],
    justification: 'Automated secure clipboard auto-clear, and writing the local backup file via the File System Access API'
  });
}

function getEncryptedVault() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["encryptedVault"], (res) => resolve(res.encryptedVault || null));
  });
}

async function decryptCurrentVault() {
  const key = await getActiveVaultKey();
  if (!key) return null;
  const encryptedVault = await getEncryptedVault();
  if (!encryptedVault) return null;
  try {
    return await CryptoEngine.decrypt(encryptedVault, key);
  } catch (e) {
    return null;
  }
}

function hostnameOf(rawUrl) {
  try { return new URL(rawUrl).hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, ""); } catch (e) { return String(rawUrl || "").trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, ""); }
}

// v2.5.37: save title saaf naam (filen.io -> Filen), URL field
// mein poora URL; hostname title par nahi.
function prettyTitleForHost(host) {
  const h = String(host || "").toLowerCase().replace(/^www\./, "");
  const parts = h.split(".").filter(Boolean);
  if (!parts.length) return "";
  let label = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  if (label.length <= 2 && parts.length >= 3) label = parts[parts.length - 3];
  return label ? label[0].toUpperCase() + label.slice(1) : "";
}
function saveTitleFor(data) {
  const t = String((data && data.title) || "").trim();
  const host = hostnameOf(data && data.url);
  if (t && t.toLowerCase() !== host && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(t)) return t;
  return prettyTitleForHost(host) || t || "New Login";
}

const EQUIVALENT_DOMAIN_GROUPS = [
  ["chatgpt.com", "auth.openai.com", "openai.com"],
  ["tuta.com", "app.tuta.com", "tutanota.com"],
  ["filen.io", "app.filen.io", "drive.filen.io"],
  ["facebook.com", "m.facebook.com", "web.facebook.com"],
];
function registrableHost(host) {
  const labels = String(host || "").split(".").filter(Boolean);
  if (labels.length <= 2) return host;
  const multi = ["co","com","org","net","gov","edu","ac","or","ne","go"];
  if (labels[labels.length-1].length === 2 && multi.includes(labels[labels.length-2])) return labels.slice(-3).join(".");
  return labels.slice(-2).join(".");
}
async function domainMatches(itemUrl, pageDomain) {
  if (!itemUrl || !pageDomain) return false;
  const itemHost = hostnameOf(itemUrl);
  const pageHost = hostnameOf(pageDomain);
  if (!itemHost || !pageHost) return false;
  if (itemHost === pageHost) return true;
  for (const group of EQUIVALENT_DOMAIN_GROUPS) {
    if (group.includes(itemHost) && group.includes(pageHost)) return true;
  }
  const { strictDomainMatching } = await Store.get(["strictDomainMatching"]);
  if (strictDomainMatching) return false;
  // Non-strict: same registrable domain only; never a bare public suffix.
  if (itemHost.split(".").length < 2 || pageHost.split(".").length < 2) return false;
  return registrableHost(itemHost) === registrableHost(pageHost);
}

async function handleGetLoginList(domain) {
  const key = await getActiveVaultKey();
  if (!key) {
    const meta = await VaultManager.getStoredMeta();
    return { status: "LOCKED", items: [], pinLength: meta.pinLength || null };
  }
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY", items: [] };
  const matched = [];
  for (const item of (vault.logins || [])) if (await domainMatches(item.url, domain)) matched.push(item);
  const items = matched.map(item => ({ id: item.id, title: item.title, username: item.username, hasTotp: !!item.totp, passwordUpdatedAt: item.passwordUpdatedAt || null }))
    .sort((a, b) => (b.passwordUpdatedAt || 0) - (a.passwordUpdatedAt || 0));
  return { status: "OK", items };
}

async function handleGetLoginTotpCode(id, domain) {
  const hsGate = await hsApprove("reveal a one-time code");
  if (!hsGate.approved) return { status: "DESKTOP_LOCKED", error: hsGate.error };
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };
  const item = (vault.logins || []).find(i => i.id === id);
  if (!item || !item.totp) return { status: "NOT_FOUND" };

  // TOTP is a credential secret too. Apply the same fail-closed origin
  // restriction as GET_LOGIN_SECRET instead of authorizing by item ID alone.
  if (!domain || !(await domainMatches(item.url, domain))) return { status: "FORBIDDEN" };

  const res = await CryptoEngine.generateTOTP(item.totp);
  return { status: "OK", code: res.code, remainingSeconds: res.remainingSeconds };
}

async function handleOpenTotpFillGate(domain, tabId) {
  if (!domain || !tabId) return null;
  const token = await rememberTotpGate(tabId, domain);
  const url = chrome.runtime.getURL(
    `totp-fill-gate.html?domain=${encodeURIComponent(domain)}&tabId=${tabId}&gate=${encodeURIComponent(token)}`
  );
  chrome.windows.create({ url, type: "popup", width: 320, height: 420 });
  return token;
}

async function handleFillTotpForDomain(domain, tabId, gateToken) {
  if (!domain || !Number.isInteger(Number(tabId)) || !(await consumeTotpGate(tabId, gateToken, domain))) return { status: "FORBIDDEN" };
  let tab;
  try { tab = await chrome.tabs.get(Number(tabId)); } catch (e) { return { status: "FORBIDDEN" }; }
  const currentDomain = hostnameOf(tab && tab.url);
  if (!currentDomain || !(await domainMatches(domain, currentDomain))) return { status: "FORBIDDEN" };
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };
  let item = null;
  for (const candidate of (vault.logins || [])) { if ((await domainMatches(candidate.url, domain)) && candidate.totp) { item = candidate; break; } }
  if (!item) return { status: "NOT_FOUND" };
  const res = await CryptoEngine.generateTOTP(item.totp);
  // generateTOTP signals failure with a non-numeric placeholder ("ERROR"/"------").
  // Sending that to the page used to look like success while filling nothing.
  if (!/^\d{6}$/.test(String(res && res.code))) return { status: "BAD_TOTP" };
  // Re-check immediately before sending the secret-derived code. A navigation
  // can occur after the first check while the vault is being decrypted.
  try {
    const latest = await chrome.tabs.get(Number(tabId));
    const latestDomain = hostnameOf(latest && latest.url);
    if (!latestDomain || latestDomain !== currentDomain || !(await domainMatches(domain, latestDomain))) return { status: "FORBIDDEN" };
    await chrome.tabs.sendMessage(Number(tabId), { action: "FILL_TOTP_CODE", code: res.code, gateToken: gateToken });
  } catch (e) {
    return { status: "FORBIDDEN" };
  }
  return { status: "OK" };
}

async function handleCheckExistingLogin(domain, username, password) {
  const key = await getActiveVaultKey();
  if (!key) return { exists: false, samePassword: false, domainExists: false };
  const vault = await decryptCurrentVault();
  if (!vault) return { exists: false, samePassword: false, domainExists: false };
  const siteMatches = [];
  for (const item of (vault.logins || [])) {
    if (await domainMatches(item.url, domain)) siteMatches.push(item);
  }
  const match = siteMatches.find(item => item.username === username) || null;
  const sole = siteMatches.length === 1 ? siteMatches[0] : null;
  return {
    exists: Boolean(match),
    samePassword: Boolean(match && match.password === password),
    matchId: match ? match.id : null,
    domainExists: siteMatches.length > 0,
    domainCount: siteMatches.length,
    // Safe fallback for password-change pages with no username field: only
    // expose identity when exactly one account exists for this domain.
    soleUsername: sole ? sole.username : null,
    soleMatchId: sole ? sole.id : null,
    soleSamePassword: Boolean(sole && sole.password === password)
  };
}

const HISTORY_MAX_ENTRIES = 300;

async function handleGetLoginSecret(id, domain) {
  const hsGate = await hsApprove("reveal a saved login");
  if (!hsGate.approved) return { status: "DESKTOP_LOCKED", error: hsGate.error };
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };
  const item = (vault.logins || []).find(i => i.id === id);
  if (!item) return { status: "NOT_FOUND" };
  // SECURITY FIX: this used to only check the domain when one was actually
  // supplied ("if (domain && ...)"), which fails OPEN - any future caller
  // that forgot to pass a domain (or passed an empty string) would get the
  // secret back with no site-matching check at all. Fail closed instead:
  // no domain means no match, full stop.
  if (!domain || !(await domainMatches(item.url, domain))) return { status: "FORBIDDEN" };

  vault.history = vault.history || [];
  vault.history.push({
    type: "autofill",
    itemId: item.id,
    title: item.title,
    domain: domain || hostnameOf(item.url),
    username: item.username,
    timestamp: Date.now()
  });
  if (vault.history.length > HISTORY_MAX_ENTRIES) {
    vault.history = vault.history.slice(vault.history.length - HISTORY_MAX_ENTRIES);
  }
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));

  return { status: "OK", username: item.username, password: item.password };
}

// Same jittered id generator as vault.js's genItemId() - keeps id
// generation consistent everywhere a new vault item can be created,
// instead of a plain Date.now() that could collide with another item
// created in the same millisecond.
function genItemId() {
  return Date.now() + (crypto.getRandomValues(new Uint32Array(1))[0] % 1000000);
}

async function handleUpdateExistingLogin(data, targetId) {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };
  const existing = (vault.logins || []).find(i => String(i.id) === String(targetId));
  if (!existing) return { status: "NOT_FOUND" };
  // Fail closed: an update token may only replace a login belonging to the
  // current site and same account. This prevents cross-site accidental replace.
  if (!(await domainMatches(existing.url, hostnameOf(data.url))) || existing.username !== data.username) {
    return { status: "FORBIDDEN" };
  }
  existing.password = data.password;
  existing.passwordUpdatedAt = Date.now();
  vault.history = vault.history || [];
  vault.history.push({ type: "edit", itemType: "login", itemId: existing.id, title: existing.title, timestamp: Date.now(), detail: "Password updated" });
  if (vault.history.length > HISTORY_MAX_ENTRIES) vault.history = vault.history.slice(-HISTORY_MAX_ENTRIES);
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise(resolve => chrome.storage.local.set({ encryptedVault: encrypted }, resolve));
  await chrome.storage.session.remove("pendingSaveCandidate");
  return { status: "SAVED" };
}

async function handleSaveNewLogin(data) {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };

  let existing = null; for (const i of (vault.logins || [])) { if ((await domainMatches(i.url, hostnameOf(data.url))) && i.username === data.username) { existing = i; break; } }
  vault.history = vault.history || [];
  if (existing) {
    if (existing.password !== data.password) existing.passwordUpdatedAt = Date.now();
    existing.password = data.password;
    vault.history.push({ type: "edit", itemType: "login", itemId: existing.id, title: existing.title, detail: "Password updated", timestamp: Date.now() });
  } else {
    vault.logins = vault.logins || [];
    const newItemId = genItemId();
    const newItemTitle = saveTitleFor(data);
    vault.logins.push({
      id: newItemId,
      title: newItemTitle,
      url: data.url,
      username: data.username,
      password: data.password,
      totp: "",
      passwordUpdatedAt: Date.now()
    });
    vault.history.push({ type: "add", itemType: "login", itemId: newItemId, title: newItemTitle, timestamp: Date.now() });
  }
  if (vault.history.length > HISTORY_MAX_ENTRIES) vault.history = vault.history.slice(-HISTORY_MAX_ENTRIES);

  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  await chrome.storage.session.remove("pendingSaveCandidate");
  return { status: "SAVED" };
}

// Same as handleSaveNewLogin, but always adds a fresh vault entry - used
// when the person explicitly picks "Save as New" on the update prompt
// instead of letting an existing same-username login get overwritten.
async function handleSaveLoginFull(data) {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };

  const clean = data && typeof data === "object" ? data : {};
  const url = typeof clean.url === "string" ? clean.url.trim() : "";
  const username = typeof clean.username === "string" ? clean.username : "";
  const password = typeof clean.password === "string" ? clean.password : "";
  if (!username || !password) return { status: "INVALID", message: "Username and password are required." };
  if (url && !/^https?:\/\//i.test(url)) return { status: "INVALID", message: "Website URL must start with http:// or https://." };

  const item = {
    id: genItemId(),
    title: saveTitleFor(clean),
    url, username, password,
    totp: typeof clean.totp === "string" ? clean.totp.trim() : "",
    tags: Array.isArray(clean.tags) ? clean.tags.slice(0, 50).map(x => String(x).trim()).filter(Boolean) : [],
    notes: typeof clean.notes === "string" ? clean.notes.slice(0, 10000) : "",
    favorite: !!clean.favorite,
    passwordUpdatedAt: Date.now()
  };
  vault.logins = vault.logins || [];
  vault.logins.push(item);
  vault.history = vault.history || [];
  vault.history.push({ type: "add", itemType: "login", itemId: item.id, title: item.title, timestamp: Date.now() });
  if (vault.history.length > HISTORY_MAX_ENTRIES) vault.history = vault.history.slice(-HISTORY_MAX_ENTRIES);

  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise(resolve => chrome.storage.local.set({ encryptedVault: encrypted }, resolve));
  return { status: "SAVED", id: item.id };
}

async function handleSaveAsNewLogin(data) {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };

  vault.logins = vault.logins || [];
  const dupe = vault.logins.find(i => i.username === data.username && i.password === data.password && hostnameOf(i.url) === hostnameOf(data.url));
  if (dupe) { await chrome.storage.session.remove("pendingSaveCandidate"); return { status: "SAVED", duplicate: true }; }
  const newItemId = genItemId();
  const newItemTitle = saveTitleFor(data);
  vault.logins.push({
    id: newItemId,
    title: newItemTitle,
    url: data.url,
    username: data.username,
    password: data.password,
    totp: "",
    passwordUpdatedAt: Date.now()
  });

  vault.history = vault.history || [];
  vault.history.push({ type: "add", itemType: "login", itemId: newItemId, title: newItemTitle, timestamp: Date.now() });
  if (vault.history.length > HISTORY_MAX_ENTRIES) vault.history = vault.history.slice(-HISTORY_MAX_ENTRIES);
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  await chrome.storage.session.remove("pendingSaveCandidate");
  return { status: "SAVED" };
}

function validatePendingSaveCandidate(data, domain) {
  if (!data || typeof data !== "object" || !domain) return false;
  if (typeof data.username !== "string" || typeof data.password !== "string") return false;
  if (!data.password || data.username.length > 1024 || data.password.length > 4096) return false;
  let url;
  try { url = new URL(data.url); } catch (_) { return false; }
  if (!/^https?:$/i.test(url.protocol)) return false;
  return hostnameOf(url.href) === hostnameOf(domain);
}

function handleStashPendingSave(data) {
  if (!data || !data.password) return Promise.resolve();
  return new Promise((resolve, reject) => chrome.storage.session.set({
    pendingSaveCandidate: { ...data, capturedAt: Date.now() }
  }, () => {
    const e = chrome.runtime.lastError;
    e ? reject(new Error(e.message)) : resolve();
  }));
}

async function handleGetPendingSave(domain) {
  const res = await new Promise((resolve) => chrome.storage.session.get(["pendingSaveCandidate"], resolve));
  const candidate = res.pendingSaveCandidate;
  if (!candidate) return { found: false };
  if (Date.now() - candidate.capturedAt > PENDING_SAVE_TTL_MS) {
    await chrome.storage.session.remove("pendingSaveCandidate");
    return { found: false };
  }
  if (!(await domainMatches(candidate.url, domain))) return { found: false };
  return { found: true, candidate };
}

// Quick-glance numbers for the dashboard's Home panel. Never returns secrets -
// only counts, so it's safe to call even while the vault is locked.
// ---- Vault Trash bridge ----
// Vault-deleted items (logins/cards/secure notes) stay inside the same
// AES-256-GCM encrypted blob as the rest of the vault - trashing them
// in plaintext elsewhere would be a real security regression, so unlike
// Notes trash (plain chrome.storage.local), these can only be read
// or restored while the vault is unlocked. The unified Trash tab calls
// these via messages instead of reaching into vault.js directly (it can't -
// separate iframe, separate JS context).
async function handleGetVaultTrash() {
  const key = await getActiveVaultKey();
  if (!key) return { isUnlocked: false, trash: [] };
  const vault = await decryptCurrentVault();
  if (!vault) return { isUnlocked: true, trash: [] };
  return { isUnlocked: true, trash: vault.trash || [] };
}

async function handleRestoreVaultTrashItem(itemId) {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault || !Array.isArray(vault.trash)) return { status: "NOT_FOUND" };
  const idx = vault.trash.findIndex((i) => i.id === itemId);
  if (idx === -1) return { status: "NOT_FOUND" };
  const [item] = vault.trash.splice(idx, 1);
  const { __type, deletedAt, ...clean } = item;
  const arrayName = __type === "login" ? "logins" : __type === "card" ? "cards" : "notes";
  vault[arrayName] = vault[arrayName] || [];
  vault[arrayName].push(clean);
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  return { status: "OK" };
}

async function handleDeleteVaultTrashItem(itemId) {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault || !Array.isArray(vault.trash)) return { status: "NOT_FOUND" };
  vault.trash = vault.trash.filter((i) => i.id !== itemId);
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  return { status: "OK" };
}

async function handleEmptyVaultTrash() {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "NOT_FOUND" };
  vault.trash = [];
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  return { status: "OK" };
}

async function handleGetVaultSummary() {
  const meta = await VaultManager.getStoredMeta();
  const key = await getActiveVaultKey();
  if (!key) {
    return { isUnlocked: false, totalLogins: 0, weakCount: 0, reused: 0, breachedCount: 0, oldCount: 0, recent: [], hasVault: !!meta.encryptedVault };
  }
  const vault = await decryptCurrentVault();
  if (!vault) return { isUnlocked: true, totalLogins: 0, weakCount: 0, reused: 0, breachedCount: 0, oldCount: 0, recent: [] };

  const { passwordExpiryDays } = await Store.get(["passwordExpiryDays"]);
  const expiryMs = (passwordExpiryDays || 0) * 24 * 60 * 60 * 1000;
  const now = Date.now();

  const logins = vault.logins || [];
  const seenPasswords = {}; // password -> array of titles sharing it
  let weakCount = 0;
  let breachedCount = 0;
  let oldCount = 0;
  const oldItems = [];
  for (const l of logins) {
    const strength = CryptoEngine.calculatePasswordStrength ? CryptoEngine.calculatePasswordStrength(l.password) : null;
    if (strength && typeof strength.score === "number" && strength.score < 40) weakCount++;
    if (l.password) {
      seenPasswords[l.password] = seenPasswords[l.password] || [];
      seenPasswords[l.password].push(l.title || "Untitled");
    }
    if (l.password && (await isCommonPassword(l.password))) breachedCount++;

    // passwordUpdatedAt is only tracked going forward - for entries created
    // before this feature existed, fall back to the id, which has always
    // been a Date.now() timestamp from when the entry was first added.
    const lastChanged = l.passwordUpdatedAt || l.id || 0;
    if (expiryMs > 0 && lastChanged && (now - lastChanged) > expiryMs) {
      oldCount++;
      oldItems.push({ title: l.title || "Untitled", daysOld: Math.floor((now - lastChanged) / (24 * 60 * 60 * 1000)) });
    }
  }

  let reused = 0;
  const duplicateGroups = [];
  Object.values(seenPasswords).forEach((titles) => {
    if (titles.length > 1) {
      reused += titles.length;
      duplicateGroups.push(titles);
    }
  });
  oldItems.sort((a, b) => b.daysOld - a.daysOld);

  const recent = (vault.history || [])
    .slice(-5)
    .reverse()
    .map((h) => ({ title: h.title, domain: h.domain, timestamp: h.timestamp }));

  const securityScore = Math.max(0, Math.min(100, Math.round(
    100 - (weakCount * 8) - (reused * 5) - (breachedCount * 10) - (oldCount * 3)
  )));

  return {
    isUnlocked: true,
    totalLogins: logins.length,
    weakCount,
    reused,
    duplicateGroups,
    breachedCount,
    oldCount,
    oldItems,
    passwordExpiryDays: passwordExpiryDays || 0,
    securityScore,
    recent
  };
}

/* =========================================================================
 * HALF B — Browser Lock (unchanged behavior from Pro Browser Lock)
 * ========================================================================= */

let isLocking = false;

chrome.runtime.onStartup.addListener(async () => {
  armActivityRetentionAlarm();
  await runActivityRetentionCleanup();
  // Vault half: chrome.storage.session is *supposed* to clear itself when
  // Chrome fully closes, but this is not airtight in every Chrome build/
  // setting (e.g. "Continue where you left off" session restore). If the
  // user's "Require Master Password after Chrome restart" setting is on
  // (the default), wipe the vault's session state explicitly on every real
  // browser startup so the Master Password is always required again - not
  // just the PIN. If the user turned that setting off, leave it alone and
  // let the normal re-entry-days window (mpReentryDays) decide instead.
  const { mpRequireOnRestart } = await chrome.storage.local.get(['mpRequireOnRestart']);
  if (mpRequireOnRestart !== false) {
    await chrome.storage.session.remove(['sessionVaultKeyRaw', 'mpVerifiedThisSession']);
  }

  const { lockOnStartup } = await Store.get(['lockOnStartup']);
  if (lockOnStartup !== false) lockSequence('startup');
});

async function openWelcomePage() {
  const url = chrome.runtime.getURL("welcome.html");
  try {
    // Use the callback form so Chrome reports any tab-creation error instead
    // of leaving first-run onboarding silently missing.
    await new Promise((resolve) => {
      chrome.tabs.create({ url, active: true }, (tab) => {
        if (chrome.runtime.lastError) {
          console.warn("PRO SECURITY: could not open welcome page:", chrome.runtime.lastError.message);
        }
        resolve(tab || null);
      });
    });
  } catch (e) {
    console.warn("PRO SECURITY: welcome page failed to open:", e);
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  (async () => {
    try {
      const data = await Store.get(Object.keys(DEFAULTS));
      const toSet = {};
      Object.keys(DEFAULTS).forEach((k) => {
        if (data[k] === undefined) toSet[k] = DEFAULTS[k];
      });
      if (Object.keys(toSet).length) await Store.set(toSet);
      await repairOrphanedAuthMethod();

      if (details.reason === "install") {
        // Always open onboarding in a fresh, active tab on first installation.
        // A short delay gives Chrome time to finish installing the extension
        // and avoids losing tab creation during service-worker startup.
        setTimeout(() => openWelcomePage(), 150);
        return;
      }

      // Never lock the browser during a first install. On updates, preserve the
      // configured startup-lock behavior.
      const { lockOnStartup } = await Store.get(['lockOnStartup']);
      handleLockVault(); // update: lock vault only, never close user windows
    } catch (e) {
      console.error('PRO SECURITY: onInstalled initialization failed:', e);
      if (details.reason === 'install') setTimeout(() => openWelcomePage(), 250);
    }
  })();
});

// NOTE: the toolbar icon opens popup-mini.html (default_popup), a small gate
// that (after verifying the PIN/password, if one is set) opens dashboard.html
// in a new tab. The previous chrome.action.onClicked handler that used to
// open settings.html directly has been removed - "Browser Lock" is now a
// section inside the
// dashboard, and full settings remain reachable from there or via the
// extension's Options page (still settings-panel.html).

// Keep Chrome's native idle threshold in sync with the user's Browser Lock
// setting. The previous code hard-coded a 60-second threshold, so selecting
// 5/15/30 minutes still locked the browser after roughly one minute.
async function configureIdleDetection() {
  const { autoLockMinutes, lockFeatureEnabled } = await Store.get([
    'autoLockMinutes',
    'lockFeatureEnabled'
  ]);
  const minutes = Number(autoLockMinutes) || 0;
  const seconds = lockFeatureEnabled !== false && minutes > 0
    ? Math.max(15, Math.round(minutes * 60))
    : 60;

  chrome.idle.setDetectionInterval(seconds);

  // If the setting changes while Chrome is already idle, a new idle event
  // may not fire. Query the current state so the new threshold takes effect.
  if (lockFeatureEnabled !== false && minutes > 0) {
    const state = await new Promise((resolve) => chrome.idle.queryState(seconds, resolve));
    if (state === 'idle' || state === 'locked') lockSequence('autolock');
  }
}

configureIdleDetection();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.autoLockMinutes || changes.lockFeatureEnabled) {
    configureIdleDetection().catch((e) => console.error('Idle detection update failed:', e));
  }
});

chrome.idle.onStateChanged.addListener(async (state) => {
  if (state !== 'idle' && state !== 'locked') return;
  const { autoLockMinutes, lockFeatureEnabled } = await Store.get([
    'autoLockMinutes',
    'lockFeatureEnabled'
  ]);
  if (lockFeatureEnabled !== false && (Number(autoLockMinutes) || 0) > 0) {
    lockSequence('autolock');
  }
});

chrome.windows.onBoundsChanged.addListener(async (win) => {
  if (win.state !== 'minimized') return;
  const { lockOnMinimize } = await Store.get(['lockOnMinimize']);
  if (lockOnMinimize) lockSequence('autolock');
});

// Detects and repairs an "orphaned" Browser Lock configuration: authMethod
// set with no matching secret to verify against. This should only ever
// happen after restoring a Backup - handleExportFullBackup intentionally
// never includes auth secrets (userSecretHash/authSalt/totpSecret/
// fingerprintCredentialId), since exporting them would be a serious offline
// attack surface. But authMethod itself IS a normal, non-secret preference,
// so a restored backup can leave authMethod set with nothing behind it.
// Left alone, that shows a PIN/password/etc. prompt on every lock that can
// never be satisfied - a permanent lockout with no way back in. Self-heal
// by clearing the orphaned method so Browser Lock reverts to "not set up
// yet" and the person can choose a fresh PIN from the dashboard.
async function repairOrphanedAuthMethod() {
  const data = await Store.get(['authMethod', 'userSecretHash', 'authSalt', 'totpSecret', 'fingerprintCredentialId']);
  if (!data.authMethod) return;
  const usable =
    (['pin', 'password', 'pattern'].includes(data.authMethod) && !!data.userSecretHash && !!data.authSalt) ||
    (data.authMethod === 'totp' && !!data.totpSecret) ||
    (data.authMethod === 'fingerprint' && !!data.fingerprintCredentialId);
  if (!usable) {
    await Store.set({ authMethod: null, pinLength: null });
    logActivity('auth_method_reset', { detail: 'Restored settings had no matching secret' }).catch(() => {});
  }
}

// v2.4.29 FIX (two lock windows on Chrome start): the old guard checked
// `isLocking` but only SET it after two awaits, so when several triggers fire
// together at browser start (onStartup + idle/'locked' state + window events)
// each one passed the check and opened its own lock window - and the later
// run also overwrote the saved tabs with an empty list. Now the flag is taken
// synchronously, and we also look for a lock window that is already open
// (survives a service-worker restart, which resets the in-memory flag).
async function findExistingLockWindow() {
  const lockUrl = chrome.runtime.getURL('lock.html');
  const wins = await chrome.windows.getAll({ populate: true });
  return wins.find((w) => (w.tabs || []).some((t) => {
    const u = String(t.url || t.pendingUrl || '');
    // lock.html?flow=reset... is the Dashboard's method-change window, not the lock screen.
    return u.startsWith(lockUrl) && !u.includes('flow=');
  })) || null;
}

async function lockSequence(reason) {
  if (isLocking) return;
  isLocking = true;
  try {
    await repairOrphanedAuthMethod();
    const { lockFeatureEnabled, authMethod } = await Store.get(['lockFeatureEnabled', 'authMethod']);
    await handleLockVault(); // vault locks even if Browser Lock is off/unset
    if (lockFeatureEnabled === false && reason !== 'manual') return;
    if (!authMethod) return; // vault already locked above

    const existingLock = await findExistingLockWindow();
    if (existingLock) {
      chrome.windows.update(existingLock.id, { focused: true }).catch(() => {});
      return;
    }

    const windows = await chrome.windows.getAll({ populate: true });
    const windowsToRestore = [];

    windows.forEach((win) => {
      const tabs = win.tabs
        .filter((tab) => tab.url && !tab.url.includes(chrome.runtime.id))
        .map((tab) => ({ url: tab.url, pinned: tab.pinned, active: tab.active }));
      if (tabs.length > 0) {
        windowsToRestore.push({
          tabs,
          incognito: !!win.incognito,
          focused: !!win.focused,
          left: win.left,
          top: win.top,
          width: win.width,
          height: win.height,
          state: win.state, // 'normal' | 'maximized' | 'minimized' | 'fullscreen'
        });
      }
    });

    await setSessionSavedWindows(windowsToRestore);
    if (reason === 'autolock' || reason === 'manual' || reason === 'scheduled') await logActivity('autolock');

    // SECURITY: every actual Browser Lock sequence must also clear the
    // Password Vault's unlocked session key. This includes startup/update
    // locks as well as idle/manual/scheduled locks.
    await handleLockVault();

    await new Promise((resolve) => {
      chrome.windows.create(
        {
          url: chrome.runtime.getURL('lock.html'),
          type: 'popup',
          focused: true,
          width: 700,
          height: 700,
          state: 'normal',
        },
        (lockWin) => {
          if (chrome.runtime.lastError || !lockWin) { resolve(); return; }
          windows.forEach((win) => {
            if (win.id !== lockWin.id) {
              chrome.windows.remove(win.id).catch(() => {});
            }
          });
          resolve();
        }
      );
    });
  } catch (e) {
    console.error('Lock sequence failed:', e);
  } finally {
    isLocking = false;
  }
}

// Quick-glance numbers for the dashboard's Home / Browser Lock panels.
async function handleGetLockSummary() {
  const data = await Store.get(Object.keys(DEFAULTS));
  const cutoff = Date.now() - SEVEN_DAYS_MS;
  const recentLog = (data.activityLog || []).filter((l) => l.ts >= cutoff);
  return {
    isSetUp: !!data.authMethod,
    authMethod: data.authMethod,
    autoLockMinutes: data.autoLockMinutes || 0,
    lockOnStartup: data.lockOnStartup !== false,
    scheduledLockEnabled: !!data.scheduledLockEnabled,
    scheduledLockTime: data.scheduledLockTime || '23:00',
    failedAttemptsRecent: recentLog.filter((l) => l.type === 'fail').length,
    lastUnlock: (recentLog.filter((l) => l.type === 'unlock')[0] || {}).ts || null
  };
}

/* =========================================================================
 * Unified Backup: one file, covers both the encrypted Vault and Browser
 * Lock's own settings/auth data, instead of two separate exports.
 * ========================================================================= */

async function handleExportFullBackup() {
  const vaultMeta = await VaultManager.getStoredMeta();
  const lockSettingsRaw = await Store.get(Object.keys(DEFAULTS));
  // Never export Browser Lock authentication secrets in the unified backup.
  // They are installation-specific credentials; exporting hashes/secrets would
  // create an offline attack surface and would also expose TOTP auth material.
  // Non-secret lock preferences are portable and are safe to restore.
  const BROWSER_LOCK_SECRET_KEYS = new Set([
    "userSecretHash", "authSalt", "totpSecret", "fingerprintCredentialId",
    "recoveryKeyHash", "failedAttempts", "totalFails", "lockoutUntil", "savedWindows", "activityLog"
  ]);
  const lockSettings = Object.fromEntries(Object.entries(lockSettingsRaw).filter(([k]) => !BROWSER_LOCK_SECRET_KEYS.has(k)));
  // Notes (and folder names) are encrypted at rest with the same vault key
  // (see notes-lib.js). Rather than decrypt them here, the raw ciphertext
  // is copied straight into the backup - exactly like the vault's own
  // encryptedVault blob below - so exporting never requires the vault to
  // be unlocked, and the backup file itself never holds plaintext notes.
  // Whoever restores this backup unlocks the accompanying vault with their
  // Master Password as normal, and that same key transparently decrypts
  // these notes too, since it's the identical vaultKey.
  // Only SAVED notes ride along - temporary (session-only) notes are
  // intentionally excluded, same reasoning as the vault's session-only
  // unlock key: they're meant to disappear when the browser closes.
  const notesData = await new Promise((resolve) => {
    chrome.storage.local.get([NotesManager.LOCAL_KEY, NotesManager.FOLDERS_KEY], (result) => {
      resolve({
        notes: result[NotesManager.LOCAL_KEY] ?? null,
        folders: result[NotesManager.FOLDERS_KEY] ?? null
      });
    });
  });
  return {
    status: "OK",
    payload: {
      appName: "PRO SECURITY",
      formatVersion: 2, // v2: notes/noteFolders are now vault-key-encrypted ciphertext, not plain arrays
      exportedAt: Date.now(),
      vault: (vaultMeta.salt && vaultMeta.vaultKeyEncByMP && vaultMeta.encryptedVault) ? {
        salt: vaultMeta.salt,
        vaultKeyEncByMP: vaultMeta.vaultKeyEncByMP,
        encryptedVault: vaultMeta.encryptedVault,
        // Without this, restoring on another device/profile would derive
        // the unlock key with today's default iteration count instead of
        // whatever this vault was actually created with, and silently fail
        // to unlock (wrong key, not a "wrong password" error).
        pbkdf2Iterations: await VaultManager.getMpIterations()
      } : null,
      browserLock: lockSettings,
      notes: notesData.notes,
      noteFolders: notesData.folders
    }
  };
}

async function handleImportFullBackup(payload) {
  const localKeys = [
    "encryptedVault", "salt", "vaultKeyEncByMP", "pbkdf2Iterations",
    "pinEnabled", "pinSalt", "vaultKeyEncByPin", "pinAttempts", "lastMasterUnlockAt",
    NotesManager.LOCAL_KEY, NotesManager.FOLDERS_KEY,
    ...Object.keys(DEFAULTS)
  ];
  try {
    if (!payload || typeof payload !== "object") return { status: "ERROR", message: "Backup file is malformed." };
    if (payload.appName !== undefined && payload.appName !== "PRO SECURITY") return { status: "ERROR", message: "This backup is not a PRO SECURITY backup." };
    if (payload.formatVersion !== undefined && ![1,2].includes(Number(payload.formatVersion))) return { status: "ERROR", message: "Unsupported backup format." };
    if (!payload.vault && !payload.browserLock && payload.notes == null) return { status: "ERROR", message: "Backup file is malformed or unrecognized." };

    const restoringVault = !!payload.vault;
    if (restoringVault) {
      const v = payload.vault;
      const validSalt = Array.isArray(v.salt) && v.salt.length >= 8 && v.salt.length <= 128 && v.salt.every(n => Number.isInteger(n) && n >= 0 && n <= 255);
      if (typeof v !== "object" || !validSalt || typeof v.vaultKeyEncByMP !== "string" || !v.vaultKeyEncByMP || typeof v.encryptedVault !== "string" || !v.encryptedVault) {
        return { status: "ERROR", message: "Vault backup data is invalid." };
      }
      const iterations = Number(v.pbkdf2Iterations || 100000);
      if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 10000000) return { status: "ERROR", message: "Vault key-derivation settings are invalid." };
    }
    if (payload.browserLock !== undefined && payload.browserLock !== null && (typeof payload.browserLock !== "object" || Array.isArray(payload.browserLock))) {
      return { status: "ERROR", message: "Browser Lock settings are invalid." };
    }
    if (typeof payload.notes === "string" && payload.notes.length > 20_000_000) return { status: "ERROR", message: "Notes backup is too large." };
    if (typeof payload.noteFolders === "string" && payload.noteFolders.length > 2_000_000) return { status: "ERROR", message: "Notes folder backup is too large." };
    if (Array.isArray(payload.notes) && payload.notes.length > 10000) return { status: "ERROR", message: "Notes backup contains too many items." };
    if (Array.isArray(payload.noteFolders) && payload.noteFolders.length > 1000) return { status: "ERROR", message: "Notes folder backup contains too many items." };

    // Snapshot everything this import can mutate. Validation happens before the
    // first write; if any later write fails, restore the exact prior state.
    const before = await new Promise((resolve, reject) => chrome.storage.local.get(localKeys, r => {
      const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(r);
    }));
    const beforeSession = await new Promise(resolve => chrome.storage.session.get(["sessionVaultKeyRaw"], resolve));

    const restoreSnapshot = async () => {
      const current = await new Promise((resolve, reject) => chrome.storage.local.get(localKeys, r => {
        const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(r);
      }));
      const removeKeys = localKeys.filter(k => !(k in before) && (k in current));
      if (removeKeys.length) await new Promise((resolve, reject) => chrome.storage.local.remove(removeKeys, () => {
        const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
      }));
      if (Object.keys(before).length) await new Promise((resolve, reject) => chrome.storage.local.set(before, () => {
        const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
      }));
      await handleLockVault();
      if (beforeSession.sessionVaultKeyRaw) {
        await new Promise((resolve, reject) => chrome.storage.session.set(beforeSession, () => {
          const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
        }));
      } else {
        await new Promise((resolve, reject) => chrome.storage.session.remove(["sessionVaultKeyRaw"], () => {
          const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
        }));
      }
    };

    try {
      if (restoringVault) {
        // Keep previous vault recoverable until restored vault unlocks once.
        if (before.encryptedVault) {
          await new Promise((resolve, reject) => chrome.storage.local.set({ vaultBackupSlot: {
            encryptedVault: before.encryptedVault, salt: before.salt,
            vaultKeyEncByMP: before.vaultKeyEncByMP, pbkdf2Iterations: before.pbkdf2Iterations || 100000,
            savedAt: Date.now() } }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
        }
        await handleLockVault();
        await new Promise((resolve, reject) => chrome.storage.local.set({
          salt: payload.vault.salt,
          vaultKeyEncByMP: payload.vault.vaultKeyEncByMP,
          encryptedVault: payload.vault.encryptedVault,
          pbkdf2Iterations: Number(payload.vault.pbkdf2Iterations || 100000),
          pinEnabled: false, pinSalt: null, vaultKeyEncByPin: null,
          pinAttempts: 0, lastMasterUnlockAt: 0
        }, () => {
          const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
        }));
      }

      if (payload.browserLock) {
        const safeLockSettings = { ...payload.browserLock };
        for (const k of ["userSecretHash", "authSalt", "totpSecret", "fingerprintCredentialId", "recoveryKeyHash", "failedAttempts", "totalFails", "lockoutUntil", "savedWindows", "activityLog"]) delete safeLockSettings[k];
        const allowed = new Set(Object.keys(DEFAULTS));
        for (const k of Object.keys(safeLockSettings)) if (!allowed.has(k)) delete safeLockSettings[k];
        // Never let a backup weaken security settings.
        delete safeLockSettings.strictDomainMatching;
        delete safeLockSettings.lockFeatureEnabled;
        delete safeLockSettings.deleteHistoryOnMaxFail;
        if (safeLockSettings.autoLockMinutes !== undefined) safeLockSettings.autoLockMinutes = Math.min(240, Math.max(1, Number(safeLockSettings.autoLockMinutes) || 15));
        if (safeLockSettings.clipboardClearSeconds !== undefined) safeLockSettings.clipboardClearSeconds = Math.min(60, Math.max(5, Number(safeLockSettings.clipboardClearSeconds) || 30));
        await Store.set(safeLockSettings);
        // A backup's authMethod travels without its secret (by design - see
        // handleExportFullBackup). On a fresh install with nothing local to
        // match it against, that would otherwise demand a PIN/password/etc.
        // that can never be entered correctly. Repair immediately rather
        // than waiting for the next lock to discover it.
        await repairOrphanedAuthMethod();
      }

      if (payload.notes !== undefined && payload.notes !== null) {
        if (restoringVault) {
          await new Promise((resolve, reject) => chrome.storage.local.set({ [NotesManager.LOCAL_KEY]: payload.notes }, () => {
            const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
          }));
          if (payload.noteFolders !== undefined && payload.noteFolders !== null) {
            await new Promise((resolve, reject) => chrome.storage.local.set({ [NotesManager.FOLDERS_KEY]: payload.noteFolders }, () => {
              const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve();
            }));
          }
        } else if (Array.isArray(payload.notes)) {
          if (!(await NotesManager.isUnlocked())) throw new Error("This backup includes Notes from an older version. Unlock the Password Vault, then import again to bring them in encrypted.");
          const existing = await NotesManager._getRaw(false);
          const existingIds = new Set(existing.map(n => n.id));
          const merged = existing.concat(payload.notes.filter(n => n && n.id && !existingIds.has(n.id)));
          await NotesManager._saveRaw(false, merged);
          if (Array.isArray(payload.noteFolders)) {
            const existingFolders = await NotesManager.getFolderNames();
            await NotesManager._writeEncrypted(NotesManager.FOLDERS_KEY, [...new Set([...existingFolders, ...payload.noteFolders])]);
          }
        } else if (typeof payload.notes === "string") {
          if (!(await NotesManager.isUnlocked())) throw new Error("This backup includes Notes. Unlock the Password Vault, then import again to bring them in.");
          const key = await NotesManager._getVaultKey();
          let incoming;
          try { incoming = await CryptoEngine.decrypt(payload.notes, key); } catch (_) { throw new Error("This backup's Notes were encrypted with a different vault and can't be merged into the current one. Restore the matching Vault backup instead."); }
          if (!Array.isArray(incoming)) throw new Error("Encrypted Notes payload is invalid.");
          const existing = await NotesManager._getRaw(false);
          const existingIds = new Set(existing.map(n => n.id));
          await NotesManager._saveRaw(false, existing.concat(incoming.filter(n => n && n.id && !existingIds.has(n.id))));
          if (typeof payload.noteFolders === "string") {
            const incomingFolders = await CryptoEngine.decrypt(payload.noteFolders, key);
            if (!Array.isArray(incomingFolders)) throw new Error("Encrypted Notes folders payload is invalid.");
            const existingFolders = await NotesManager.getFolderNames();
            await NotesManager._writeEncrypted(NotesManager.FOLDERS_KEY, [...new Set([...existingFolders, ...incomingFolders])]);
          }
        } else {
          throw new Error("Notes backup data is invalid.");
        }
      }
      return { status: "OK" };
    } catch (err) {
      try { await restoreSnapshot(); } catch (rollbackErr) { console.error("Backup rollback failed:", rollbackErr); }
      return { status: "ERROR", message: err.message || "Backup import failed and the previous state was restored." };
    }
  } catch (err) {
    return { status: "ERROR", message: err.message || "Backup import failed." };
  }
}

/* =========================================================================
 * Unified Activity: merges the Vault's per-login autofill history with
 * Browser Lock's unlock/fail/autolock log into one timeline.
 * ========================================================================= */

async function handleGetVaultHistory() {
  const key = await getActiveVaultKey();
  if (!key) return { isUnlocked: false, history: [] };
  const pending = await Store.get(["clearVaultHistoryPending"]);
  if (pending.clearVaultHistoryPending) {
    await handleClearVaultHistory();
    await Store.set({ clearVaultHistoryPending: false });
  }
  const vault = await decryptCurrentVault();
  if (!vault) return { isUnlocked: true, history: [] };
  const history = (vault.history || []).slice(-100).reverse();
  return { isUnlocked: true, history };
}

async function handleClearVaultHistory() {
  const key = await getActiveVaultKey();
  if (!key) return { status: "LOCKED" };
  const vault = await decryptCurrentVault();
  if (!vault) return { status: "EMPTY" };
  vault.history = [];
  const encrypted = await CryptoEngine.encrypt(vault, key);
  await new Promise((resolve, reject) => chrome.storage.local.set({ encryptedVault: encrypted }, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  return { status: "OK" };
}

/* =========================================================================
 * Offline common/leaked-password check.
 *
 * This is NOT a live Have I Been Pwned lookup - HIBP's real hash set is
 * hundreds of millions of entries (multiple GB even compressed), which
 * can't be bundled inside a browser extension, and querying HIBP's API live
 * would mean sending password-derived data off the device on every check,
 * which conflicts with this extension's zero-knowledge design.
 *
 * Instead this bundles the well-known SecLists "10k-most-common-passwords"
 * list (github.com/danielmiessler/SecLists), stored as truncated (48-bit)
 * SHA-256 prefixes rather than plaintext, and checks entirely on-device with
 * no network calls. It catches the passwords people actually reuse most
 * often, but it is a common-password check, not a full breach-corpus match -
 * described that way in the UI so it isn't overstated as HIBP-equivalent.
 * ========================================================================= */

let commonPasswordHashPromise = null;

async function loadCommonPasswordHashes() {
  if (!commonPasswordHashPromise) {
    commonPasswordHashPromise = fetch(chrome.runtime.getURL("data/common-password-hashes.txt"))
      .then((res) => res.text())
      .then((text) => new Set(text.split("\n").map((s) => s.trim()).filter(Boolean)))
      .catch(() => new Set());
  }
  return commonPasswordHashPromise;
}

async function isCommonPassword(password) {
  if (!password) return false;
  const set = await loadCommonPasswordHashes();
  if (set.size === 0) return false;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(password));
  const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 12);
  return set.has(hex);
}

/* =========================================================================
 * HALF C — Google Drive Backup Sync
 *
 * Zero-knowledge preserved: what gets uploaded is EXACTLY the same payload
 * handleExportFullBackup() already produces for the manual "Download
 * Backup" button - the vault stays wrapped by the Master Password's
 * PBKDF2-derived key. Google (and anyone with just Drive access) only ever
 * sees ciphertext, never the Master Password or plaintext vault contents.
 *
 * Storage lives in the hidden "appDataFolder" (drive.appdata scope), which
 * the user cannot see or accidentally edit/delete from drive.google.com -
 * it's only visible to this extension.
 *
 * Storage keys used (chrome.storage.local):
 *  - driveConnected     : boolean
 *  - driveEmail         : string, the connected Google account's email (display only)
 *  - driveFileId        : string, the Drive file ID of the uploaded backup (once created)
 *  - driveAutoSyncOn    : boolean, whether the change-triggered alarm should run
 *  - driveLastSyncAt    : timestamp (ms) of the last successful sync
 *  - driveLastError     : string, last sync error message (cleared on success)
 * ========================================================================= */

const DRIVE_BACKUP_FILENAME = "pro-security-vault-backup.json";
const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3/files";

// Wraps chrome.identity.getAuthToken in a Promise. interactive=true is what
// pops Google's own account-picker + "Allow" consent window - identical to
// the OAuth screen any other app shows the first time you connect it.
function driveGetToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: !!interactive }, (token) => {
      if (chrome.runtime.lastError || !token) {
        reject(new Error((chrome.runtime.lastError && chrome.runtime.lastError.message) || "No Drive token returned."));
      } else {
        resolve(token);
      }
    });
  });
}

// Discards a specific cached token (e.g. because it was rejected with 401)
// so the next getAuthToken() call is forced to fetch a fresh one.
function driveRemoveCachedToken(token) {
  return new Promise((resolve) => {
    if (!token) return resolve();
    chrome.identity.removeCachedAuthToken({ token }, resolve);
  });
}

async function driveSetStatus(fields) {
  return new Promise((resolve) => chrome.storage.local.set(fields, resolve));
}

async function driveGetStatus() {
  const data = await new Promise((resolve) =>
    chrome.storage.local.get(
      ["driveConnected", "driveEmail", "driveFileId", "driveAutoSyncOn", "driveLastSyncAt", "driveLastError"],
      resolve
    )
  );
  return {
    connected: !!data.driveConnected,
    email: data.driveEmail || null,
    autoSyncOn: !!data.driveAutoSyncOn,
    lastSyncAt: data.driveLastSyncAt || null,
    lastError: data.driveLastError || null
  };
}

// Non-interactive health check used by the dashboard after startup. It never
// opens an OAuth window. A revoked/expired token is reported as a reconnect
// requirement instead of leaving the UI falsely green forever.
async function driveCheckConnection() {
  const status = await driveGetStatus();
  if (!status.connected) return { ...status, healthy: false, needsReconnect: false };
  try {
    const token = await driveGetToken(false);
    // Check the actual Drive appDataFolder scope, not only the Google
    // userinfo endpoint. This catches cases where the Google account is
    // still signed in but Drive permission was revoked independently.
    const driveRes = await fetch(`${DRIVE_API}?spaces=appDataFolder&pageSize=1&fields=files(id)`, {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store"
    });
    if (driveRes.status === 401 || driveRes.status === 403) {
      await driveRemoveCachedToken(token);
      const message = "Google Drive access needs to be reconnected.";
      await driveSetStatus({ driveLastError: message });
      return { ...status, healthy: false, needsReconnect: true, lastError: message };
    }
    if (!driveRes.ok) throw new Error("Google Drive connection check failed (" + driveRes.status + ")");

    let email = status.email || null;
    try {
      const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store"
      });
      if (profileRes.ok) {
        const info = await profileRes.json();
        email = info.email || email;
      }
    } catch (_) { /* Drive health is still valid; email is display-only. */ }

    await driveSetStatus({ driveEmail: email, driveLastError: null });
    return { ...status, email, healthy: true, needsReconnect: false, lastError: null };
  } catch (err) {
    const raw = (err && err.message) || "";
    const message = /OAuth|token|auth|not granted|revoked|401|403/i.test(raw)
      ? "Google Drive access needs to be reconnected."
      : (raw || "Could not verify Google Drive connection.");
    await driveSetStatus({ driveLastError: message });
    return { ...status, healthy: false, needsReconnect: message.includes("reconnected"), lastError: message };
  }
}

// Step 1 of "Connect Google Drive": pops the real Google OAuth consent
// window (chrome.identity handles this natively - nothing custom-built),
// fetches the connected account's email for display, and does a first sync.
async function driveConnect() {
  try {
    const token = await driveGetToken(true);

    let email = null;
    try {
      const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
        headers: { Authorization: "Bearer " + token }
      });
      if (res.ok) {
        const info = await res.json();
        email = info.email || null;
      }
    } catch (e) {
      // Non-fatal - email is just for display in the dashboard.
    }

    const prevDrive = await driveGetStatus();
    const accountChanged = !!(prevDrive.email && email && prevDrive.email !== email);
    await driveSetStatus({ driveConnected: true, driveEmail: email, driveAutoSyncOn: true, driveLastError: null,
      ...(accountChanged ? { driveFileId: null } : {}) });
    chrome.storage.local.set({ driveErrorNotified: false, ...(accountChanged ? { driveLastSyncedHash: null } : {}) });

    // Auto-restore only applies to a genuinely fresh install: no local vault
    // yet, but a backup already sitting in Drive from a previous install/
    // device. In that specific case there is nothing local to protect, so
    // pulling the remote backup down automatically is safe and is exactly
    // what the user expects right after "Continue with Google". If a local
    // vault already exists, connecting must never silently overwrite it -
    // that stays a manual "Restore from Drive" action.
    const vaultMeta = await VaultManager.getStoredMeta();
    const hasLocalVault = !!(vaultMeta.encryptedVault && vaultMeta.salt && vaultMeta.vaultKeyEncByMP);
    if (!hasLocalVault) {
      const fileId = await driveFindFileId(token);
      if (fileId) {
        const payload = await driveDownloadBackup(token, fileId);
        const importRes = await handleImportFullBackup(payload);
        if (importRes && importRes.status === "OK") {
          const restoredHash = await computeBackupContentHash(payload);
          await driveSetStatus({ driveFileId: fileId, driveLastSyncAt: Date.now(), driveLastError: null });
          chrome.storage.local.set({ driveLastSyncedHash: restoredHash, driveErrorNotified: false });
          return { status: "OK", email, restored: true };
        }
        const msg = "Drive backup mila lekin restore nahi hua: " + ((importRes && importRes.message) || "unknown error") + ". Naya vault banane se pehle dobara try karo, warna purana backup overwrite ho sakta hai.";
        await driveSetStatus({ driveLastError: msg });
        return { status: "ERROR", email, restored: false, message: msg };
      }
    }

    if (hasLocalVault) {
      const remoteId = await driveFindFileId(token);
      if (remoteId) {
        const remotePayload = await driveDownloadBackup(token, remoteId);
        const remoteHash = await computeBackupContentHash(remotePayload);
        const localExport = await handleExportFullBackup();
        const localHash = await computeBackupContentHash(localExport.payload);
        const { driveLastSyncedHash } = await new Promise((r) => chrome.storage.local.get(["driveLastSyncedHash"], r));
        if (remoteHash !== localHash && driveLastSyncedHash !== remoteHash) {
          const msg = "Drive par pehle se ek different vault backup hai. Overwrite rok diya gaya hai — pehle Backup panel se Restore karo ya confirm karke replace karo.";
          await driveSetStatus({ driveLastError: msg });
          return { status: "CONFLICT", email, restored: false, message: msg };
        }
      }
    }
    const syncResult = await driveSyncNow();
    return { status: "OK", email, restored: false, sync: syncResult };
  } catch (err) {
    return { status: "ERROR", message: err.message || "Could not connect to Google Drive." };
  }
}

// Revokes local access and clears everything Drive-related. Does not touch
// the file already sitting in the user's appDataFolder - reconnecting later
// picks the same file back up (found by name) rather than duplicating it.
async function driveDisconnect() {
  try {
    const token = await new Promise((resolve) => {
      chrome.identity.getAuthToken({ interactive: false }, (t) => resolve(chrome.runtime.lastError ? null : t));
    });
    if (token) {
      await driveRemoveCachedToken(token);
      // Best-effort revoke at Google's end too, so the extension no longer
      // shows up under the user's "Third-party access" list.
      try {
        await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(token), { method: "POST" });
      } catch (e) {
        /* non-fatal */
      }
    }
    await driveSetStatus({
      driveConnected: false,
      driveEmail: null,
      driveFileId: null,
      driveAutoSyncOn: false,
      driveLastError: null,
      driveLastSyncAt: null
    });
    return { status: "OK" };
  } catch (err) {
    return { status: "ERROR", message: err.message || "Could not disconnect." };
  }
}

async function driveSetAutoSync(enabled) {
  await driveSetStatus({ driveAutoSyncOn: !!enabled });
  if (enabled) {
    const result = await driveSyncNow();
    return { status: "OK", sync: result };
  }
  return { status: "OK" };
}

// Looks up the backup file by name inside the hidden appDataFolder. Returns
// its Drive file ID, or null if it doesn't exist yet (first sync ever).
async function driveFindFileId(token) {
  const cached = await new Promise((resolve) => chrome.storage.local.get(["driveFileId"], resolve));
  if (cached.driveFileId) return cached.driveFileId;

  const q = encodeURIComponent(`name='${DRIVE_BACKUP_FILENAME}' and trashed=false`);
  const url = `${DRIVE_API}?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&fields=files(id,modifiedTime)`;
  const res = await fetch(url, { headers: { Authorization: "Bearer " + token } });
  if (res.status === 401) throw Object.assign(new Error("AUTH_EXPIRED"), { code: 401 });
  if (!res.ok) throw new Error("Drive lookup failed (" + res.status + ")");
  const data = await res.json();
  const file = (data.files || [])[0];
  if (file) await driveSetStatus({ driveFileId: file.id });
  return file ? file.id : null;
}

// Uploads the current encrypted backup payload (same shape as the manual
// "Download Backup" file) to the appDataFolder - creates it the first time,
// updates the same file every sync after that.
async function driveUploadBackup(token, fileId, payload) {
  const body = JSON.stringify(payload);

  if (fileId) {
    const res = await fetch(`${DRIVE_UPLOAD_API}/${fileId}?uploadType=media`, {
      method: "PATCH",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body
    });
    if (res.status === 401) throw Object.assign(new Error("AUTH_EXPIRED"), { code: 401 });
    if (!res.ok) throw new Error("Drive upload failed (" + res.status + ")");
    return fileId;
  }

  const boundary = "posecboundary" + Date.now();
  const metadata = JSON.stringify({ name: DRIVE_BACKUP_FILENAME, parents: ["appDataFolder"] });
  const multipartBody =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
    `--${boundary}--`;

  const res = await fetch(`${DRIVE_UPLOAD_API}?uploadType=multipart`, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": `multipart/related; boundary=${boundary}` },
    body: multipartBody
  });
  if (res.status === 401) throw Object.assign(new Error("AUTH_EXPIRED"), { code: 401 });
  if (!res.ok) throw new Error("Drive create failed (" + res.status + ")");
  const created = await res.json();
  await driveSetStatus({ driveFileId: created.id });
  return created.id;
}

// Downloads and parses the backup JSON currently stored in Drive.
async function driveDownloadBackup(token, fileId) {
  const res = await fetch(`${DRIVE_API}/${fileId}?alt=media`, {
    headers: { Authorization: "Bearer " + token }
  });
  if (res.status === 401) throw Object.assign(new Error("AUTH_EXPIRED"), { code: 401 });
  if (!res.ok) throw new Error("Drive download failed (" + res.status + ")");
  return res.json();
}

// The core "push local vault -> Drive" operation. Called by: the Sync Now
// button, right after connecting, and by the change-triggered alarm when
// auto-sync is on. Retries once with a fresh token on a 401.
async function driveSyncNow(isRetry) {
  return withDriveSyncLock(() => driveSyncNowUnlocked(isRetry));
}

async function driveSyncNowUnlocked(isRetry) {
  try {
    const currentStatus = await driveGetStatus();
    if (!currentStatus.connected) return { status: "NOT_CONNECTED", message: "Google Drive is not connected. Connect Google first." };
    const vaultMeta = await VaultManager.getStoredMeta();
    if (!vaultMeta.encryptedVault || !vaultMeta.salt || !vaultMeta.vaultKeyEncByMP) {
      return { status: "SKIPPED", message: "No vault created yet - nothing to back up." };
    }

    // No point even attempting the network calls below if we already know
    // we're offline - and this specifically avoids the noisy failure
    // notification for what is really just "no internet right now", not
    // a real problem. The vault itself is always safe locally regardless
    // (chrome.storage.local isn't touched by any of this); only the Drive
    // copy is temporarily behind, and the online listener further down
    // pushes it the moment the connection comes back - no user action
    // needed.
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      await driveSetStatus({ driveLastError: "Waiting for internet connection - will sync automatically once you're back online." });
      return { status: "OFFLINE", message: "No internet connection right now." };
    }

    const token = await driveGetToken(false); // non-interactive: don't re-pop the consent screen for background syncs
    const fileId = await driveFindFileId(token);
    const exportRes = await handleExportFullBackup();
    const newFileId = await driveUploadBackup(token, fileId, exportRes.payload);
    const syncedHash = await computeBackupContentHash(exportRes.payload);

    await driveSetStatus({ driveFileId: newFileId, driveLastSyncAt: Date.now(), driveLastError: null });
    chrome.storage.local.set({ driveErrorNotified: false, driveLastSyncedHash: syncedHash }); // reset so a future failure can notify again
    return { status: "OK", syncedAt: Date.now() };
  } catch (err) {
    if (err && err.code === 401 && !isRetry) {
      // Cached token is stale/revoked - drop it and try exactly once more
      // with a fresh non-interactive token before giving up.
      const staleToken = await new Promise((resolve) => {
        chrome.identity.getAuthToken({ interactive: false }, (t) => resolve(chrome.runtime.lastError ? null : t));
      });
      await driveRemoveCachedToken(staleToken);
      return driveSyncNowUnlocked(true);
    }

    // A dropped connection mid-request (as opposed to being offline before
    // we even started, caught above) surfaces as a generic fetch/network
    // failure - treat it the same way: keep it out of the vault, keep it
    // quiet, retry automatically once back online.
    const isNetworkError =
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      (typeof TypeError !== "undefined" && err instanceof TypeError) ||
      /network|fetch|failed to fetch/i.test((err && err.message) || "");

    const message =
      err && err.code === 401
        ? "Google Drive access expired - reconnect from the Backup panel."
        : isNetworkError
        ? "Waiting for internet connection - will sync automatically once you're back online."
        : (err && err.message) || "Drive sync failed.";
    await driveSetStatus({ driveLastError: message });

    if (isNetworkError) {
      // No notification for plain connectivity issues - nothing is broken,
      // it just hasn't happened yet. The status line in the Backup panel
      // still reflects it if the user looks, and the online-retry below
      // (plus the normal retry-on-next-change path) clears it silently.
      return { status: "OFFLINE", message };
    }

    // Only notify once per ongoing failure, not on every retry of the same
    // change-triggered sync, otherwise a persistent problem (e.g. revoked
    // access) would spam a notification on every edit.
    const { driveErrorNotified } = await new Promise((resolve) => chrome.storage.local.get(["driveErrorNotified"], resolve));
    if (!driveErrorNotified) {
      chrome.storage.local.set({ driveErrorNotified: true });
      const { notifyBackupAlerts } = await Store.get(["notifyBackupAlerts"]);
      if (notifyBackupAlerts !== false) {
        chrome.notifications.create("drive_error_" + Date.now(), {
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: "PRO SECURITY — Backup sync stopped working",
          message,
          priority: 1,
        });
      }
    }
    return { status: "ERROR", message };
  }
}

// As soon as Chrome regains connectivity, immediately retry any Drive
// backup that was left pending because of a connectivity failure - instead
// of waiting for the user's next edit. Local Backup Folder writes aren't
// network-dependent, so they aren't affected by this.
if (typeof self !== "undefined" && self.addEventListener) {
  self.addEventListener("online", () => {
    retryDrivePendingSync().catch((e) => console.log("Online-retry skipped:", e && e.message));
  });
}

async function retryDrivePendingSync() {
  const driveStatus = await driveGetStatus();
  if (!driveStatus.connected || !driveStatus.lastError) return; // nothing pending
  const exportRes = await handleExportFullBackup();
  if (exportRes.status !== "OK") return;
  const res = await driveSyncNow();
  if (res.status === "OK") {
    const hash = await computeBackupContentHash(exportRes.payload);
    chrome.storage.local.set({ driveLastSyncedHash: hash });
  }
}

// Pulls the backup down from Drive and restores it into this browser,
// reusing the exact same restore path as the manual "Restore Backup" file
// picker (handleImportFullBackup).
async function driveRestoreFromDrive() {
  try {
    const token = await driveGetToken(true);
    const fileId = await driveFindFileId(token);
    if (!fileId) return { status: "ERROR", message: "No backup found in Google Drive yet." };
    const payload = await driveDownloadBackup(token, fileId);
    const importRes = await handleImportFullBackup(payload);
    return importRes;
  } catch (err) {
    const message =
      err && err.code === 401
        ? "Google Drive access expired - reconnect from the Backup panel."
        : (err && err.message) || "Drive restore failed.";
    return { status: "ERROR", message };
  }
}

/* =========================================================================
 * HALF D — Local Backup Folder Sync (File System Access API)
 *
 * The user picks a folder from dashboard.html; the picked
 * FileSystemDirectoryHandle is persisted in IndexedDB (LocalBackupFS,
 * js/local-backup-fs.js) so it survives restarts. Actually writing the
 * file has to happen in a document context (the handle's methods aren't
 * usable from a service worker), so every write is delegated to the
 * offscreen document - see offscreen.js's LOCAL_BACKUP_WRITE handler.
 *
 * Storage keys used (chrome.storage.local):
 *  - localBackupConnected      : boolean
 *  - localBackupFolderName     : string, the chosen folder's display name
 *  - localBackupAutoSyncOn     : boolean, whether the shared alarm should run
 *  - localBackupLastSyncAt     : timestamp (ms) of the last successful write
 *  - localBackupLastError      : string, last write error message (cleared on success)
 *  - localBackupLastSyncedHash : content hash last successfully written (see
 *                                 computeBackupContentHash below) - lets the
 *                                 timer-driven cycle skip a write when
 *                                 nothing has actually changed.
 * ========================================================================= */

async function localBackupSetStatus(fields) {
  return new Promise((resolve) => chrome.storage.local.set(fields, resolve));
}

async function localBackupGetStatus() {
  const data = await new Promise((resolve) =>
    chrome.storage.local.get(
      ["localBackupConnected", "localBackupFolderName", "localBackupAutoSyncOn", "localBackupLastSyncAt", "localBackupLastError"],
      resolve
    )
  );
  return {
    connected: !!data.localBackupConnected,
    folderName: data.localBackupFolderName || null,
    autoSyncOn: !!data.localBackupAutoSyncOn,
    lastSyncAt: data.localBackupLastSyncAt || null,
    lastError: data.localBackupLastError || null
  };
}

// Called after dashboard.js has already picked the folder (showDirectoryPicker
// needs a user gesture, which only a real page - not this service worker -
// can provide) and stored its handle via LocalBackupFS. This just records
// the connection and does the first write.
async function localBackupConnect(folderName) {
  await localBackupSetStatus({
    localBackupConnected: true,
    localBackupFolderName: folderName || "Selected folder",
    localBackupAutoSyncOn: true,
    localBackupLastError: null,
    localBackupLastSyncedHash: null // force the very first write, not a "nothing changed" skip
  });
  chrome.storage.local.set({ localBackupErrorNotified: false });
  const syncResult = await localBackupSyncNow();
  return { status: "OK", folderName, sync: syncResult };
}

// Forgets the connection on this device. Does NOT delete the file sitting
// in the user's folder, and does NOT clear the IndexedDB handle by itself -
// dashboard.js clears LocalBackupFS's stored handle as part of the same
// disconnect action, so the folder picker starts fresh next time.
async function localBackupDisconnect() {
  await localBackupSetStatus({
    localBackupConnected: false,
    localBackupFolderName: null,
    localBackupAutoSyncOn: false,
    localBackupLastError: null,
    localBackupLastSyncedHash: null
  });
  return { status: "OK" };
}

async function localBackupSetAutoSync(enabled) {
  await localBackupSetStatus({ localBackupAutoSyncOn: !!enabled });
  if (enabled) {
    const result = await localBackupSyncNow();
    return { status: "OK", sync: result };
  }
  return { status: "OK" };
}

// The core "push local vault -> chosen folder" operation, mirroring
// driveSyncNow()'s shape. Always writes the SAME file (see
// LOCAL_BACKUP_FILENAME in offscreen.js) - never a new timestamped copy.
async function localBackupWriteNow(payload) {
  try {
    const currentStatus = await localBackupGetStatus();
    if (!currentStatus.connected) return { status: "NOT_CONNECTED", message: "Local backup folder is not connected." };
    const vaultMeta = await VaultManager.getStoredMeta();
    if (!vaultMeta.encryptedVault || !vaultMeta.salt || !vaultMeta.vaultKeyEncByMP) {
      return { status: "SKIPPED", message: "No vault created yet - nothing to back up." };
    }

    await setupOffscreenDocument("offscreen.html");
    const res = await chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_WRITE", payload });

    if (res && res.status === "OK") {
      const syncedHash = await computeBackupContentHash(payload);
      await localBackupSetStatus({ localBackupLastSyncAt: Date.now(), localBackupLastError: null });
      chrome.storage.local.set({ localBackupErrorNotified: false, localBackupLastSyncedHash: syncedHash });
      return { status: "OK", syncedAt: Date.now() };
    }

    const message = (res && res.message) || "Local backup write failed.";
    await localBackupSetStatus({ localBackupLastError: message });
    // Same "notify once per ongoing failure" pattern as Drive, so a
    // persistent problem (e.g. the folder was moved/deleted, or permission
    // was revoked) doesn't spam a notification on every edit.
    const { localBackupErrorNotified } = await new Promise((resolve) =>
      chrome.storage.local.get(["localBackupErrorNotified"], resolve)
    );
    if (!localBackupErrorNotified) {
      chrome.storage.local.set({ localBackupErrorNotified: true });
      const { notifyBackupAlerts } = await Store.get(["notifyBackupAlerts"]);
      if (notifyBackupAlerts !== false) {
        chrome.notifications.create("local_backup_error_" + Date.now(), {
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: "PRO SECURITY — Local backup stopped working",
          message,
          priority: 1
        });
      }
    }
    return { status: "ERROR", message };
  } catch (err) {
    const message = (err && err.message) || "Local backup write failed.";
    await localBackupSetStatus({ localBackupLastError: message });
    return { status: "ERROR", message };
  }
}

// Manual "Sync Now" button for the Local Backup Folder - always writes,
// regardless of whether the content changed since the last write, exactly
// like Drive's manual Sync Now button.
async function localBackupSyncNow() {
  const exportRes = await handleExportFullBackup();
  if (exportRes.status !== "OK") return { status: "ERROR", message: "Export failed." };
  return localBackupWriteNow(exportRes.payload);
}

/* =========================================================================
 * Auto Backup Cycle - the change-triggered 15-minute debounce alarm's
 * actual work.
 *
 * Runs on every CHANGE_BACKUP_ALARM tick. For each destination that's
 * connected, it only performs a real write if the backup content changed
 * since that destination's last successful write (or if the last attempt
 * for that destination ended in an error, so a fixed problem gets retried
 * automatically instead of waiting for the data to change again). If
 * neither destination is connected, this returns immediately without
 * touching anything or showing any error - silence is the correct
 * behavior when the user hasn't set up a backup destination.
 * ========================================================================= */

// SHA-256 hash of the backup content, EXCLUDING the "exportedAt" timestamp
// (which changes on every single export call even when nothing else did) -
// so this hash reflects only real data changes.
// SHA-256 hash of the backup content, EXCLUDING the "exportedAt" timestamp
// (which changes on every single export call even when nothing else did)
// and the same volatile Browser Lock usage-state fields (VOLATILE_LOCK_KEYS)
// excluded from the change-trigger above - otherwise every unlock/lock
// would perpetually change this hash and the Backup Status indicator would
// show "pending" forever even though nothing worth backing up changed.
async function computeBackupContentHash(payload) {
  const { exportedAt, ...contentOnly } = payload || {};
  if (contentOnly.browserLock) {
    const trimmedLock = { ...contentOnly.browserLock };
    for (const k of VOLATILE_LOCK_KEYS) delete trimmedLock[k];
    contentOnly.browserLock = trimmedLock;
  }
  const json = JSON.stringify(contentOnly);
  const bytes = new TextEncoder().encode(json);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function armPeriodicBackupAlarm() {
  const { driveAutoSyncOn, localBackupAutoSyncOn } = await new Promise((resolve) =>
    chrome.storage.local.get(["driveAutoSyncOn", "localBackupAutoSyncOn"], resolve)
  );
  if (driveAutoSyncOn || localBackupAutoSyncOn) {
    chrome.alarms.get(PERIODIC_BACKUP_ALARM, (a) => { if (!a) chrome.alarms.create(PERIODIC_BACKUP_ALARM, {
      delayInMinutes: PERIODIC_BACKUP_INTERVAL_MINUTES,
      periodInMinutes: PERIODIC_BACKUP_INTERVAL_MINUTES
    }); });
  } else {
    chrome.alarms.clear(PERIODIC_BACKUP_ALARM);
  }
}

async function runAutoBackupCycle(forced) {
  const [driveStatus, localStatus] = await Promise.all([driveGetStatus(), localBackupGetStatus()]);

  // Nobody to back up to - skip completely and silently, no error of any kind.
  if (!driveStatus.connected && !localStatus.connected) return;

  const exportRes = await handleExportFullBackup();
  if (exportRes.status !== "OK") return;

  const hash = await computeBackupContentHash(exportRes.payload);
  const { driveLastSyncedHash, localBackupLastSyncedHash } = await new Promise((resolve) =>
    chrome.storage.local.get(["driveLastSyncedHash", "localBackupLastSyncedHash"], resolve)
  );

  if (driveStatus.connected && driveStatus.autoSyncOn) {
    const nothingChanged = !forced && !driveStatus.lastError && driveLastSyncedHash === hash;
    if (!nothingChanged) {
      await driveSyncNow();
    }
  }

  if (localStatus.connected && localStatus.autoSyncOn) {
    const nothingChanged = !forced && !localStatus.lastError && localBackupLastSyncedHash === hash;
    if (!nothingChanged) {
      await localBackupWriteNow(exportRes.payload);
    }
  }
}

armPeriodicBackupAlarm().catch(() => {});
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.driveAutoSyncOn || changes.localBackupAutoSyncOn) {
    armPeriodicBackupAlarm().catch(() => {});
  }
});

/* =========================================================================
 * Backup Status Summary - powers the red/green indicator + detail lines
 * in the Backup panel (both Drive and Local Backup Folder, in one call).
 *
 * For each destination that's connected, this figures out whether the
 * CURRENT vault/notes/settings content is already reflected in that
 * destination's last successful write (green - "up to date"), or not
 * (red - either an error/offline message, or the data changed and just
 * hasn't been picked up by the debounce alarm yet).
 * ========================================================================= */
async function computeBackupOverallStatus() {
  const [driveStatus, localStatus] = await Promise.all([driveGetStatus(), localBackupGetStatus()]);

  let hash = null;
  if (driveStatus.connected || localStatus.connected) {
    const exportRes = await handleExportFullBackup();
    if (exportRes.status === "OK") hash = await computeBackupContentHash(exportRes.payload);
  }

  const { driveLastSyncedHash, localBackupLastSyncedHash } = await new Promise((resolve) =>
    chrome.storage.local.get(["driveLastSyncedHash", "localBackupLastSyncedHash"], resolve)
  );

  function buildEntry(status, lastSyncedHash) {
    if (!status.connected) {
      return { connected: false, color: "gray", label: "Not connected", detail: null, lastSyncAt: null };
    }
    if (status.lastError) {
      // driveSyncNow()/localBackupWriteNow() put both "waiting for internet"
      // and real failures in the same lastError field with different
      // wording - the label itself already says which one it is.
      return { connected: true, color: "red", label: "Not backed up yet", detail: status.lastError, lastSyncAt: status.lastSyncAt };
    }
    if (hash !== null && lastSyncedHash === hash) {
      return { connected: true, color: "green", label: "Last changes are backed up", detail: null, lastSyncAt: status.lastSyncAt };
    }
    return {
      connected: true,
      color: "red",
      label: "Newer changes not backed up yet",
      detail: "Will sync automatically within a few minutes of your last change.",
      lastSyncAt: status.lastSyncAt
    };
  }

  const drive = buildEntry(driveStatus, driveLastSyncedHash);
  const local = buildEntry(localStatus, localBackupLastSyncedHash);

  const connectedEntries = [drive, local].filter((e) => e.connected);
  const overall = !connectedEntries.length ? "gray" : connectedEntries.every((e) => e.color === "green") ? "green" : "red";

  return { drive, local, overall };
}

/* ===== High Security / Desktop mode (v2.5.6) =====
   Desktop EXE guards the vault via Native Messaging host
   com.muhammadrizwan.prosecurity. When enabled:
   - unlock / reveal / copy / autofill-secret require desktop approval
   - desktop disconnect or lock => extension vault locks immediately
   - after migration the encrypted vault lives ONLY in the desktop app
     (%APPDATA%); extension keeps it in chrome.storage.session (memory
     for the browser session) only while unlocked, never in local. */
const HS_HOST = "com.muhammadrizwan.prosecurity";
const HS_VAULT_KEYS = ["encryptedVault","salt","vaultKeyEncByMP","pbkdf2Iterations",
  "pinEnabled","pinSalt","pinLength","pinIterations","vaultKeyEncByPin"];
let hsPort = null;
let hsPending = new Map();
let hsSeq = 0;
let hsHostAbsentCount = 0; // quiet backoff while desktop app is not installed

/* Multi-profile: each Chrome profile's extension storage is
   separate, so a random id stored here identifies THIS profile to
   the desktop app. Profiles never share vault/session state. */
async function hsProfile() {
  const r = await chrome.storage.local.get(
    ["hsProfileId","hsProfileLabel","driveEmail"]);
  let id = r.hsProfileId;
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID()
      : "p-" + Date.now() + "-" + Math.random().toString(16).slice(2));
    await chrome.storage.local.set({ hsProfileId: id });
  }
  return { profileId: id, profileLabel: r.hsProfileLabel || "Chrome profile",
           profileEmail: r.driveEmail || "" };
}
async function hsSettings() {
  // v2.6.1 standalone final: EXE/desktop mode removed. Clear legacy flags
  // once so an old linked profile can never dead-end or auto-migrate.
  const r = await chrome.storage.local.get(["highSecurityEnabled","desktopMode","encryptedVault"]);
  if (r.highSecurityEnabled || r.desktopMode) {
    await chrome.storage.local.set({ highSecurityEnabled: false, desktopMode: false, hsAutoLinkOptOut: true, hsDesktopLinked: false });
  }
  return { enabled: false, desktopMode: false, standalone: true, hasLocalVault: !!r.encryptedVault };
}
/* ===== Google login via extension (Muhammad Rizwan's direction) =====
   The desktop app asks THIS profile's extension to sign in with
   Google (chrome.identity, manifest oauth2 scopes incl.
   drive.appdata). No new Chrome window from the EXE, no loopback
   redirect. Token goes back over native messaging, memory only —
   never written to extension storage, never logged. */
async function hsGoogleLogin(interactive) {
  const profile = await hsProfile();
  let token = null;
  let expiresIn = 3600;
  try {
    if (!chrome.identity || !chrome.identity.getAuthToken)
      throw new Error("chrome.identity unavailable");
    token = await driveGetToken(interactive !== false);
  } catch (err) {
    const classified = ProSecurityGoogleLogin.classifyIdentityError(
      err && err.message);
    if (!classified.fallback || !chrome.identity ||
        !chrome.identity.launchWebAuthFlow) {
      await chrome.storage.local.set(
        { hsLastGoogleLoginError: classified.message });
      try {
        chrome.notifications.create({
          type: "basic", iconUrl: "icons/icon128.png",
          title: "PRO SECURITY — Google login",
          message: classified.message,
        });
      } catch (e) {}
      return { ok: false, code: classified.code,
        cancelled: !!classified.cancelled, error: classified.message,
        ...profile };
    }
    /* launchWebAuthFlow fallback (identity token API missing). */
    try {
      const manifest = chrome.runtime.getManifest();
      const clientId = manifest.oauth2 && manifest.oauth2.client_id;
      const url = ProSecurityGoogleLogin.buildWebAuthUrl(
        clientId, chrome.runtime.id, interactive !== false);
      const redirect = await new Promise((resolve, reject) => {
        chrome.identity.launchWebAuthFlow(
          { url, interactive: interactive !== false }, (resultUrl) => {
            if (chrome.runtime.lastError || !resultUrl)
              reject(new Error((chrome.runtime.lastError &&
                chrome.runtime.lastError.message) || "cancelled"));
            else resolve(resultUrl);
          });
      });
      const parsed = ProSecurityGoogleLogin.parseWebAuthRedirect(redirect);
      if (!parsed.ok) {
        const c = ProSecurityGoogleLogin.classifyIdentityError(
          parsed.error + " " + (parsed.errorDescription || ""));
        await chrome.storage.local.set({ hsLastGoogleLoginError: c.message });
        return { ok: false, code: c.code, cancelled: !!c.cancelled,
          error: c.message + " [Google error: " + parsed.error + "]",
          ...profile };
      }
      token = parsed.accessToken;
      expiresIn = parsed.expiresIn;
    } catch (err2) {
      const c = ProSecurityGoogleLogin.classifyIdentityError(
        err2 && err2.message);
      await chrome.storage.local.set({ hsLastGoogleLoginError: c.message });
      return { ok: false, code: c.code, cancelled: !!c.cancelled,
        error: c.message, ...profile };
    }
  }
  let email = profile.profileEmail || "";
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo",
      { headers: { Authorization: "Bearer " + token } });
    if (res.ok) {
      const info = await res.json();
      if (info && info.email) email = info.email;
    }
  } catch (e) { /* email is for profile matching/display */ }
  await driveSetStatus({ driveConnected: true, driveEmail: email || null,
    driveAutoSyncOn: true, driveLastError: null });
  await chrome.storage.local.set({ hsLastGoogleLoginError: null });
  return { ok: true, accessToken: token, email, expiresIn,
    profileId: profile.profileId, profileLabel: profile.profileLabel };
}
async function hsHandleGoogleLoginRequest(msg) {
  const profile = await hsProfile();
  const check = ProSecurityGoogleLogin.checkLoginTarget(msg, profile);
  let result;
  if (!check.ok) {
    result = { ok: false, code: check.code, error: check.message, ...profile };
    await chrome.storage.local.set({ hsLastGoogleLoginError: check.message });
  } else {
    result = await hsGoogleLogin(msg.interactive !== false);
  }
  try {
    if (hsPort) hsPort.postMessage({ type: "googleLoginResult",
      requestId: msg.requestId, ...result });
  } catch (e) { /* desktop side times out with a visible error */ }
}
function hsConnect() {
  return null; // v2.6.1 standalone: native host kabhi contact nahi hota
  if (hsPort) return hsPort;
  hsPort.onMessage.addListener((msg) => {
    hsHostAbsentCount = 0; // host answered: linked, stop backoff
    if (msg && msg.type === "locked") { handleLockVault(); hsClearSessionVault(); return; }
    if (msg && msg.type === "googleLoginRequest") {
      hsHandleGoogleLoginRequest(msg);
      return;
    }
    const p = msg && hsPending.get(msg.id);
    if (p) { hsPending.delete(msg.id); p.resolve(msg); }
  });
  hsPort.onDisconnect.addListener(() => {
    /* MUST read runtime.lastError here: when the desktop app is not
       installed, connectNative disconnects immediately and Chrome
       reports "Unchecked runtime.lastError: Error when communicating
       with the native messaging host" on chrome://extensions if
       nobody consumes it. Host-absent is a normal NOT-linked state,
       handled quietly below with backoff — never an error surface. */
    const disconnectError = chrome.runtime.lastError;
    void disconnectError;
    hsPort = null;
    hsHostAbsentCount = Math.min(hsHostAbsentCount + 1, 4);
    for (const p of hsPending.values())
      p.resolve({ ok: false, approved: false, error: "Desktop app disconnected. Open PRO SECURITY desktop app." });
    hsPending.clear();
    hsSettings().then((s) => {
      if (s.enabled || s.desktopMode) { handleLockVault(); hsClearSessionVault(); }
    });
    /* Auto-reconnect: keep trying to re-link by itself. */
    chrome.storage.local.set({ hsDesktopLinked: false });
    try { chrome.alarms.create(HS_AUTOLINK_ALARM,
      { delayInMinutes: Math.min(2 * Math.pow(2, hsHostAbsentCount), 30) }); } catch (e) {}
  });
  return hsPort;
}
async function hsRequest(payload, timeoutMs) {
  const profile = await hsProfile();
  payload = { ...payload, ...profile };
  return new Promise((resolve) => {
    const port = hsConnect();
    if (!port) return resolve({ ok: false, approved: false,
      error: "Desktop app not found. Install/open PRO SECURITY desktop app." });
    const id = "hs" + (++hsSeq) + "-" + Date.now();
    const timer = setTimeout(() => {
      hsPending.delete(id);
      resolve({ ok: false, approved: false, error: "Desktop approval timed out." });
    }, timeoutMs || 60000);
    hsPending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); } });
    try { port.postMessage({ ...payload, id }); }
    catch (e) { hsPending.delete(id); clearTimeout(timer);
      resolve({ ok: false, approved: false, error: "Desktop app not reachable." }); }
  });
}
async function hsApprove(actionLabel) {
  const s = await hsSettings();
  if (!s.enabled && !s.desktopMode) return { ok: true, approved: true };
  if (chrome.extension && chrome.extension.inIncognitoContext)
    return { ok: false, approved: false, error: "High Security mode does not allow incognito." };
  return hsRequest({ type: "approve", action: actionLabel });
}
async function hsClearSessionVault() {
  try { await chrome.storage.session.remove(HS_VAULT_KEYS); } catch (e) {}
}
/* Desktop-mode unlock: fetch encrypted blob from EXE (approval inside
   EXE), keep only in session storage. Called before PIN/MP unlock. */
async function hsFetchVaultToSession() {
  const s = await hsSettings();
  if (!s.desktopMode) return { ok: true };
  const res = await hsRequest({ type: "getVault" });
  if (!res.ok || !res.vault)
    return { ok: false, error: res.error || "Open PRO SECURITY desktop app and unlock it." };
  await chrome.storage.session.set(res.vault);
  return { ok: true };
}
async function hsMigrateToDesktop() {
  const data = await chrome.storage.local.get(HS_VAULT_KEYS);
  if (!data.encryptedVault)
    return { ok: false, error: "No vault in extension to migrate." };
  const res = await hsRequest({ type: "migrate", vault: data }, 120000);
  if (!res.ok) return { ok: false, error: res.error || "Desktop app did not confirm migration." };
  // Confirmed stored in EXE: delete vault from extension local storage.
  await chrome.storage.local.remove(HS_VAULT_KEYS);
  await chrome.storage.local.set({ desktopMode: true, highSecurityEnabled: true,
    hsAutoLinkOptOut: false, hsDesktopLinked: true, hsLastLinkedAt: Date.now() });
  await handleLockVault();
  await hsClearSessionVault();
  return { ok: true };
}
async function hsRestoreToExtension() {
  const res = await hsRequest({ type: "getVault" }, 120000);
  if (!res.ok || !res.vault)
    return { ok: false, error: res.error || "Desktop app did not return the vault." };
  await chrome.storage.local.set(res.vault);
  await chrome.storage.local.set(
    { desktopMode: false, hsAutoLinkOptOut: true });
  await hsClearSessionVault();
  return { ok: true };
}
/* ===== Desktop auto-link (IDM-style) =====
   On browser startup, extension install/update, host disconnect
   and a periodic alarm, ping the desktop app and link by itself:
   - EXE present + local vault  -> migrate vault into EXE, delete
     it from this Chrome profile, desktop mode ON.
   - EXE present + no local vault (fresh/deleted profile) ->
     desktop mode ON from the start; vault only ever comes from
     the EXE after approval + PIN/master password.
   - EXE absent -> status "not linked", retry automatically.
   The user can opt out (High Security toggle off / restore
   escape hatch); auto-link then only reports status.
   Honest limit: this cannot stop the PC owner deleting a Chrome
   profile or booting Safe Mode — it ensures that doing so
   neither deletes nor exposes the vault, which lives only in
   the desktop app (%APPDATA%). */
const HS_AUTOLINK_ALARM = "proSecurityDesktopAutoLink";
let hsAutoLinkInFlight = null;
async function hsAutoLink(reason) {
  await hsSettings();
  return { linked: false, action: "standalone", reason };
  if (hsAutoLinkInFlight) return hsAutoLinkInFlight;
  hsAutoLinkInFlight = (async () => {
    const ping = await hsRequest({ type: "ping" }, 5000);
    const hostReachable = !!(ping && (ping.ok || ping.hostInstalled));
    const stored = await chrome.storage.local.get(
      ["highSecurityEnabled", "desktopMode", "hsAutoLinkOptOut", "encryptedVault"]);
    const decision = ProSecurityDesktopLink.decideAutoLink({
      hostReachable,
      optOut: !!stored.hsAutoLinkOptOut,
      desktopMode: !!stored.desktopMode,
      hasLocalVault: !!stored.encryptedVault,
    });
    if (!decision.linked) {
      await chrome.storage.local.set({ hsDesktopLinked: false });
      try { chrome.alarms.create(HS_AUTOLINK_ALARM,
        { delayInMinutes: Math.min(2 * Math.pow(2, hsHostAbsentCount), 30) }); } catch (e) {}
      return { linked: false, action: decision.action, reason };
    }
    await chrome.storage.local.set({
      hsDesktopLinked: true, hsLastLinkedAt: Date.now(),
    });
    try { chrome.alarms.create(HS_AUTOLINK_ALARM, { periodInMinutes: 5 }); } catch (e) {}
    if (decision.action === "migrate") {
      const res = await hsMigrateToDesktop();
      if (!res.ok)
        await chrome.storage.local.set({ hsAutoLinkError: res.error || "Migration failed" });
      return { linked: true, action: decision.action, ok: !!res.ok, reason };
    }
    if (decision.action === "enable-desktop-mode") {
      await chrome.storage.local.set(
        { desktopMode: true, highSecurityEnabled: true });
      await hsClearSessionVault();
    } else if (decision.action === "linked" && !stored.highSecurityEnabled) {
      await chrome.storage.local.set({ highSecurityEnabled: true });
    }
    return { linked: true, action: decision.action, reason };
  })().catch(() => ({ linked: false, action: "error", reason }))
    .finally(() => { hsAutoLinkInFlight = null; });
  return hsAutoLinkInFlight;
}
/* standalone: no desktop auto-link on startup */
/* standalone: no desktop auto-link on install */
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === HS_AUTOLINK_ALARM) hsAutoLink("alarm");
});
/* Service-worker wake: also try once now (covers EXE installed
   after the extension — linking happens without user action
   beyond opening Chrome/EXE once). */
hsSettings(); // standalone: clear legacy desktop flags, never contact native host

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || !String(request.action || "").startsWith("HS_")) return false;
  if (!isExtensionPageSender(sender)) { sendResponse({ ok: false, error: "FORBIDDEN" }); return false; }
  (async () => {
    if (request.action === "HS_STATUS") {
      const link = await hsAutoLink("status");
      const s = await hsSettings();
      const ping = { ok: false }; // standalone: no native host contact
      const profile = await hsProfile();
      const stored = await chrome.storage.local.get(
        ["hsDesktopLinked", "hsLastLinkedAt", "hsAutoLinkOptOut",
         "hsLastGoogleLoginError", "driveEmail"]);
      sendResponse({ ok: true, ...s, ...profile,
        googleEmail: stored.driveEmail || profile.profileEmail || "",
        lastGoogleLoginError: stored.hsLastGoogleLoginError || null,
        desktopLinked: !!link.linked,
        desktopReachable: !!(ping && (ping.ok || ping.hostInstalled)),
        desktopAppRunning: !!(ping && ping.appRunning),
        desktopUnlocked: !!ping.unlocked,
        lastLinkedAt: stored.hsLastLinkedAt || null,
        autoLinkOptOut: !!stored.hsAutoLinkOptOut,
        incognito: !!(chrome.extension && chrome.extension.inIncognitoContext) });
    } else if (request.action === "HS_SET_PROFILE_LABEL") {
      await chrome.storage.local.set({
        hsProfileLabel: String(request.label || "").slice(0, 60) || "Chrome profile" });
      sendResponse({ ok: true, ...(await hsProfile()) });
    } else if (request.action === "HS_SET_ENABLED") {
      await chrome.storage.local.set({ highSecurityEnabled: false, desktopMode: false, hsAutoLinkOptOut: true });
      sendResponse({ ok: true });
    } else if (request.action === "HS_MIGRATE") {
      sendResponse({ ok: false, error: "Standalone version hai — desktop migrate band hai. Vault extension mein hi rehta hai." });
    } else if (request.action === "HS_RESTORE") {
      sendResponse({ ok: false, error: "Standalone version hai — Drive backup ya backup file se restore karo." });
    } else if (request.action === "HS_GOOGLE_LOGIN") {
      /* Popup/Settings Continue with Google: same identity flow.
         Token is NOT returned to the page — only ok/email. */
      const r = await hsGoogleLogin(true);
      sendResponse({ ok: !!r.ok, email: r.email || "",
        profileId: r.profileId, profileLabel: r.profileLabel,
        code: r.code || null, error: r.error || null });
    } else if (request.action === "HS_OPEN_DESKTOP") {
      sendResponse({ ok: false, error: "Standalone version hai — desktop app istemal nahi hoti." });
    } else if (request.action === "HS_VAULT_UPDATED") {
      const s = await hsSettings();
      if (s.desktopMode && request.vault)
        hsRequest({ type: "updateVault", vault: request.vault }, 30000);
      sendResponse({ ok: true });
    } else sendResponse({ ok: false, error: "Unknown" });
  })().catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});
