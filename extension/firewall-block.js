// ---- PRO SECURITY Firewall: warning / block page ----
// Shown in place of a page the Firewall stopped (see tabs.onUpdated in background.js).
// Everything is written with textContent - the address comes from a URL parameter
// and must never be interpreted as HTML.

const q = new URLSearchParams(location.search);
const mode = q.get('m') === 'block' ? 'block' : 'warn';
const code = q.get('c') || '';
const matched = q.get('x') || '';

let target = null;
try {
  const u = new URL(q.get('u') || '');
  if (u.protocol === 'http:' || u.protocol === 'https:') target = u;
} catch (_) { /* leave null: only "Back to safety" is offered */ }
const host = target ? target.hostname.replace(/^www\./, '') : '';

const REASONS = {
  BLOCKLIST: 'This site is on your own Firewall block list.',
  LOOKALIKE_HOMOGLYPH: 'The address uses look-alike characters (such as 1 for l, 0 for o, rn for m) to imitate a site saved in your vault.',
  LOOKALIKE_TYPO: 'The address is one letter away from a site saved in your vault - a common phishing trick.',
  LOOKALIKE_KEYWORD: 'The address is built around the name of a site saved in your vault but belongs to a different domain.',
  LOOKALIKE_SUBDOMAIN: 'A site saved in your vault appears at the front of this address, but the real domain is different.',
  PUNYCODE_HOST: 'The address contains international look-alike characters (punycode), often used to imitate well-known sites.',
  PUBLIC_IP_HOST: 'This is a raw internet IP address, not a normal website name. Real login pages almost never use one.'
};

function setText(id, text) { document.getElementById(id).textContent = text; }
function show(id) { document.getElementById(id).classList.remove('hidden'); }

function send(op, value) {
  return new Promise((resolve) => chrome.runtime.sendMessage({ action: 'FIREWALL_UPDATE', op, value }, resolve));
}

document.body.classList.toggle('warn', mode === 'warn');
document.title = mode === 'block' ? 'Blocked - PRO SECURITY Firewall' : 'Warning - PRO SECURITY Firewall';
setText('badgeText', mode === 'block' ? 'PRO SECURITY Firewall - blocked' : 'PRO SECURITY Firewall - warning');
setText('title', mode === 'block' ? 'This address is blocked' : 'This site may be pretending to be another one');
setText('host', host || '(address unavailable)');

let reason = REASONS[code] || 'The Firewall flagged this address.';
if (matched && code.startsWith('LOOKALIKE')) reason += ` It resembles: ${matched}.`;
setText('reason', reason);

if (mode === 'block') {
  setText('hint', 'You will not be sent there. To open it anyway, remove it from the block list in Firewall settings.');
  setText('foot', 'Blocked by your own rule. Nothing from the site was loaded by PRO SECURITY.');
} else {
  setText('hint', 'Do not enter passwords, codes or card details here unless you are sure this is the real site. PRO SECURITY will not autofill saved logins on a look-alike.');
  setText('foot', 'If you know this site is genuine, trust it and this warning will not appear again.');
  if (target) { show('onceBtn'); show('alwaysBtn'); }
}

document.getElementById('backBtn').addEventListener('click', () => {
  if (history.length > 1) { history.back(); return; }
  chrome.tabs.getCurrent((tab) => {
    if (tab && tab.id !== undefined) chrome.tabs.update(tab.id, { url: 'chrome://newtab/' });
    else window.close();
  });
});
document.getElementById('manageBtn').addEventListener('click', () => { location.href = 'dashboard.html#firewall'; });
document.getElementById('onceBtn').addEventListener('click', async () => {
  if (!target) return;
  await send('trustOnce', host);
  location.replace(target.href);
});
document.getElementById('alwaysBtn').addEventListener('click', async () => {
  if (!target) return;
  await send('addAllow', host);
  location.replace(target.href);
});
