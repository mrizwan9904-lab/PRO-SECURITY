// ---- utils.js ----

// Generates a readable recovery key like "AB3D-9FGH-KL2M-NPQR"
// (excludes ambiguous characters 0/O and 1/I)

// Cryptographically secure integer in [0, maxExclusive).
// Uses rejection sampling to avoid modulo bias.
function secureRandomInt(maxExclusive) {
  const max = Number(maxExclusive);
  if (!Number.isInteger(max) || max <= 0) throw new RangeError('maxExclusive must be a positive integer');
  if (max === 1) return 0;
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}

// Sanitize note HTML before it is persisted or rendered. Notes intentionally
// support rich text, but stored HTML must never be allowed to carry scripts,
// event-handler attributes, javascript: URLs, or remote CSS/image payloads.
function sanitizeRichHtml(input) {
  const source = String(input ?? '');
  const parser = typeof DOMParser === 'function' ? new DOMParser() : null;
  const allowedTags = new Set([
    'P','DIV','BR','B','STRONG','I','EM','U','S','STRIKE','SUB','SUP',
    'UL','OL','LI','BLOCKQUOTE','PRE','CODE','H1','H2','H3','H4','H5','H6',
    'SPAN','A','IMG'
  ]);
  const allowedAttrs = new Set(['href','title','target','rel','alt','src','width','height','style']);
  const allowedStyle = new Set(['color','background-color','font-family','font-size','font-weight','font-style','text-decoration','text-align']);

  const cleanUrl = (value, allowDataImage = false) => {
    const v = String(value || '').trim();
    if (!v) return null;
    if (allowDataImage && /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(v)) return v;
    if (/^(?:https?:|mailto:)/i.test(v)) return v;
    if (/^#/i.test(v)) return v;
    return null;
  };

  const cleanNode = (node) => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName.toUpperCase();
      if (!allowedTags.has(tag)) {
        const parent = node.parentNode;
        if (parent) {
          while (node.firstChild) parent.insertBefore(node.firstChild, node);
          parent.removeChild(node);
        }
        return;
      }
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || !allowedAttrs.has(name)) {
          node.removeAttribute(attr.name);
          continue;
        }
        if (name === 'href') {
          const safe = cleanUrl(attr.value);
          if (safe) node.setAttribute('href', safe); else node.removeAttribute('href');
        } else if (name === 'src') {
          const safe = cleanUrl(attr.value, true);
          if (safe) node.setAttribute('src', safe); else node.removeAttribute('src');
        } else if (name === 'target') {
          if (attr.value !== '_blank') node.removeAttribute('target');
        } else if (name === 'style') {
          const declarations = attr.value.split(';').map(x => x.trim()).filter(Boolean);
          const safe = declarations.filter((decl) => {
            const i = decl.indexOf(':');
            if (i < 1) return false;
            const prop = decl.slice(0, i).trim().toLowerCase();
            const value = decl.slice(i + 1).trim();
            return allowedStyle.has(prop) && !/[<>]|url\s*\(|expression\s*\(|javascript:/i.test(value);
          });
          if (safe.length) node.setAttribute('style', safe.join('; '));
          else node.removeAttribute('style');
        }
      }
      if (tag === 'A' && node.getAttribute('target') === '_blank') node.setAttribute('rel', 'noopener noreferrer');
      if (tag === 'IMG' && !node.getAttribute('src')) node.remove();
    }
    for (const child of Array.from(node.childNodes || [])) cleanNode(child);
  };

  // Do not depend on DOMParser's document.body. In Chrome extension popup/
  // teardown races that node can be unavailable, and the old implementation
  // could throw while a sticky window was closing or being created.
  let fragment;
  try {
    if (parser) {
      const doc = parser.parseFromString(source, 'text/html');
      fragment = doc && doc.body ? doc.body : null;
    }
  } catch (_) {
    fragment = null;
  }

  if (!fragment) {
    const fallback = document.createElement('div');
    fallback.textContent = source;
    return fallback.innerHTML;
  }

  // IMPORTANT: clean the body's CHILDREN, not the body element itself.
  // cleanNode(fragment) previously ran on the <body> wrapper directly -
  // "BODY" isn't in allowedTags, so cleanNode's disallowed-tag branch
  // unwrapped/removed the body from its parent document and returned
  // immediately, never recursing into its children. That left `fragment`
  // (now detached and empty) with an innerHTML of "" on every single call,
  // silently wiping all note content on every save.
  for (const child of Array.from(fragment.childNodes)) cleanNode(child);
  return fragment.innerHTML || '';
}

function generateRecoveryKey() {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 16; i++) {
    out += charset[bytes[i] % charset.length];
    if (i % 4 === 3 && i !== 15) out += '-';
  }
  return out;
}

function normalizeRecoveryKey(input) {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}

// Progressive lockout: escalating cool-down based on total consecutive failures
function getLockoutSeconds(totalFails) {
  if (totalFails >= 10) return 15 * 60;
  if (totalFails >= 5) return 2 * 60;
  if (totalFails >= 3) return 30;
  return 0;
}

function formatTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `Today ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString()} ${time}`;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const ACTIVITY_MAX_ENTRIES = 1000;

// Activity is metadata only: never pass passwords, PINs, Master Passwords,
// TOTP secrets, recovery keys, or copied credential values into this logger.
async function pruneActivityLog() {
  const data = await Store.get(['activityLog', 'activityRetentionDays']);
  const log = Array.isArray(data.activityLog) ? data.activityLog : [];
  const days = Number(data.activityRetentionDays);
  const retentionMs = days > 0 ? days * 24 * 60 * 60 * 1000 : 0;
  const cutoff = retentionMs ? Date.now() - retentionMs : 0;
  const trimmed = log.filter((e) => e && Number(e.ts) > 0 && (!cutoff || e.ts >= cutoff)).slice(0, ACTIVITY_MAX_ENTRIES);
  if (trimmed.length !== log.length) await Store.set({ activityLog: trimmed });
  return trimmed;
}

function logActivity(type, details = {}) {
  return Store.get(['activityLog', 'activityRetentionDays']).then(async ({ activityLog, activityRetentionDays }) => {
    const entry = { type: String(type || 'activity'), ts: Date.now() };
    // Only allow safe descriptive metadata.
    for (const key of ['method','result','title','itemType','domain','detail','setting','source']) {
      if (details[key] !== undefined && details[key] !== null && String(details[key]).length <= 300) {
        entry[key] = String(details[key]);
      }
    }
    const log = Array.isArray(activityLog) ? activityLog : [];
    log.unshift(entry);
    const days = Number(activityRetentionDays);
    const retentionMs = days > 0 ? days * 24 * 60 * 60 * 1000 : 0;
    const cutoff = retentionMs ? Date.now() - retentionMs : 0;
    const trimmed = log.filter((e) => !cutoff || e.ts >= cutoff).slice(0, ACTIVITY_MAX_ENTRIES);
    return Store.set({ activityLog: trimmed });
  });
}

function downloadJSON(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function readJSONFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        resolve(JSON.parse(reader.result));
      } catch (e) {
        reject(e);
      }
    };
    reader.onerror = reject;
    reader.readAsText(file);
  });
}

// Small on-page toast (real chrome.notifications need bundled icon assets we
// don't have, so we use lightweight in-page toasts instead)
function toast(message) {
  let el = document.getElementById('__toast');
  if (!el) {
    el = document.createElement('div');
    el.id = '__toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

// Small self-contained icon set for this file's OK/Cancel buttons only.
// Deliberately does not depend on icons.js/PVL_ICON - sticky-popup.html and
// trash.html use pvlModal but don't load icons.js, so this stays inline.
const PVL_MODAL_ICON = {
  check: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4.5 12.5l5 5 10-11" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  trash: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 7h14M9.5 7V5.3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M9 7v11.5a1.3 1.3 0 0 0 1.3 1.3h3.4A1.3 1.3 0 0 0 15 18.5V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  save: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 3.5h11l3.5 3.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M7.5 3.5V8.5h7V3.5" stroke="currentColor" stroke-width="1.5"/><path d="M7.5 20v-6h9v6" stroke="currentColor" stroke-width="1.5"/></svg>',
  plus: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 4.5v15M4.5 12h15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  cloud_off: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M8 18.5H6.5a3.5 3.5 0 0 1-.6-6.95A5 5 0 0 1 15.3 8.3M11.5 18.5h6a3 3 0 0 0 .7-5.9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.5 3.5l17 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  restore: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4.5 9.5A8 8 0 1 1 4 15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4.5 4.5v5h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M19.5 12h-15M9.5 6l-6 6 6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};
function pvlModalIconForLabel(label, kind /* 'ok' | 'cancel' */) {
  const l = String(label || '').toLowerCase();
  if (kind === 'cancel') {
    if (/go back/.test(l)) return PVL_MODAL_ICON.back;
    return PVL_MODAL_ICON.close;
  }
  if (/delete|erase|clear/.test(l)) return PVL_MODAL_ICON.trash;
  if (/disconnect/.test(l)) return PVL_MODAL_ICON.cloud_off;
  if (/restore/.test(l)) return PVL_MODAL_ICON.restore;
  if (/save/.test(l)) return PVL_MODAL_ICON.save;
  if (/create|add|enable/.test(l)) return PVL_MODAL_ICON.plus;
  return PVL_MODAL_ICON.check;
}

/* ---------------- Custom alert()/confirm() (in-app themed, replaces native browser dialogs) ----------------
 * Builds its own markup + styles on first use, so any page that includes
 * this file gets it for free without touching that page's HTML. Uses the
 * same CSS variable names as dashboard.css / lock-theme.css (--card, --gold,
 * --text, --border/--card-border, --danger) so it inherits the page's
 * current theme automatically. */
function ensurePvlModal() {
  if (document.getElementById('pvlModalOverlay')) return;

  const style = document.createElement('style');
  style.id = 'pvlModalStyle';
  style.textContent = `
    #pvlModalOverlay .pvl-modal-icon .icon-svg { width: 22px; height: 22px; display: block; }
    #pvlModalOverlay .pvl-modal-icon .icon-svg path,
    #pvlModalOverlay .pvl-modal-icon .icon-svg circle { vector-effect: non-scaling-stroke; }
    #pvlModalOverlay {
      position: fixed; inset: 0; background: rgba(0,0,0,0.6);
      display: flex; align-items: center; justify-content: center;
      z-index: 100000; animation: pvlModalFadeIn .15s ease;
    }
    #pvlModalOverlay.hidden { display: none; }
    #pvlModalOverlay.closing { animation: pvlModalFadeOut .15s ease forwards; }
    #pvlModalOverlay.closing .pvl-modal-box { animation: pvlModalSink .15s ease forwards; }
    #pvlModalOverlay .pvl-modal-box {
      width: min(360px, 88vw);
      background: var(--card, #181818);
      border: 1px solid var(--border, var(--card-border, #333));
      border-radius: 14px;
      padding: 22px 20px 18px;
      text-align: center;
      box-shadow: 0 20px 60px rgba(0,0,0,0.5);
      animation: pvlModalRise .2s ease;
      font-family: inherit;
    }
    #pvlModalOverlay .pvl-modal-icon {
      width: 44px; height: 44px; margin: 0 auto 12px; border-radius: 50%;
      background: color-mix(in srgb, var(--gold, var(--accent, #D4AF37)) 12%, transparent); color: var(--gold, #D4AF37);
      display: flex; align-items: center; justify-content: center; font-size: 22px;
    }
    #pvlModalOverlay .pvl-modal-icon.danger { background: rgba(239,68,68,0.12); color: var(--danger, #EF4444); }
    #pvlModalOverlay .pvl-modal-message {
      font-size: 13.5px; color: var(--text, #F5F5F5); line-height: 1.5; margin: 0 0 18px;
      white-space: pre-line;
    }
    #pvlModalOverlay .pvl-modal-actions { display: flex; gap: 10px; justify-content: center; }
    #pvlModalOverlay .pvl-modal-actions button {
      flex: none; width: 46px; height: 46px; padding: 0; border-radius: 10px;
      display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; border: 1px solid var(--border, var(--card-border, #333));
      background: transparent; color: var(--text, #F5F5F5); transition: filter .15s;
    }
    #pvlModalOverlay .pvl-modal-actions button svg { width: 20px; height: 20px; }
    #pvlModalOverlay .pvl-modal-actions button:hover { filter: brightness(1.15); }
    #pvlModalOverlay .pvl-modal-actions .pvl-modal-ok {
      background: var(--gold, #D4AF37); color: var(--on-gold, #14100a); border-color: var(--gold, #D4AF37);
    }
    #pvlModalOverlay .pvl-modal-input {
      width: 100%; box-sizing: border-box; padding: 10px 12px; margin-bottom: 14px;
      border-radius: 10px; border: 1px solid var(--border, var(--card-border, #333));
      background: rgba(255,255,255,0.04); color: var(--text, #F5F5F5); font-size: 13px;
    }
    #pvlModalOverlay .pvl-modal-input:focus { outline: none; border-color: var(--gold, #D4AF37); }
    #pvlModalOverlay .pvl-modal-input.hidden { display: none; }
    @keyframes pvlModalFadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes pvlModalRise { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
    @keyframes pvlModalFadeOut { from { opacity: 1; } to { opacity: 0; } }
    @keyframes pvlModalSink { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateY(6px) scale(.98); } }
  `;
  document.head.appendChild(style);

  const overlay = document.createElement('div');
  overlay.id = 'pvlModalOverlay';
  overlay.className = 'hidden';
  overlay.innerHTML = `
    <div class="pvl-modal-box">
      <div class="pvl-modal-icon" id="pvlModalIconWrap"><span id="pvlModalIcon" aria-hidden="true"></span></div>
      <p class="pvl-modal-message" id="pvlModalMessage"></p>
      <input type="password" class="pvl-modal-input hidden" id="pvlModalInput" autocomplete="off" data-no-password-toggle="true">
      <div class="pvl-modal-actions">
        <button id="pvlModalCancelBtn">Cancel</button>
        <button id="pvlModalOkBtn" class="pvl-modal-ok">OK</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
}

// Core implementation. opts: { okLabel, cancelLabel, showCancel, danger, showInput, inputType, inputPlaceholder }
function pvlModal(message, opts = {}) {
  ensurePvlModal();
  const overlay = document.getElementById('pvlModalOverlay');
  const msgEl = document.getElementById('pvlModalMessage');
  const okBtn = document.getElementById('pvlModalOkBtn');
  const cancelBtn = document.getElementById('pvlModalCancelBtn');
  const iconWrap = document.getElementById('pvlModalIconWrap');
  const iconEl = document.getElementById('pvlModalIcon');
  const inputEl = document.getElementById('pvlModalInput');

  msgEl.textContent = message;
  const okLabel = opts.okLabel || 'OK';
  const cancelLabel = opts.cancelLabel || 'Cancel';
  okBtn.innerHTML = pvlModalIconForLabel(okLabel, 'ok');
  okBtn.title = okLabel;
  okBtn.setAttribute('aria-label', okLabel);
  cancelBtn.innerHTML = pvlModalIconForLabel(cancelLabel, 'cancel');
  cancelBtn.title = cancelLabel;
  cancelBtn.setAttribute('aria-label', cancelLabel);
  cancelBtn.style.display = opts.showCancel ? '' : 'none';
  iconEl.innerHTML = opts.danger
    ? '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 4.2L21.3 19.8H2.7L12 4.2z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="16.7" r="0.9" fill="currentColor"/></svg>'
    : '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6"/><path d="M12 11v5.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="7.7" r="1" fill="currentColor"/></svg>';
  iconWrap.classList.toggle('danger', !!opts.danger);
  inputEl.classList.toggle('hidden', !opts.showInput);
  inputEl.type = opts.inputType || 'password';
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
      // Fade out, then actually hide once the animation finishes.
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

// Drop-in replacements for native alert()/confirm()/prompt() - same call
// shape, but themed to match the app and non-blocking of the JS event loop
// (Promise-based, so callers need `await`).
function pvlAlert(message, opts = {}) { return pvlModal(message, { ...opts, showCancel: false }); }
function pvlConfirm(message, opts = {}) { return pvlModal(message, { ...opts, showCancel: true }); }
function pvlPrompt(message, opts = {}) { return pvlModal(message, { ...opts, showCancel: true, showInput: true, inputType: opts.inputType || 'password' }); }


// Tiny beep, no audio file needed
function playTone(freq, duration = 120) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration / 1000);
  } catch (e) {
    /* audio not available, ignore */
  }
}

// Language switching was removed in v1.5.0; the lock UI is English-only.

// ============================================================================
// Shared right-click context menu - a small, self-contained floating menu
// matching the same "Impenetrable Luxury" styling as pvlModal above (reuses
// the same --gold/--card/--text/--card-border variables, so it follows
// whatever theme is active on the page it's used from, same reasoning as
// pvlModal's own comment).
//
// Usage: attach a 'contextmenu' listener on your row/card and call
// pvlContextMenu(event, [{label, icon?, danger?, onClick}, ...]).
// A falsy item in the array (e.g. null) renders as a thin divider.
// ============================================================================
let __pvlCtxMenuEl = null;

function __ensurePvlCtxMenuStyles() {
  if (document.getElementById('__pvlCtxMenuStyle')) return;
  const style = document.createElement('style');
  style.id = '__pvlCtxMenuStyle';
  style.textContent = `
    .__pvlCtxMenu {
      position: fixed; z-index: 100000; min-width: 180px;
      background: var(--card, #181818);
      border: 1px solid var(--card-border, var(--border, #333));
      border-radius: 10px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.5);
      padding: 6px;
      font-family: 'Inter', sans-serif;
      animation: __pvlCtxPop .12s ease both;
    }
    @keyframes __pvlCtxPop { from { opacity: 0; transform: scale(.96); } to { opacity: 1; transform: scale(1); } }
    .__pvlCtxItem {
      display: flex; align-items: center; gap: 9px;
      width: 100%; text-align: left; background: none; border: none;
      color: var(--text, #F5F5F5); font-size: 13px; font-family: inherit;
      padding: 8px 10px; border-radius: 6px; cursor: pointer;
    }
    .__pvlCtxItem:hover { background: rgba(255,255,255,0.08); }
    .__pvlCtxItem.danger { color: var(--danger, #EF4444); }
    .__pvlCtxItem svg { width: 15px; height: 15px; flex-shrink: 0; }
    .__pvlCtxDivider { height: 1px; background: var(--card-border, var(--border, #333)); margin: 5px 4px; }
  `;
  document.head.appendChild(style);
}

function pvlCloseContextMenu() {
  if (__pvlCtxMenuEl) {
    __pvlCtxMenuEl.remove();
    __pvlCtxMenuEl = null;
  }
}

function pvlContextMenu(event, items) {
  event.preventDefault();
  event.stopPropagation();
  __ensurePvlCtxMenuStyles();
  pvlCloseContextMenu();

  const menu = document.createElement('div');
  menu.className = '__pvlCtxMenu';
  items.forEach((item) => {
    if (!item) {
      const div = document.createElement('div');
      div.className = '__pvlCtxDivider';
      menu.appendChild(div);
      return;
    }
    const btn = document.createElement('button');
    btn.className = '__pvlCtxItem' + (item.danger ? ' danger' : '');
    btn.innerHTML = (item.icon || '') + `<span>${item.label}</span>`;
    btn.addEventListener('click', () => {
      pvlCloseContextMenu();
      item.onClick && item.onClick();
    });
    menu.appendChild(btn);
  });

  document.body.appendChild(menu);
  __pvlCtxMenuEl = menu;

  // Position after measuring, so it never renders off-screen to the right/bottom.
  const rect = menu.getBoundingClientRect();
  let x = event.clientX;
  let y = event.clientY;
  if (x + rect.width > window.innerWidth - 8) x = window.innerWidth - rect.width - 8;
  if (y + rect.height > window.innerHeight - 8) y = window.innerHeight - rect.height - 8;
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';

  setTimeout(() => {
    document.addEventListener('click', pvlCloseContextMenu, { once: true });
    document.addEventListener('contextmenu', pvlCloseContextMenu, { once: true });
    window.addEventListener('blur', pvlCloseContextMenu, { once: true });
  }, 0);
}
