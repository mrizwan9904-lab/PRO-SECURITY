/* PRO SECURITY v1.6.2 — theme fix */
/**
 * Pro Password Manager - Popup UI Controller
 */

// BUGFIX: new vault items used to get a plain `Date.now()` as their id,
// while other paths (duplicate-item, import) already added a random
// jitter specifically to avoid collisions. Two items created in the same
// millisecond (bulk import, fast repeated clicks, a script) would get the
// same plain Date.now() id and silently overwrite each other. Every new-item
// id now goes through this same jittered generator used elsewhere.
function genItemId() {
  return Date.now() + (crypto.getRandomValues(new Uint32Array(1))[0] % 1000000);
}

// Records an add/edit/delete event into the vault's own encrypted history
// array (vaultData.history) - the same array background.js already appends
// "used to fill a login" entries to for the Dashboard's Login History &
// Unlock/Attempt Log. Kept inside the encrypted vault (not a separate
// plaintext log) so it stays zero-knowledge like everything else here, and
// only readable once the vault is unlocked. Capped the same way background.js
// caps autofill entries, so the combined history can't grow unbounded.
const VAULT_HISTORY_MAX_ENTRIES = 1000;
function pushVaultHistoryEntry(vaultData, entry) {
  vaultData.history = vaultData.history || [];
  vaultData.history.push({ timestamp: Date.now(), ...entry });
  if (vaultData.history.length > VAULT_HISTORY_MAX_ENTRIES) {
    vaultData.history = vaultData.history.slice(vaultData.history.length - VAULT_HISTORY_MAX_ENTRIES);
  }
}

/* ---------------- Custom alert()/confirm() (in-app themed, replaces native browser dialogs) ----------------
 * This page is a separate script context from dashboard.js/js/utils.js, so
 * it gets its own copy. Builds its own markup + styles on first use and
 * reuses vault.html's existing CSS variables (--card-bg, --accent, etc.) so
 * it automatically matches whichever theme is active. */
function ensurePvlVaultModal() {
  if (document.getElementById('pvlVaultModalOverlay')) return;

  const style = document.createElement('style');
  style.id = 'pvlVaultModalStyle';
  style.textContent = `
    #pvlVaultModalOverlay {
      position: fixed; inset: 0; background: rgba(0,0,0,0.6);
      display: flex; align-items: center; justify-content: center;
      z-index: 100000; animation: pvlVaultModalFadeIn .15s ease;
    }
    #pvlVaultModalOverlay.hidden { display: none; }
    #pvlVaultModalOverlay.closing { animation: pvlVaultModalFadeOut .15s ease forwards; }
    #pvlVaultModalOverlay.closing .pvl-modal-box { animation: pvlVaultModalSink .15s ease forwards; }
    #pvlVaultModalOverlay .pvl-modal-box {
      width: min(360px, 88vw);
      background: var(--card-bg, #1A1A1A);
      border: 1px solid var(--border, #2A2A2A);
      border-radius: 14px;
      padding: 22px 20px 18px;
      text-align: center;
      box-shadow: 0 20px 60px rgba(0,0,0,0.5);
      animation: pvlVaultModalRise .2s ease;
      font-family: inherit;
    }
    #pvlVaultModalOverlay .pvl-modal-icon {
      width: 44px; height: 44px; margin: 0 auto 12px; border-radius: 50%;
      background: color-mix(in srgb, var(--accent, #D4AF37) 12%, transparent); color: var(--accent, #D4AF37);
      display: flex; align-items: center; justify-content: center; font-size: 22px;
    }
    #pvlVaultModalOverlay .pvl-modal-icon.danger { background: rgba(239,68,68,0.12); color: var(--danger, #EF4444); }
    #pvlVaultModalOverlay .pvl-modal-message {
      font-size: 13.5px; color: var(--text-main, #F5F5F5); line-height: 1.5; margin: 0 0 18px;
      white-space: pre-line;
    }
    #pvlVaultModalOverlay .pvl-modal-actions { display: flex; gap: 10px; justify-content: center; }
    #pvlVaultModalOverlay .pvl-modal-actions button {
      flex: none; width: 46px; height: 46px; padding: 0; border-radius: 10px;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; border: 1px solid var(--border, #2A2A2A);
      background: transparent; color: var(--text-main, #F5F5F5); transition: filter .15s;
    }
    #pvlVaultModalOverlay .pvl-modal-actions button svg { width: 20px; height: 20px; }
    #pvlVaultModalOverlay .pvl-modal-actions button:hover { filter: brightness(1.15); }
    #pvlVaultModalOverlay .pvl-modal-actions .pvl-modal-ok {
      background: var(--accent, #D4AF37); color: var(--bg-color, #0D0D0D); border-color: var(--accent, #D4AF37);
    }
    #pvlVaultModalOverlay .pvl-modal-input {
      width: 100%; box-sizing: border-box; padding: 10px 12px; margin-bottom: 14px;
      border-radius: 10px; border: 1px solid var(--border, #2A2A2A);
      background: rgba(255,255,255,0.04); color: var(--text-main, #F5F5F5); font-size: 13px;
    }
    #pvlVaultModalOverlay .pvl-modal-input:focus { outline: none; border-color: var(--accent, #D4AF37); }
    #pvlVaultModalOverlay .pvl-modal-input.hidden { display: none; }
    @keyframes pvlVaultModalFadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes pvlVaultModalRise { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
    @keyframes pvlVaultModalFadeOut { from { opacity: 1; } to { opacity: 0; } }
    @keyframes pvlVaultModalSink { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(6px) scale(.98); } }
  `;
  document.head.appendChild(style);

  const overlay = document.createElement('div');
  overlay.id = 'pvlVaultModalOverlay';
  overlay.className = 'hidden';
  overlay.innerHTML = `
    <div class="pvl-modal-box">
      <div class="pvl-modal-icon" id="pvlVaultModalIconWrap"><span class="material-symbols-rounded" id="pvlVaultModalIcon">${PVL_ICON.info}</span></div>
      <p class="pvl-modal-message" id="pvlVaultModalMessage"></p>
      <input type="text" class="pvl-modal-input hidden" id="pvlVaultModalInput" autocomplete="off" data-no-password-toggle="true">
      <div class="pvl-modal-actions">
        <button id="pvlVaultModalCancelBtn">Cancel</button>
        <button id="pvlVaultModalOkBtn" class="pvl-modal-ok">OK</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
}

function pvlVaultModal(message, opts = {}) {
  ensurePvlVaultModal();
  const overlay = document.getElementById('pvlVaultModalOverlay');
  const msgEl = document.getElementById('pvlVaultModalMessage');
  const okBtn = document.getElementById('pvlVaultModalOkBtn');
  const cancelBtn = document.getElementById('pvlVaultModalCancelBtn');
  const iconWrap = document.getElementById('pvlVaultModalIconWrap');
  const iconEl = document.getElementById('pvlVaultModalIcon');
  const inputEl = document.getElementById('pvlVaultModalInput');

  msgEl.textContent = message;
  const okLabel = opts.okLabel || 'OK';
  const cancelLabel = opts.cancelLabel || 'Cancel';
  okBtn.innerHTML = pvlIconForLabel(okLabel, 'ok');
  okBtn.title = okLabel;
  okBtn.setAttribute('aria-label', okLabel);
  cancelBtn.innerHTML = pvlIconForLabel(cancelLabel, 'cancel');
  cancelBtn.title = cancelLabel;
  cancelBtn.setAttribute('aria-label', cancelLabel);
  cancelBtn.style.display = opts.showCancel ? '' : 'none';
  iconEl.innerHTML = opts.danger ? PVL_ICON.warning : PVL_ICON.info;
  iconWrap.classList.toggle('danger', !!opts.danger);
  inputEl.classList.toggle('hidden', !opts.showInput);
  inputEl.type = opts.inputType || 'text';
  inputEl.placeholder = opts.inputPlaceholder || '';
  inputEl.value = opts.inputValue || '';
  overlay.classList.remove('hidden');
  (opts.showInput ? inputEl : okBtn).focus();

  return new Promise((resolve) => {
    function cleanup(result) {
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onOverlay);
      document.removeEventListener('keydown', onKey);
      overlay.classList.add('closing');
      setTimeout(() => {
        overlay.classList.remove('closing');
        overlay.classList.add('hidden');
      }, 150);
      resolve(result);
    }
    function onOk() { cleanup(opts.showInput ? inputEl.value : true); }
    function onCancel() { cleanup(opts.showInput ? null : false); }
    function onOverlay(e) { if (e.target === overlay && opts.showCancel) onCancel(); }
    function onKey(e) {
      if (e.key === 'Escape' && opts.showCancel) onCancel();
      else if (e.key === 'Enter') onOk();
    }
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    overlay.addEventListener('click', onOverlay);
    document.addEventListener('keydown', onKey);
  });
}

// Drop-in replacements for native alert()/confirm()/prompt() - Promise-based,
// so callers need `await`.
function pvlAlert(message, opts = {}) { return pvlVaultModal(message, { ...opts, showCancel: false }); }
function pvlConfirm(message, opts = {}) { return pvlVaultModal(message, { ...opts, showCancel: true }); }
function pvlPrompt(message, opts = {}) { return pvlVaultModal(message, { ...opts, showCancel: true, showInput: true, inputType: opts.inputType || 'text' }); }

// ---- Right-click context menu (mirrors the shared pvlContextMenu in
// js/utils.js, kept as its own copy here since vault.html doesn't load
// that file - same "Impenetrable Luxury" styling, same --accent/--card-bg/
// --text-main/--border variable names this page already uses everywhere
// else, so it follows whatever theme is active automatically). ----
let __pvlVaultCtxMenuEl = null;
function __ensureVaultCtxMenuStyles() {
  if (document.getElementById('__pvlVaultCtxStyle')) return;
  const style = document.createElement('style');
  style.id = '__pvlVaultCtxStyle';
  style.textContent = `
    .__pvlVaultCtx {
      position: fixed; z-index: 100000; min-width: 190px;
      background: var(--card-bg, #1A1A1A);
      border: 1px solid var(--border, #2A2A2A);
      border-radius: 10px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.5);
      padding: 6px;
      font-family: 'Inter', sans-serif;
      animation: __pvlVaultCtxPop .12s ease both;
    }
    @keyframes __pvlVaultCtxPop { from { opacity: 0; transform: scale(.96); } to { opacity: 1; transform: scale(1); } }
    .__pvlVaultCtxItem {
      display: flex; align-items: center; gap: 9px;
      width: 100%; text-align: left; background: none; border: none;
      color: var(--text-main, #F5F5F5); font-size: 13px; font-family: inherit;
      padding: 8px 10px; border-radius: 6px; cursor: pointer;
    }
    .__pvlVaultCtxItem:hover { background: rgba(255,255,255,0.08); }
    .__pvlVaultCtxItem.danger { color: var(--danger, #EF4444); }
    .__pvlVaultCtxItem svg { width: 15px; height: 15px; flex-shrink: 0; }
    .__pvlVaultCtxDivider { height: 1px; background: var(--border, #2A2A2A); margin: 5px 4px; }
  `;
  document.head.appendChild(style);
}
function pvlVaultCloseContextMenu() {
  if (__pvlVaultCtxMenuEl) { __pvlVaultCtxMenuEl.remove(); __pvlVaultCtxMenuEl = null; }
}
function pvlVaultContextMenu(event, items) {
  event.preventDefault();
  event.stopPropagation();
  __ensureVaultCtxMenuStyles();
  pvlVaultCloseContextMenu();
  const menu = document.createElement('div');
  menu.className = '__pvlVaultCtx';
  items.forEach((item) => {
    if (!item) {
      const div = document.createElement('div');
      div.className = '__pvlVaultCtxDivider';
      menu.appendChild(div);
      return;
    }
    const btn = document.createElement('button');
    btn.className = '__pvlVaultCtxItem' + (item.danger ? ' danger' : '');
    btn.innerHTML = (item.icon || '') + `<span>${item.label}</span>`;
    btn.addEventListener('click', () => { pvlVaultCloseContextMenu(); item.onClick && item.onClick(); });
    menu.appendChild(btn);
  });
  document.body.appendChild(menu);
  __pvlVaultCtxMenuEl = menu;
  const rect = menu.getBoundingClientRect();
  let x = event.clientX, y = event.clientY;
  if (x + rect.width > window.innerWidth - 8) x = window.innerWidth - rect.width - 8;
  if (y + rect.height > window.innerHeight - 8) y = window.innerHeight - rect.height - 8;
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';
  setTimeout(() => {
    document.addEventListener('click', pvlVaultCloseContextMenu, { once: true });
    document.addEventListener('contextmenu', pvlVaultCloseContextMenu, { once: true });
    window.addEventListener('blur', pvlVaultCloseContextMenu, { once: true });
  }, 0);
}

// Duplicates a login/card/note right next to the original.
async function duplicateVaultItem(item, type) {
  const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
  const { id, ...rest } = item;
  const copy = { ...rest, id: Date.now() + crypto.getRandomValues(new Uint32Array(1))[0] % 1000000, title: (item.title || "Untitled") + " (copy)", favorite: false };
  if (type === "login") copy.passwordUpdatedAt = Date.now();
  currentVaultData[arrayName] = currentVaultData[arrayName] || [];
  currentVaultData[arrayName].push(copy);
  const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
  await VaultManager.saveVaultContents(encryptedBase64);
  return copy;
}

let currentVaultData = { logins: [], cards: [], notes: [] };
let activeKey = null; // the unwrapped vaultKey (CryptoKey), held only in popup/session memory

// CAPTCHA gate: once repeated wrong attempts have been made on this
// device, require solving a locally-rendered CAPTCHA (js/captcha.js)
// before the next credential attempt is even checked - separate from,
// and in addition to, the escalating timed lockout in vault-lib.js.
// Threshold of 2 means it appears starting on the 3rd attempt, matching
// where the timed lockout also starts escalating meaningfully (120s+).
// Declared at module scope (not inside initEventListeners()) because the
// initial-load CHECK_LOCK_STATUS flow needs it too.
const CAPTCHA_THRESHOLD = 2;
const mpCaptchaState = { engine: null };
const pinCaptchaState = { engine: null };

async function refreshCaptchaBox(boxId, canvasId, inputId, state, attempts) {
  const box = document.getElementById(boxId);
  if (!box) return;
  if (attempts >= CAPTCHA_THRESHOLD) {
    box.classList.remove("hidden");
    if (!state.engine) state.engine = CaptchaEngine.create(document.getElementById(canvasId));
    else state.engine.refresh();
    document.getElementById(inputId).value = "";
  } else {
    box.classList.add("hidden");
  }
}

async function checkCaptchaOrFail(boxId, inputId, state) {
  const box = document.getElementById(boxId);
  if (box.classList.contains("hidden") || !state.engine) return true; // not required yet
  const ok = state.engine.verify(document.getElementById(inputId).value);
  if (!ok) {
    state.engine.refresh();
    document.getElementById(inputId).value = "";
  }
  return ok;
}

// Dashboard loads this file as the main Vault and as a dedicated
// Generator view. Both views share the same unlocked session key.
const GENERATOR_MODE = new URLSearchParams(location.search).get("view") === "generator";

// Popup's "Add New Login" quick-add (vault.html?action=add, via
// dashboard.html?action=add) lands on the vault list then immediately opens
// the Add Credentials form, so the flow feels like one step instead of two.
// Consumed once so navigating back to the vault list afterwards doesn't
// keep reopening the form.
const AUTO_ADD_MODE = new URLSearchParams(location.search).get("action") === "add";
let autoAddConsumed = false;

function landOnHomeView() {
  showView("unlockingView");
  const check = document.getElementById("vaultUnlockCheck");
  check.classList.remove("hidden");
  check.classList.remove("animate");
  void check.offsetWidth; // force reflow so the animation replays every time
  check.classList.add("animate");

  setTimeout(async () => {
    if (GENERATOR_MODE) {
      showView("genView");
      generateNewPasswordUI();
    } else {
      showView("vaultView");
      await loadVaultContent();
      if (AUTO_ADD_MODE && !autoAddConsumed) {
        autoAddConsumed = true;
        if (window.__pvlOpenAddItemForm) window.__pvlOpenAddItemForm("login");
      }
    }
  }, 900);
}
let rawSalt = null;
let editingItemId = null; // set while editing an existing login; null while adding a new one
let standaloneGenMode = "random"; // "random" | "passphrase" - active mode on the standalone Generator tab
let selectionMode = false; // true while the "Select" bulk-action mode is active
let selectedItems = new Set(); // keys of "type:id" for the currently checked items
let editingItemType = null; // 'login' | 'card' | 'note' - which array editingItemId lives in
let currentPinLength = null; // expected PIN digit count, used to auto-submit unlock

// Shows only the fields relevant to the chosen Item Type in the Add/Edit form.
function applyItemTypeVisibility(type) {
  document.getElementById("loginFields").classList.toggle("hidden", type !== "login");
  document.getElementById("cardFields").classList.toggle("hidden", type !== "card");
  document.getElementById("noteFields").classList.toggle("hidden", type !== "note");
  document.getElementById("itemNotesGroup").classList.toggle("hidden", type === "note"); // avoid duplicating Note Content

  const titleInput = document.getElementById("itemTitle");
  if (type === "card") titleInput.placeholder = "e.g. HBL Debit Card";
  else if (type === "note") titleInput.placeholder = "e.g. WiFi Password / Locker Code";
  else titleInput.placeholder = "e.g. Gmail / Facebook / HBL";
}

// Same visual "wrong password" feedback used on the Browser Lock screen,
// applied here too so it's consistent across the whole extension.
function shakeElement(elId) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.classList.remove("pvl-shake");
  void el.offsetWidth; // restart the animation even on repeated failures
  el.classList.add("pvl-shake");
  setTimeout(() => el.classList.remove("pvl-shake"), 450);
}

const PVL_VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];

// Manifest V3 forbids inline <script> tags (CSP: script-src 'self'), so this
// theme-sync listener - previously inline in vault.html - lives here instead.
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin) return;
  if (e.data && e.data.type === "PVL_THEME") {
    document.documentElement.setAttribute("data-theme", PVL_VALID_THEMES.includes(e.data.theme) ? e.data.theme : "lightgold");
  }
  if (e.data && e.data.type === "PVL_OPEN_SETTINGS") {
    // The dashboard's Security tab links here instead of duplicating the
    // vault's own PIN-unlock settings screen.
    if (activeKey && typeof window.openPinSettings === "function") window.openPinSettings();
  }
  if (e.data && e.data.type === "PVL_CHANGE_MASTER_PASSWORD") {
    if (activeKey && typeof window.openPinSettings === "function") {
      window.openPinSettings();
      setTimeout(() => document.getElementById('settingsNewMasterPassword')?.focus(), 80);
    }
  }
  if (e.data && e.data.type === "PVL_LOCK_VAULT") {
    // "Lock Vault Now" button now lives in the dashboard's Security tab.
    if (activeKey && typeof window.lockVaultNow === "function") window.lockVaultNow();
  }
});

// ---------------------------------------------------------------------
// Import from other password managers (Chrome / Bitwarden / 1Password /
// Proton Pass). These apps don't share one standard export schema, so this
// normalizes the handful of column/field names each of them actually uses
// into { title, url, username, password, totp }. Best-effort by design -
// exotic custom fields, attachments, folders, etc. are not imported.
// ---------------------------------------------------------------------

const IMPORT_FIELD_ALIASES = {
  title: ["name", "title"],
  url: ["url", "website", "login_uri", "uri", "urls", "web site"],
  username: ["username", "login_username", "email"],
  password: ["password", "login_password"],
  totp: ["totp", "login_totp", "otpauth", "otp_secret", "otp"]
};

function normalizeImportRow(row) {
  // row: plain object with arbitrary (lowercased) keys -> pick out the
  // fields we recognize via the alias table above.
  const lowerRow = {};
  Object.keys(row).forEach((k) => { lowerRow[k.trim().toLowerCase()] = row[k]; });

  const typeVal = (lowerRow["type"] || "").toString().trim().toLowerCase();
  if (typeVal && typeVal !== "login" && typeVal !== "password") return null; // skip cards/notes/identities

  const out = {};
  Object.keys(IMPORT_FIELD_ALIASES).forEach((field) => {
    for (const alias of IMPORT_FIELD_ALIASES[field]) {
      if (lowerRow[alias]) { out[field] = String(lowerRow[alias]).trim(); break; }
    }
  });
  if (out.totp) out.totp = extractTotpSecret(out.totp);
  if (!out.username && !out.password && !out.url) return null; // not a usable row
  return out;
}

// Several password managers (Proton Pass, Bitwarden, and others) export the
// TOTP field as a full "otpauth://" migration URI rather than a bare base32
// secret - e.g. otpauth://totp/MEGA:user%40mail.com?secret=ABC...&issuer=MEGA.
// Storing that whole string as-is and trying to base32-decode it produces a
// garbage HMAC key (most of the URI's characters get silently skipped by the
// base32 decoder, but enough "valid-looking" letters survive to produce a
// code that's confidently wrong rather than obviously broken). Extract the
// actual secret= parameter when present; otherwise assume the value is
// already a bare secret.
function extractTotpSecret(value) {
  const trimmed = (value || "").trim();
  if (!trimmed) return trimmed;

  if (trimmed.toLowerCase().startsWith("otpauth://")) {
    try {
      const url = new URL(trimmed);
      const secret = url.searchParams.get("secret");
      return secret ? secret.trim() : trimmed;
    } catch (e) {
      // Malformed URI - fall back to a regex pull rather than dropping it entirely
      const match = trimmed.match(/[?&]secret=([^&]+)/i);
      return match ? decodeURIComponent(match[1]) : trimmed;
    }
  }

  // Some exports (plain-text TOTP dumps from other tools/services) describe
  // the whole entry on one line instead of a bare secret or an otpauth://
  // URI, e.g. "Authentication Type: totp  Label: ...  Key: BH24YU7...
  // Service: ...  Digits: 6  Time Interval: 30s". If the value already
  // looks like a bare base32 secret (no spaces/colons), skip this and
  // return it untouched - this path only kicks in for that descriptive
  // "Key: XXX" shape so a normal short secret is never mangled.
  if (/[\s:]/.test(trimmed)) {
    const keyMatch = trimmed.match(/\bkey\s*:\s*([A-Z2-7]{8,})\b/i);
    if (keyMatch) return keyMatch[1].toUpperCase();
  }

  return trimmed;
}

// Minimal RFC4180-style CSV parser (handles quoted fields, embedded commas,
// escaped "" quotes, and both \n / \r\n line endings).
function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field); field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function parseImportedCsv(text) {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());

  return rows.slice(1)
    .map((r) => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = r[idx] || ""; });
      return normalizeImportRow(obj);
    })
    .filter(Boolean);
}

function parseImportedJson(text) {
  const parsed = JSON.parse(text);

  // Bitwarden JSON export shape: { items: [ { type, name, login: {...} } ] }
  if (parsed && Array.isArray(parsed.items)) {
    return parsed.items
      .filter((item) => item.login) // type 1 = login in Bitwarden's schema
      .map((item) => normalizeImportRow({
        name: item.name,
        url: (item.login.uris && item.login.uris[0] && item.login.uris[0].uri) || "",
        username: item.login.username || "",
        password: item.login.password || "",
        totp: item.login.totp || ""
      }))
      .filter(Boolean);
  }

  // Generic flat array of objects (covers a lot of Proton Pass / custom exports)
  if (Array.isArray(parsed)) {
    return parsed.map((row) => normalizeImportRow(row)).filter(Boolean);
  }

  // Some exporters nest the array under a common key
  for (const key of ["logins", "entries", "vault", "passwords"]) {
    if (Array.isArray(parsed[key])) {
      return parsed[key].map((row) => normalizeImportRow(row)).filter(Boolean);
    }
  }

  return [];
}

// Clipboard auto-clear is already handled by the background/offscreen page;
// this just gives the user a visible countdown so they know when it happens
// and can grab the toast to copy again if they need more time.
let clipToastTimer = null;
// Pulls one or more items back out of Trash (by id+type) into their
// original array - the actual "Undo" action behind showUndoToast().
async function restoreFromTrashByIds(idTypePairs) {
  currentVaultData.trash = currentVaultData.trash || [];
  idTypePairs.forEach(({ id, type }) => {
    const idx = currentVaultData.trash.findIndex(t => t.id === id && (t.__type || "login") === type);
    if (idx === -1) return;
    const [trashed] = currentVaultData.trash.splice(idx, 1);
    const restored = { ...trashed };
    delete restored.__type;
    delete restored.deletedAt;
    const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
    currentVaultData[arrayName] = currentVaultData[arrayName] || [];
    currentVaultData[arrayName].push(restored);
  });
  const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
  await VaultManager.saveVaultContents(encryptedBase64);
  loadVaultContent();
}

function showClipboardCountdown(seconds, label) {
  const existing = document.getElementById("pvlClipToast");
  if (existing) existing.remove();
  if (clipToastTimer) clearInterval(clipToastTimer);

  const toast = document.createElement("div");
  toast.id = "pvlClipToast";
  toast.className = "pvl-clip-toast";
  toast.innerHTML = `
    <div class="pvl-clip-toast-label">
      <span><span class="material-symbols-rounded" style="font-size:13px;vertical-align:-2px;">${PVL_ICON.content_copy}</span> ${label} copied</span>
      <span id="pvlClipToastSecs">${seconds}s</span>
    </div>
    <div class="pvl-clip-toast-bar-track"><div class="pvl-clip-toast-bar-fill" id="pvlClipToastFill"></div></div>
  `;
  document.body.appendChild(toast);

  let remaining = seconds;
  const fill = document.getElementById("pvlClipToastFill");
  const secsLabel = document.getElementById("pvlClipToastSecs");
  requestAnimationFrame(() => { fill.style.width = "0%"; fill.style.transitionDuration = `${seconds}s`; });

  clipToastTimer = setInterval(() => {
    remaining -= 1;
    if (secsLabel) secsLabel.textContent = `${Math.max(remaining, 0)}s`;
    if (remaining <= 0) {
      clearInterval(clipToastTimer);
      toast.remove();
    }
  }, 1000);
}

function copyWithCountdown(text, label, seconds = 30) {
  chrome.runtime.sendMessage({ action: "COPY_TO_CLIPBOARD", text, delaySeconds: seconds });
  showClipboardCountdown(seconds, label);
}

// Lightweight "Item moved to Trash · Undo" toast. Trash already keeps the
// item for 30 days, so nothing is destructively lost either way - this just
// saves a trip to the Trash tab for the common "oops" case, right after the
// delete happens while it's still top of mind.
let undoToastTimer = null;
function showUndoToast(message, onUndo, seconds = 6) {
  const existing = document.getElementById("pvlUndoToast");
  if (existing) existing.remove();
  if (undoToastTimer) clearTimeout(undoToastTimer);

  const toast = document.createElement("div");
  toast.id = "pvlUndoToast";
  toast.className = "pvl-undo-toast";
  toast.innerHTML = `<span>${message}</span><button class="pvl-undo-toast-btn" id="pvlUndoToastBtn" title="Undo" aria-label="Undo">${PVL_ICON.restore}</button>`;
  document.body.appendChild(toast);

  document.getElementById("pvlUndoToastBtn").addEventListener("click", () => {
    clearTimeout(undoToastTimer);
    toast.remove();
    onUndo();
  });

  undoToastTimer = setTimeout(() => toast.remove(), seconds * 1000);
}

async function applyStoredThemeStandalone() {
  const stored = await new Promise((resolve) => chrome.storage.local.get(["dashboardTheme"], resolve));
  document.documentElement.setAttribute("data-theme", PVL_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : "lightgold");
}

document.addEventListener("DOMContentLoaded", async () => {
  applyStoredThemeStandalone();
  initEventListeners();
  checkVaultState();
});

async function checkVaultState() {
  const isInit = await VaultManager.isVaultInitialized();
  if (!isInit) {
    showView("setupView");
  } else {
    // Check if background service worker holds unlocked key
    chrome.runtime.sendMessage({ action: "CHECK_LOCK_STATUS" }, async (res) => {
      if (res && res.isUnlocked) {
        // The popup document reloads fresh every time it's opened, so we must
        // re-fetch the actual key object from the background session - just
        // knowing "isUnlocked=true" isn't enough to decrypt anything here.
        chrome.runtime.sendMessage({ action: "GET_SESSION_KEY" }, async (keyRes) => {
          if (keyRes && keyRes.keyRaw) {
            try {
              activeKey = await CryptoEngine.importKeyRaw(keyRes.keyRaw);
              enterUnlockedChrome();
              landOnHomeView();
            } catch (e) {
              showView("unlockView");
            }
          } else {
            showView("unlockView");
          }
        });
      } else {
        // Decide whether the quick PIN unlock is still within the user's
        // configured re-entry window, or whether the Master Password is
        // required again.
        const pinAvailable = await VaultManager.isPinUnlockAvailable();
        if (pinAvailable) {
          const meta = await VaultManager.getStoredMeta();
          currentPinLength = meta.pinLength || null;
          showView("pinUnlockView");
          await refreshCaptchaBox("pinCaptchaBox", "pinCaptchaCanvas", "pinCaptchaInput", pinCaptchaState, meta.pinAttempts || 0);
          document.getElementById("pinUnlockInput").focus();
        } else {
          const meta = await VaultManager.getStoredMeta();
          showView("unlockView");
          await refreshCaptchaBox("mpCaptchaBox", "mpCaptchaCanvas", "mpCaptchaInput", mpCaptchaState, meta.mpAttempts || 0);
        }
      }
    });
  }
}

function enterUnlockedChrome() {
  // Reserved hook for the unlocked vault state.
}

function showView(viewId) {
  const views = [
    "setupView", "unlockView", "pinUnlockView", "pinSetupView", "unlockingView",
    "settingsView", "vaultView", "addItemView", "genView", "itemDetailView"
  ];
  views.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add("hidden");
  });
  document.getElementById(viewId).classList.remove("hidden");

  // "Use PIN instead" only makes sense to show on the Master Password
  // screen if a PIN is actually configured on this device - most people
  // switching methods mid-flow expect this link to always be usable when
  // present, so this checks configuration only, not the re-entry window
  // (that's the PIN screen's own concern once they get there).
  if (viewId === "unlockView") {
    VaultManager.getStoredMeta().then(meta => {
      const link = document.getElementById("btnUsePinInstead");
      if (link) link.classList.toggle("hidden", !(meta.pinEnabled && meta.vaultKeyEncByPin));
    });
  }
}

function initEventListeners() {
  // Consistent "← Back" button across every sub-view (Settings, Item Detail,
  // Trash, Add/Edit Item) so navigation doesn't rely on scrolling down to
  // find a "Cancel"/"Back to Vault" button at the bottom.
  document.querySelectorAll("[data-back-to]").forEach(btn => {
    btn.addEventListener("click", () => showView(btn.dataset.backTo));
  });

  document.getElementById("itemPassword").addEventListener("input", (e) => {
    updatePasswordStrengthUI(e.target.value, "pwStrengthBar", "pwStrengthLabel", "pwStrengthIcon");
    updatePwConfirmUI();
  });

  document.getElementById("itemPasswordConfirm").addEventListener("input", updatePwConfirmUI);

  // Password Generator popover on the Add/Edit Item form - icon-only trigger
  // next to the Password label, opens a 2-option menu (Random / Passphrase).
  // Picking either fills BOTH Password and Confirm Password with the same
  // value, since a generated password never needs to be "retyped to confirm".
  (function initItemPasswordGenerator() {
    const btn = document.getElementById("btnItemPwGenerate");
    const menu = document.getElementById("itemPwGenerateMenu");
    if (!btn || !menu) return;

    const closeMenu = () => {
      menu.classList.add("hidden");
      btn.classList.remove("active");
      btn.setAttribute("aria-expanded", "false");
    };
    const openMenu = () => {
      menu.classList.remove("hidden");
      btn.classList.add("active");
      btn.setAttribute("aria-expanded", "true");
    };

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (menu.classList.contains("hidden")) openMenu(); else closeMenu();
    });

    menu.querySelectorAll("[data-gen-mode]").forEach((item) => {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        const mode = item.dataset.genMode;
        // A reasonable default length per mode: 16 for a random password,
        // 20 for a passphrase (needs room for 3-4 dictionary words).
        const generated = mode === "passphrase"
          ? CryptoEngine.generatePassphrase({ length: 20 })
          : CryptoEngine.generatePassword({ length: 16, useUpper: true, useLower: true, useNumbers: true, useSymbols: true });

        const pwField = document.getElementById("itemPassword");
        const confirmField = document.getElementById("itemPasswordConfirm");
        pwField.value = generated;
        confirmField.value = generated;
        // Reveal the generated value in both fields so it can be visually
        // verified, driving the existing eye-toggle button (added by
        // password-visibility.js) rather than setting field.type directly -
        // that keeps its icon/aria-label in sync instead of going stale.
        [pwField, confirmField].forEach((field) => {
          if (field.type !== "password") return;
          const toggle = field.parentElement && field.parentElement.querySelector(".password-visibility-toggle, .eye-btn");
          if (toggle) toggle.click();
        });
        updatePasswordStrengthUI(generated, "pwStrengthBar", "pwStrengthLabel", "pwStrengthIcon");
        updatePwConfirmUI();
        closeMenu();
      });
    });

    document.addEventListener("click", (e) => {
      if (!menu.classList.contains("hidden") && !menu.contains(e.target) && e.target !== btn) closeMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMenu();
    });
  })();

  // Lock Vault - triggered from the Security tab (dashboard) via postMessage,
  // see PVL_LOCK_VAULT below. Kept as a named function so it can be called
  // from both that listener.
  async function lockVaultNow() {
    chrome.runtime.sendMessage({ action: "LOCK_VAULT" }, async () => {
      activeKey = null;
      const pinAvailable = await VaultManager.isPinUnlockAvailable();
      if (pinAvailable) {
        const meta = await VaultManager.getStoredMeta();
        currentPinLength = meta.pinLength || null;
      }
      showView(pinAvailable ? "pinUnlockView" : "unlockView");
    });
  }
  window.lockVaultNow = lockVaultNow;

  // Shared Master Password policy used by setup and password changes.
function masterPasswordMeetsRequirements(password) {
  const value = password || "";
  return value.length >= 8 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value);
}

// Create Vault (Step 1: Master Password)
  // Checks a candidate Master Password against the standard complexity rules
// (length, uppercase, lowercase, number, special character) and updates the
// live checklist under the setup password field to match.
function evaluateMpRequirements(pw) {
  const value = pw || "";
  const rules = {
    reqLength: value.length >= 8,
    reqUpper: /[A-Z]/.test(value),
    reqLower: /[a-z]/.test(value),
    reqNumber: /[0-9]/.test(value),
    reqSpecial: /[^A-Za-z0-9]/.test(value)
  };
  Object.keys(rules).forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("met", rules[id]);
  });
  return { ...rules, allMet: masterPasswordMeetsRequirements(value) };
}

document.getElementById("setupPass").addEventListener("input", (e) => {
  evaluateMpRequirements(e.target.value);
});

document.getElementById("btnCreateVault").addEventListener("click", async () => {
    const p1 = document.getElementById("setupPass").value;
    const p2 = document.getElementById("setupPassConfirm").value;

    const reqs = evaluateMpRequirements(p1);
    if (!reqs.allMet) {
      await pvlAlert("Master Password doesn't meet all requirements yet - check the list under the password field.");
      return;
    }
    if (p1 !== p2) {
      await pvlAlert("Master Passwords do not match!");
      return;
    }

    const salt = CryptoEngine.generateSalt();
    rawSalt = salt;
    const mpKey = await CryptoEngine.deriveMasterKey(p1, salt, CryptoEngine.MP_ITERATIONS);

    // The vaultKey is the actual encryption key for vault contents. It is
    // wrapped by the Master Password key so a PIN can later be added to
    // wrap the SAME vaultKey, without ever weakening it.
    const vaultKey = await CryptoEngine.generateVaultKey();
    const vaultKeyEncByMP = await CryptoEngine.wrapKey(vaultKey, mpKey);

    // Initial empty encrypted vault
    const emptyVault = { logins: [], cards: [], notes: [] };
    const encryptedBase64 = await CryptoEngine.encrypt(emptyVault, vaultKey);

    await VaultManager.saveSetupData({ salt, vaultKeyEncByMP, encryptedVault: encryptedBase64, pbkdf2Iterations: CryptoEngine.MP_ITERATIONS });

    activeKey = vaultKey;
    currentVaultData = emptyVault;

    // The Master Password was just created/verified in this session, so a
    // PIN set up next must actually be offered at the next unlock instead
    // of isPinUnlockAvailable() rejecting it for "MP not verified this
    // session" (v2.5.5).
    await VaultManager.markMPVerifiedThisSession();

    // Set key in background session
    await pushSessionKey(activeKey);

    // Offer the optional PIN quick-unlock right after setup
    document.getElementById("pinSetupInput").value = "";
    document.getElementById("pinSetupConfirm").value = "";
    showView("pinSetupView");
  });

// Argon2id key derivation (the Master Password / PIN unlock step) is
// deliberately CPU-heavy - that's what makes brute-forcing expensive - but
// it means the button can sit doing nothing for a few hundred ms with no
// visual feedback. This gives it a busy state so it's clear something is
// happening instead of looking frozen/unresponsive.
function setBtnBusy(btn, busy, busyText = "Unlocking…") {
  if (!btn) return;
  if (busy) {
    if (btn.dataset.origText === undefined) btn.dataset.origText = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add("btn-busy");
    btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${busyText}</span>`;
  } else {
    btn.disabled = false;
    btn.classList.remove("btn-busy");
    if (btn.dataset.origText !== undefined) btn.innerHTML = btn.dataset.origText;
  }
}

  // Unlock Vault (Master Password)
  document.getElementById("btnUnlock").addEventListener("click", async () => {
    const p = document.getElementById("unlockPass").value;
    if (!p) { await pvlAlert("Master Password likho."); return; }

    const stored = await VaultManager.getStoredMeta();
    if (!stored.salt || !stored.encryptedVault || !stored.vaultKeyEncByMP) return;

    const gate = await VaultManager.isMpUnlockAllowed();
    if (!gate.allowed) {
      shakeElement("unlockView");
      await pvlAlert(`Too many wrong attempts. Try again in ${gate.waitSeconds}s.`);
      return;
    }

    if (!(await checkCaptchaOrFail("mpCaptchaBox", "mpCaptchaInput", mpCaptchaState))) {
      shakeElement("unlockView");
      await pvlAlert("That didn't match the CAPTCHA. Try again.");
      return;
    }

    const salt = new Uint8Array(stored.salt);
    const btn = document.getElementById("btnUnlock");
    setBtnBusy(btn, true);
    try {
      const mpIterations = await VaultManager.getMpIterations();
      const mpKey = await CryptoEngine.deriveMasterKey(p, salt, mpIterations);
      const vaultKey = await CryptoEngine.unwrapKey(stored.vaultKeyEncByMP, mpKey);
      const decrypted = await CryptoEngine.decrypt(stored.encryptedVault, vaultKey);

      activeKey = vaultKey;
      currentVaultData = decrypted;

      // Master Password confirmed - reset the PIN re-entry window and attempt counter
      await VaultManager.recordMasterUnlock();
      await VaultManager.markMPVerifiedThisSession();

      await pushSessionKey(activeKey);

      document.getElementById("unlockPass").value = "";
      enterUnlockedChrome();
      landOnHomeView();
    } catch (err) {
      shakeElement("unlockView");
      const st = await VaultManager.incrementMpAttempts();
      const remaining = Math.max(0, VaultManager.MAX_MP_ATTEMPTS - st.attempts);
      await refreshCaptchaBox("mpCaptchaBox", "mpCaptchaCanvas", "mpCaptchaInput", mpCaptchaState, st.attempts);
      if (st.mpLockoutUntil) {
        const wait = Math.ceil((st.mpLockoutUntil - Date.now()) / 1000);
        await pvlAlert(`Incorrect Master Password. Locked for ${wait}s.`);
      } else {
        await pvlAlert(`Incorrect Master Password! ${remaining} attempts left before a cooldown.`);
      }
    } finally {
      setBtnBusy(btn, false);
    }
  });

  // Unlock Vault (Quick PIN)
  async function attemptPinUnlock() {
    const pin = document.getElementById("pinUnlockInput").value;
    if (!pin) return;

    const stored = await VaultManager.getStoredMeta();
    if (!stored.pinEnabled || !stored.pinSalt || !stored.vaultKeyEncByPin || !(await VaultManager.isPinUnlockAvailable())) {
      await pvlAlert("Quick PIN window khatam ho gaya hai — Master Password se unlock karo.");
      showView("unlockView");
      return;
    }

    if (stored.pinLockoutUntil && Date.now() < stored.pinLockoutUntil) {
      const wait = Math.ceil((stored.pinLockoutUntil - Date.now()) / 1000);
      shakeElement("pinUnlockView");
      await pvlAlert(`Too many wrong attempts. Try again in ${wait}s.`);
      return;
    }

    if (!(await checkCaptchaOrFail("pinCaptchaBox", "pinCaptchaInput", pinCaptchaState))) {
      shakeElement("pinUnlockView");
      await pvlAlert("That didn't match the CAPTCHA. Try again.");
      return;
    }

    const btn = document.getElementById("btnPinUnlock");
    setBtnBusy(btn, true);
    try {
      const pinSalt = new Uint8Array(stored.pinSalt);
      const pinIterations = await VaultManager.getPinIterations();
      const pinKey = await CryptoEngine.derivePinKey(pin, pinSalt, pinIterations);
      const vaultKey = await CryptoEngine.unwrapKey(stored.vaultKeyEncByPin, pinKey);
      const decrypted = await CryptoEngine.decrypt(stored.encryptedVault, vaultKey);

      activeKey = vaultKey;
      currentVaultData = decrypted;
      await VaultManager.resetPinAttempts();

      await pushSessionKey(activeKey);

      document.getElementById("pinUnlockInput").value = "";
      enterUnlockedChrome();
      landOnHomeView();
    } catch (err) {
      const st = await VaultManager.incrementPinAttempts();
      document.getElementById("pinUnlockInput").value = "";
      shakeElement("pinUnlockView");
      await refreshCaptchaBox("pinCaptchaBox", "pinCaptchaCanvas", "pinCaptchaInput", pinCaptchaState, st.attempts);
      if (st.attempts >= VaultManager.MAX_PIN_ATTEMPTS) {
        await pvlAlert("Too many incorrect PIN attempts. Master Password is now required to unlock.");
        showView("unlockView");
      } else if (st.pinLockoutUntil) {
        const wait = Math.ceil((st.pinLockoutUntil - Date.now()) / 1000);
        await pvlAlert(`Incorrect PIN. Locked for ${wait}s.`);
      } else {
        await pvlAlert(`Incorrect PIN. (${VaultManager.MAX_PIN_ATTEMPTS - st.attempts} attempts left)`);
      }
    } finally {
      setBtnBusy(btn, false);
    }
  }

  document.getElementById("btnPinUnlock").addEventListener("click", attemptPinUnlock);
  document.getElementById("pinCaptchaRefreshBtn")?.addEventListener("click", () => {
    if (pinCaptchaState.engine) pinCaptchaState.engine.refresh();
  });
  document.getElementById("mpCaptchaRefreshBtn")?.addEventListener("click", () => {
    if (mpCaptchaState.engine) mpCaptchaState.engine.refresh();
  });

  // Auto-submit as soon as the expected number of PIN digits is typed - no
  // need to press Enter/Unlock when just unlocking day-to-day.
  document.getElementById("pinUnlockInput").addEventListener("input", async (e) => {
    if (currentPinLength && e.target.value.length === currentPinLength) {
      attemptPinUnlock();
    }
  });

  document.getElementById("btnUsePasswordInstead").addEventListener("click", async () => {
    showView("unlockView");
    const meta = await VaultManager.getStoredMeta();
    await refreshCaptchaBox("mpCaptchaBox", "mpCaptchaCanvas", "mpCaptchaInput", mpCaptchaState, meta.mpAttempts || 0);
  });

  document.getElementById("btnUsePinInstead").addEventListener("click", async () => {
    if (!(await VaultManager.isPinUnlockAvailable())) {
      await pvlAlert("Quick PIN window khatam ho gaya hai — Master Password se unlock karo.");
      showView("unlockView"); return;
    }
    const meta = await VaultManager.getStoredMeta();
    currentPinLength = meta.pinLength || null;
    showView("pinUnlockView");
    await refreshCaptchaBox("pinCaptchaBox", "pinCaptchaCanvas", "pinCaptchaInput", pinCaptchaState, meta.pinAttempts || 0);
    document.getElementById("pinUnlockInput").focus();
  });

  // PIN Setup (right after vault creation)
  document.getElementById("btnSetPin").addEventListener("click", async () => {
    const pin1 = document.getElementById("pinSetupInput").value;
    const pin2 = document.getElementById("pinSetupConfirm").value;

    if (!/^\d{4,6}$/.test(pin1)) {
      await pvlAlert("PIN must be 4 to 6 digits.");
      return;
    }
    if (pin1 !== pin2) {
      await pvlAlert("PINs do not match!");
      return;
    }

    const pinSalt = CryptoEngine.generateSalt();
    const pinKey = await CryptoEngine.derivePinKey(pin1, pinSalt, CryptoEngine.PIN_ITERATIONS);
    const vaultKeyEncByPin = await CryptoEngine.wrapKey(activeKey, pinKey);
    await VaultManager.enablePin({ pinSalt, vaultKeyEncByPin, pinLength: pin1.length, pinIterations: CryptoEngine.PIN_ITERATIONS });

    enterUnlockedChrome();
    landOnHomeView();
  });

  document.getElementById("btnSkipPin").addEventListener("click", () => {
    enterUnlockedChrome();
    landOnHomeView();
  });

  // PIN Settings - triggered from the Security tab (dashboard) via
  // postMessage, see PVL_OPEN_SETTINGS below.
  async function openPinSettings() {
    const meta = await VaultManager.getStoredMeta();
    const badge = document.getElementById("pinStatusBadge");
    badge.innerText = meta.pinEnabled ? "On" : "Off";
    badge.className = "badge " + (meta.pinEnabled ? "badge-strong" : "badge-weak");
    document.getElementById("settingsMpConfirm").value = "";
    document.getElementById("settingsNewPin").value = "";
    document.getElementById("settingsNewPinConfirm").value = "";
    document.getElementById("mpReentryDays").value = String(meta.mpReentryDays || VaultManager.DEFAULT_MP_REENTRY_DAYS);
    document.getElementById("mpRequireOnRestart").checked = meta.mpRequireOnRestart !== false;
    showView("settingsView");
  }
  window.openPinSettings = openPinSettings;

  document.getElementById("mpReentryDays").addEventListener("change", async (e) => {
    const saved = await VaultManager.setMpReentryDays(e.target.value);
    e.target.value = String(saved);
  });

  document.getElementById("mpRequireOnRestart").addEventListener("change", async (e) => {
    await VaultManager.setMpRequireOnRestart(e.target.checked);
  });

  document.getElementById("btnCloseSettings").addEventListener("click", () => {
    showView("vaultView");
  });

  const changeMpInput = document.getElementById("settingsNewMasterPassword");
  const changeMpConfirmInput = document.getElementById("settingsNewMasterPasswordConfirm");
  if (changeMpInput) {
    changeMpInput.addEventListener("input", () => {
      const value = changeMpInput.value || "";
      const rules = {
        changeReqLength: value.length >= 8,
        changeReqUpper: /[A-Z]/.test(value),
        changeReqLower: /[a-z]/.test(value),
        changeReqNumber: /[0-9]/.test(value),
        changeReqSpecial: /[^A-Za-z0-9]/.test(value)
      };
      Object.entries(rules).forEach(([id, met]) => document.getElementById(id)?.classList.toggle("met", met));
    });
  }

  document.getElementById("btnChangeMasterPassword")?.addEventListener("click", async () => {
    const current = document.getElementById("settingsMpConfirm")?.value || "";
    const next = changeMpInput?.value || "";
    const confirmNext = changeMpConfirmInput?.value || "";

    if (!current) {
      await pvlAlert("Enter your current Master Password first.");
      return;
    }
    if (!masterPasswordMeetsRequirements(next)) {
      await pvlAlert("New Master Password must be at least 8 characters and include uppercase, lowercase, number, and special character.");
      return;
    }
    if (next !== confirmNext) {
      await pvlAlert("New Master Passwords do not match!");
      return;
    }
    if (current === next) {
      await pvlAlert("New Master Password must be different from the current password.");
      return;
    }

    try {
      const meta = await VaultManager.getStoredMeta();
      if (!meta.salt || !meta.vaultKeyEncByMP) throw new Error("Vault is not initialized.");

      const oldSalt = new Uint8Array(meta.salt);
      const iterations = await VaultManager.getMpIterations();
      const oldMpKey = await CryptoEngine.deriveMasterKey(current, oldSalt, iterations);
      const vaultKey = await CryptoEngine.unwrapKey(meta.vaultKeyEncByMP, oldMpKey);

      if (activeKey && !(await CryptoEngine.keysMatch(vaultKey, activeKey))) {
        throw new Error("Current Master Password verification failed.");
      }

      const newSalt = CryptoEngine.generateSalt();
      const newMpKey = await CryptoEngine.deriveMasterKey(next, newSalt, iterations);
      const newWrappedVaultKey = await CryptoEngine.wrapKey(vaultKey, newMpKey);

      // Single storage transaction: the old wrapper is retained unless the
      // complete replacement succeeds. The actual vault key and PIN wrapper
      // remain unchanged.
      await VaultManager.changeMasterPassword({
        salt: newSalt,
        vaultKeyEncByMP: newWrappedVaultKey,
        pbkdf2Iterations: iterations
      });

      activeKey = vaultKey;
      await pushSessionKey(activeKey);
      await VaultManager.recordMasterUnlock();
      await VaultManager.markMPVerifiedThisSession();

      document.getElementById("settingsMpConfirm").value = "";
      changeMpInput.value = "";
      changeMpConfirmInput.value = "";
      document.querySelectorAll("#changeMpRequirements .mp-req").forEach((el) => el.classList.remove("met"));
      await pvlAlert("Master Password changed successfully. Your vault and Quick PIN are unchanged.");
    } catch (err) {
      console.error("Master Password change failed:", err);
      await pvlAlert("Master Password was not changed. Your existing vault remains unchanged.");
    }
  });

  document.getElementById("btnSaveSettingsPin").addEventListener("click", async () => {
    const mpConfirm = document.getElementById("settingsMpConfirm").value;
    const newPin1 = document.getElementById("settingsNewPin").value;
    const newPin2 = document.getElementById("settingsNewPinConfirm").value;

    if (!newPin1) {
      await pvlAlert("Enter a new PIN, or use 'Remove PIN' to turn it off.");
      return;
    }
    if (!/^\d{4,6}$/.test(newPin1)) {
      await pvlAlert("PIN must be 4 to 6 digits.");
      return;
    }
    if (newPin1 !== newPin2) {
      await pvlAlert("PINs do not match!");
      return;
    }

    const verifiedKey = await verifyMasterPassword(mpConfirm);
    if (!verifiedKey) { await pvlAlert("Incorrect Master Password!"); return; }

    const pinSalt = CryptoEngine.generateSalt();
    const pinKey = await CryptoEngine.derivePinKey(newPin1, pinSalt, CryptoEngine.PIN_ITERATIONS);
    const vaultKeyEncByPin = await CryptoEngine.wrapKey(verifiedKey, pinKey);
    await VaultManager.enablePin({ pinSalt, vaultKeyEncByPin, pinLength: newPin1.length, pinIterations: CryptoEngine.PIN_ITERATIONS });

    // verifyMasterPassword() just proved the Master Password in this
    // session, so record that truthfully: without it, isPinUnlockAvailable()
    // kept refusing the PIN the user had only just set (v2.5.5).
    await VaultManager.recordMasterUnlock();
    await VaultManager.markMPVerifiedThisSession();

    await pvlAlert("PIN successfully updated.");
    showView("vaultView");
  });

  document.getElementById("btnRemoveSettingsPin").addEventListener("click", async () => {
    const mpConfirm = document.getElementById("settingsMpConfirm").value;
    const verifiedKey = await verifyMasterPassword(mpConfirm);
    if (!verifiedKey) { await pvlAlert("Incorrect Master Password!"); return; }

    await VaultManager.disablePin();
    await pvlAlert("PIN quick-unlock removed. Master Password will be required every time.");
    showView("vaultView");
  });

  // Import from another password manager (Chrome / Bitwarden / 1Password / Proton Pass)
  document.getElementById("btnImportOther").addEventListener("click", () => {
    document.getElementById("importOtherFile").click();
  });

  document.getElementById("importOtherFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    const resultEl = document.getElementById("importOtherResult");
    resultEl.textContent = "Reading file…";

    try {
      const text = await file.text();
      const format = document.getElementById("importSourceFormat").value;
      const isJson = file.name.toLowerCase().endsWith(".json") || text.trim().startsWith("{") || text.trim().startsWith("[");
      const imported = isJson ? parseImportedJson(text, format) : parseImportedCsv(text, format);

      if (!imported.length) {
        resultEl.textContent = "No importable logins found in that file.";
        return;
      }

      if (!await pvlConfirm(`Found ${imported.length} login(s). Add them to your vault?`)) {
        resultEl.textContent = "";
        return;
      }

      currentVaultData.logins = currentVaultData.logins || [];
      imported.forEach((item) => {
        currentVaultData.logins.push({
          id: Date.now() + crypto.getRandomValues(new Uint32Array(1))[0] % 1000000,
          title: item.title || item.url || "Imported Login",
          url: item.url || "",
          username: item.username || "",
          password: item.password || "",
          totp: item.totp || "",
          passwordUpdatedAt: Date.now()
        });
      });

      const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
      await VaultManager.saveVaultContents(encryptedBase64);

      resultEl.textContent = `Imported ${imported.length} login(s).`;
      loadVaultContent();
    } catch (err) {
      resultEl.textContent = "Couldn't parse that file. Double-check the source format and try again.";
    }
  });

  // Multi-select / bulk actions
  document.getElementById("btnToggleSelect").addEventListener("click", () => {
    selectionMode = !selectionMode;
    selectedItems.clear();
    updateBulkToolbar();
    filterAndRender();
  });

  document.getElementById("btnBulkCancel").addEventListener("click", () => {
    selectionMode = false;
    selectedItems.clear();
    updateBulkToolbar();
    filterAndRender();
  });

  document.getElementById("btnBulkDelete").addEventListener("click", async () => {
    if (selectedItems.size === 0) return;
    if (!await pvlConfirm(`Move ${selectedItems.size} item(s) to Trash?`)) return;
    currentVaultData.trash = currentVaultData.trash || [];
    const movedIds = [];
    selectedItems.forEach((key) => {
      const [type, idStr] = key.split(":");
      const id = Number(idStr);
      const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
      const idx = (currentVaultData[arrayName] || []).findIndex(i => i.id === id);
      if (idx !== -1) {
        const [removed] = currentVaultData[arrayName].splice(idx, 1);
        currentVaultData.trash.push({ ...removed, __type: type, deletedAt: Date.now() });
        movedIds.push({ id, type });
      }
    });
    if (movedIds.length) {
      pushVaultHistoryEntry(currentVaultData, { type: "delete", itemType: "item", title: `${movedIds.length} item(s)` });
    }
    const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
    await VaultManager.saveVaultContents(encryptedBase64);
    selectionMode = false;
    selectedItems.clear();
    updateBulkToolbar();
    loadVaultContent();
    if (movedIds.length) {
      showUndoToast(`${movedIds.length} item(s) moved to Trash`, () => restoreFromTrashByIds(movedIds));
    }
  });

  document.getElementById("btnBulkFavorite").addEventListener("click", async () => {
    if (selectedItems.size === 0) return;
    selectedItems.forEach((key) => {
      const [type, idStr] = key.split(":");
      const id = Number(idStr);
      const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
      const item = (currentVaultData[arrayName] || []).find(i => i.id === id);
      if (item) item.favorite = true;
    });
    const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
    await VaultManager.saveVaultContents(encryptedBase64);
    filterAndRender();
  });

  document.getElementById("btnBulkTag").addEventListener("click", async () => {
    if (selectedItems.size === 0) return;
    const tag = await pvlPrompt(`Add a tag to ${selectedItems.size} selected item(s):`, { okLabel: "Add", inputPlaceholder: "Tag name" });
    const cleanTag = (tag || "").trim();
    if (!cleanTag) return;
    selectedItems.forEach((key) => {
      const [type, idStr] = key.split(":");
      const id = Number(idStr);
      const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
      const item = (currentVaultData[arrayName] || []).find(i => i.id === id);
      if (item) {
        item.tags = item.tags || [];
        if (!item.tags.some(t => t.toLowerCase() === cleanTag.toLowerCase())) item.tags.push(cleanTag);
      }
    });
    const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
    await VaultManager.saveVaultContents(encryptedBase64);
    filterAndRender();
  });

  // Add Item - opens the form pre-set to a given type ("login" | "card" | "note")
  function openAddItemForm(type) {
    editingItemId = null;
    editingItemType = null;
    document.getElementById("itemFormTitle").innerText = "Add New Credentials";
    document.getElementById("itemType").value = type;
    document.getElementById("itemType").disabled = false;
    document.getElementById("itemTitle").value = "";
    document.getElementById("itemUrl").value = "";
    document.getElementById("itemUsername").value = "";
    document.getElementById("itemPassword").value = "";
    document.getElementById("itemPasswordConfirm").value = "";
    updatePwConfirmUI();
    document.getElementById("itemTotp").value = "";
    document.getElementById("cardHolder").value = "";
    document.getElementById("cardNumber").value = "";
    document.getElementById("cardExpiry").value = "";
    document.getElementById("cardCvv").value = "";
    document.getElementById("cardPin").value = "";
    document.getElementById("noteContent").value = "";
    document.getElementById("itemTags").value = "";
    document.getElementById("itemNotes").value = "";
    document.getElementById("itemFavorite").checked = false;
    updatePasswordStrengthUI("", "pwStrengthBar", "pwStrengthLabel", "pwStrengthIcon");
    applyItemTypeVisibility(type);
    showView("addItemView");
  }
  // Exposed so the popup's "Add New Login" quick-add (see AUTO_ADD_MODE in
  // landOnHomeView) can trigger this same form from outside this closure.
  window.__pvlOpenAddItemForm = openAddItemForm;

  // Floating "+" button: click toggles the speed-dial open (also opens on
  // each option opens the form pre-set to that item type after an explicit click.
  const vaultFabWrap = document.getElementById("vaultFabWrap");
  const vaultFabButton = document.getElementById("btnAddItem");
  vaultFabButton.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !vaultFabWrap.classList.contains("open");
    vaultFabWrap.classList.toggle("open", open);
    vaultFabButton.setAttribute("aria-expanded", String(open));
  });
  document.getElementById("btnAddLogin").addEventListener("click", () => {
    vaultFabWrap.classList.remove("open");
    vaultFabButton.setAttribute("aria-expanded", "false");
    openAddItemForm("login");
  });
  document.getElementById("btnAddCard").addEventListener("click", () => {
    vaultFabWrap.classList.remove("open");
    vaultFabButton.setAttribute("aria-expanded", "false");
    openAddItemForm("card");
  });
  document.getElementById("btnAddNote").addEventListener("click", () => {
    vaultFabWrap.classList.remove("open");
    vaultFabButton.setAttribute("aria-expanded", "false");
    openAddItemForm("note");
  });
  document.addEventListener("click", (e) => {
    if (vaultFabWrap.classList.contains("open") && !vaultFabWrap.contains(e.target)) {
      vaultFabWrap.classList.remove("open");
      vaultFabButton.setAttribute("aria-expanded", "false");
    }
  });

  // Toggle Title / Website / Username / Password / Card / Note fields based on Item Type
  document.getElementById("itemType").addEventListener("change", (e) => {
    applyItemTypeVisibility(e.target.value);
  });

  document.getElementById("btnCancelItem").addEventListener("click", () => {
    editingItemId = null;
    showView("vaultView");
  });

  document.getElementById("btnSaveItem").addEventListener("click", async () => {
    const title = document.getElementById("itemTitle").value;
    const type = document.getElementById("itemType").value;
    const isEditingThisItem = editingItemId !== null && editingItemType === type;

    if (!title) { await pvlAlert("Title is required!"); return; }

    const tags = document.getElementById("itemTags").value
      .split(",").map((t) => t.trim()).filter(Boolean);
    const notes = type === "note" ? "" : document.getElementById("itemNotes").value;
    const favorite = document.getElementById("itemFavorite").checked;

    const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
    currentVaultData[arrayName] = currentVaultData[arrayName] || [];

    if (type === "login") {
      // BUGFIX/UX: catch a Password/Confirm Password typo before it gets
      // encrypted and saved - otherwise the person only discovers the
      // mismatch later, at the worst possible time (locked out on a site).
      const pwValue = document.getElementById("itemPassword").value;
      const pwConfirmValue = document.getElementById("itemPasswordConfirm").value;
      if (pwValue !== pwConfirmValue) {
        await pvlAlert("Password and Confirm Password don't match. Please re-check both fields.");
        document.getElementById("itemPasswordConfirm").focus();
        return;
      }

      // Normalize the URL: trim stray whitespace, and if the user typed a
      // bare domain with no scheme ("facebook.com") add "https://" so it's
      // consistently a real URL everywhere it's read (autofill matching,
      // display, exports) rather than depending on a same-string fallback.
      let url = document.getElementById("itemUrl").value.trim();
      if (url && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) url = "https://" + url;

      // BUGFIX/UX: a login saved with no Website URL can never be matched
      // to any site - it silently never appears in the toolbar popup or the
      // in-page autofill dropdown on any domain, with nothing telling the
      // user why. Warn (don't block - Title/Username/Password-only entries
      // are still valid) so this doesn't happen by accident.
      if (!url) {
        const proceed = await pvlConfirm(
          "No Website URL was entered for this login. Without it, this entry won't show up in the toolbar popup or autofill on any site - you'll only be able to find it here in the Vault. Save anyway?",
          { okLabel: "Save Anyway", cancelLabel: "Go Back" }
        );
        if (!proceed) return;
      }

      const username = document.getElementById("itemUsername").value;
      const password = document.getElementById("itemPassword").value;
      const totp = extractTotpSecret(document.getElementById("itemTotp").value);

      if (editingItemId !== null && editingItemType === "login") {
        const existing = currentVaultData.logins.find(i => i.id === editingItemId);
        if (existing) {
          const passwordChanged = existing.password !== password;
          Object.assign(existing, { title, url, username, password, totp, tags, notes, favorite });
          // Only bump the "last changed" date when the password itself
          // actually changed - editing the title or username shouldn't
          // reset the password-age clock used by the Password Health check.
          if (passwordChanged || !existing.passwordUpdatedAt) existing.passwordUpdatedAt = Date.now();
        }
      } else {
        currentVaultData.logins.push({ id: genItemId(), title, url, username, password, totp, tags, notes, favorite, passwordUpdatedAt: Date.now() });
      }
    } else if (type === "card") {
      const cardHolder = document.getElementById("cardHolder").value;
      const cardNumber = document.getElementById("cardNumber").value;
      const cardExpiry = document.getElementById("cardExpiry").value;
      const cardCvv = document.getElementById("cardCvv").value;
      const cardPin = document.getElementById("cardPin").value;

      if (editingItemId !== null && editingItemType === "card") {
        const existing = currentVaultData.cards.find(i => i.id === editingItemId);
        if (existing) Object.assign(existing, { title, cardHolder, cardNumber, cardExpiry, cardCvv, cardPin, tags, notes, favorite });
      } else {
        currentVaultData.cards.push({ id: genItemId(), title, cardHolder, cardNumber, cardExpiry, cardCvv, cardPin, tags, notes, favorite });
      }
    } else if (type === "note") {
      const content = document.getElementById("noteContent").value;

      if (editingItemId !== null && editingItemType === "note") {
        const existing = currentVaultData.notes.find(i => i.id === editingItemId);
        if (existing) Object.assign(existing, { title, content, tags, favorite });
      } else {
        currentVaultData.notes.push({ id: genItemId(), title, content, tags, favorite });
      }
    }

    // Encrypt & Save (re-encrypt with the same vaultKey; salt/wrapped keys are unchanged)
    pushVaultHistoryEntry(currentVaultData, {
      type: isEditingThisItem ? "edit" : "add",
      itemType: type,
      title,
    });
    const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
    await VaultManager.saveVaultContents(encryptedBase64);

    editingItemId = null;
    editingItemType = null;
    showView("vaultView");
    loadVaultContent();
  });

  // Item Detail View (opened via "View Credential")
  document.getElementById("btnDetailCopyUser").addEventListener("click", () => {
    const item = getCurrentDetailItem();
    if (item) copyWithCountdown(item.username, "Username", 30);
  });

  document.getElementById("btnDetailCopyPass").addEventListener("click", () => {
    const item = getCurrentDetailItem();
    if (item) copyWithCountdown(item.password, "Password", 30);
  });

  document.getElementById("btnDetailCopyTotp").addEventListener("click", async () => {
    copyTotpFor(getCurrentDetailItem());
  });
  document.getElementById("btnDetailShowTotp").addEventListener("click", async () => {
    showTotpFor(getCurrentDetailItem());
  });
  document.getElementById("btnDetailEditTop").addEventListener("click", () => {
    document.getElementById("btnDetailEdit").click();
  });

  document.getElementById("btnDetailTogglePass").addEventListener("click", async () => {
    const field = document.getElementById("detailPassword");
    const btn = document.getElementById("btnDetailTogglePass");
    if (field.type === "password") {
      if (!(await verifyReveal("show this password"))) return;
      field.type = "text"; btn.innerHTML = PVL_ICON.visibility_off;
      setTimeout(() => { field.type = "password"; btn.innerHTML = PVL_ICON.visibility; }, 30000);
    } else { field.type = "password"; btn.innerHTML = PVL_ICON.visibility; }
  });

  document.getElementById("btnDetailToggleFav").addEventListener("click", async () => {
    const item = getCurrentDetailItem();
    if (!item) return;
    await toggleFavorite(item.id, detailItemType);
    document.getElementById("btnDetailToggleFav").innerHTML = item.favorite ? PVL_ICON.star_filled : PVL_ICON.star_outline;
  });

  document.getElementById("btnDetailEdit").addEventListener("click", () => {
    const item = getCurrentDetailItem();
    if (!item) return;
    editingItemId = item.id;
    editingItemType = detailItemType;
    document.getElementById("itemFormTitle").innerText = "Edit " + (detailItemType === "login" ? "Credentials" : detailItemType === "card" ? "Card" : "Note");
    document.getElementById("itemType").value = detailItemType;
    document.getElementById("itemType").disabled = true; // changing type mid-edit would orphan the record; add a new item instead
    document.getElementById("itemTitle").value = item.title || "";

    if (detailItemType === "login") {
      document.getElementById("itemUrl").value = item.url || "";
      document.getElementById("itemUsername").value = item.username || "";
      document.getElementById("itemPassword").value = item.password || "";
      // Pre-fill Confirm Password with the existing (already-saved) value so
      // editing the title/tags/etc. on an existing login isn't blocked by a
      // "retype your password" prompt - Confirm Password only needs to catch
      // typos on a password that's actually being freshly typed or generated.
      document.getElementById("itemPasswordConfirm").value = item.password || "";
      updatePasswordStrengthUI(item.password || "", "pwStrengthBar", "pwStrengthLabel", "pwStrengthIcon");
      updatePwConfirmUI();
      document.getElementById("itemTotp").value = item.totp || "";
    } else if (detailItemType === "card") {
      document.getElementById("cardHolder").value = item.cardHolder || "";
      document.getElementById("cardNumber").value = item.cardNumber || "";
      document.getElementById("cardExpiry").value = item.cardExpiry || "";
      document.getElementById("cardCvv").value = item.cardCvv || "";
      document.getElementById("cardPin").value = item.cardPin || "";
    } else if (detailItemType === "note") {
      document.getElementById("noteContent").value = item.content || "";
    }

    document.getElementById("itemTags").value = (item.tags || []).join(", ");
    document.getElementById("itemNotes").value = item.notes || "";
    document.getElementById("itemFavorite").checked = !!item.favorite;

    applyItemTypeVisibility(detailItemType);
    showView("addItemView");
  });

  document.getElementById("btnDetailDelete").addEventListener("click", async () => {
    const item = getCurrentDetailItem();
    if (!item) return;
    if (!await pvlConfirm(`Move "${item.title}" to Trash?`)) return;
    const arrayName = detailItemType === "login" ? "logins" : detailItemType === "card" ? "cards" : "notes";
    currentVaultData[arrayName] = currentVaultData[arrayName].filter(i => i.id !== item.id);
    currentVaultData.trash = currentVaultData.trash || [];
    currentVaultData.trash.push({ ...item, __type: detailItemType, deletedAt: Date.now() });
    pushVaultHistoryEntry(currentVaultData, { type: "delete", itemType: detailItemType, title: item.title });
    const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
    await VaultManager.saveVaultContents(encryptedBase64);
    showView("vaultView");
    loadVaultContent();
    showUndoToast(`"${escapeHtmlPopup(item.title)}" moved to Trash`, () => restoreFromTrashByIds([{ id: item.id, type: detailItemType }]));
  });

  document.getElementById("btnDetailCopyCardNumber").addEventListener("click", () => {
    const item = getCurrentDetailItem();
    if (item && item.cardNumber) copyWithCountdown(item.cardNumber, "Card number", 30);
  });

  document.getElementById("btnDetailCopyCvv").addEventListener("click", () => {
    const item = getCurrentDetailItem();
    if (item && item.cardCvv) copyWithCountdown(item.cardCvv, "CVV", 30);
  });

  document.getElementById("btnDetailBack").addEventListener("click", () => {
    detailItemId = null;
    showView("vaultView");
  });

  // Search & Filter
  document.getElementById("searchInput").addEventListener("input", (e) => {
    document.getElementById("btnClearSearch").classList.toggle("hidden", !e.target.value);
    filterAndRender();
  });
  document.getElementById("btnClearSearch").addEventListener("click", () => {
    const input = document.getElementById("searchInput");
    input.value = "";
    document.getElementById("btnClearSearch").classList.add("hidden");
    input.focus();
    filterAndRender();
  });
  document.getElementById("categoryFilter").addEventListener("change", filterAndRender);

  // Global "/" shortcut - jumps straight to Search from anywhere on the
  // Vault view, same convention as Gmail/GitHub/Slack. Ignored while the
  // person is already typing somewhere (an input/textarea/contenteditable),
  // so it never hijacks a "/" character they meant to type.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    const activeTag = document.activeElement ? document.activeElement.tagName : "";
    const isTyping = activeTag === "INPUT" || activeTag === "TEXTAREA" || (document.activeElement && document.activeElement.isContentEditable);
    if (isTyping) return;
    const vaultView = document.getElementById("vaultView");
    if (!vaultView || vaultView.classList.contains("hidden")) return;
    e.preventDefault();
    document.getElementById("searchInput").focus();
  });


  // Password Generator UI (standalone deep-link view: vault.html?view=generator)
  document.querySelectorAll("#genModeToggleStandalone [data-gen-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      standaloneGenMode = btn.dataset.genMode;
      document.querySelectorAll("#genModeToggleStandalone [data-gen-mode]").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
      // The 4 character-type checkboxes (upper/lower/numbers/symbols) don't
      // apply to a dictionary-word passphrase, so hide them in that mode
      // instead of leaving controls on screen that silently do nothing.
      const isPassphrase = standaloneGenMode === "passphrase";
      document.getElementById("genChecksStandalone").style.display = isPassphrase ? "none" : "";
      document.getElementById("genPassphraseHintStandalone").style.display = isPassphrase ? "" : "none";
      generateNewPasswordUI();
    });
  });

  document.getElementById("genLengthStandalone").addEventListener("input", (e) => {
    document.getElementById("lengthValStandalone").innerText = e.target.value;
    generateNewPasswordUI("Standalone");
  });
  const generateAndCopyStandalone = () => {
    generateNewPasswordUI();
    const pass = document.getElementById("genResultStandalone").innerText;
    copyWithCountdown(pass, "Generated password", 30);
  };
  document.getElementById("btnRegenStandalone").addEventListener("click", generateAndCopyStandalone);
  document.getElementById("btnGenerateStandalone").addEventListener("click", generateAndCopyStandalone);

  initRippleDelegation();
}

// Delegated ripple micro-interaction, covers the generator card's buttons
// (and anything else marked .ripple-host) without per-button binding.
function initRippleDelegation() {
  if (document.body.dataset.rippleBound) return;
  document.body.dataset.rippleBound = "1";
  document.addEventListener("click", (e) => {
    const el = e.target.closest(".ripple-host");
    if (!el || el.disabled) return;
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el.style.overflow = "hidden";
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
}


// CryptoKey objects do not survive chrome.runtime.sendMessage between the
// popup and background service worker - always export to raw base64 first.
async function pushSessionKey(key) {
  const raw = await CryptoEngine.exportKeyRaw(key);
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ action: "SET_SESSION_KEY", keyRaw: raw }, () => {
      // Dashboard can have more than one vault.html instance loaded at once
      // (Password Vault tab + Generator tab). Let any other instance that's
      // still sitting on an unlock screen know the shared session just
      // became available, instead of leaving it stale until manually reloaded.
      chrome.runtime.sendMessage({ action: "VAULT_SESSION_UNLOCKED" });
      resolve();
    });
  });
}

// Picks up an unlock that happened in a sibling vault.html instance (see
// pushSessionKey above) so this instance doesn't sit on a stale PIN/password
// prompt when the vault is actually already unlocked elsewhere.
chrome.runtime.onMessage.addListener((request) => {
  if (request.action === "VAULT_SESSION_UNLOCKED" && !activeKey) {
    chrome.runtime.sendMessage({ action: "GET_SESSION_KEY" }, async (keyRes) => {
      if (keyRes && keyRes.keyRaw) {
        try {
          activeKey = await CryptoEngine.importKeyRaw(keyRes.keyRaw);
          enterUnlockedChrome();
          landOnHomeView();
        } catch (e) {
          // Stay on whatever unlock screen is currently showing.
        }
      }
    });
  }
});

// Re-derives the vaultKey from a freshly-typed Master Password and checks it matches
// the vaultKey currently held in memory. Returns the verified vaultKey, or null.
async function verifyMasterPassword(password) {
  if (!password || !activeKey) return null;
  try {
    const stored = await VaultManager.getStoredMeta();
    const salt = new Uint8Array(stored.salt);
    const mpIterations = await VaultManager.getMpIterations();
    const mpKey = await CryptoEngine.deriveMasterKey(password, salt, mpIterations);
    const candidateVaultKey = await CryptoEngine.unwrapKey(stored.vaultKeyEncByMP, mpKey);
    const matches = await CryptoEngine.keysMatch(candidateVaultKey, activeKey);
    return matches ? candidateVaultKey : null;
  } catch (e) {
    return null;
  }
}

// Modern password-strength meter: 4 rounded segments (instead of one thin
// continuous fill bar) light up left-to-right per strength tier, plus a
// small shield icon next to the label so the result reads at a glance.
// barId = the container holding the 4 .pw-strength-seg spans (not a single
// fill div anymore); iconId is optional so old callers still work.
function updatePasswordStrengthUI(password, barId, labelId, iconId) {
  const bar = document.getElementById(barId);
  const label = document.getElementById(labelId);
  const iconEl = iconId ? document.getElementById(iconId) : null;
  if (!bar || !label) return;
  const segs = bar.querySelectorAll(".pw-strength-seg");

  if (!password) {
    segs.forEach((seg) => { seg.style.background = "var(--border)"; seg.style.boxShadow = "none"; });
    label.innerText = "";
    if (iconEl) iconEl.innerHTML = "";
    return;
  }

  const result = CryptoEngine.calculatePasswordStrength(password);
  // Map the 5 text tiers onto 4 visual segments - the top two tiers (Strong /
  // Very Strong) both fill all 4 segments and are told apart by color + label,
  // matching how most modern password meters (browsers, password managers)
  // collapse "great" and "excellent" into the same full bar.
  const filled = result.score < 25 ? 1 : result.score < 50 ? 2 : result.score < 70 ? 3 : 4;
  segs.forEach((seg, i) => {
    if (i < filled) {
      seg.style.background = result.color;
      seg.style.boxShadow = `0 0 6px color-mix(in srgb, ${result.color} 55%, transparent)`;
    } else {
      seg.style.background = "var(--border)";
      seg.style.boxShadow = "none";
    }
  });

  label.innerText = `${result.label} (${result.score}%)`;
  label.style.color = result.color;
  if (iconEl) {
    iconEl.innerHTML = PVL_ICON.verified_user;
    iconEl.style.color = result.color;
  }
}

// Live match/mismatch feedback for the Add/Edit Item form's Confirm Password
// field. Deliberately quiet (no message, no colored border) until the person
// has actually typed something into Confirm Password - an empty confirm
// field on a fresh form isn't an error yet.
function updatePwConfirmUI() {
  const pwField = document.getElementById("itemPassword");
  const confirmField = document.getElementById("itemPasswordConfirm");
  const msgEl = document.getElementById("pwConfirmMsg");
  if (!pwField || !confirmField || !msgEl) return;

  confirmField.classList.remove("pw-input-match", "pw-input-mismatch");
  msgEl.classList.remove("match", "mismatch");

  if (!confirmField.value) {
    msgEl.innerHTML = "";
    return;
  }

  if (confirmField.value === pwField.value) {
    confirmField.classList.add("pw-input-match");
    msgEl.classList.add("match");
    msgEl.innerHTML = `${PVL_ICON.check}<span>Passwords match</span>`;
  } else {
    confirmField.classList.add("pw-input-mismatch");
    msgEl.classList.add("mismatch");
    msgEl.innerHTML = `${PVL_ICON.warning}<span>Passwords do not match</span>`;
  }
}

function filterAndRender() {
  const query = document.getElementById("searchInput").value;
  const category = document.getElementById("categoryFilter").value;

  if (category === "duplicates") {
    const groups = VaultManager.findDuplicateGroups(currentVaultData);
    const q = query.toLowerCase().trim();
    let logins = groups.flat();
    if (q) logins = logins.filter(i => (i.title || "").toLowerCase().includes(q) || (i.username || "").toLowerCase().includes(q));
    renderVaultList({ logins, cards: [], notes: [] }, { duplicateGroups: groups });
    return;
  }

  const filtered = VaultManager.filterItems(currentVaultData, query, category);
  renderVaultList(filtered);
}

// v2.4.30 FIX (lost updates): this page keeps the decrypted vault in memory
// and re-encrypts that copy on every save. If the background worker changed the
// stored vault in the meantime (a login auto-saved from the page toast, autofill
// history entries, trash restore, another vault tab), the next save here wrote
// the stale copy back and silently erased those changes. Now any vault write
// made by someone else refreshes the in-memory copy first. Our own writes are
// remembered (a few recent ones, since storage events can arrive late) so they
// are never mistaken for foreign changes.
const __ownVaultBlobs = [];
(function watchForeignVaultWrites() {
  const originalSave = VaultManager.saveVaultContents.bind(VaultManager);
  VaultManager.saveVaultContents = async (encryptedBase64) => {
    __ownVaultBlobs.push(encryptedBase64);
    if (__ownVaultBlobs.length > 8) __ownVaultBlobs.shift();
    return originalSave(encryptedBase64);
  };
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !changes.encryptedVault || !activeKey) return;
    const incoming = changes.encryptedVault.newValue;
    if (!incoming || __ownVaultBlobs.includes(incoming)) return;
    try {
      const fresh = await CryptoEngine.decrypt(incoming, activeKey);
      fresh.trash = fresh.trash || [];
      currentVaultData = fresh;
      filterAndRender();
    } catch (e) { /* different key or mid-write - keep current copy */ }
  });
})();

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

async function loadVaultContent() {
  const stored = await VaultManager.getStoredVault();
  if (stored.encryptedVault && activeKey) {
    try {
      currentVaultData = await CryptoEngine.decrypt(stored.encryptedVault, activeKey);
    } catch(e) {}
  }
  currentVaultData.trash = currentVaultData.trash || [];

  // Auto-purge anything that has sat in the recycle bin for 30+ days
  const before = currentVaultData.trash.length;
  currentVaultData.trash = currentVaultData.trash.filter(i => (Date.now() - (i.deletedAt || 0)) < TRASH_RETENTION_MS);
  if (currentVaultData.trash.length !== before) {
    const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
    await VaultManager.saveVaultContents(encryptedBase64);
  }

  filterAndRender();
}

let detailItemId = null; // which item is currently open in itemDetailView
let detailItemType = null; // 'login' | 'card' | 'note'

function toggleItemSelection(key) {
  if (selectedItems.has(key)) selectedItems.delete(key);
  else selectedItems.add(key);
  updateBulkToolbar();
  filterAndRender();
}

function updateBulkToolbar() {
  const bar = document.getElementById("bulkActionBar");
  const toggleBtn = document.getElementById("btnToggleSelect");
  if (selectionMode) {
    bar.classList.remove("hidden");
    toggleBtn.classList.add("active-select");
    document.getElementById("bulkSelectedCount").textContent = `${selectedItems.size} selected`;
  } else {
    bar.classList.add("hidden");
    toggleBtn.classList.remove("active-select");
  }
}

async function toggleFavorite(id, type) {
  const arrayName = type === "login" ? "logins" : type === "card" ? "cards" : "notes";
  const item = (currentVaultData[arrayName] || []).find(i => i.id === id);
  if (!item) return;
  item.favorite = !item.favorite;
  const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
  await VaultManager.saveVaultContents(encryptedBase64);
  filterAndRender();
}

// Human "X ago" phrasing for the password-age indicator on vault list items.
function formatRelativeAge(timestamp) {
  const diffMs = Date.now() - timestamp;
  const day = 24 * 60 * 60 * 1000;
  if (diffMs < day) return "today";
  const days = Math.floor(diffMs / day);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(months / 12);
  return `${years}y ago`;
}


// TOTP codes are hidden in lists/detail by default. Showing or copying
// one verifies first: quick PIN if set, else master password. (Desktop
// High Security approval also applies to clipboard copy via background.)
const revealedTotpUntil = {};
async function verifyReveal(actionLabel) {
  try {
    const meta = await VaultManager.getStoredMeta();
    const pinOn = !!(meta.pinEnabled && meta.vaultKeyEncByPin && meta.pinSalt);
    const value = await pvlPrompt(
      (pinOn ? "Enter your quick PIN" : "Enter your master password") +
        " to " + actionLabel + ".",
      { showCancel: true, inputType: "password",
        inputPlaceholder: pinOn ? "Quick PIN" : "Master password" });
    if (!value) return false;
    let unwrapped;
    if (pinOn) {
      const pinKey = await CryptoEngine.derivePinKey(value,
        new Uint8Array(meta.pinSalt), await VaultManager.getPinIterations());
      unwrapped = await CryptoEngine.unwrapKey(meta.vaultKeyEncByPin, pinKey);
    } else {
      const mpKey = await CryptoEngine.deriveMasterKey(value,
        new Uint8Array(meta.salt), await VaultManager.getMpIterations());
      unwrapped = await CryptoEngine.unwrapKey(meta.vaultKeyEncByMP, mpKey);
    }
    const ok = activeKey ? await CryptoEngine.keysMatch(unwrapped, activeKey) : true;
    if (!ok) {
      if (pinOn) await VaultManager.incrementPinAttempts();
      await pvlAlert(pinOn ? "Wrong PIN." : "Wrong master password.");
    } else if (pinOn) await VaultManager.resetPinAttempts();
    return ok;
  } catch (e) {
    try { const m2 = await VaultManager.getStoredMeta(); if (m2.pinEnabled) await VaultManager.incrementPinAttempts(); } catch (_) {}
    await pvlAlert("Verification failed. Please try again.");
    return false;
  }
}
async function showTotpFor(item) {
  if (!item || !item.totp) return;
  if (!(await verifyReveal("show this one-time code"))) return;
  revealedTotpUntil[item.id] = Date.now() + 15000; // auto-hide ~15s
  updateAllTotps();
  setTimeout(updateAllTotps, 15500);
}
async function copyTotpFor(item) {
  if (!item || !item.totp) return;
  if (!(await verifyReveal("copy this one-time code"))) return;
  const res = await CryptoEngine.generateTOTP(item.totp);
  if (res.code === "ERROR") { await pvlAlert("This 2FA secret is not valid."); return; }
  copyWithCountdown(res.code, "OTP", 30);
}

function renderVaultList(vaultData, opts = {}) {
  const container = document.getElementById("vaultItemList");
  container.innerHTML = "";

  const logins = (vaultData.logins || []).map(i => ({ ...i, __type: "login" }));
  const cards = (vaultData.cards || []).map(i => ({ ...i, __type: "card" }));
  const notes = (vaultData.notes || []).map(i => ({ ...i, __type: "note" }));
  let all = [...logins, ...cards, ...notes];
  // v2.5.37 tarteeb: favorites pehle, phir title A-Z (saved
  // credentials/notes hamesha ek hi tartib mein dikhen).
  all.sort((a, b) => ((b.favorite ? 1 : 0) - (a.favorite ? 1 : 0))
    || String(a.title || "").localeCompare(String(b.title || ""), undefined, { sensitivity: "base" })
    || String(a.username || "").localeCompare(String(b.username || ""), undefined, { sensitivity: "base" }));

  if (all.length === 0) {
    container.innerHTML = `<div style="text-align:center; color: var(--text-muted); font-size:12px; margin-top:20px;">${opts.duplicateGroups ? "No duplicate credentials found." : "No encrypted items found."}</div>`;
    return;
  }

  const ICONS = { login: PVL_ICON.key, card: PVL_ICON.card, note: PVL_ICON.note };

  // Which duplicate group (if any) each item id belongs to, for the badge -
  // naming the actual matching entries (not just a count) so this is
  // verifiable at a glance instead of a black box.
  const dupSiblings = {};
  if (opts.duplicateGroups) {
    opts.duplicateGroups.forEach((group) => {
      group.forEach((item) => {
        dupSiblings[item.id] = group.filter(g => g.id !== item.id).map(g => g.title);
      });
    });
  }

  all.forEach((item, idx) => {
    const card = document.createElement("div");
    card.className = "item-card";
    card.style.cursor = "pointer";
    card.style.animation = "rise .3s ease both";
    card.style.animationDelay = `${Math.min(idx * 0.035, 0.4)}s`;
    const selectKey = `${item.__type}:${item.id}`;

    let sub;
    if (item.__type === "login") {
      sub = `${escapeHtmlPopup(item.username || "No Username")}${item.totp ? " • 2FA" : ""}`;
    } else if (item.__type === "card") {
      const last4 = (item.cardNumber || "").replace(/\s+/g, "").slice(-4);
      sub = last4 ? `•••• ${last4}` : "Card";
    } else {
      sub = "Secure Note";
    }

    // Password age, shown only for logins that actually have a tracked
    // change date - older entries created before passwordUpdatedAt existed
    // just won't show one rather than guessing.
    const ageHtml = (item.__type === "login" && item.passwordUpdatedAt)
      ? `<div class="item-age">Changed ${formatRelativeAge(item.passwordUpdatedAt)}</div>`
      : "";

    const tagsHtml = (item.tags || []).length
      ? `<div class="item-tags">${item.tags.map(t => `<span class="tag-chip">${escapeHtmlPopup(t)}</span>`).join("")}</div>`
      : "";

    const totpHtml = (item.__type === "login" && item.totp)
      ? `<div class="item-totp-box">
           <span class="item-totp-code" data-totp-id="${item.id}">••• •••</span>
           <span class="item-totp-time" data-totp-time-id="${item.id}"></span>
           <button class="item-totp-copy" data-totp-show-id="${item.id}" title="Show 2FA code (verify first)">Show</button>
           <button class="item-totp-copy" data-totp-copy-id="${item.id}" title="Copy OTP (verify first)" aria-label="Copy OTP">Copy</button>
         </div>`
      : "";

    const siblings = dupSiblings[item.id];
    const dupHtml = siblings
      ? `<div class="item-dup-badge">${PVL_ICON.warning} Same username &amp; password as: ${siblings.map(t => escapeHtmlPopup(t)).join(", ")}</div>`
      : "";

    const checkboxHtml = selectionMode
      ? `<input type="checkbox" class="item-select-checkbox" ${selectedItems.has(selectKey) ? "checked" : ""}>`
      : "";

    card.innerHTML = `
      ${checkboxHtml}
      <div class="item-icon item-icon-${item.__type}">${ICONS[item.__type]}</div>
      <div class="item-info">
        <div class="item-title">${escapeHtmlPopup(item.title)}</div>
        <div class="item-sub">${sub}</div>
        ${ageHtml}
        ${totpHtml}
        ${tagsHtml}
        ${dupHtml}
      </div>
      <div class="item-actions">
        <button class="icon-btn view-item" title="View" aria-label="View details">${PVL_ICON.eye}</button>
        <button class="icon-btn copy-item" title="Copy" aria-label="Copy">${PVL_ICON.clipboard_copy}</button>
        <button class="icon-btn menu-item" title="More" aria-label="More actions"><svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg></button>
      </div>
    `;

    const open = () => {
      if (selectionMode) { toggleItemSelection(selectKey); return; }
      openItemDetail(item, item.__type);
    };
    card.querySelector(".view-item").addEventListener("click", (e) => { e.stopPropagation(); open(); });
    card.querySelector(".copy-item").addEventListener("click", (e) => {
      e.stopPropagation();
      if (item.__type === "login") copyWithCountdown(item.password, "Password", 30);
      else if (item.__type === "card") copyWithCountdown(item.cardNumber, "Card number", 30);
      else copyWithCountdown(item.content, "Note", 30);
    });
    card.querySelector(".menu-item").addEventListener("click", (e) => {
      e.stopPropagation();
      card.dispatchEvent(new MouseEvent("contextmenu",
        { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
    });
    const totpShowBtn = card.querySelector("[data-totp-show-id]");
    if (totpShowBtn) {
      totpShowBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        showTotpFor(item);
      });
    }
    const totpCopyBtn = card.querySelector("[data-totp-copy-id]");
    if (totpCopyBtn) {
      totpCopyBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        copyTotpFor(item);
      });
    }
    // Touch-and-hold opens the same menu.
    let holdTimer = null;
    card.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      holdTimer = setTimeout(() => {
        card.dispatchEvent(new MouseEvent("contextmenu",
          { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
      }, 550);
    });
    ["pointerup", "pointercancel", "pointermove"].forEach((ev) =>
      card.addEventListener(ev, () => clearTimeout(holdTimer)));
    const checkbox = card.querySelector(".item-select-checkbox");
    if (checkbox) {
      checkbox.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleItemSelection(selectKey);
      });
      if (selectedItems.has(selectKey)) card.classList.add("item-card-selected");
    }
    card.addEventListener("click", open);

    card.addEventListener("contextmenu", (e) => {
      const menuItems = [
        { label: "View", icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.6"/></svg>', onClick: open },
      ];
      if (item.__type === "login" && item.password) {
        menuItems.push({
          label: "Copy Password",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="7" y="5.5" width="10" height="14" rx="1.5" stroke="currentColor" stroke-width="1.6"/><path d="M9.5 5.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v.7" stroke="currentColor" stroke-width="1.6"/></svg>',
          onClick: () => copyWithCountdown(item.password, "Password", 30),
        });
      }
      if (item.__type === "card" && item.cardNumber) {
        menuItems.push({
          label: "Copy Card Number",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M3 10h18" stroke="currentColor" stroke-width="1.6"/></svg>',
          onClick: () => copyWithCountdown(item.cardNumber, "Card number", 30),
        });
      }
      if (item.__type === "login" && item.username) {
        menuItems.push({
          label: "Copy Username",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="8" r="4" stroke="currentColor" stroke-width="1.6"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6" stroke="currentColor" stroke-width="1.6"/></svg>',
          onClick: () => copyWithCountdown(item.username, "Username", 30),
        });
      }
      if (item.__type === "login" && item.totp) {
        menuItems.push({
          label: "Copy OTP",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v5l3.5 2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
          onClick: () => copyTotpFor(item),
        });
      }
      menuItems.push({
        label: item.favorite ? "Unfavorite" : "Favorite",
        icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M12 3.5l2.6 5.6 6 .7-4.4 4.2 1.1 6-5.3-3-5.3 3 1.1-6L3.4 9.8l6-.7z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
        onClick: () => toggleFavorite(item.id, item.__type),
      });
      menuItems.push({
        label: "Edit",
        icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 20l.9-3.8L15.3 5.8a1.6 1.6 0 0 1 2.3 0l.6.6a1.6 1.6 0 0 1 0 2.3L7.8 19.1 4 20z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M13.5 7.5l3 3" stroke="currentColor" stroke-width="1.5"/></svg>',
        onClick: () => { openItemDetail(item, item.__type); document.getElementById("btnDetailEdit").click(); },
      });
      if (item.__type === "login") {
        menuItems.push({
          label: "Autofill",
          icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="15" r="4.5" stroke="currentColor" stroke-width="1.6"/><path d="M11.5 11.5L20 3M16 7l3 3" stroke="currentColor" stroke-width="1.6"/></svg>',
          onClick: () => pvlAlert("Autofill works on website login forms: open the site, tap the username or password field, and choose the PRO SECURITY suggestion."),
        });
      }
      menuItems.push(null, {
        label: "Duplicate",
        icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="8" y="8" width="12" height="12" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="1.6"/></svg>',
        onClick: async () => { await duplicateVaultItem(item, item.__type); loadVaultContent(); },
      });
      menuItems.push(null, {
        label: "Delete",
        danger: true,
        icon: '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 7h14M9.5 7V5.3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M9 7v11.5a1.3 1.3 0 0 0 1.3 1.3h3.4A1.3 1.3 0 0 0 15 18.5V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        onClick: async () => {
          if (!await pvlConfirm(`Move "${item.title}" to Trash?`)) return;
          const arrayName = item.__type === "login" ? "logins" : item.__type === "card" ? "cards" : "notes";
          currentVaultData[arrayName] = currentVaultData[arrayName].filter((i) => i.id !== item.id);
          currentVaultData.trash = currentVaultData.trash || [];
          currentVaultData.trash.push({ ...item, deletedAt: Date.now() });
          pushVaultHistoryEntry(currentVaultData, { type: "delete", itemType: item.__type, title: item.title });
          const encryptedBase64 = await CryptoEngine.encrypt(currentVaultData, activeKey);
          await VaultManager.saveVaultContents(encryptedBase64);
          loadVaultContent();
          showUndoToast(`"${escapeHtmlPopup(item.title)}" moved to Trash`, () => restoreFromTrashByIds([{ id: item.id, type: item.__type }]));
        },
      });
      pvlVaultContextMenu(e, menuItems);
    });

    container.appendChild(card);
  });

  updateListTotps(); // paint codes immediately instead of waiting for the next tick
}

function openItemDetail(item, type) {
  detailItemId = item.id;
  detailItemType = type;
  document.getElementById("detailTitle").innerText = item.title;

  // Hide every type-specific row first, then reveal only what this item needs.
  ["detailLoginUserRow", "detailLoginPassRow", "detailTotpRow", "detailUrlRow",
   "detailCardHolderRow", "detailCardNumberRow", "detailCardExpiryRow", "detailCardCvvRow", "detailCardPinRow",
   "detailNoteRow"].forEach(id => document.getElementById(id).classList.add("hidden"));

  if (type === "login") {
    document.getElementById("detailLoginUserRow").classList.remove("hidden");
    document.getElementById("detailLoginPassRow").classList.remove("hidden");
    document.getElementById("detailUsername").value = item.username || "";
    document.getElementById("detailPassword").value = item.password || "";
    document.getElementById("detailPassword").type = "password";
    document.getElementById("btnDetailTogglePass").innerHTML = PVL_ICON.visibility;
    updatePasswordStrengthUI(item.password || "", "detailPwStrengthBar", "detailPwStrengthLabel", "detailPwStrengthIcon");

    const breachEl = document.getElementById("detailBreachWarning");
    breachEl.classList.add("hidden");
    if (item.password) {
      chrome.runtime.sendMessage({ action: "CHECK_COMMON_PASSWORD", password: item.password }, (res) => {
        if (res && res.isCommon) breachEl.classList.remove("hidden");
      });
    }

    if (item.url) {
      document.getElementById("detailUrlRow").classList.remove("hidden");
      document.getElementById("detailUrl").value = item.url;
    }
    if (item.totp) {
      document.getElementById("detailTotpRow").classList.remove("hidden");
      document.getElementById("detailTotpCode").innerText = "••• •••";
      document.getElementById("detailTotpTime").innerText = "";
    }
  } else if (type === "card") {
    document.getElementById("detailCardHolderRow").classList.remove("hidden");
    document.getElementById("detailCardNumberRow").classList.remove("hidden");
    document.getElementById("detailCardExpiryRow").classList.remove("hidden");
    document.getElementById("detailCardCvvRow").classList.remove("hidden");
    document.getElementById("detailCardHolder").value = item.cardHolder || "";
    document.getElementById("detailCardNumber").value = item.cardNumber || "";
    document.getElementById("detailCardExpiry").value = item.cardExpiry || "";
    document.getElementById("detailCardCvv").value = item.cardCvv || "";
    document.getElementById("detailCardCvv").type = "password";
    if (item.cardPin) {
      document.getElementById("detailCardPinRow").classList.remove("hidden");
      document.getElementById("detailCardPin").value = item.cardPin;
    }
  } else if (type === "note") {
    document.getElementById("detailNoteRow").classList.remove("hidden");
    document.getElementById("detailNoteContent").value = item.content || "";
  }

  const tagsRow = document.getElementById("detailTagsRow");
  const tagsEl = document.getElementById("detailTags");
  if ((item.tags || []).length) {
    tagsRow.classList.remove("hidden");
    tagsEl.innerHTML = item.tags.map(t => `<span class="tag-chip">${escapeHtmlPopup(t)}</span>`).join("");
  } else {
    tagsRow.classList.add("hidden");
  }

  const notesRow = document.getElementById("detailNotesRow");
  if (type !== "note" && item.notes) {
    notesRow.classList.remove("hidden");
    document.getElementById("detailNotes").value = item.notes;
  } else {
    notesRow.classList.add("hidden");
  }

  document.getElementById("btnDetailToggleFav").innerHTML = item.favorite ? PVL_ICON.star_filled : PVL_ICON.star_outline;
  const fmtD = (ts) => ts ? new Date(ts).toLocaleString() : "—";
  document.getElementById("detailMeta").innerText =
    "Created: " + fmtD(item.createdAt) + "  ·  Updated: " +
    fmtD(item.updatedAt || item.passwordUpdatedAt) +
    "  ·  Favorite: " + (item.favorite ? "Yes" : "No");

  showView("itemDetailView");
  updateAllTotps(); // paint the code immediately if this item has 2FA
}

function getCurrentDetailItem() {
  if (!detailItemType) return null;
  const arrayName = detailItemType === "login" ? "logins" : detailItemType === "card" ? "cards" : "notes";
  return (currentVaultData[arrayName] || []).find(i => i.id === detailItemId);
}

function escapeHtmlPopup(str) {
  const div = document.createElement("div");
  div.textContent = str || "";
  return div.innerHTML;
}

// Live TOTP clock: recomputes every visible code + countdown once per second
// so codes never go stale and the countdown actually ticks.
async function updateListTotps() {
  const codeEls = document.querySelectorAll("[data-totp-id]");
  if (codeEls.length === 0) return;
  for (const el of codeEls) {
    const id = el.dataset.totpId;
    const timeEl = document.querySelector(`[data-totp-time-id="${id}"]`);
    // Hidden by default; painted only ~15s after Show + verification.
    if (!revealedTotpUntil[id] || Date.now() > revealedTotpUntil[id]) {
      delete revealedTotpUntil[id];
      el.innerText = "••• •••";
      if (timeEl) timeEl.innerText = "";
      continue;
    }
    const item = (currentVaultData.logins || []).find(i => String(i.id) === String(id));
    if (!item || !item.totp) continue;
    try {
      const res = await CryptoEngine.generateTOTP(item.totp);
      el.innerText = res.code;
      if (timeEl) timeEl.innerText = res.remainingSeconds + "s";
      el.classList.toggle("item-totp-code-low", res.remainingSeconds <= 5);
    } catch (e) { /* ignore malformed secret */ }
  }
}

async function updateAllTotps() {
  updateListTotps();
  const detailItem = getCurrentDetailItem();
  if (detailItem && detailItem.totp && !document.getElementById("itemDetailView").classList.contains("hidden")) {
    if (!revealedTotpUntil[detailItem.id] || Date.now() > revealedTotpUntil[detailItem.id]) {
      delete revealedTotpUntil[detailItem.id];
      document.getElementById("detailTotpCode").innerText = "••• •••";
      document.getElementById("detailTotpTime").innerText = "";
      return;
    }
    try {
      const res = await CryptoEngine.generateTOTP(detailItem.totp);
      document.getElementById("detailTotpCode").innerText = res.code;
      document.getElementById("detailTotpTime").innerText = res.remainingSeconds + "s";
      document.getElementById("detailTotpCode").classList.toggle("item-totp-code-low", res.remainingSeconds <= 5);
    } catch (e) { /* ignore malformed secret */ }
  }
}

setInterval(updateAllTotps, 1000);

function generateNewPasswordUI() {
  const ids = {
    length: "genLengthStandalone",
    upper: "chkUpperStandalone",
    lower: "chkLowerStandalone",
    num: "chkNumStandalone",
    sym: "chkSymStandalone",
    result: "genResultStandalone"
  };

  const opts = {
    length: parseInt(document.getElementById(ids.length).value),
    useUpper: document.getElementById(ids.upper).checked,
    useLower: document.getElementById(ids.lower).checked,
    useNumbers: document.getElementById(ids.num).checked,
    useSymbols: document.getElementById(ids.sym).checked,
  };

  const pass = standaloneGenMode === "passphrase"
    ? CryptoEngine.generatePassphrase({ length: opts.length })
    : CryptoEngine.generatePassword(opts);
  document.getElementById(ids.result).innerText = pass;

  const strengthEl = document.getElementById("genStrengthStandalone");
  const strengthTextEl = document.getElementById("genStrengthTextStandalone");
  if (strengthEl && strengthTextEl && CryptoEngine.calculatePasswordStrength) {
    const result = CryptoEngine.calculatePasswordStrength(pass);
    strengthTextEl.innerText = result.label;
    strengthEl.title = `${result.label} · ${result.score}%`;
    strengthEl.style.color = result.color;
    strengthEl.style.background = `color-mix(in srgb, ${result.color} 14%, transparent)`;
  }
}


chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.action === 'VAULT_LOCKED') { activeKey = null; currentVaultData = null; try { showView('unlockView'); } catch(e){} }
});
