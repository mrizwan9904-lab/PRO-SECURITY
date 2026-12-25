/* PRO SECURITY v1.6.2 — theme fix */
// ---- Pro Browser Lock: settings/dashboard logic ----

const PVL_VALID_THEMES = ['gold', 'midnight', 'cybergreen', 'purple', 'red', 'lightgold', 'orange', 'silver'];

// Manifest V3 forbids inline <script> tags (CSP: script-src 'self'), so this
// theme-sync listener - previously inline in settings-panel.html - lives here.
// Lets the dashboard's left-column sub-nav (outside this iframe) jump to a
// row in here, since the sub-tabs live in the parent document, not inside
// this page.
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  if (e.data && e.data.type === 'PVL_THEME') {
    const theme = PVL_VALID_THEMES.includes(e.data.theme) ? e.data.theme : 'lightgold';
    document.documentElement.setAttribute('data-theme', theme);
    document.body.setAttribute('data-theme', theme);
  }
  if (e.data && e.data.type === 'PVL_SCROLL_TO') {
    const el = document.getElementById(e.data.id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('flash-highlight');
      setTimeout(() => el.classList.remove('flash-highlight'), 900);
    }
  }
});

async function loadGeneral() {
  const data = await Store.get(Object.keys(DEFAULTS));
  document.getElementById('lockFeatureEnabled').checked = data.lockFeatureEnabled !== false;
  document.getElementById('lockOnStartup').checked = data.lockOnStartup !== false;
  document.getElementById('autoLockMinutes').value = String(data.autoLockMinutes || 0);
  document.getElementById('lockOnMinimize').checked = !!data.lockOnMinimize;
  document.getElementById('maxAttempts').value = String(data.maxAttempts || 3);
  document.getElementById('soundEnabled').checked = data.soundEnabled !== false;
  document.getElementById('deleteHistoryOnMaxFail').checked = !!data.deleteHistoryOnMaxFail;
  document.getElementById('deleteHistoryAttempts').value = String(data.deleteHistoryAttempts || 10);
  const retentionSelect = document.getElementById('activityRetentionDays');
  const retentionValue = String(data.activityRetentionDays ?? 30);
  retentionSelect.value = [...retentionSelect.options].some(o => o.value === retentionValue) ? retentionValue : '30';
  if (!data.activityRetentionDays || ![...retentionSelect.options].some(o => o.value === retentionValue)) {
    Store.set({ activityRetentionDays: 30 }).catch(() => {});
  }
  document.getElementById('scheduledLockEnabled').checked = !!data.scheduledLockEnabled;
  document.getElementById('scheduledLockTime').value = data.scheduledLockTime || '23:00';
  document.getElementById('row-scheduledLockTime').classList.toggle('hidden', !data.scheduledLockEnabled);
  await refreshMethodCards(data.authMethod);
}

// Highlights whichever unlock-method card is currently active and marks
// the fingerprint card unavailable when this device has no sensor set up
// (mirrors the same check the enroll screen in lock.html does).
async function refreshMethodCards(authMethod) {
  const desc = document.getElementById('currentMethodDesc');
  desc.textContent = authMethod
    ? 'Tap a different method below to switch — you\'ll need to verify your current one first'
    : 'Nothing protecting your browser yet — tap a method below to set it up';
  document.querySelectorAll('.method-pick-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.method === authMethod);
  });
  try {
    const available = typeof isFingerprintAvailable === 'function' ? await isFingerprintAvailable() : true;
    const fpCard = document.getElementById('fingerprintPickCard');
    if (fpCard) fpCard.classList.toggle('method-btn-disabled', !available);
  } catch (e) { /* leave fingerprint card enabled if the check itself fails */ }
}

const SECURITY_LEVEL_PRESETS = {
  standard: {
    autoLockMinutes: 15,
    lockOnMinimize: false,
    maxAttempts: 5,
    deleteHistoryOnMaxFail: false,
    passwordExpiryDays: 90,
    strictDomainMatching: true,
    highSecurityReauth: false,
    clipboardClearSeconds: 30,
    disableSessionRestore: false,
  },
  high: {
    autoLockMinutes: 5,
    lockOnMinimize: true,
    lockOnStartup: true,
    maxAttempts: 3,
    deleteHistoryOnMaxFail: true,
    deleteHistoryAttempts: 10,
    passwordExpiryDays: 60,
    strictDomainMatching: true,
    highSecurityReauth: true,
    clipboardClearSeconds: 10,
    disableSessionRestore: true,
  },
};

async function loadSecurity() {
  const data = await Store.get(Object.keys(DEFAULTS));
  document.getElementById('totpStatusLabel').textContent = data.authMethod === 'totp' ? 'Active' : 'Not in use';
  document.getElementById('passkeyStatusLabel').textContent =
    data.authMethod === 'fingerprint' && data.fingerprintCredentialId ? 'Enrolled' : 'Not enrolled';
  document.getElementById('recoveryKeyStatusLabel').textContent = data.recoveryKeyHash ? 'Set' : 'Not set';
  updateSecurityLevelUI(data.securityLevel || 'standard');
}

function updateSecurityLevelUI(level) {
  const standardBtn = document.getElementById('secLevelStandardBtn');
  const highBtn = document.getElementById('secLevelHighBtn');
  standardBtn.classList.toggle('active', level === 'standard');
  highBtn.classList.toggle('active', level === 'high');
  const customBtn = document.getElementById('secLevelCustomBtn');
  if (customBtn) customBtn.classList.toggle('active', level === 'custom');
  const statusEl = document.getElementById('secLevelStatus');
  statusEl.textContent = level === 'custom'
    ? 'Custom Security is active. Your individual settings are preserved; apply Standard or High anytime to replace them with that preset.'
    : '';
}


const PVL_CLOCK_SYNC_ICON = '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M19 8a7.5 7.5 0 0 0-12.8-2L4.5 7.8M5 4.5v3.3h3.3M5 16a7.5 7.5 0 0 0 12.8 2l1.7-1.8M19 19.5v-3.3h-3.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function pvlClockIcon(icon) { return icon && String(icon).includes('<svg') ? icon : PVL_ICON.info; }

let latestClockCorrectionMs = null;

function bindSecurity() {
  document.getElementById('checkClockBtn').addEventListener('click', checkClockAccuracy);
  document.getElementById('applyClockCorrectionBtn')?.addEventListener('click', applyClockCorrection);
  document.getElementById('disableClockCorrectionBtn')?.addEventListener('click', disableClockCorrection);
  refreshClockCorrectionStatus();

  // These two used to be buttons inside the Password Vault's own Generator
  // card; they now live here in Security instead. This iframe has no direct
  // access to the vault iframe (separate sibling iframe, separate JS
  // context), so the click is relayed up to dashboard.html, which switches
  // to the Vault tab and posts the actual action into that iframe.
  document.getElementById('vaultPinSettingsBtn').addEventListener('click', () => {
    window.parent.postMessage({ type: 'PVL_REQUEST_VAULT_ACTION', action: 'settings' }, location.origin);
  });
  const masterPasswordChangeBtn = document.getElementById('masterPasswordChangeBtn');
  if (masterPasswordChangeBtn) {
    masterPasswordChangeBtn.addEventListener('click', () => {
      window.parent.postMessage({ type: 'PVL_REQUEST_VAULT_ACTION', action: 'change_master_password' }, location.origin);
    });
  }
  document.getElementById('vaultLockBtn').addEventListener('click', () => {
    window.parent.postMessage({ type: 'PVL_REQUEST_VAULT_ACTION', action: 'lock' }, location.origin);
  });

  [document.getElementById('secLevelStandardBtn'), document.getElementById('secLevelHighBtn'), document.getElementById('secLevelCustomBtn')].filter(Boolean).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const level = btn.dataset.level;
      if (level === 'custom') {
        // Custom is an explicit mode: do not overwrite any of the user's
        // existing hardening choices, simply mark the current combination.
        await Store.set({ securityLevel: 'custom' });
        updateSecurityLevelUI('custom');
        toast('Custom Security enabled — your current settings were preserved');
        return;
      }
      const preset = SECURITY_LEVEL_PRESETS[level];
      await Store.set({ ...preset, securityLevel: level });
      updateSecurityLevelUI(level);
      toast(`${level === 'high' ? 'High' : 'Standard'} Security applied`);
      // The Lock tab lives in a separate sibling iframe (separate JS
      // context, separate settings-panel.js instance) - it reads these
      // same settings straight from storage on its own next load, so it
      // picks up the change automatically without needing anything from
      // this instance.
    });
  });
}

async function checkClockAccuracy() {
  const btn = document.getElementById('checkClockBtn');
  const resultEl = document.getElementById('clockCheckResult');
  btn.disabled = true;
  btn.classList.add('is-checking');
  btn.querySelector('span:last-child').textContent = 'Checking…';
  resultEl.classList.remove('hidden');
  resultEl.innerHTML = `<div class="clock-result checking"><span class="clock-icon spin">${PVL_CLOCK_SYNC_ICON}</span><div><strong>Checking your clock</strong><span>Comparing several samples and accounting for network delay…</span></div></div>`;

  try {
    // HTTP Date headers are only second-precision, so a single response can make
    // a healthy clock look several seconds wrong. Take several samples and use
    // the lowest-latency result as the best estimate, while showing uncertainty.
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const before = Date.now();
      const res = await fetch(`https://www.gstatic.com/generate_204?clock=${before}_${i}`, {
        method: 'HEAD', cache: 'no-store', redirect: 'follow'
      });
      const after = Date.now();
      const header = res.headers.get('date');
      if (header) {
        const server = new Date(header).getTime();
        if (Number.isFinite(server)) {
          const rtt = after - before;
          samples.push({ drift: (before + rtt / 2) - server, rtt });
        }
      }
      if (i < 4) await new Promise(resolve => setTimeout(resolve, 140));
    }
    if (!samples.length) throw new Error('No Date header');

    samples.sort((x, y) => x.rtt - y.rtt);
    const best = samples[0];
    const driftSec = best.drift / 1000;
    // Date is rounded to whole seconds; include that and half the RTT as a
    // visible estimate rather than pretending the result is exact.
    const uncertainty = Math.max(1, Math.ceil(0.5 + best.rtt / 2000));
    const abs = Math.abs(driftSec);
    const rounded = Math.round(abs);
    const direction = driftSec > 0 ? 'ahead' : 'behind';

    let status, icon, title, message, action = '';
    // correction is server time - PC time; applying it only affects TOTP.
    latestClockCorrectionMs = -best.drift;
    if (abs <= Math.max(2, uncertainty + 1)) {
      status = 'good'; icon = PVL_ICON.check_circle || 'check_circle';
      title = 'Your clock looks in sync';
      message = `Estimated difference: about ${rounded}s ${direction || ''}, with ±${uncertainty}s measurement uncertainty. This is normally safe for TOTP.`;
      latestClockCorrectionMs = null;
    } else if (abs < 15) {
      status = 'warning'; icon = PVL_ICON.warning || 'warning';
      title = 'Small clock drift detected';
      message = `Your PC appears to be about ${rounded}s ${direction} real time (estimate ±${uncertainty}s). You can manually apply this correction to PRO SECURITY’s TOTP codes without changing your PC clock.`;
      action = '<span class="clock-result-tip">Optional: apply the measured correction below. It affects TOTP only and can be turned off anytime.</span>';
    } else {
      status = 'danger'; icon = PVL_ICON.warning || 'warning';
      title = 'Your clock needs attention';
      message = `Your PC appears to be about ${rounded}s ${direction} real time (estimate ±${uncertainty}s). You can manually apply this correction so PRO SECURITY calculates TOTP codes against the measured reference time.`;
      action = '<span class="clock-result-tip">This does not change Windows time. It only adjusts PRO SECURITY’s TOTP calculations.</span>';
    }
    showClockCorrectionControls(latestClockCorrectionMs);

    resultEl.innerHTML = `<div class="clock-result ${status}">
      <span class="clock-icon">${pvlClockIcon(icon)}</span>
      <div class="clock-result-body"><strong>${title}</strong><span>${message}</span>${action}
      <small>Measured using ${samples.length} time samples · best network delay ${Math.round(best.rtt)}ms</small></div>
    </div>`;
  } catch (err) {
    resultEl.innerHTML = `<div class="clock-result danger"><span class="clock-icon">${pvlClockIcon(PVL_ICON.warning)}</span><div class="clock-result-body"><strong>Clock check unavailable</strong><span>We couldn't reach the time source. Check your internet connection or firewall and try again.</span></div></div>`;
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-checking');
    btn.querySelector('span:last-child').textContent = 'Check my clock';
  }
}

async function refreshClockCorrectionStatus() {
  const data = await Store.get(['totpClockCorrectionEnabled', 'totpClockOffsetMs']);
  const enabled = data.totpClockCorrectionEnabled === true;
  const controls = document.getElementById('clockCorrectionControls');
  const disableBtn = document.getElementById('disableClockCorrectionBtn');
  const status = document.getElementById('clockCorrectionStatus');
  if (!controls || !disableBtn || !status) return;
  if (enabled) {
    controls.classList.remove('hidden');
    disableBtn.classList.remove('hidden');
    const sec = Math.abs((Number(data.totpClockOffsetMs) || 0) / 1000).toFixed(1);
    status.textContent = `TOTP correction active: ${Number(data.totpClockOffsetMs) >= 0 ? '+' : '−'}${sec}s`;
  }
}

function showClockCorrectionControls(correctionMs) {
  const controls = document.getElementById('clockCorrectionControls');
  const applyBtn = document.getElementById('applyClockCorrectionBtn');
  const status = document.getElementById('clockCorrectionStatus');
  if (!controls || !applyBtn || !status) return;
  controls.classList.remove('hidden');
  if (Number.isFinite(correctionMs)) {
    const sec = Math.abs(correctionMs / 1000).toFixed(1);
    status.textContent = `Measured TOTP adjustment: ${correctionMs >= 0 ? '+' : '−'}${sec}s`;
    applyBtn.disabled = false;
  }
}

async function applyClockCorrection() {
  if (!Number.isFinite(latestClockCorrectionMs)) return;
  await Store.set({
    totpClockOffsetMs: Math.round(latestClockCorrectionMs),
    totpClockCorrectionEnabled: true,
    totpClockCorrectionUpdatedAt: Date.now()
  });
  const disableBtn = document.getElementById('disableClockCorrectionBtn');
  const applyBtn = document.getElementById('applyClockCorrectionBtn');
  const status = document.getElementById('clockCorrectionStatus');
  if (disableBtn) disableBtn.classList.remove('hidden');
  if (applyBtn) applyBtn.querySelector('span:last-child').textContent = 'Correction applied';
  if (status) status.textContent = `TOTP correction active: ${latestClockCorrectionMs >= 0 ? '+' : '−'}${Math.abs(latestClockCorrectionMs / 1000).toFixed(1)}s. Your PC clock was not changed.`;
  toast('TOTP time correction applied');
}

async function disableClockCorrection() {
  await Store.set({ totpClockOffsetMs: 0, totpClockCorrectionEnabled: false, totpClockCorrectionUpdatedAt: Date.now() });
  const disableBtn = document.getElementById('disableClockCorrectionBtn');
  const applyBtn = document.getElementById('applyClockCorrectionBtn');
  const status = document.getElementById('clockCorrectionStatus');
  if (disableBtn) disableBtn.classList.add('hidden');
  if (applyBtn) applyBtn.querySelector('span:last-child').textContent = 'Apply correction to TOTP';
  if (status) status.textContent = 'Using your PC time for TOTP codes.';
  toast('TOTP correction disabled');
}

function bindGeneral() {
  document.getElementById('resetBtn').addEventListener('click', async () => {
    if (!(await pvlConfirm('This erases only Browser Lock unlock method, recovery key, settings, and activity log. Your Password Vault, Notes and Google backup will NOT be deleted. Continue?', { danger: true, okLabel: 'Erase' }))) return;
    await Store.remove(Object.keys(DEFAULTS));
    await Store.set(DEFAULTS);
    toast('Extension reset');
    setTimeout(() => location.reload(), 800);
  });

  document.querySelectorAll('.method-pick-card').forEach((card) => {
    card.addEventListener('click', () => {
      if (card.classList.contains('method-btn-disabled')) return;
      const method = card.dataset.method;
      // Same secure path as before: opens the lock screen's own verify
      // flow, which requires proving the *current* credential before any
      // new method is enrolled. ?method= just tells lock.html which card
      // to jump to once that verification succeeds — it never skips it.
      chrome.windows.create({
        url: chrome.runtime.getURL(`lock.html?flow=reset&method=${encodeURIComponent(method)}`),
        type: 'popup',
        width: 700,
        height: 700
      });
    });
  });

  const bind = (id, key, transform = (v) => v) => {
    const el = document.getElementById(id);
    const evt = el.type === 'checkbox' ? 'change' : 'change';
    el.addEventListener(evt, async () => {
      const value = el.type === 'checkbox' ? el.checked : transform(el.value);
      await Store.set({ [key]: value });
      if (key !== 'activityRetentionDays') {
        logActivity('setting_changed', { setting: key, detail: 'Setting updated' }).catch(() => {});
      }
      // Any of these overlap with a Security Level preset (Security tab) -
      // once the user hand-edits one, neither preset card can honestly
      // claim to be "active" anymore, so mark it custom rather than
      // leaving a stale/misleading checkmark on a card whose settings no
      // longer fully match.
      if (['autoLockMinutes', 'maxAttempts', 'lockOnMinimize', 'lockOnStartup'].includes(key)) {
        await Store.set({ securityLevel: 'custom' });
      }
      toast('Saved');
    });
  };
  bind('lockFeatureEnabled', 'lockFeatureEnabled');
  bind('lockOnStartup', 'lockOnStartup');
  bind('autoLockMinutes', 'autoLockMinutes', Number);
  bind('lockOnMinimize', 'lockOnMinimize');
  bind('maxAttempts', 'maxAttempts', Number);
  bind('soundEnabled', 'soundEnabled');
  bind('deleteHistoryAttempts', 'deleteHistoryAttempts', Number);
  document.getElementById('activityRetentionDays').addEventListener('change', async (e) => {
    await Store.set({ activityRetentionDays: Number(e.target.value) });
    logActivity('setting_changed', { setting: 'activityRetentionDays', detail: e.target.value === '0' ? 'Never auto-delete' : `${e.target.value} days` }).catch(() => {});
    toast('Activity retention updated');
  });

  document.getElementById('scheduledLockEnabled').addEventListener('change', async (e) => {
    document.getElementById('row-scheduledLockTime').classList.toggle('hidden', !e.target.checked);
    // background.js listens for this via chrome.storage.onChanged and
    // creates/clears the alarm itself - nothing else to wire up here.
    await Store.set({ scheduledLockEnabled: e.target.checked });
    logActivity('setting_changed', { setting: 'scheduledLockEnabled', detail: e.target.checked ? 'Enabled' : 'Disabled' }).catch(() => {});
    toast(e.target.checked ? 'Scheduled lock enabled' : 'Scheduled lock disabled');
  });
  document.getElementById('scheduledLockTime').addEventListener('change', async (e) => {
    await Store.set({ scheduledLockTime: e.target.value });
    logActivity('setting_changed', { setting: 'scheduledLockTime', detail: e.target.value }).catch(() => {});
    toast('Saved');
  });

  document.getElementById('panicShortcutBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  const wipeToggle = document.getElementById('deleteHistoryOnMaxFail');
  wipeToggle.addEventListener('change', async () => {
    if (wipeToggle.checked) {
      const ok = await pvlConfirm(
        'This will permanently delete your entire browsing history after too many wrong authenticator codes. This cannot be undone. Enable anyway?',
        { danger: true, okLabel: 'Enable' }
      );
      if (!ok) {
        wipeToggle.checked = false;
        return;
      }
    }
    await Store.set({ deleteHistoryOnMaxFail: wipeToggle.checked, securityLevel: 'custom' });
    logActivity('setting_changed', { setting: 'deleteHistoryOnMaxFail', detail: wipeToggle.checked ? 'Enabled' : 'Disabled' }).catch(() => {});
    toast(wipeToggle.checked ? 'History wipe enabled' : 'History wipe disabled');
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.dashboardTheme) {
    const theme = PVL_VALID_THEMES.includes(changes.dashboardTheme.newValue) ? changes.dashboardTheme.newValue : 'lightgold';
    document.documentElement.setAttribute('data-theme', theme);
    document.body.setAttribute('data-theme', theme);
  }
});

async function applyStoredThemeStandalone() {
  const stored = await new Promise((resolve) => chrome.storage.local.get(['dashboardTheme'], resolve));
  const theme = PVL_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : 'lightgold';
  document.documentElement.setAttribute('data-theme', theme);
  document.body.setAttribute('data-theme', theme);
}

(async function init() {
  applyStoredThemeStandalone();
  // Set copyright year
  const yearEl = document.getElementById('settingsYear');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  // Deep-link into whichever panel this iframe was loaded for, e.g.
  // settings-panel.html#security. Dashboard.html loads this page in two
  // separate iframes (one per hash) - there's no in-page tab switcher here,
  // dashboard's own top nav is the only way to move between them.
  const requestedTab = (location.hash || '').replace('#', '');
  if (requestedTab && document.getElementById(`panel-${requestedTab}`)) {
    document.querySelectorAll('.panel').forEach((p) => p.classList.add('hidden'));
    document.getElementById(`panel-${requestedTab}`).classList.remove('hidden');
  }

  bindGeneral();
  bindSecurity();
  await loadGeneral();
  await loadSecurity();
})();

/* High Security / Desktop mode card (v2.5.6) */
(function hsCard() {
  function send(action, extra) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ action, ...(extra || {}) }, (r) =>
        resolve(r || { ok: false, error: "No response" }));
    });
  }
  async function render() {
    const panel = document.getElementById('panel-security') ||
      document.querySelector('.panel:not(.hidden)') || document.body;
    let card = document.getElementById('hsCard');
    if (!card) {
      card = document.createElement('div');
      card.id = 'hsCard';
      card.className = 'card';
      card.style.cssText = 'margin:16px 0;padding:16px;border:1px solid #d4af37;border-radius:12px;';
      panel.appendChild(card);
    }
    const st = await send('HS_STATUS');
    card.innerHTML =
      '<h3 style="color:#d4af37;margin-top:0">Standalone Extension</h3>' +
      '<p>Ye final standalone version hai — desktop/EXE app ki zaroorat nahi. Vault, autofill, save, generator, TOTP, notes aur Google Drive backup sab isi extension mein hai. Vault isi Chrome profile mein encrypted rehta hai; Drive backup on kar lo taake profile delete ho jaye to bhi restore ho sake.</p>' +
      '<p><strong>Status:</strong> Standalone ✓' + (st.hasLocalVault ? ' · Vault is profile mein maujood hai.' : ' · Abhi vault nahi bana.') + '</p>' +
      '<p><strong>This Chrome profile:</strong> ' +
      String(st.profileLabel || 'Chrome profile').replace(/[<>&"]/g, '') +
      ' — har profile ka vault alag hai.</p>' +
      '<label style="display:block;margin:10px 0">Profile name ' +
      '<input id="hsProfileLabel" type="text" maxlength="60" value="' +
      String(st.profileLabel || 'Chrome profile').replace(/[<>&"]/g, '') + '"> ' +
      '<button id="hsProfileSave" type="button">Save name</button></label>' +
      '<p>Developed by Muhammad Rizwan · v' + chrome.runtime.getManifest().version + '</p>' +
      '<p id="hsMsg" role="alert"></p>';
    const msg = card.querySelector('#hsMsg');
    const ps = card.querySelector('#hsProfileSave');
    if (ps) ps.addEventListener('click', async () => {
      await send('HS_SET_PROFILE_LABEL',
        { label: card.querySelector('#hsProfileLabel').value });
      render();
    });
    card.querySelector('#hsToggle')?.addEventListener('change', async (e) => {
      await send('HS_SET_ENABLED', { enabled: e.target.checked });
      render();
    });
    const mig = card.querySelector('#hsMigrate');
    if (mig) mig.addEventListener('click', async () => {
      if (!confirm('Move vault to desktop app and delete it from extension storage?')) return;
      msg.textContent = 'Migrating… approve in the desktop app if asked.';
      const r = await send('HS_MIGRATE');
      msg.textContent = r.ok
        ? 'Done. Data secured in desktop app. Unlock with desktop app open.'
        : ('Migration failed: ' + (r.error || 'unknown'));
      if (r.ok) setTimeout(render, 800);
    });
    const res = card.querySelector('#hsRestore');
    if (res) res.addEventListener('click', async () => {
      if (!confirm('Restore vault back into extension storage?')) return;
      const r = await send('HS_RESTORE');
      msg.textContent = r.ok ? 'Restored to extension.' : ('Restore failed: ' + (r.error || 'unknown'));
      if (r.ok) setTimeout(render, 800);
    });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', () => setTimeout(render, 600));
  else setTimeout(render, 600);
})();
