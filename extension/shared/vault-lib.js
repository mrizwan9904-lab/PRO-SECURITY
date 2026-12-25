/**
 * Pro Password Manager - Vault Data Manager
 * Handles local storage CRUD operations, vault item models, and the
 * Master Password + PIN dual-unlock metadata.
 *
 * Storage schema:
 *  - salt              : PBKDF2 salt for the Master Password (Array<number>)
 *  - vaultKeyEncByMP    : the real vault AES key, wrapped (encrypted) by the Master Password key
 *  - encryptedVault     : the vault contents, encrypted with the real vault AES key
 *  - pinEnabled         : boolean, whether quick PIN unlock is turned on
 *  - pinSalt            : PBKDF2 salt for the PIN (Array<number>)
 *  - vaultKeyEncByPin   : the real vault AES key, wrapped (encrypted) by the PIN key
 *  - lastMasterUnlockAt : timestamp (ms) of the last successful Master Password unlock
 *  - pinAttempts        : number of consecutive failed PIN attempts (for lockout)
 *  - mpReentryDays      : policy - how many days a PIN unlock stays valid before the
 *                         Master Password becomes mandatory again (user-configurable)
 */

const VaultManager = {
  // Fallback used only if the user has never chosen a value - matches the
  // original fixed behaviour ("din me ek bar Master Password").
  DEFAULT_MP_REENTRY_DAYS: 1,
  // Allowed dropdown values, in days
  MP_REENTRY_OPTIONS_DAYS: [1, 7, 14, 30, 60, 90],
  MAX_PIN_ATTEMPTS: 10,
  MAX_MP_ATTEMPTS: 10,

  // Desktop mode (v2.5.6): vault blob lives in the desktop app; here it
  // is kept only in chrome.storage.session while unlocked.
  _desktopCache: null,
  async _isDesktop() { return false; /* v2.6.1 standalone: vault always in extension local storage */ },
  async _vaultGet(keys) {
    const desktop = await this._isDesktop();
    const area = desktop ? chrome.storage.session : chrome.storage.local;
    const data = await new Promise((res) => area.get(keys, (v) => res(v || {})));
    if (desktop) {
      const policy = await new Promise((res) => chrome.storage.local.get(
        ["mpReentryDays","mpRequireOnRestart","lastMasterUnlockAt",
         "pinAttempts","pinLockoutUntil","mpAttempts","mpLockoutUntil"],
        (v) => res(v || {})));
      return { ...policy, ...data };
    }
    return data;
  },
  async _vaultSet(obj) {
    const desktop = await this._isDesktop();
    const VAULT_KEYS = ["encryptedVault","salt","vaultKeyEncByMP","pbkdf2Iterations",
      "pinEnabled","pinSalt","pinLength","pinIterations","vaultKeyEncByPin"];
    if (!desktop) {
      return new Promise((res, rej) => chrome.storage.local.set(obj, () => { const e = chrome.runtime.lastError; e ? rej(new Error(e.message)) : res(true); }));
    }
    const vaultPart = {}, localPart = {};
    for (const k of Object.keys(obj))
      (VAULT_KEYS.includes(k) ? vaultPart : localPart)[k] = obj[k];
    if (Object.keys(localPart).length)
      await new Promise((res) => chrome.storage.local.set(localPart, () => res(true)));
    if (Object.keys(vaultPart).length) {
      await new Promise((res) => chrome.storage.session.set(vaultPart, () => res(true)));
      // Push encrypted update to desktop app (background forwards it).
      try {
        const all = await new Promise((res) =>
          chrome.storage.session.get(VAULT_KEYS, (v) => res(v || {})));
        chrome.runtime.sendMessage({ action: "HS_VAULT_UPDATED", vault: all });
      } catch (e) {}
    }
    return true;
  },

  // How long (ms) a PIN unlock remains valid before the Master Password is
  // required again, based on the user's configured policy.
  getMpReentryMs(meta) {
    const days = Number(meta && meta.mpReentryDays) || this.DEFAULT_MP_REENTRY_DAYS;
    return days * 24 * 60 * 60 * 1000;
  },

  // Persist the "Master Password required every N days" policy
  async setMpReentryDays(days) {
    const clean = this.MP_REENTRY_OPTIONS_DAYS.includes(Number(days)) ? Number(days) : this.DEFAULT_MP_REENTRY_DAYS;
    return new Promise((resolve) => {
      chrome.storage.local.set({ mpReentryDays: clean }, () => resolve(clean));
    });
  },

  // Persist whether closing + reopening Chrome should always force the
  // Master Password screen (default true - matches the original behaviour).
  async setMpRequireOnRestart(enabled) {
    const clean = !!enabled;
    return new Promise((resolve) => {
      chrome.storage.local.set({ mpRequireOnRestart: clean }, () => resolve(clean));
    });
  },

  async getStoredMeta() {
    return this._vaultGet(
        [
          "encryptedVault",
          "salt",
          "vaultKeyEncByMP",
          "pbkdf2Iterations",
          "pinEnabled",
          "pinSalt",
          "pinLength",
          "pinIterations",
          "vaultKeyEncByPin",
          "lastMasterUnlockAt",
          "pinAttempts",
          "pinLockoutUntil",
          "mpAttempts",
          "mpLockoutUntil",
          "mpReentryDays",
          "mpRequireOnRestart"
        ]);
  },

  // Kept for backward compatibility with older callers
  async getStoredVault() {
    return this.getStoredMeta();
  },

  async isVaultInitialized() {
    const data = await this.getStoredMeta();
    return !!(data.encryptedVault && data.salt && data.vaultKeyEncByMP);
  },

  // Called once, when the vault is first created
  async saveSetupData({ salt, vaultKeyEncByMP, encryptedVault, pbkdf2Iterations }) {
    return this._vaultSet(
        {
          salt: Array.from(salt),
          vaultKeyEncByMP,
          encryptedVault,
          // Recorded so future unlocks always re-derive with the SAME
          // iteration count this vault was actually encrypted with, even
          // if CryptoEngine's recommended default changes later. Vaults
          // saved before this field existed fall back to 100,000 wherever
          // this is read (see getMpIterations below).
          pbkdf2Iterations: pbkdf2Iterations || CryptoEngine.MP_ITERATIONS,
          pinEnabled: false,
          lastMasterUnlockAt: Date.now(),
          pinAttempts: 0
        });
  },

  // The PBKDF2 iteration count this vault's Master Password key was actually
  // derived with. ALWAYS use this (never CryptoEngine.MP_ITERATIONS directly)
  // when unlocking an existing vault - using today's recommended default
  // instead of what the vault was created with would derive the wrong key
  // and make the vault fail to unlock.
  async getMpIterations() {
    const meta = await this.getStoredMeta();
    return meta.pbkdf2Iterations || 100000; // pre-upgrade vaults never stored this
  },

  // Same idea for PIN quick-unlock.
  async getPinIterations() {
    const meta = await this.getStoredMeta();
    return meta.pinIterations || 200000; // pre-upgrade PINs never stored this
  },

  // Persist an updated (re-encrypted) vault blob after edits
  async saveVaultContents(encryptedBase64) {
    return this._vaultSet({ encryptedVault: encryptedBase64 });
  },

  // Atomically replace the Master Password wrapper while keeping the same
  // real vault encryption key. Existing PIN wrapping remains valid because
  // the vault key itself never changes.
  async changeMasterPassword({ salt, vaultKeyEncByMP, pbkdf2Iterations }) {
    return this._vaultSet(
        {
          salt: Array.from(salt),
          vaultKeyEncByMP,
          pbkdf2Iterations,
          lastMasterUnlockAt: Date.now(),
          pinAttempts: 0
        });
  },

  // Turn PIN quick-unlock on (or update the PIN)
  async enablePin({ pinSalt, vaultKeyEncByPin, pinLength, pinIterations }) {
    return this._vaultSet(
        {
          pinEnabled: true,
          pinSalt: Array.from(pinSalt),
          vaultKeyEncByPin,
          pinLength: pinLength || null,
          pinIterations: pinIterations || CryptoEngine.PIN_ITERATIONS,
          pinAttempts: 0
        });
  },

  // Turn PIN quick-unlock off
  async disablePin() {
    return this._vaultSet(
      { pinEnabled: false, pinSalt: null, vaultKeyEncByPin: null, pinLength: null, pinIterations: null, pinAttempts: 0 });
  },

  // Call this every time the Master Password is successfully verified
  async recordMasterUnlock() {
    return new Promise((resolve) => {
      chrome.storage.local.set({ lastMasterUnlockAt: Date.now(), pinAttempts: 0, pinLockoutUntil: 0, mpAttempts: 0, mpLockoutUntil: 0 }, () => resolve(true));
    });
  },

  async resetPinAttempts() {
    return new Promise((resolve) => {
      chrome.storage.local.set({ pinAttempts: 0, pinLockoutUntil: 0 }, () => resolve(true));
    });
  },

  async incrementPinAttempts() {
    const meta = await this.getStoredMeta();
    const attempts = (meta.pinAttempts || 0) + 1;
    const lockSeconds = attempts >= 10 ? 3600 : attempts >= 5 ? 900 : attempts >= 3 ? 120 : attempts >= 2 ? 30 : attempts >= 1 ? 5 : 0;
    const pinLockoutUntil = lockSeconds ? Date.now() + lockSeconds * 1000 : 0;
    return new Promise((resolve) => {
      chrome.storage.local.set({ pinAttempts: attempts, pinLockoutUntil }, () => resolve({ attempts, pinLockoutUntil }));
    });
  },

  // Master Password equivalent of the PIN attempt tracking above. The
  // Master Password unwraps the vault key directly (no separate PIN
  // wrapping step), so unlike the PIN there was previously no attempt
  // counter or cooldown on it at all - only Browser Lock's PIN/password
  // (a different, separate credential in lock.js) had one. Same escalating
  // schedule as the PIN for consistency.
  async resetMpAttempts() {
    return new Promise((resolve) => {
      chrome.storage.local.set({ mpAttempts: 0, mpLockoutUntil: 0 }, () => resolve(true));
    });
  },

  async incrementMpAttempts() {
    const meta = await this.getStoredMeta();
    const attempts = (meta.mpAttempts || 0) + 1;
    const lockSeconds = attempts >= 10 ? 3600 : attempts >= 5 ? 900 : attempts >= 3 ? 120 : attempts >= 2 ? 30 : attempts >= 1 ? 5 : 0;
    const mpLockoutUntil = lockSeconds ? Date.now() + lockSeconds * 1000 : 0;
    return new Promise((resolve) => {
      chrome.storage.local.set({ mpAttempts: attempts, mpLockoutUntil }, () => resolve({ attempts, mpLockoutUntil }));
    });
  },

  // Is a Master Password attempt currently allowed, or is it in a
  // cooldown from too many recent wrong attempts?
  async isMpUnlockAllowed() {
    const meta = await this.getStoredMeta();
    if (meta.mpLockoutUntil && Date.now() < meta.mpLockoutUntil) {
      return { allowed: false, waitSeconds: Math.ceil((meta.mpLockoutUntil - Date.now()) / 1000) };
    }
    return { allowed: true, waitSeconds: 0 };
  },

  // Is a quick PIN unlock currently allowed, or has the daily window expired /
  // has the attempt limit been hit (forcing a Master Password re-entry)?
  async isPinUnlockAvailable() {
    const meta = await this.getStoredMeta();
    if (!meta.pinEnabled || !meta.vaultKeyEncByPin || !meta.pinSalt) return false;
    if (meta.pinLockoutUntil && Date.now() < meta.pinLockoutUntil) return false;
    if ((meta.pinAttempts || 0) >= this.MAX_PIN_ATTEMPTS) return false;
    if (!meta.lastMasterUnlockAt) return false;
    if ((Date.now() - meta.lastMasterUnlockAt) >= this.getMpReentryMs(meta)) return false;
    // If the user turned OFF "Require Master Password after Chrome restart",
    // the mpReentryDays window alone governs PIN eligibility - it must
    // survive a full browser restart, not just the current session. Only
    // fall back to the stricter same-session check when that setting is on
    // (the default), since chrome.storage.session clears automatically when
    // the browser closes and would otherwise force a Master Password re-entry
    // on every fresh start regardless of the days window.
    if (meta.mpRequireOnRestart === false) return true;
    return this.isMPVerifiedThisSession();
  },

  // Simple check used by the TOTP autofill gate: is a PIN set up at all and
  // not currently locked out from too many failed attempts? Unlike
  // isPinUnlockAvailable(), this deliberately ignores the "already verified
  // with Master Password this session" / 24hr window rules - for autofilling
  // a 2FA code we just want "PIN set -> ask PIN, PIN not set -> ask MP".
  async isPinConfigured() {
    const meta = await this.getStoredMeta();
    if (!meta.pinEnabled || !meta.vaultKeyEncByPin || !meta.pinSalt) return false;
    if (meta.pinLockoutUntil && Date.now() < meta.pinLockoutUntil) return false;
    if ((meta.pinAttempts || 0) >= this.MAX_PIN_ATTEMPTS) return false;
    return true;
  },

  async isMPVerifiedThisSession() {
    return new Promise((resolve) => {
      chrome.storage.session.get(["mpVerifiedThisSession"], (res) => resolve(!!res.mpVerifiedThisSession));
    });
  },

  async markMPVerifiedThisSession() {
    return new Promise((resolve) => {
      chrome.storage.session.set({ mpVerifiedThisSession: true }, () => resolve(true));
    });
  },

  // Pulls just the domain out of a saved URL so "https://facebook.com/login",
  // "http://www.facebook.com" and "facebook.com" all normalize to the same
  // site - and entries with no URL at all fall back to the title, so they
  // don't accidentally collide with every other blank-URL entry.
  _siteKeyFor(item) {
    const raw = (item.url || "").trim();
    if (!raw) return "title:" + (item.title || "").trim().toLowerCase();
    try {
      const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : "https://" + raw;
      return new URL(withProto).hostname.replace(/^www\./, "").toLowerCase();
    } catch (e) {
      return raw.toLowerCase();
    }
  },

  // A "duplicate" is the exact same username AND password saved more than
  // once for the SAME website - an accidental double-save of one account.
  // Site is part of the match on purpose: the same username/password reused
  // across two different websites is password reuse (a separate,
  // already-tracked security concern), not a duplicate entry to clean up.
  findDuplicateGroups(vault) {
    if (!vault) return [];
    const groups = {};
    (vault.logins || []).forEach((item) => {
      if (!item.username || !item.password) return;
      const key = item.username.trim().toLowerCase() + "\u0000" + item.password + "\u0000" + this._siteKeyFor(item);
      if (!groups[key]) groups[key] = [];
      groups[key].push(item);
    });
    return Object.values(groups).filter((g) => g.length > 1);
  },

  filterItems(vault, query = "", category = "all") {
    if (!vault) return { logins: [], cards: [], notes: [] };
    let q = query.toLowerCase().trim();

    let logins = vault.logins || [];
    let cards = vault.cards || [];
    let notes = vault.notes || [];

    if (category === "favorites") {
      logins = logins.filter((i) => i.favorite);
      cards = cards.filter((i) => i.favorite);
      notes = notes.filter((i) => i.favorite);
    } else if (category !== "all") {
      if (category !== "logins") logins = [];
      if (category !== "cards") cards = [];
      if (category !== "notes") notes = [];
    }

    if (!q) return { logins, cards, notes };

    const matchesTags = (item) => (item.tags || []).some((t) => t.toLowerCase().includes(q));
    const matchesNotes = (item) => (item.notes || "").toLowerCase().includes(q);

    return {
      logins: logins.filter(i => (i.title || "").toLowerCase().includes(q) || (i.username || "").toLowerCase().includes(q) || (i.url || "").toLowerCase().includes(q) || matchesTags(i) || matchesNotes(i)),
      cards: cards.filter(i => (i.title || "").toLowerCase().includes(q) || (i.cardholder || "").toLowerCase().includes(q) || matchesTags(i) || matchesNotes(i)),
      notes: notes.filter(i => (i.title || "").toLowerCase().includes(q) || (i.content || "").toLowerCase().includes(q) || matchesTags(i))
    };
  }
};
