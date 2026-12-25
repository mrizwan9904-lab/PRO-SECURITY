// ---- PRO SECURITY Firewall -------------------------------------------------
// A Chrome extension cannot be an operating-system firewall, so this module
// protects what an extension CAN protect, with NO extra permissions:
//
//  1. Message firewall   - default-deny + rate limits + size cap for everything a
//                          web page's content script may ask the vault to do; a
//                          flood (a compromised/abusive page hammering the vault)
//                          locks the vault session and raises an alert.
//  2. Navigation guard   - your own block list, plus warnings for look-alike
//                          copies of sites saved in your vault (paypa1.com,
//                          paypal-secure.com, paypal.com.evil.net), punycode
//                          addresses and public IP-address hosts.
//  3. Autofill guard     - never hands credentials to plain-http pages.
//  4. Event log          - metadata only (domain + reason, never paths/queries).
//
// Honest limit: without the webRequest/declarativeNetRequest permissions the
// navigation guard acts when the tab's address changes, it cannot cancel the
// very first network request like a network-level blocker would.
//
// The decision logic is pure (no chrome.* calls) so it is unit-tested in Node;
// the chrome.* glue is at the bottom.

const Firewall = (() => {
  const DEFAULT_SETTINGS = {
    enabled: true,               // master switch
    messageGuard: true,          // default-deny + rate limits for page messages
    autoLockOnFlood: true,       // lock the vault session when a page floods requests
    navGuard: true,              // block list + warnings on navigation
    lookalikeProtection: true,   // warn on look-alikes of vault sites / punycode / public IP hosts
    blockInsecureAutofill: true, // no credential autofill on http:// pages
    blocklist: [],               // hostnames the user never wants to open
    allowlist: []                // hostnames exempt from warnings and the http autofill block
  };

  // action -> { max requests, per windowMs } for ONE tab. Generous for humans,
  // far below what a scripted brute-force/scrape would need.
  const MINUTE = 60 * 1000;
  const RATE_RULES = {
    GET_LOGIN_SECRET:           { max: 15,  windowMs: MINUTE },
    GET_LOGIN_TOTP_CODE:        { max: 15,  windowMs: MINUTE },
    GET_LOGIN_LIST_FOR_DOMAIN:  { max: 60,  windowMs: MINUTE },
    CHECK_EXISTING_LOGIN:       { max: 60,  windowMs: MINUTE },
    OPEN_TOTP_FILL_GATE:        { max: 6,   windowMs: MINUTE },
    OPEN_VAULT_UNLOCK_GATE:     { max: 6,   windowMs: MINUTE },
    GENERATE_PASSWORD:          { max: 60,  windowMs: MINUTE },
    GENERATE_PASSPHRASE:        { max: 60,  windowMs: MINUTE },
    STASH_PENDING_SAVE:         { max: 30,  windowMs: MINUTE },
    SAVE_NEW_LOGIN:             { max: 20,  windowMs: MINUTE },
    SAVE_AS_NEW_LOGIN:          { max: 20,  windowMs: MINUTE },
    UPDATE_EXISTING_LOGIN:      { max: 20,  windowMs: MINUTE },
    SAVE_LOGIN_FULL:            { max: 20,  windowMs: MINUTE },
    DEFAULT:                    { max: 120, windowMs: MINUTE }
  };
  // Calls that hand credentials/codes to a page: blocked on insecure pages.
  const AUTOFILL_ACTIONS = new Set(['GET_LOGIN_LIST_FOR_DOMAIN', 'GET_LOGIN_SECRET', 'GET_LOGIN_TOTP_CODE', 'OPEN_TOTP_FILL_GATE', 'CHECK_EXISTING_LOGIN', 'GET_PENDING_SAVE_FOR_DOMAIN', 'STASH_PENDING_SAVE', 'SAVE_NEW_LOGIN', 'SAVE_AS_NEW_LOGIN', 'UPDATE_EXISTING_LOGIN', 'SAVE_LOGIN_FULL']);
  const MAX_CONTENT_PAYLOAD_CHARS = 100000; // page-originated messages are tiny
  const FLOOD_TRIPS_TO_LOCK = 3;            // rate-limit hits (per tab) within FLOOD_WINDOW_MS
  const FLOOD_WINDOW_MS = 10 * MINUTE;
  const MAX_TRACKED_TABS = 400;

  // ---------------------------------------------------------------- hosts --
  const MULTI_PART_SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go']);

  function normalizeHost(input) {
    let s = String(input || '').trim().toLowerCase();
    if (!s) return '';
    if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) {
      try { s = new URL(s).hostname; } catch (_) { return ''; }
    } else {
      s = s.replace(/[/?#].*$/, '').replace(/:\d+$/, '');
    }
    s = s.replace(/^\*\./, '').replace(/\.$/, '').replace(/^www\./, '');
    return s;
  }

  function isIpv4(host) {
    return /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(host) &&
      host.split('.').every((n) => Number(n) <= 255);
  }
  function isIpHost(host) { return isIpv4(host) || host.includes(':'); } // ':' => IPv6 literal (URL strips the [ ])
  function isLocalOrPrivate(host) {
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
    if (host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)) return true;
    if (!isIpv4(host)) return false;
    const [a, b] = host.split('.').map(Number);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  function hasPunycode(host) { return host.split('.').some((l) => l.startsWith('xn--')); }

  // Approximation of the "registrable domain" without shipping the whole public
  // suffix list: last two labels, or three when it looks like co.uk / com.pk.
  function registrableDomain(host) {
    const labels = host.split('.').filter(Boolean);
    if (labels.length <= 2 || isIpHost(host)) return host;
    const tld = labels[labels.length - 1];
    const sld = labels[labels.length - 2];
    if (tld.length === 2 && MULTI_PART_SECOND_LEVEL.has(sld) && labels.length >= 3) return labels.slice(-3).join('.');
    return labels.slice(-2).join('.');
  }
  function baseLabel(host) {
    const reg = registrableDomain(host);
    return reg.split('.')[0];
  }

  function hostMatchesList(host, list) {
    if (!host || !Array.isArray(list)) return false;
    return list.some((entry) => {
      const e = normalizeHost(entry);
      return e && (host === e || host.endsWith('.' + e));
    });
  }

  // ---------------------------------------------------------- look-alikes --
  // Optimal-string-alignment edit distance (insert/delete/replace/swap).
  function editDistance(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) d[i][0] = i;
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[m][n];
  }
  // Fold characters attackers swap for look-alikes: paypa1 -> paypal, rnicrosoft -> microsoft.
  function foldHomoglyphs(label) {
    return label.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[01|]/g, (c) => (c === '0' ? 'o' : 'l')).replace(/5/g, 's');
  }

  // Compare a visited host with the sites saved in the vault.
  // Returns null or { code, matched }.
  function findLookalike(host, savedHosts) {
    if (!host || isIpHost(host) || !Array.isArray(savedHosts) || !savedHosts.length) return null;
    const visitedReg = registrableDomain(host);
    const visitedBase = baseLabel(host);
    const visitedFolded = foldHomoglyphs(visitedBase);
    for (const raw of savedHosts) {
      const saved = normalizeHost(raw);
      if (!saved) continue;
      const savedReg = registrableDomain(saved);
      if (visitedReg === savedReg) continue;          // same site (or its subdomain)
      const savedBase = baseLabel(saved);
      if (savedBase.length < 4) continue;              // too short to compare meaningfully
      // 1. "paypal.com.evil.net" - the real domain shown as a prefix of someone else's.
      if (('.' + host).includes('.' + savedReg + '.')) return { code: 'LOOKALIKE_SUBDOMAIN', matched: savedReg };
      // 2. Homoglyph twin: paypa1 / rnicrosoft / g00gle.
      if (visitedBase !== savedBase && visitedFolded === foldHomoglyphs(savedBase)) return { code: 'LOOKALIKE_HOMOGLYPH', matched: savedReg };
      // 3. Typo-squat: one edit away (needs 5+ letters to avoid noise).
      if (savedBase.length >= 5 && visitedBase.length >= 5 && editDistance(visitedBase, savedBase) === 1) return { code: 'LOOKALIKE_TYPO', matched: savedReg };
      // 4. "paypal-secure-login.com": the saved name as a whole hyphen token of another domain.
      if (savedBase.length >= 5 && visitedBase.includes('-') && visitedBase.split('-').includes(savedBase)) return { code: 'LOOKALIKE_KEYWORD', matched: savedReg };
    }
    return null;
  }

  // ------------------------------------------------------- navigation -----
  // Returns { action: 'allow' | 'warn' | 'block', code, matched? }.
  function evaluateNavigation(urlStr, settings, savedHosts) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    if (!s.enabled || !s.navGuard) return { action: 'allow', code: 'OFF' };
    let url;
    try { url = new URL(urlStr); } catch (_) { return { action: 'allow', code: 'UNPARSEABLE' }; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { action: 'allow', code: 'NON_WEB' };
    const host = normalizeHost(url.hostname);
    if (!host || isLocalOrPrivate(host)) return { action: 'allow', code: 'LOCAL' };
    if (hostMatchesList(host, s.allowlist)) return { action: 'allow', code: 'ALLOWLIST' };
    if (hostMatchesList(host, s.blocklist)) return { action: 'block', code: 'BLOCKLIST' };
    if (!s.lookalikeProtection) return { action: 'allow', code: 'CLEAN' };
    if (isIpHost(host)) return { action: 'warn', code: 'PUBLIC_IP_HOST' };
    const look = findLookalike(host, savedHosts);
    if (look) return { action: 'warn', code: look.code, matched: look.matched };
    if (hasPunycode(host)) return { action: 'warn', code: 'PUNYCODE_HOST' };
    return { action: 'allow', code: 'CLEAN' };
  }

  // ---------------------------------------------------------- autofill ----
  // pageUrl is the tab's real URL (from the browser, never from the page).
  function evaluateAutofill(pageUrl, settings) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    if (!s.enabled) return { allow: true };
    let url;
    try { url = new URL(pageUrl); } catch (_) { return { allow: false, code: 'BAD_PAGE_URL' }; }
    const host = normalizeHost(url.hostname);
    if (hostMatchesList(host, s.blocklist)) return { allow: false, code: 'BLOCKLIST' };
    if (s.blockInsecureAutofill && url.protocol === 'http:' && !isLocalOrPrivate(host) && !hostMatchesList(host, s.allowlist)) {
      return { allow: false, code: 'INSECURE_PAGE' };
    }
    return { allow: true };
  }

  // ----------------------------------------------------------- messages ---
  // ctx: { action, size, isContent, isExtensionPage, contentAllowed:Set, tabId, tabUrl, now }
  // `state` is the mutable rate-limit state ({hits: Map, trips: Map}).
  function makeRateState() { return { hits: new Map(), trips: new Map() }; }

  function checkMessage(ctx, settings, state) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    if (!s.enabled || !s.messageGuard) return { allow: true };
    if (ctx.isExtensionPage) return { allow: true }; // our own pages are trusted, never rate-limited
    if (!ctx.isContent) return { allow: true };      // other senders are rejected by the existing trust checks
    const now = ctx.now || Date.now();

    // Default-deny: a content script may only use the small autofill/save API.
    if (!ctx.contentAllowed || !ctx.contentAllowed.has(ctx.action)) return { allow: false, code: 'ACTION_NOT_ALLOWED' };
    if (ctx.size > MAX_CONTENT_PAYLOAD_CHARS) return { allow: false, code: 'PAYLOAD_TOO_LARGE' };

    if (AUTOFILL_ACTIONS.has(ctx.action) && ctx.tabUrl) {
      const a = evaluateAutofill(ctx.tabUrl, s);
      if (!a.allow) return { allow: false, code: a.code, autofill: true };
    }

    const rule = RATE_RULES[ctx.action] || RATE_RULES.DEFAULT;
    const key = ctx.tabId + '|' + ctx.action;
    const arr = (state.hits.get(key) || []).filter((t) => now - t < rule.windowMs);
    if (arr.length >= rule.max) {
      state.hits.set(key, arr);
      const tripKey = String(ctx.tabId);
      const trips = (state.trips.get(tripKey) || []).filter((t) => now - t < FLOOD_WINDOW_MS);
      trips.push(now);
      state.trips.set(tripKey, trips);
      if (state.hits.size > MAX_TRACKED_TABS * 4) state.hits.clear();
      if (state.trips.size > MAX_TRACKED_TABS) state.trips.clear();
      return { allow: false, code: 'RATE_LIMITED', flood: trips.length >= FLOOD_TRIPS_TO_LOCK && s.autoLockOnFlood };
    }
    arr.push(now);
    state.hits.set(key, arr);
    return { allow: true };
  }

  // ------------------------------------------------------ chrome glue -----
  const KEY_SETTINGS = 'firewallSettings';
  const KEY_LOG = 'firewallLog';
  const KEY_STATS = 'firewallStats';
  const KEY_TRUST_ONCE = 'firewallTrustedOnce'; // chrome.storage.session
  const LOG_MAX = 200;
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  let cache = Object.assign({}, DEFAULT_SETTINGS);
  let loaded = false;
  const rateState = makeRateState();
  let writeChain = Promise.resolve(); // serialises log/stat writes (no lost updates)

  function sanitizeSettings(raw) {
    const out = Object.assign({}, DEFAULT_SETTINGS);
    if (raw && typeof raw === 'object') {
      ['enabled', 'messageGuard', 'autoLockOnFlood', 'navGuard', 'lookalikeProtection', 'blockInsecureAutofill'].forEach((k) => {
        if (typeof raw[k] === 'boolean') out[k] = raw[k];
      });
      ['blocklist', 'allowlist'].forEach((k) => {
        if (Array.isArray(raw[k])) {
          out[k] = Array.from(new Set(raw[k].map(normalizeHost).filter((h) => h && /^[a-z0-9.:-]+$/.test(h)))).slice(0, 2000);
        }
      });
    }
    return out;
  }

  function loadSettings() {
    if (!hasChrome) return Promise.resolve(cache);
    return new Promise((resolve) => {
      chrome.storage.local.get([KEY_SETTINGS], (res) => {
        cache = sanitizeSettings(res && res[KEY_SETTINGS]);
        loaded = true;
        resolve(cache);
      });
    });
  }
  function saveSettings(next) {
    cache = sanitizeSettings(next);
    return new Promise((resolve) => chrome.storage.local.set({ [KEY_SETTINGS]: cache }, () => resolve(cache)));
  }
  function getSettings() { return cache; }

  function enqueue(fn) {
    writeChain = writeChain.then(fn, fn).catch(() => {});
    return writeChain;
  }

  // Events carry a domain and a reason code only - never a path, query or credential.
  function record(type, code, host, detail) {
    if (!hasChrome) return Promise.resolve();
    return enqueue(() => new Promise((resolve) => {
      chrome.storage.local.get([KEY_LOG, KEY_STATS], (res) => {
        const log = Array.isArray(res[KEY_LOG]) ? res[KEY_LOG] : [];
        const stats = Object.assign({ blocked: 0, warned: 0, messagesDenied: 0, floods: 0, autofillDenied: 0 }, res[KEY_STATS] || {});
        log.unshift({ ts: Date.now(), type, code, host: String(host || '').slice(0, 120), detail: String(detail || '').slice(0, 160) });
        if (type === 'nav_block') stats.blocked++;
        else if (type === 'nav_warn') stats.warned++;
        else if (type === 'message_denied') stats.messagesDenied++;
        else if (type === 'flood') stats.floods++;
        else if (type === 'autofill_denied') stats.autofillDenied++;
        chrome.storage.local.set({ [KEY_LOG]: log.slice(0, LOG_MAX), [KEY_STATS]: stats }, resolve);
      });
    }));
  }
  function clearLog() {
    return enqueue(() => new Promise((resolve) => chrome.storage.local.set({
      [KEY_LOG]: [], [KEY_STATS]: { blocked: 0, warned: 0, messagesDenied: 0, floods: 0, autofillDenied: 0 }
    }, resolve)));
  }
  function getState() {
    return new Promise((resolve) => chrome.storage.local.get([KEY_LOG, KEY_STATS], (res) => resolve({
      settings: cache,
      log: Array.isArray(res[KEY_LOG]) ? res[KEY_LOG] : [],
      stats: Object.assign({ blocked: 0, warned: 0, messagesDenied: 0, floods: 0, autofillDenied: 0 }, res[KEY_STATS] || {})
    })));
  }

  // "Continue anyway" for ONE host, kept in memory-only session storage.
  function trustOnce(host) {
    const h = normalizeHost(host);
    if (!h) return Promise.resolve();
    return new Promise((resolve) => chrome.storage.session.get([KEY_TRUST_ONCE], (res) => {
      const list = Array.isArray(res[KEY_TRUST_ONCE]) ? res[KEY_TRUST_ONCE] : [];
      if (!list.includes(h)) list.push(h);
      chrome.storage.session.set({ [KEY_TRUST_ONCE]: list.slice(-200) }, resolve);
    }));
  }
  function isTrustedOnce(host) {
    return new Promise((resolve) => chrome.storage.session.get([KEY_TRUST_ONCE], (res) => {
      const list = Array.isArray(res[KEY_TRUST_ONCE]) ? res[KEY_TRUST_ONCE] : [];
      resolve(list.includes(normalizeHost(host)));
    }));
  }

  // op-based update API used by the Firewall panel (extension pages only).
  async function applyUpdate(op, value) {
    const next = Object.assign({}, cache, { blocklist: cache.blocklist.slice(), allowlist: cache.allowlist.slice() });
    const h = normalizeHost(value);
    switch (op) {
      case 'setSettings':
        if (value && typeof value === 'object') Object.keys(DEFAULT_SETTINGS).forEach((k) => {
          if (typeof DEFAULT_SETTINGS[k] === 'boolean' && typeof value[k] === 'boolean') next[k] = value[k];
        });
        break;
      case 'addBlock': if (h && !next.blocklist.includes(h)) next.blocklist.push(h); next.allowlist = next.allowlist.filter((x) => x !== h); break;
      case 'removeBlock': next.blocklist = next.blocklist.filter((x) => x !== h); break;
      case 'addAllow': if (h && !next.allowlist.includes(h)) next.allowlist.push(h); next.blocklist = next.blocklist.filter((x) => x !== h); break;
      case 'removeAllow': next.allowlist = next.allowlist.filter((x) => x !== h); break;
      case 'clearLog': await clearLog(); return getState();
      case 'trustOnce': await trustOnce(value); return getState();
      default: return getState();
    }
    await saveSettings(next);
    return getState();
  }

  function init() {
    if (!hasChrome) return Promise.resolve();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[KEY_SETTINGS]) cache = sanitizeSettings(changes[KEY_SETTINGS].newValue);
    });
    return loadSettings();
  }

  return {
    DEFAULT_SETTINGS, RATE_RULES, AUTOFILL_ACTIONS,
    // pure
    normalizeHost, registrableDomain, isLocalOrPrivate, hasPunycode, editDistance, foldHomoglyphs,
    findLookalike, evaluateNavigation, evaluateAutofill, checkMessage, makeRateState, sanitizeSettings,
    // stateful
    init, getSettings, isLoaded: () => loaded, rateState, record, getState, applyUpdate, isTrustedOnce, trustOnce,
    checkMessageNow(ctx) { return checkMessage(ctx, cache, rateState); },
    evaluateNavigationNow(urlStr, savedHosts) { return evaluateNavigation(urlStr, cache, savedHosts); }
  };
})();

if (typeof module !== 'undefined') module.exports = Firewall;
