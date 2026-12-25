// ---- PRO SECURITY: Firewall panel (dashboard tab) ----
// Talks to the background worker only through FIREWALL_GET_STATE / FIREWALL_UPDATE /
// FIREWALL_TEST_URL. All data is written with textContent - hostnames in the log
// and lists come from visited websites and must never be treated as HTML.

const TOGGLES = [
  { key: 'enabled', title: 'Firewall', desc: 'Master switch for everything below.' },
  { key: 'navGuard', title: 'Address guard', desc: 'Opens a warning or block page instead of blocked or suspicious sites.' },
  { key: 'lookalikeProtection', title: 'Look-alike & phishing warnings', desc: 'Warns about copies of sites saved in your vault (paypa1.com, paypal-secure.com), punycode addresses and raw IP addresses.' },
  { key: 'blockInsecureAutofill', title: 'No autofill on http:// pages', desc: 'Never gives saved logins or 2FA codes to a page that is not encrypted (HTTPS).' },
  { key: 'messageGuard', title: 'Page request guard', desc: 'Pages may only use the small autofill/save API, with size and speed limits per tab.' },
  { key: 'autoLockOnFlood', title: 'Lock the vault on a flood', desc: 'If one page keeps hammering the vault with requests, lock the vault session and alert you.' }
];
const EVENT_LABELS = { nav_block: 'Blocked', nav_warn: 'Warned', message_denied: 'Request denied', autofill_denied: 'Autofill denied', flood: 'Vault locked' };
const EVENT_CLASS = { nav_block: 'block', nav_warn: 'warn', message_denied: 'deny', autofill_denied: 'deny', flood: 'flood' };
const CODE_LABELS = {
  BLOCKLIST: 'On your block list', LOOKALIKE_HOMOGLYPH: 'Look-alike characters', LOOKALIKE_TYPO: 'One letter off a saved site',
  LOOKALIKE_KEYWORD: 'Saved site name inside another domain', LOOKALIKE_SUBDOMAIN: 'Saved site shown as a prefix', PUNYCODE_HOST: 'Punycode address',
  PUBLIC_IP_HOST: 'Raw IP address', INSECURE_PAGE: 'Page is http://, not HTTPS', RATE_LIMITED: 'Too many requests', ACTION_NOT_ALLOWED: 'Action not allowed for pages',
  PAYLOAD_TOO_LARGE: 'Request too large', FLOOD_LOCK: 'Request flood'
};

let state = null;
const $ = (id) => document.getElementById(id);
function send(msg) { return new Promise((resolve) => chrome.runtime.sendMessage(msg, (res) => resolve(chrome.runtime.lastError ? null : res))); }

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function renderStats() {
  const s = state.stats;
  const items = [['blocked', 'Sites blocked'], ['warned', 'Phishing warnings'], ['messagesDenied', 'Requests denied'], ['autofillDenied', 'Autofill refused'], ['floods', 'Vault auto-locks']];
  const box = $('stats');
  box.replaceChildren();
  items.forEach(([k, label]) => {
    const card = el('div', undefined, 'fw-stat');
    card.append(el('b', String(s[k] || 0)), el('span', label));
    box.append(card);
  });
}

function renderToggles() {
  const box = $('toggles');
  box.replaceChildren();
  TOGGLES.forEach((t, i) => {
    const row = el('div', undefined, 'fw-toggle');
    const txt = el('div', undefined, 'txt');
    txt.append(el('b', t.title), el('span', t.desc));
    const sw = el('label', undefined, 'fw-switch');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!state.settings[t.key];
    input.disabled = t.key !== 'enabled' && !state.settings.enabled;
    input.setAttribute('aria-label', t.title);
    input.addEventListener('change', async () => {
      state = await send({ action: 'FIREWALL_UPDATE', op: 'setSettings', value: { [t.key]: input.checked } }) || state;
      renderAll();
    });
    sw.append(input, el('span', undefined, 'knob'));
    row.append(txt, sw);
    box.append(row);
  });
}

function renderChips(boxId, list, removeOp) {
  const box = $(boxId);
  box.replaceChildren();
  if (!list.length) { box.append(el('span', 'None yet.', 'fw-empty')); return; }
  list.forEach((host) => {
    const chip = el('span', undefined, 'fw-chip');
    const x = el('button', '×');
    x.type = 'button';
    x.title = 'Remove ' + host;
    x.setAttribute('aria-label', 'Remove ' + host);
    x.addEventListener('click', async () => {
      state = await send({ action: 'FIREWALL_UPDATE', op: removeOp, value: host }) || state;
      renderAll();
    });
    chip.append(el('span', host), x);
    box.append(chip);
  });
}

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function renderLog() {
  const body = $('logBody');
  body.replaceChildren();
  const log = state.log || [];
  $('logEmpty').style.display = log.length ? 'none' : 'block';
  $('logTable').style.display = log.length ? 'table' : 'none';
  log.slice(0, 100).forEach((e) => {
    const tr = document.createElement('tr');
    const tagTd = document.createElement('td');
    tagTd.append(el('span', EVENT_LABELS[e.type] || e.type, 'tag ' + (EVENT_CLASS[e.type] || '')));
    const reason = (CODE_LABELS[e.code] || e.code) + (e.detail ? ' — ' + e.detail : '');
    tr.append(el('td', formatTime(e.ts)), tagTd, el('td', e.host || '-'), el('td', reason));
    body.append(tr);
  });
}

function renderAll() {
  renderStats();
  renderToggles();
  renderChips('blockChips', state.settings.blocklist, 'removeBlock');
  renderChips('allowChips', state.settings.allowlist, 'removeAllow');
  renderLog();
}

async function refresh() {
  const res = await send({ action: 'FIREWALL_GET_STATE' });
  if (res && res.settings) { state = res; renderAll(); }
}

function wireAdd(inputId, btnId, op) {
  const run = async () => {
    const input = $(inputId);
    const v = input.value.trim();
    if (!v) return;
    state = await send({ action: 'FIREWALL_UPDATE', op, value: v }) || state;
    input.value = '';
    renderAll();
  };
  $(btnId).addEventListener('click', run);
  $(inputId).addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
}

async function runTest() {
  const v = $('testUrl').value.trim();
  const box = $('testResult');
  if (!v) return;
  box.style.display = 'block';
  box.className = 'fw-result';
  box.textContent = 'Checking…';
  const res = await send({ action: 'FIREWALL_TEST_URL', url: v });
  if (!res || !res.navigation) { box.textContent = 'Could not check that address.'; return; }
  const nav = res.navigation, af = res.autofill;
  let cls = 'ok', head;
  if (nav.action === 'block') { cls = 'bad'; head = 'Blocked'; }
  else if (nav.action === 'warn') { cls = 'warn'; head = 'Would show a warning'; }
  else { head = nav.code === 'OFF' ? 'Not checked (Firewall or address guard is off)' : (nav.code === 'CLEAN' ? 'Looks fine - it does not resemble any of the ' + res.savedSitesChecked + ' site(s) saved in your vault' : 'Looks fine'); }
  const parts = [head + (CODE_LABELS[nav.code] ? ': ' + CODE_LABELS[nav.code] : '') + (nav.matched ? ' (resembles ' + nav.matched + ')' : '') + '.'];
  if (!af.allow) parts.push('Autofill would be refused: ' + (CODE_LABELS[af.code] || af.code) + '.');
  if (nav.action === 'allow' && nav.code === 'CLEAN' && !res.savedSitesChecked) parts.push('No saved sites were available to compare - unlock the vault for look-alike checks.');
  box.className = 'fw-result ' + cls;
  box.textContent = parts.join(' ');
}

document.addEventListener('DOMContentLoaded', () => {
  wireAdd('blockInput', 'blockAdd', 'addBlock');
  wireAdd('allowInput', 'allowAdd', 'addAllow');
  $('testBtn').addEventListener('click', runTest);
  $('testUrl').addEventListener('keydown', (e) => { if (e.key === 'Enter') runTest(); });
  $('clearLog').addEventListener('click', async () => {
    state = await send({ action: 'FIREWALL_UPDATE', op: 'clearLog' }) || state;
    renderAll();
  });
  refresh();
  // Keep stats/log live while the tab is open.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.firewallLog || changes.firewallStats || changes.firewallSettings)) refresh();
  });
});
