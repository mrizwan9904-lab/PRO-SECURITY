// ---- storage.js: promise-based chrome.storage.local wrapper ----

const Store = {
  get(keys) {
    return new Promise((resolve, reject) => chrome.storage.local.get(keys, (r) => {
      const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(r || {});
    }));
  },
  set(obj) {
    return new Promise((resolve, reject) => chrome.storage.local.set(obj, () => {
      const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(true);
    }));
  },
  remove(keys) {
    return new Promise((resolve, reject) => chrome.storage.local.remove(keys, () => {
      const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(true);
    }));
  },
  clear() {
    return new Promise((resolve, reject) => chrome.storage.local.clear(() => {
      const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(true);
    }));
  },
};

const DEFAULTS = {
  authMethod: null, // 'pin' | 'password' | 'totp' | 'fingerprint' | 'pattern'
  authSalt: null, // random per-install salt, used for pin/password hashing
  userSecretHash: null, // PBKDF2-SHA256 derived secret hash
  authHashScheme: null, // 'pbkdf2-sha256-600000'; null means legacy SHA-256 and is migrated after successful verification
  totpSecret: null, // base32 secret, only used when authMethod === 'totp'
  fingerprintCredentialId: null, // base64 WebAuthn credential id, only used when authMethod === 'fingerprint'
  recoveryKeyHash: null, // universal fallback regardless of authMethod
  savedWindows: [],
  failedAttempts: 0,
  totalFails: 0, // used for progressive lockout, does not reset on a successful unlock attempt window
  lockoutUntil: 0,
  autoLockMinutes: 15, // vault/browser auto-lock default (new installs)
  lockOnStartup: true,
  lockOnMinimize: false,
  maxAttempts: 3,
  soundEnabled: true,
  deleteHistoryOnMaxFail: false,
  deleteHistoryAttempts: 10,
  activityLog: [], // on-device security/activity metadata; never stores passwords
  activityRetentionDays: 30, // 0 = never auto-delete; otherwise purge activity after this many days
  lockFeatureEnabled: true, // master on/off switch for the whole Browser Lock feature
  passwordExpiryDays: 90, // 0 = never remind; flags logins whose password hasn't changed in this many days
  scheduledLockEnabled: false, // daily auto-lock at a fixed clock time, separate from the idle-based autoLockMinutes
  scheduledLockTime: '23:00', // 24h "HH:MM", local time
  securityLevel: 'standard', // 'standard' | 'high' | 'custom'
  strictDomainMatching: true,
  highSecurityReauth: false,
  clipboardClearSeconds: 30,
  disableSessionRestore: false,
  autoSaveEnabled: true,
  notifySecurityAlerts: true,
  notifyBackupAlerts: true,
  notifyWeeklyCheckup: true,
  checkupIntervalDays: 7, // how often the "Weekly checkup" notification (backup/recovery-key/password-health nudge) actually fires
  // Manual correction for TOTP calculations only. Never changes the PC clock.
  totpClockOffsetMs: 0,
  totpClockCorrectionEnabled: false,
  totpClockCorrectionUpdatedAt: 0,
};
