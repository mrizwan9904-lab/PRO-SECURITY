/* PRO SECURITY v1.6.2 — theme fix */
// ---- PRO SECURITY: dashboard shell ----
// Wires the top tab bar, pulls real quick-glance stats for Home from the
// background service worker, and hosts Settings controls that write to the
// same chrome.storage keys the Password Vault and Browser Lock code already
// read - so nothing here is decorative, every control changes real state.

// Sub-tabs for the left-column nav. Two kinds of target:
//  - native: an id in this same document - clicking scrolls .content to
//    it, and scroll position drives which item is marked active (see
//    initScrollSpy).
//  - iframe: true: the id lives inside that panel's <iframe>
//    (settings-panel.html), so we postMessage it over and just mark the
//    clicked item active, since scroll-spying across the frame boundary
//    would need a lot more plumbing for little real benefit.
// Vault has no entry at all - it is a compact, fully-functional app
// with its own search/filter/tabs, so a second nav column would just repeat
// controls already on screen.
const ICO = {
  key: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="7.5" cy="14.5" r="3.3" stroke="currentColor" stroke-width="1.6"/><path d="M9.7 12.3L17.5 4.5M17.5 4.5H14M17.5 4.5V8M15 7L16.5 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.6"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shield: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3.5l6.5 2.4v5.3c0 4.3-2.7 7.6-6.5 9.3-3.8-1.7-6.5-5-6.5-9.3V5.9L12 3.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  scroll: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 4h9l4 4v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M14 4v4h4" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8.5 12.5h7M8.5 15.5h7M8.5 9.5h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  power: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 4v7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M7 6.5a7 7 0 1 0 10 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  timer: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="13" r="7.5" stroke="currentColor" stroke-width="1.6"/><path d="M12 9v4l2.5 1.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.5 2.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  phone: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M11 18h2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  padlock: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="5.5" y="10.5" width="13" height="9" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="15" r="1.3" fill="currentColor"/></svg>',
  upload: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 15V4M12 4L8 8M12 4l4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 15v3.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  notes: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="8.5" cy="3.4" r="1" fill="currentColor"/><circle cx="12" cy="3.4" r="1" fill="currentColor"/><circle cx="15.5" cy="3.4" r="1" fill="currentColor"/><path d="M6 5.6C6 4.77157 6.67157 4.1 7.5 4.1H16.5C17.3284 4.1 18 4.77157 18 5.6V19.5C18 20.3284 17.3284 21 16.5 21H7.5C6.67157 21 6 20.3284 6 19.5V5.6Z" stroke="currentColor" stroke-width="1.4"/><path d="M8.75 10.25H15.25" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M8.75 13H15.25" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M8.75 15.75H12.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
  palette: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1 0 1.7-.8 1.7-1.7 0-.45-.18-.85-.46-1.14-.28-.3-.46-.7-.46-1.14 0-.9.75-1.65 1.7-1.65h1.9a3.4 3.4 0 0 0 3.4-3.4c0-4.4-3.9-8-8-8z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="7.7" cy="11" r="1.1" fill="currentColor"/><circle cx="9.8" cy="7.4" r="1.1" fill="currentColor"/><circle cx="14.3" cy="7.4" r="1.1" fill="currentColor"/><circle cx="16.5" cy="11" r="1.1" fill="currentColor"/></svg>',
  globe: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.6"/><path d="M3.8 12h16.4M12 3.8c2.1 2.2 3.3 5 3.3 8.2s-1.2 6-3.3 8.2c-2.1-2.2-3.3-5-3.3-8.2s1.2-6 3.3-8.2z" stroke="currentColor" stroke-width="1.6"/></svg>',
  keyboard: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="3" y="6.5" width="18" height="11" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M6.5 10h.01M9.5 10h.01M12.5 10h.01M15.5 10h.01M17.5 10h.01M6.5 13.5h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  link: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M9.5 14.5l5-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M11 7.5l1-1a3.2 3.2 0 0 1 4.5 4.5l-1 1M13 16.5l-1 1a3.2 3.2 0 0 1-4.5-4.5l1-1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  refresh: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 0 1 12.6-5.5M19.5 12a7.5 7.5 0 0 1-12.6 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M17 3.5v3.5h-3.5M7 20.5V17h3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  download: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 4v11M12 15l-4-4M12 15l4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 15v3.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  clipboard: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="7" y="5.5" width="10" height="14" rx="1.5" stroke="currentColor" stroke-width="1.6"/><path d="M9.5 5.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v.7" stroke="currentColor" stroke-width="1.6"/></svg>',
  check: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6"/><path d="M8.3 12.3l2.4 2.4 5-5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  cross: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6"/><path d="M9 9l6 6M15 9l-6 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  trash: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 7h14M9.5 7V5.3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M9 7v11.5a1.3 1.3 0 0 0 1.3 1.3h3.4A1.3 1.3 0 0 0 15 18.5V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warning: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 4.2L21.3 19.8H2.7L12 4.2z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 10v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="16.7" r="0.9" fill="currentColor"/></svg>',
  plus: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  pencil: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M14.5 5.5l4 4L8 20H4v-4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M13 7l4 4" stroke="currentColor" stroke-width="1.6"/></svg>',
};

const SUBNAV_ITEMS = {
  home: [
    { label: "Password Manager", ico: ICO.key, target: "sec-passwordManager" },
  ],
  lock: [
    { label: "Enable / Disable", ico: ICO.power, target: "row-enable", iframe: true },
    { label: "Unlock Method", ico: ICO.key, target: "row-method", iframe: true },
    { label: "Auto-Lock Timer", ico: ICO.timer, target: "row-autolock", iframe: true },
    { label: "Scheduled Lock", ico: ICO.clock, target: "row-scheduledLock", iframe: true },
    { label: "Panic Shortcut", ico: ICO.shield, target: "row-panicShortcut", iframe: true },
  ],
  security: [
    { label: "Password Health", ico: ICO.timer, target: "sec-passwordHealthDetail" },
    { label: "Browser Lock Activity", ico: ICO.shield, target: "sec-browserLock" },
    { label: "Security Report", ico: ICO.check, target: "sec-securityReport" },
    { label: "Security Settings", ico: ICO.padlock, target: "sec-securitySettings" },
  ],
  activity: [
    { label: "Recently Used", ico: ICO.clock, target: "sec-recentlyUsed" },
    { label: "Browser Lock Activity", ico: ICO.shield, target: "sec-browserLockActivity" },
    { label: "Login History", ico: ICO.scroll, target: "sec-loginHistory" },
  ],
  backup: [
    { label: "Export / Import", ico: ICO.upload, target: "sec-exportImport" },
    { label: "Recovery Key", ico: ICO.key, target: "sec-recoveryKey" },
  ],
  settings: [
    { label: "Password Health", ico: ICO.timer, target: "sec-passwordHealth" },
    { label: "Theme", ico: ICO.palette, target: "sec-theme" },
    { label: "Notifications", ico: ICO.warning, target: "sec-notifications" },
    { label: "Shortcuts", ico: ICO.keyboard, target: "sec-shortcuts" },
  ],
  about: [
    { label: "Overview", ico: ICO.shield, target: "sec-aboutOverview" },
    { label: "Privacy Policy", ico: ICO.padlock, target: "sec-privacyPolicy" },
    { label: "Terms & Conditions", ico: ICO.scroll, target: "sec-termsConditions" },
  ],
  guide: [
    { label: "First setup", ico: ICO.key, target: "sec-guide-start" },
    { label: "Vault", ico: ICO.key, target: "sec-guide-vault" },
    { label: "Autofill & TOTP", ico: ICO.shield, target: "sec-guide-autofill" },
    { label: "Notes", ico: ICO.scroll, target: "sec-guide-notes" },
    { label: "Browser Lock", ico: ICO.shield, target: "sec-guide-lock" },
    { label: "Backup & Drive", ico: ICO.upload, target: "sec-guide-backup" },
    { label: "Recovery", ico: ICO.key, target: "sec-guide-recovery" },
  ],
};

let scrollSpyObserver = null;

function renderSubnav(panelId) {
  const subnav = document.getElementById("subnav");
  const items = SUBNAV_ITEMS[panelId] || [];

  subnav.innerHTML = items
    .map(
      (item, i) =>
        `<button class="subnav-item${i === 0 ? " active" : ""}" data-target="${item.target}" data-iframe="${!!item.iframe}">` +
        `<span class="ico">${item.ico}</span><span>${item.label}</span></button>`
    )
    .join("");

  subnav.querySelectorAll(".subnav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      subnav.querySelectorAll(".subnav-item").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");

      const targetId = btn.dataset.target;
      if (btn.dataset.iframe === "true") {
        const frame = document.querySelector(`#panel-${panelId} iframe`);
        if (frame) frame.contentWindow.postMessage({ type: "PVL_SCROLL_TO", id: targetId }, location.origin);
      } else {
        const el = document.getElementById(targetId);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  initScrollSpy(panelId, items);
}

// Keeps the left sub-nav in sync while the person scrolls a native panel
// (Home / Backup / Settings) by hand, instead of only reacting to clicks.
function initScrollSpy(panelId, items) {
  if (scrollSpyObserver) { scrollSpyObserver.disconnect(); scrollSpyObserver = null; }

  const nativeItems = items.filter((item) => !item.iframe);
  if (nativeItems.length === 0) return;

  const contentEl = document.querySelector(".content");
  scrollSpyObserver = new IntersectionObserver(
    (entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible.length === 0) return;
      const activeId = visible[0].target.id;
      document.querySelectorAll(".subnav-item").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.target === activeId);
      });
    },
    { root: contentEl, rootMargin: "0px 0px -70% 0px", threshold: 0 }
  );

  nativeItems.forEach((item) => {
    const el = document.getElementById(item.target);
    if (el) scrollSpyObserver.observe(el);
  });
}

function switchPanel(panelId) {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.panel === panelId);
  });
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.toggle("active", p.id === `panel-${panelId}`);
  });
  document.querySelector(".content").scrollTop = 0;
  renderSubnav(panelId);
  if (panelId === "home") loadHomeStats();
  if (panelId === "backup") loadBackupPanel();
  if (panelId === "security") resizeSecurityFrame();
  if (panelId === "activity") loadActivityPanel();

  // "Lock Browser Now" is fixed-positioned so it would otherwise float over
  // every tab (Notes, Vault, etc.) - only show it on the Home panel.
  const lockBtn = document.getElementById("lockNowBtn");
  if (lockBtn) lockBtn.classList.toggle("hidden", panelId !== "home");
}

function bindNav() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchPanel(btn.dataset.panel));
  });
}

function formatTimeAgo(ts) {
  if (!ts) return "—";
  const diffMs = Date.now() - ts;
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

// "Getting Started" checklist - only shown until every step is done, so it
// helps new installs without permanently taking up space for people who've
// already set everything up. Each item jumps straight to the tab where
// that step is completed.
const ONBOARDING_STEPS = [
  { key: "vault", label: "Create your Password Vault", panel: "vault" },
  { key: "lock", label: "Turn on Browser Lock", panel: "lock" },
  { key: "recovery", label: "Generate a Recovery Key", panel: "backup" },
  { key: "backup", label: "Connect Google Drive or export a backup", panel: "backup" },
];

async function loadOnboardingChecklist() {
  const card = document.getElementById("onboardingCard");
  const listEl = document.getElementById("onboardingList");
  const progressEl = document.getElementById("onboardingProgress");

  const [vaultSummary, lockSummary, driveStatus, localBackupStatus, stored] = await Promise.all([
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "GET_VAULT_SUMMARY" }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "GET_LOCK_SUMMARY" }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "DRIVE_GET_STATUS" }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_GET_STATUS" }, resolve)),
    new Promise((resolve) => chrome.storage.local.get(["recoveryKeyHash"], resolve)),
  ]);

  const done = {
    // hasVault is only present in the response while the vault is locked;
    // if it's unlocked, a vault obviously already exists.
    vault: !!(vaultSummary && (vaultSummary.hasVault || vaultSummary.isUnlocked)),
    lock: !!(lockSummary && lockSummary.isSetUp),
    recovery: !!(stored && stored.recoveryKeyHash),
    backup: !!((driveStatus && driveStatus.connected) || (localBackupStatus && localBackupStatus.connected)),
  };

  const doneCount = Object.values(done).filter(Boolean).length;

  if (doneCount === ONBOARDING_STEPS.length) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
  progressEl.textContent = `${doneCount} of ${ONBOARDING_STEPS.length} done`;
  listEl.innerHTML = ONBOARDING_STEPS.map((step) => {
    const isDone = done[step.key];
    return (
      `<div class="checklist-item${isDone ? " done" : ""}" data-panel="${step.panel}">` +
      `<span class="check-icon"></span><span class="check-label">${step.label}</span>` +
      (isDone ? "" : `<button class="btn secondary check-go" data-goto="${step.panel}">Go →</button>`) +
      `</div>`
    );
  }).join("");

  listEl.querySelectorAll(".check-go").forEach((btn) => {
    btn.addEventListener("click", () => switchPanel(btn.dataset.goto));
  });
}

// Fills the circular gauge next to the Security Score percentage. Color
// tracks the same red/amber/green thresholds used elsewhere in the UI for
// weak/reused badges, so a glance at the ring alone already tells the story
// before reading the number.
const SCORE_RING_CIRCUMFERENCE = 2 * Math.PI * 34;
function setScoreRing(score) {
  const ring = document.getElementById("scoreRingFill");
  if (!ring) return;
  if (score === null || score === undefined) {
    ring.style.strokeDashoffset = SCORE_RING_CIRCUMFERENCE;
    return;
  }
  const clamped = Math.max(0, Math.min(100, score));
  const offset = SCORE_RING_CIRCUMFERENCE * (1 - clamped / 100);
  ring.style.strokeDashoffset = offset;
  const color = clamped >= 80 ? "var(--success, #2ecc71)" : clamped >= 50 ? "var(--warning, #e6a817)" : "var(--danger, #e5484d)";
  ring.style.stroke = color;
}

async function loadHomeStats() {
  loadOnboardingChecklist();
  chrome.runtime.sendMessage({ action: "GET_VAULT_SUMMARY" }, (vaultSummary) => {
    const savedEl = document.getElementById("stat-savedPasswords");
    const scoreEl = document.getElementById("stat-securityScore");
    const needsFixingEl = document.getElementById("stat-needsFixing");
    const weakEl = document.getElementById("stat-weakPasswords");
    const breachedEl = document.getElementById("stat-breachedPasswords");
    const reusedEl = document.getElementById("stat-reusedPasswords");
    const oldEl = document.getElementById("stat-oldPasswords");
    const attentionCard = document.getElementById("needsAttentionCard");
    const attentionList = document.getElementById("needsAttentionList");

    if (!vaultSummary || !vaultSummary.isUnlocked) {
      savedEl.innerHTML = ICO.padlock;
      scoreEl.textContent = "—";
      setScoreRing(null);
      needsFixingEl.textContent = "—";
      weakEl.textContent = "—";
      breachedEl.textContent = "—";
      reusedEl.textContent = "—";
      oldEl.textContent = "—";
      attentionCard.classList.add("hidden");
    } else {
      savedEl.textContent = vaultSummary.totalLogins;
      scoreEl.textContent = `${vaultSummary.securityScore}%`;
      setScoreRing(vaultSummary.securityScore);
      weakEl.textContent = vaultSummary.weakCount;
      breachedEl.textContent = vaultSummary.breachedCount || 0;
      reusedEl.textContent = vaultSummary.reused || 0;
      oldEl.textContent = vaultSummary.passwordExpiryDays > 0 ? (vaultSummary.oldCount || 0) : "Off";
      // Home's single "Needs Fixing" card is the sum of the 4-way breakdown
      // that now lives on the Security tab - a full explanation is one tap
      // away (subnav → Password Health) instead of 4 separate numbers here.
      needsFixingEl.textContent =
        (vaultSummary.weakCount || 0) +
        (vaultSummary.breachedCount || 0) +
        (vaultSummary.reused || 0) +
        (vaultSummary.passwordExpiryDays > 0 ? (vaultSummary.oldCount || 0) : 0);
      renderNeedsAttention(attentionCard, attentionList, vaultSummary);
    }
  });

  chrome.runtime.sendMessage({ action: "GET_LOCK_SUMMARY" }, (lockSummary) => {
    const lockEl = document.getElementById("stat-lockStatus");
    if (!lockSummary) { lockEl.textContent = "—"; return; }
    if (!lockSummary.isSetUp) {
      lockEl.textContent = "Not set up";
    } else {
      lockEl.textContent = lockSummary.autoLockMinutes > 0
        ? `Armed (${lockSummary.autoLockMinutes}m)`
        : "Armed";
    }
  });
}

// Merges duplicate-password groups and overdue-for-update passwords into a
// single actionable list on Home, so there's one obvious place to look
// instead of only a bare number on a stat card.
function renderNeedsAttention(card, listEl, vaultSummary) {
  const rows = [];

  (vaultSummary.duplicateGroups || []).forEach((titles) => {
    rows.push({
      icon: ICO.key,
      text: `Same password used for: ${titles.map(escapeHtml).join(", ")}`,
    });
  });

  (vaultSummary.oldItems || []).slice(0, 5).forEach((item) => {
    rows.push({
      icon: ICO.timer,
      text: `"${escapeHtml(item.title)}" password is ${item.daysOld} days old`,
    });
  });

  if (rows.length === 0) {
    card.classList.add("hidden");
    return;
  }

  card.classList.remove("hidden");
  listEl.innerHTML = rows
    .map((r) => `<div class="recent-row"><span class="row-icon">${r.icon}</span><span class="title">${r.text}</span></div>`)
    .join("");
}

// ---- Security Report: a plain-text snapshot, generated and downloaded
// entirely on-device (no network calls) from data we already have access
// to via the same messages Home's stat cards use. ----
async function generateSecurityReport() {
  const [vaultSummary, lockSummary, driveStatus, localBackupStatus, stored] = await Promise.all([
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "GET_VAULT_SUMMARY" }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "GET_LOCK_SUMMARY" }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "DRIVE_GET_STATUS" }, resolve)),
    new Promise((resolve) => chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_GET_STATUS" }, resolve)),
    new Promise((resolve) => chrome.storage.local.get(["recoveryKeyHash"], resolve)),
  ]);

  const lines = [];
  lines.push("PRO SECURITY — Security Report");
  lines.push(`Generated: ${new Date().toLocaleString()}`);
  lines.push("This report was generated entirely on this device. Nothing was sent anywhere.");
  lines.push("");
  lines.push("== Password Vault ==");
  if (vaultSummary && vaultSummary.isUnlocked) {
    lines.push(`Total saved logins: ${vaultSummary.totalLogins}`);
    lines.push(`Security score: ${vaultSummary.securityScore}%`);
    lines.push(`Weak passwords: ${vaultSummary.weakCount}`);
    lines.push(`Common/leaked passwords: ${vaultSummary.breachedCount || 0}`);
    lines.push(`Reused passwords: ${vaultSummary.reused || 0}`);
    if (vaultSummary.duplicateGroups && vaultSummary.duplicateGroups.length) {
      vaultSummary.duplicateGroups.forEach((titles) => lines.push(`  - Shared by: ${titles.join(", ")}`));
    }
    if (vaultSummary.passwordExpiryDays > 0) {
      lines.push(`Passwords due for update (older than ${vaultSummary.passwordExpiryDays} days): ${vaultSummary.oldCount || 0}`);
      (vaultSummary.oldItems || []).forEach((item) => lines.push(`  - ${item.title} (${item.daysOld} days old)`));
    } else {
      lines.push("Password-age reminders: turned off");
    }
  } else {
    lines.push("Vault is locked - unlock it before generating a full report to include these details.");
  }
  lines.push("");
  lines.push("== Browser Lock ==");
  if (lockSummary && lockSummary.isSetUp) {
    lines.push(`Unlock method: ${lockSummary.authMethod}`);
    lines.push(`Idle auto-lock: ${lockSummary.autoLockMinutes > 0 ? lockSummary.autoLockMinutes + " minutes" : "off"}`);
    lines.push(`Scheduled daily lock: ${lockSummary.scheduledLockEnabled ? "on, at " + lockSummary.scheduledLockTime : "off"}`);
  } else {
    lines.push("Not set up.");
  }
  lines.push("");
  lines.push("== Backup ==");
  lines.push(`Google Drive: ${driveStatus && driveStatus.connected ? "connected" : "not connected"}`);
  lines.push(`Local Backup Folder: ${localBackupStatus && localBackupStatus.connected ? "connected" : "not connected"}`);
  lines.push(`Recovery key: ${stored && stored.recoveryKeyHash ? "set" : "not set"}`);

  const blob = new Blob([lines.join("\n")], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `pro-security-report-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function bindLockNowButton() {
  document.getElementById("lockNowBtn").addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "LOCK_BROWSER_NOW" }, () => {
      window.close();
    });
  });
}

/* ---------------- Custom confirm modal (replaces native confirm()) ---------------- */

function showConfirmModal(message, opts = {}) {
  const overlay = document.getElementById("confirmOverlay");
  const msgEl = document.getElementById("confirmMessage");
  const okBtn = document.getElementById("confirmOkBtn");
  const cancelBtn = document.getElementById("confirmCancelBtn");
  const iconEl = document.getElementById("confirmIcon");

  msgEl.textContent = message;
  const okLabel = opts.okLabel || "OK";
  const cancelLabel = opts.cancelLabel || "Cancel";
  okBtn.innerHTML = pvlIconForLabel(okLabel, "ok");
  okBtn.title = okLabel;
  okBtn.setAttribute("aria-label", okLabel);
  cancelBtn.innerHTML = pvlIconForLabel(cancelLabel, "cancel");
  cancelBtn.title = cancelLabel;
  cancelBtn.setAttribute("aria-label", cancelLabel);
  iconEl.innerHTML = opts.danger ? PVL_ICON.warning : PVL_ICON.help;
  iconEl.parentElement.style.color = opts.danger ? "var(--danger)" : "var(--accent)";
  iconEl.parentElement.style.background = opts.danger ? "rgba(239,68,68,0.12)" : "color-mix(in srgb, var(--accent, #D4AF37) 12%, transparent)";
  overlay.classList.remove("hidden");

  return new Promise((resolve) => {
    function cleanup(result) {
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      overlay.removeEventListener("click", onOverlay);
      overlay.classList.add("closing");
      setTimeout(() => {
        overlay.classList.remove("closing");
        overlay.classList.add("hidden");
      }, 150);
      resolve(result);
    }
    function onOk() { cleanup(true); }
    function onCancel() { cleanup(false); }
    function onOverlay(e) { if (e.target === overlay) cleanup(false); }
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    overlay.addEventListener("click", onOverlay);
  });
}

/* ---------------- Settings panel (native) ---------------- */

const VALID_THEMES = ["gold", "midnight", "cybergreen", "purple", "red", "lightgold", "orange", "silver"];

function applyDensity(density) {
  const resolved = density === "compact" ? "compact" : "comfortable";
  document.documentElement.setAttribute("data-density", resolved);
  document.querySelectorAll("#densityGrid .theme-card").forEach((card) => {
    card.classList.toggle("active", card.dataset.density === resolved);
  });
  document.querySelectorAll("iframe").forEach((f) => {
    try { f.contentWindow.postMessage({ type: "PVL_DENSITY", density: resolved }, location.origin); } catch (e) {}
  });
}

function applyTheme(theme) {
  const resolved = VALID_THEMES.includes(theme) ? theme : "lightgold";
  document.documentElement.setAttribute("data-theme", resolved);
  document.body.setAttribute("data-theme", resolved);
  // propagate to embedded pages so the whole product feels like one app.
  // Belt-and-braces: also re-send once each iframe finishes loading, since
  // dashboard.html's iframes all start loading immediately but don't
  // finish at the same time - a postMessage sent before a given iframe's
  // own script has attached its listener is silently dropped, which used
  // to leave Notes (and potentially others) stuck on the default theme.
  document.querySelectorAll("iframe").forEach((f) => {
    try { f.contentWindow.postMessage({ type: "PVL_THEME", theme }, location.origin); } catch (e) {}
    if (!f.dataset.themeLoadBound) {
      f.dataset.themeLoadBound = "1";
      f.addEventListener("load", () => {
        try { f.contentWindow.postMessage({ type: "PVL_THEME", theme: document.body.getAttribute("data-theme") }, location.origin); } catch (e) {}
      });
    }
  });
  document.querySelectorAll(".theme-card").forEach((card) => {
    card.classList.toggle("active", card.dataset.theme === resolved);
  });
}

async function loadSettings() {
  // Legacy custom color settings were removed; discard old overrides so they cannot affect themes.
  chrome.storage.local.remove(["customAccentColor", "customTextColor", "customBgColor", "customBorderColor"]);
  const stored = await new Promise((resolve) => chrome.storage.local.get(
    ["dashboardTheme", "passwordExpiryDays",
     "notifySecurityAlerts", "notifyBackupAlerts", "notifyWeeklyCheckup", "checkupIntervalDays",
     "uiDensity"],
    resolve
  ));
  const theme = stored.dashboardTheme || "lightgold";
  document.getElementById("passwordExpirySelect").value = String(stored.passwordExpiryDays ?? 90);
  document.getElementById("notifySecurityAlerts").checked = stored.notifySecurityAlerts !== false;
  document.getElementById("notifyBackupAlerts").checked = stored.notifyBackupAlerts !== false;
  document.getElementById("notifyWeeklyCheckup").checked = stored.notifyWeeklyCheckup !== false;
  document.getElementById("checkupIntervalSelect").value = String(stored.checkupIntervalDays ?? 7);
  applyTheme(theme);
  applyDensity(stored.uiDensity);
}

function bindSettings() {
  // Theme picker only: do not bind density cards here. Density cards also
  // use .theme-card for visual consistency; the old broad selector treated a
  // density click as a theme change (theme was undefined, falling back to
  // lightgold). Keep the two controls strictly isolated.
  document.querySelectorAll("#themeGrid .theme-card[data-theme]").forEach((card) => {
    card.addEventListener("click", () => {
      const theme = card.dataset.theme;
      chrome.storage.local.set({ dashboardTheme: theme });
      applyTheme(theme);
    });
  });

  document.querySelectorAll("#densityGrid .theme-card").forEach((card) => {
    card.addEventListener("click", () => {
      const density = card.dataset.density;
      chrome.storage.local.set({ uiDensity: density });
      applyDensity(density);
    });
  });

document.getElementById("passwordExpirySelect").addEventListener("change", (e) => {
    chrome.storage.local.set({ passwordExpiryDays: Number(e.target.value), securityLevel: "custom" });
    loadHomeStats(); // re-checks Home's "Passwords Due for Update" count against the new threshold right away
  });

  ["notifySecurityAlerts", "notifyBackupAlerts", "notifyWeeklyCheckup"].forEach((key) => {
    document.getElementById(key).addEventListener("change", (e) => {
      chrome.storage.local.set({ [key]: e.target.checked });
    });
  });

  document.getElementById("checkupIntervalSelect").addEventListener("change", (e) => {
    // background.js listens for this via chrome.storage.onChanged and
    // re-arms the alarm itself - nothing else to wire up here.
    chrome.storage.local.set({ checkupIntervalDays: Number(e.target.value) });
  });

  document.getElementById("openShortcutsBtn").addEventListener("click", () => {
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });
  document.getElementById("openPanicShortcutBtn").addEventListener("click", () => {
    chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
  });

  // Relay for the "Manage PIN Settings" / "Lock Vault Now" buttons that live
  // in the Security tab's iframe (settings-panel.html#security) - that
  // iframe can't reach the Vault iframe directly (separate sibling iframe),
  // so it posts up to us here and we forward it into the vault iframe,
  // switching to the Vault tab first so the result is visible. This is now
  // the single entry point for "manage vault PIN" - Settings no longer has
  // its own duplicate button for the same action.
  window.addEventListener("message", (e) => {
    if (e.origin !== location.origin) return;
    if (e.data && e.data.type === "PVL_SWITCH_PANEL" && e.data.panel) {
      switchPanel(e.data.panel);
      return;
    }
    if (!e.data || e.data.type !== "PVL_REQUEST_VAULT_ACTION") return;
    switchPanel("vault");
    const vaultFrame = document.querySelector("#panel-vault iframe");
    const msgType = e.data.action === "lock"
      ? "PVL_LOCK_VAULT"
      : e.data.action === "change_master_password"
        ? "PVL_CHANGE_MASTER_PASSWORD"
        : "PVL_OPEN_SETTINGS";
    const post = () => vaultFrame.contentWindow.postMessage({ type: msgType }, location.origin);
    if (vaultFrame.dataset.loaded) post();
    else vaultFrame.addEventListener("load", () => { vaultFrame.dataset.loaded = "1"; post(); }, { once: true });
  });
}

/* ---------------- Backup panel (combined Vault + Browser Lock) ---------------- */

function formatSyncTime(ts) {
  if (!ts) return "Never synced yet";
  const diffMs = Date.now() - ts;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "Synced just now";
  if (mins < 60) return `Last synced ${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Last synced ${hrs}h ago`;
  return `Last synced ${new Date(ts).toLocaleString()}`;
}

function refreshDriveSyncUI() {
  chrome.runtime.sendMessage({ action: "DRIVE_GET_STATUS" }, (status) => {
    if (!status) return;
    document.getElementById("driveDisconnectedState").classList.toggle("hidden", status.connected);
    document.getElementById("driveConnectedState").classList.toggle("hidden", !status.connected);
    if (status.connected) {
      document.getElementById("driveEmailLabel").textContent = status.email || "Connected";
      document.getElementById("driveAutoSyncToggle").checked = status.autoSyncOn;
      const statusLine = status.lastError
        ? `${ICO.warning} ${escapeHtml(status.lastError)}`
        : formatSyncTime(status.lastSyncAt);
      document.getElementById("driveSyncStatusLabel").innerHTML = statusLine;
    }
  });
}

function refreshLocalBackupUI() {
  chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_GET_STATUS" }, async (status) => {
    if (!status) return;
    document.getElementById("localBackupDisconnectedState").classList.toggle("hidden", status.connected);
    document.getElementById("localBackupConnectedState").classList.toggle("hidden", !status.connected);
    if (status.connected) {
      document.getElementById("localBackupFolderLabel").textContent = status.folderName || "Selected folder";
      document.getElementById("localBackupAutoSyncToggle").checked = status.autoSyncOn;
      const statusLine = status.lastError
        ? `${ICO.warning} ${escapeHtml(status.lastError)}`
        : formatSyncTime(status.lastSyncAt);
      document.getElementById("localBackupSyncStatusLabel").innerHTML = statusLine;

      // Chrome resets a directory handle's granted permission back to
      // "prompt" whenever the browser fully restarts - the handle itself
      // still resolves fine from IndexedDB, only the write permission is
      // gone. queryPermission() never needs a user gesture, so it's safe
      // to check on every dashboard load; requestPermission() (used by
      // the Reconnect button below) does need one, which is exactly why
      // this can't just silently re-grant itself here.
      let needsReconnect = false;
      try {
        const dirHandle = await LocalBackupFS.getDirHandle();
        if (dirHandle) {
          const perm = await dirHandle.queryPermission({ mode: "readwrite" });
          needsReconnect = perm !== "granted";
        }
      } catch (e) {
        needsReconnect = true;
      }
      document.getElementById("localBackupReconnectRow").classList.toggle("hidden", !needsReconnect);
      document.getElementById("localBackupSyncNowBtn").classList.toggle("hidden", needsReconnect);
    }
  });
}

function refreshBackupOverallStatus() {
  chrome.runtime.sendMessage({ action: "BACKUP_GET_OVERALL_STATUS" }, (status) => {
    if (!status) return;
    const dot = document.getElementById("backupOverallDot");
    const label = document.getElementById("backupOverallLabel");
    const subrows = document.getElementById("backupOverallSubrows");

    const DOT_COLOR = { green: "#22c55e", red: "#ef4444", gray: "#9ca3af" };
    dot.style.background = DOT_COLOR[status.overall] || DOT_COLOR.gray;

    if (status.overall === "gray") {
      label.textContent = "No backup destination connected yet";
    } else if (status.overall === "green") {
      label.textContent = "Last changes are backed up";
    } else {
      label.textContent = "Backup pending";
    }

    function buildSubrow(name, entry) {
      const row = document.createElement("div");
      row.style.cssText = "display:flex; align-items:flex-start; gap:8px;";
      const rowDot = document.createElement("span");
      rowDot.style.cssText = `width:7px; height:7px; border-radius:50%; margin-top:5px; flex:0 0 auto; background:${DOT_COLOR[entry.color] || DOT_COLOR.gray};`;
      const textWrap = document.createElement("div");
      const mainLine = document.createElement("div");
      mainLine.style.cssText = "font-size:12.5px; color:var(--text-secondary);";
      mainLine.textContent = `${name}: ${entry.label}`;
      textWrap.appendChild(mainLine);
      if (entry.detail) {
        const detailLine = document.createElement("div");
        detailLine.className = "muted";
        detailLine.style.cssText = "font-size:11.5px; margin-top:2px;";
        detailLine.textContent = entry.detail;
        textWrap.appendChild(detailLine);
      } else if (entry.connected && entry.lastSyncAt) {
        const timeLine = document.createElement("div");
        timeLine.className = "muted";
        timeLine.style.cssText = "font-size:11.5px; margin-top:2px;";
        timeLine.textContent = formatSyncTime(entry.lastSyncAt);
        textWrap.appendChild(timeLine);
      }
      row.appendChild(rowDot);
      row.appendChild(textWrap);
      return row;
    }

    subrows.innerHTML = "";
    subrows.appendChild(buildSubrow("Google Drive", status.drive));
    subrows.appendChild(buildSubrow("Local Backup Folder", status.local));
  });
}

function loadBackupPanel() {
  document.getElementById("regenKeyDisplay").classList.add("hidden");
  refreshDriveSyncUI();
  refreshLocalBackupUI();
  refreshBackupOverallStatus();
  loadStorageUsage();
}

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
  return Math.ceil(bytes / 1024) + " KB";
}

// Reads a File in chunks via its stream, decoding as it goes, and reports
// (bytesLoaded, totalBytes) after every chunk so the UI can show a real
// "X of Y" progress bar instead of blocking until the whole file is read.
async function readFileWithProgress(file, onProgress) {
  const total = file.size;
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let text = "";
  let loaded = 0;

  onProgress(0, total);
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.length;
    text += decoder.decode(value, { stream: true });
    onProgress(loaded, total);
  }
  text += decoder.decode(); // flush any remaining bytes
  onProgress(total, total);
  return text;
}

function loadStorageUsage() {
  // With the "unlimitedStorage" permission, chrome.storage.local is no
  // longer capped at the default ~10MB - it's only bounded by the device's
  // free disk space. There's no meaningful "quota" to show a percentage
  // against anymore, so this just reports how much is currently used and
  // fills the bar relative to a soft visual reference point (not a real
  // ceiling) purely so the bar has some sense of scale.
  const SOFT_REFERENCE_BYTES = 100 * 1024 * 1024; // 100MB - just a visual scale, not an enforced limit
  chrome.storage.local.getBytesInUse(null, (bytesInUse) => {
    if (chrome.runtime.lastError) return;
    const pct = Math.min(100, Math.round((bytesInUse / SOFT_REFERENCE_BYTES) * 1000) / 10);
    const usedMb = (bytesInUse / (1024 * 1024)).toFixed(2);

    const fill = document.getElementById("storageUsageFill");
    const text = document.getElementById("storageUsageText");
    const warning = document.getElementById("storageUsageWarning");
    if (!fill || !text) return;

    fill.style.width = pct + "%";
    fill.style.background = "var(--accent)";
    text.textContent = `${usedMb} MB used (no storage limit)`;
    warning.textContent = "";
  });
}

function bindBackupPanel() {
  document.getElementById("backupPasswordToggle").addEventListener("change", (e) => {
    document.getElementById("backupPasswordFields").classList.toggle("hidden", !e.target.checked);
  });

  document.getElementById("exportAllBtn").addEventListener("click", async () => {
    const usePassword = document.getElementById("backupPasswordToggle").checked;
    const pw1 = document.getElementById("backupPassword").value;
    const pw2 = document.getElementById("backupPasswordConfirm").value;

    if (usePassword) {
      if (!pw1) { await pvlAlert("Enter a backup password, or turn off password protection."); return; }
      if (pw1 !== pw2) { await pvlAlert("Backup passwords don't match."); return; }
    }

    chrome.runtime.sendMessage({ action: "EXPORT_FULL_BACKUP" }, async (res) => {
      if (!res || res.status !== "OK") {
        await pvlAlert("Nothing to export yet.");
        return;
      }

      let fileContents;
      if (usePassword) {
        // Encrypt the whole combined payload with a key derived from the
        // backup password (separate from the Vault Master Password) using
        // the same AES-256-GCM + PBKDF2 the vault itself uses.
        const salt = CryptoEngine.generateSalt();
        const key = await CryptoEngine.deriveMasterKey(pw1, salt, CryptoEngine.MP_ITERATIONS);
        const encryptedPayload = await CryptoEngine.encrypt(res.payload, key);
        fileContents = {
          appName: "PRO SECURITY",
          formatVersion: 2,
          exportedAt: Date.now(),
          encrypted: true,
          salt: Array.from(salt),
          iterations: CryptoEngine.MP_ITERATIONS,
          payload: encryptedPayload
        };
      } else {
        fileContents = res.payload;
      }

      const blob = new Blob([JSON.stringify(fileContents, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const dateStamp = new Date().toISOString().slice(0, 10);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pro-security-backup-${dateStamp}${usePassword ? "-protected" : ""}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      // Tracked so the weekly "you haven't backed up in a while" reminder
      // (background.js) doesn't nag someone who just did this manually.
      chrome.storage.local.set({ lastManualExportAt: Date.now() });

      document.getElementById("backupPassword").value = "";
      document.getElementById("backupPasswordConfirm").value = "";
    });
  });

  document.getElementById("importAllBtn").addEventListener("click", () => {
    document.getElementById("importAllFile").click();
  });

  document.getElementById("importAllFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    const importBtn = document.getElementById("importAllBtn");
    const wrap = document.getElementById("importProgressWrap");
    const fill = document.getElementById("importProgressFill");
    const label = document.getElementById("importProgressText");

    const setProgress = (pct, text) => {
      fill.style.width = Math.max(0, Math.min(100, pct)) + "%";
      label.textContent = text;
    };

    wrap.classList.remove("hidden");
    importBtn.disabled = true;
    setProgress(0, `Reading backup file… 0 KB of ${formatBytes(file.size)}`);

    try {
      // Stream the file in chunks (instead of file.text() in one shot) so we
      // can report real "how much has come in / how much is left" progress
      // for large backups (lots of notes/screenshots) instead of the UI
      // just freezing until the whole file is in memory.
      const text = await readFileWithProgress(file, (loaded, total) => {
        const pct = total ? (loaded / total) * 70 : 0; // reading = first 70% of the bar
        setProgress(pct, `Reading backup file… ${formatBytes(loaded)} of ${formatBytes(total)}`);
      });

      setProgress(75, "Parsing backup file…");
      const fileData = JSON.parse(text);
      let payload = fileData;

      if (fileData && fileData.encrypted) {
        setProgress(75, "Waiting for backup password…");
        const pw = await pvlPrompt("This backup is password-protected. Enter the backup password:", { inputPlaceholder: "Backup password" });
        if (!pw) { wrap.classList.add("hidden"); importBtn.disabled = false; return; }
        try {
          setProgress(80, "Decrypting backup…");
          const salt = new Uint8Array(fileData.salt);
          // Older backup files (formatVersion 2, before this security update)
          // don't have an "iterations" field - they were always encrypted
          // with the pre-upgrade default, so fall back to that.
          const iterations = fileData.iterations || 100000;
          const key = await CryptoEngine.deriveMasterKey(pw, salt, iterations);
          payload = await CryptoEngine.decrypt(fileData.payload, key);
        } catch (err) {
          wrap.classList.add("hidden");
          importBtn.disabled = false;
          await pvlAlert("Wrong backup password, or the file is corrupted.");
          return;
        }
      }

      setProgress(85, "Ready to restore…");
      if (!(await showConfirmModal("This replaces the vault and Browser Lock settings on this device with the selected backup. Vault ke saath Notes bhi backup wali notes se replace hongi, aur PIN band ho jayega (Master Password se unlock karke dobara PIN set karna hoga). Purana vault recovery slot mein rakha jayega. Continue?", { danger: true, okLabel: "Continue" }))) {
        wrap.classList.add("hidden");
        importBtn.disabled = false;
        return;
      }

      setProgress(90, "Restoring vault, notes, and settings…");
      chrome.runtime.sendMessage({ action: "IMPORT_FULL_BACKUP", payload }, async (res) => {
        if (res && res.status === "OK") {
          setProgress(100, `Done — ${formatBytes(file.size)} imported.`);
          await pvlAlert("Backup restored. The dashboard will reload.");
          location.reload();
        } else {
          wrap.classList.add("hidden");
          importBtn.disabled = false;
          await pvlAlert("Import failed: " + (res && res.message ? res.message : "invalid file"));
        }
      });
    } catch (err) {
      wrap.classList.add("hidden");
      importBtn.disabled = false;
      await pvlAlert("This file could not be read. Make sure it's a valid PRO SECURITY backup .json file.");
    }
  });

  // Google Profile is now the only way to establish Drive connectivity.
  // The old standalone Connect/Disconnect controls are intentionally gone.

  document.getElementById("driveAutoSyncToggle").addEventListener("change", (e) => {
    chrome.runtime.sendMessage({ action: "DRIVE_SET_AUTOSYNC", enabled: e.target.checked });
  });

  document.getElementById("driveSyncNowBtn").addEventListener("click", () => {
    const btn = document.getElementById("driveSyncNowBtn");
    btn.disabled = true;
    btn.textContent = "Syncing…";
    chrome.runtime.sendMessage({ action: "DRIVE_SYNC_NOW" }, async (res) => {
      btn.disabled = false;
      btn.innerHTML = `${ICO.refresh} Sync Now`;
      if (!res || res.status === "ERROR" || res.status === "NOT_CONNECTED") {
        await pvlAlert("Sync failed: " + (res && res.message ? res.message : "unknown error"));
      } else if (res.status === "OFFLINE") {
        await pvlAlert("No internet connection right now — this will sync automatically as soon as you're back online.");
      } else if (res.status === "SKIPPED") {
        await pvlAlert(res.message);
      }
      refreshDriveSyncUI();
      refreshBackupOverallStatus();
    });
  });

  document.getElementById("driveRestoreBtn").addEventListener("click", async () => {
    const btn = document.getElementById("driveRestoreBtn");
    if (!(await showConfirmModal("This replaces the vault and Browser Lock settings on this device with the backup stored in Google Drive. Vault ke saath Notes bhi backup wali notes se replace hongi, aur PIN band ho jayega (Master Password se unlock karke dobara PIN set karna hoga). Purana vault recovery slot mein rakha jayega. Continue?", { danger: true, okLabel: "Continue" }))) {
      return;
    }
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "Restoring…";
    chrome.runtime.sendMessage({ action: "DRIVE_RESTORE" }, async (res) => {
      if (res && res.status === "OK") {
        await pvlAlert("Backup restored from Google Drive. The dashboard will reload.");
        location.reload();
        return;
      }
      btn.disabled = false;
      btn.innerHTML = originalHtml;
      await pvlAlert("Restore failed: " + (res && res.message ? res.message : "unknown error"));
    });
  });

  // ---- Local Backup Folder ----
  document.getElementById("localBackupConnectBtn").addEventListener("click", async () => {
    if (!window.showDirectoryPicker) {
      await pvlAlert("Your browser doesn't support choosing a local folder. Update Chrome and try again.");
      return;
    }
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: "proSecurityBackup", mode: "readwrite" });
    } catch (e) {
      return; // user cancelled the picker - nothing to do
    }
    try {
      await LocalBackupFS.setDirHandle(handle);
      const btn = document.getElementById("localBackupConnectBtn");
      btn.disabled = true;
      chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_CONNECT", folderName: handle.name }, (res) => {
        btn.disabled = false;
        if (!res || res.status !== "OK") {
          pvlAlert("Could not connect the folder: " + (res && res.message ? res.message : "unknown error"));
        }
        refreshLocalBackupUI();
        refreshBackupOverallStatus();
      });
    } catch (e) {
      await pvlAlert("Could not connect the folder: " + (e.message || "unknown error"));
    }
  });

  document.getElementById("localBackupDisconnectBtn").addEventListener("click", async () => {
    const ok = await pvlConfirm("Disconnect this local backup folder? The backup file already there is left untouched.");
    if (!ok) return;
    await LocalBackupFS.clearDirHandle();
    chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_DISCONNECT" }, () => { refreshLocalBackupUI(); refreshBackupOverallStatus(); });
  });

  document.getElementById("localBackupAutoSyncToggle").addEventListener("change", (e) => {
    chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_SET_AUTOSYNC", enabled: e.target.checked });
  });

  document.getElementById("localBackupReconnectBtn").addEventListener("click", async () => {
    const btn = document.getElementById("localBackupReconnectBtn");
    btn.disabled = true;
    btn.textContent = "Requesting access…";
    try {
      const dirHandle = await LocalBackupFS.getDirHandle();
      if (!dirHandle) {
        await pvlAlert("The saved folder reference is gone - please use Disconnect, then Connect a folder again.");
        return;
      }
      // Runs inside this click handler, so it's a valid user gesture -
      // requestPermission() can show Chrome's native prompt here, unlike
      // from a timer-triggered background sync.
      const perm = await dirHandle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        await pvlAlert("Access wasn't granted, so backups here are still paused.");
        return;
      }
      await pvlAlert("Access restored. This folder will keep syncing automatically.");
      refreshLocalBackupUI();
      refreshBackupOverallStatus();
    } catch (err) {
      await pvlAlert("Couldn't request access: " + (err && err.message ? err.message : "unknown error"));
    } finally {
      btn.disabled = false;
      btn.innerHTML = `${ICO.refresh} Reconnect Access`;
    }
  });

  // "Change Folder" (shown alongside Reconnect Access once permission has
  // expired) - lets the user point future backups at a different folder
  // instead of just re-granting access to the same one. Reuses the same
  // picker + connect flow as the initial "Choose Folder" button; connecting
  // a new handle simply overwrites the previously stored one.
  document.getElementById("localBackupChangeFolderBtn").addEventListener("click", async () => {
    if (!window.showDirectoryPicker) {
      await pvlAlert("Your browser doesn't support choosing a local folder. Update Chrome and try again.");
      return;
    }
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: "proSecurityBackup", mode: "readwrite" });
    } catch (e) {
      return; // user cancelled the picker - nothing to do
    }
    const btn = document.getElementById("localBackupChangeFolderBtn");
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "Connecting…";
    try {
      await LocalBackupFS.setDirHandle(handle);
      chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_CONNECT", folderName: handle.name }, async (res) => {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
        if (!res || res.status !== "OK") {
          await pvlAlert("Could not connect the folder: " + (res && res.message ? res.message : "unknown error"));
          return;
        }
        refreshLocalBackupUI();
        refreshBackupOverallStatus();
      });
    } catch (e) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
      await pvlAlert("Could not connect the folder: " + (e.message || "unknown error"));
    }
  });

  document.getElementById("localBackupSyncNowBtn").addEventListener("click", () => {
    const btn = document.getElementById("localBackupSyncNowBtn");
    btn.disabled = true;
    btn.textContent = "Syncing…";
    chrome.runtime.sendMessage({ action: "LOCAL_BACKUP_SYNC_NOW" }, async (res) => {
      btn.disabled = false;
      btn.innerHTML = `${ICO.refresh} Sync Now`;
      if (!res || res.status === "ERROR" || res.status === "NOT_CONNECTED") {
        await pvlAlert("Sync failed: " + (res && res.message ? res.message : "unknown error"));
      } else if (res.status === "SKIPPED") {
        await pvlAlert(res.message);
      }
      refreshLocalBackupUI();
      refreshBackupOverallStatus();
    });
  });

  document.getElementById("regenKeyBtn").addEventListener("click", async () => {
    const newKey = generateRecoveryKey();
    const recoveryKeyHash = await sha256(newKey);
    await Store.set({ recoveryKeyHash });

    document.getElementById("regenKeyValue").textContent = newKey;
    document.getElementById("regenKeyDisplay").classList.remove("hidden");
    document.getElementById("regenCopyBtn").innerHTML = `${ICO.clipboard} Copy to Clipboard`;
  });

  document.getElementById("regenCopyBtn").addEventListener("click", () => {
    const key = document.getElementById("regenKeyValue").textContent;
    if (!key) return;
    navigator.clipboard.writeText(key).then(() => {
      document.getElementById("regenCopyBtn").innerHTML = `${ICO.check} Copied!`;
      setTimeout(() => { document.getElementById("regenCopyBtn").innerHTML = `${ICO.clipboard} Copy to Clipboard`; }, 2500);
    });
  });
}

/* ---------------- Activity panel (Vault history + Browser Lock log, merged) ---------------- */

const ACTIVITY_ICONS = { unlock: ICO.check, fail: ICO.cross, autolock: ICO.clock, method_change: ICO.key, auth_method_reset: ICO.cross, history_wiped: ICO.trash, autofill: ICO.key, dashboard_unlock: ICO.check, dashboard_unlock_failed: ICO.cross, dashboard_captcha_failed: ICO.cross, dashboard_captcha_passed: ICO.check, login_added: ICO.plus, login_updated: ICO.pencil, login_deleted: ICO.trash, quick_add_opened: ICO.plus, setting_changed: ICO.key };
const ACTIVITY_LABELS = { unlock: "Browser unlocked", fail: "Browser unlock failed", autolock: "Browser auto-locked", method_change: "Unlock method changed", auth_method_reset: "Browser Lock reset - needs setup again", history_wiped: "Browsing history wiped", dashboard_unlock: "Dashboard opened", dashboard_unlock_failed: "Dashboard access failed", dashboard_captcha_failed: "Dashboard CAPTCHA failed", dashboard_captcha_passed: "Dashboard CAPTCHA verified", login_added: "New login added", login_updated: "Login updated", login_deleted: "Login moved to Trash", quick_add_opened: "Quick Add opened", setting_changed: "Security setting changed" };
function activityLabel(item) { const base=ACTIVITY_LABELS[item.type]||item.type||"Activity"; if(item.title) return `${base}: "${item.title}"`; if(item.method) return `${base} (${item.method === "pin" ? "PIN" : item.method === "password" ? "Master Password" : item.method})`; if(item.setting) return `${base}: ${item.setting}`; if(item.detail) return `${base} — ${item.detail}`; return base; }

async function loadActivityPanel() {
  const timelineEl=document.getElementById("activityTimeline"), recentEl=document.getElementById("recentlyUsedList");
  timelineEl.innerHTML='<p class="muted">Loading activity…</p>'; recentEl.innerHTML='<p class="muted">Loading recently used…</p>';
  const [vaultHistoryRes,lockData,vaultSummary,retentionData]=await Promise.all([
    new Promise(r=>chrome.runtime.sendMessage({action:"GET_VAULT_HISTORY"},r)), Store.get(["activityLog"]),
    new Promise(r=>chrome.runtime.sendMessage({action:"GET_VAULT_SUMMARY"},r)), Store.get(["activityRetentionDays"])
  ]);
  const retentionDays=Number(retentionData.activityRetentionDays ?? 30), lockLog=Array.isArray(lockData.activityLog)?lockData.activityLog:[], vaultHistory=(vaultHistoryRes&&vaultHistoryRes.history)||[];
  const merged=[...lockLog.map(l=>({...l,ts:l.ts,icon:ACTIVITY_ICONS[l.type]||"•",label:activityLabel(l)})),...vaultHistory.map(h=>{
    const kind=h.type||"autofill", itemTypeLabel=h.itemType==="card"?"card":h.itemType==="note"?"note":"login", named=h.title?`${itemTypeLabel} "${h.title}"`:itemTypeLabel;
    const type=kind==="add"?"login_added":kind==="edit"?"login_updated":kind==="delete"?"login_deleted":"autofill";
    const label=kind==="add"?`Added ${named}`:kind==="edit"?`Updated ${named}${h.detail?` — ${h.detail}`:""}`:kind==="delete"?`Moved ${named} to Trash`:`Used "${h.title||h.domain||"login"}" for autofill`;
    return {...h,ts:h.timestamp,type,icon:ACTIVITY_ICONS[type]||ICO.key,label};
  })].sort((a,b)=>b.ts-a.ts);
  const cutoff=retentionDays>0?Date.now()-retentionDays*86400000:0, visible=merged.filter(x=>!cutoff||x.ts>=cutoff);
  document.getElementById("activityTotalCount").textContent=visible.length;
  document.getElementById("activityStatusLabel").textContent="Activity logging active";
  document.getElementById("activityStatusMeta").textContent=`${retentionDays>0?`Auto-delete after ${retentionDays} day${retentionDays===1?"":"s"}`:"Auto-delete disabled"} • Stored locally on this device`;
  if(!vaultSummary||!vaultSummary.isUnlocked) recentEl.innerHTML='<p class="muted">Vault is locked — unlock it to see Recently Used and encrypted vault history.</p>';
  else if(!vaultSummary.recent||!vaultSummary.recent.length) recentEl.innerHTML='<p class="muted">No recently used items yet.</p>';
  else recentEl.innerHTML=vaultSummary.recent.map(r=>{const name=r.title||r.domain||"Untitled";return `<div class="recent-row"><span class="row-icon">${escapeHtml(name.charAt(0).toUpperCase())}</span><span class="title">${escapeHtml(name)}</span><span class="time">${formatTimeAgo(r.timestamp)}</span></div>`}).join("");
  document.getElementById("activityStat-unlocks").textContent=lockLog.filter(l=>l.type==="unlock").length;
  document.getElementById("activityStat-fails").textContent=lockLog.filter(l=>l.type==="fail"||l.type==="dashboard_unlock_failed").length;
  document.getElementById("activityStat-autolocks").textContent=lockLog.filter(l=>l.type==="autolock").length;
  document.getElementById("activityStat-autofills").innerHTML=vaultHistoryRes&&vaultHistoryRes.isUnlocked?vaultHistory.filter(h=>!h.type||h.type==="autofill").length:ICO.padlock;
  timelineEl.innerHTML=visible.length?visible.map(i=>`<div class="recent-row" data-activity-type="${escapeHtml(i.type||"activity")}"><span class="row-icon">${i.icon}</span><span class="title">${escapeHtml(i.label)}</span><span class="time">${formatTime(i.ts)}</span></div>`).join(""): '<p class="muted">No activity in the selected retention period.</p>';
  // The Browser Lock summary cards are live filters, not decorative counters.
  document.querySelectorAll('.activity-stat-card').forEach(btn => btn.classList.remove('active'));
  window.__activityVisible = visible;
}

function filterActivityTimeline(filter, sourceBtn) {
  const timelineEl=document.getElementById('activityTimeline');
  const visible=Array.isArray(window.__activityVisible)?window.__activityVisible:[];
  document.querySelectorAll('.activity-stat-card').forEach(btn => btn.classList.toggle('active', btn===sourceBtn));
  const matches = (item) => {
    if (filter === 'unlock') return item.type === 'unlock' || item.type === 'dashboard_unlock';
    if (filter === 'fail') return item.type === 'fail' || item.type === 'dashboard_unlock_failed' || item.type === 'dashboard_captcha_failed';
    if (filter === 'autofill') return item.type === 'autofill';
    if (filter === 'autolock') return item.type === 'autolock';
    return true;
  };
  const filtered=visible.filter(matches);
  timelineEl.innerHTML=filtered.length?filtered.map(i=>`<div class="recent-row" data-activity-type="${escapeHtml(i.type||"activity")}"><span class="row-icon">${i.icon}</span><span class="title">${escapeHtml(i.label)}</span><span class="time">${formatTime(i.ts)}</span></div>`).join(""): '<p class="muted">No matching activity in the selected retention period.</p>';
  timelineEl.scrollIntoView({behavior:'smooth',block:'nearest'});
}

function bindActivityPanel() {
  document.querySelectorAll('.activity-stat-card').forEach(btn => {
    btn.addEventListener('click', () => filterActivityTimeline(btn.dataset.activityFilter, btn));
  });
  document.getElementById("clearActivityLogBtn").addEventListener("click", async () => {
    if (!(await showConfirmModal("Clear all Activity Logs? This removes Browser Lock, Dashboard access, CAPTCHA, and encrypted Vault activity history. It does not delete saved passwords.", { danger: true, okLabel: "Clear Logs" }))) return;
    await new Promise(r=>chrome.runtime.sendMessage({action:"CLEAR_ACTIVITY_LOG"},r));
    loadActivityPanel();
  });
  document.getElementById("generateReportBtn").addEventListener("click", async () => {
    const btn = document.getElementById("generateReportBtn");
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = "Generating…";
    try {
      await generateSecurityReport();
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
  // The retention period itself lives in the Browser Lock tab's settings
  // iframe (it's a shared setting - it also prunes the encrypted Vault's
  // own history, not just Browser Lock events). Jump the person straight
  // there and flash the row instead of leaving them to hunt for it.
  const retentionChangeBtn = document.getElementById("activityRetentionChangeBtn");
  if (retentionChangeBtn) {
    retentionChangeBtn.addEventListener("click", () => {
      switchPanel("lock");
      setTimeout(() => {
        const frame = document.getElementById("lockFrame");
        if (frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ type: "PVL_SCROLL_TO", id: "activityRetentionRow" }, location.origin);
        }
      }, 150);
    });
  }
}

function markVaultFrameLoaded() {
  const vaultFrame = document.querySelector("#panel-vault iframe");
  if (!vaultFrame) return;
  const setLoaded = () => { vaultFrame.dataset.loaded = "1"; };
  // The iframe may already be fully loaded by the time this script runs
  // (it starts loading as soon as dashboard.html parses the <iframe> tag,
  // which can finish before this script executes) - in that case the
  // "load" event has already fired and a listener added now would never
  // see it, so check readyState directly as well.
  try {
    if (vaultFrame.contentDocument && vaultFrame.contentDocument.readyState === "complete") {
      setLoaded();
    }
  } catch (e) { /* same-origin extension iframe, shouldn't throw, but don't crash init() if it does */ }
  vaultFrame.addEventListener("load", setLoaded);
}

// v2.4.5: the embedded Security settings iframe (#securityFrame) used to
// sit inside a hard-coded 620px box, so once "Security Level" made the
// content taller than that it grew its own internal scrollbar right next
// to the page's real scrollbar. This measures the iframe's actual content
// height (same-origin, so direct DOM access is safe) and sets the iframe's
// own height to match, so it never needs to scroll internally - only the
// dashboard's single outer scrollbar is left.
let securityFrameResizeObserver = null;
let securityFrameResizeRaf = null;
function resizeSecurityFrame() {
  const frame = document.getElementById("securityFrame");
  if (!frame) return;
  const applyHeight = () => {
    try {
      const doc = frame.contentDocument;
      if (!doc || !doc.body) return;
      const height = Math.max(
        doc.documentElement ? doc.documentElement.scrollHeight : 0,
        doc.body.scrollHeight
      );
      // Only touch the DOM if the height actually changed. Re-setting the
      // same value from inside a ResizeObserver callback is what was
      // triggering Chrome's "ResizeObserver loop completed with
      // undelivered notifications" warning (a synchronous resize->
      // callback->resize loop within the same frame).
      const next = height > 0 ? height + "px" : "";
      if (next && frame.style.height !== next) frame.style.height = next;
      // Watch for content that changes size after load (e.g. picking
      // "Custom Security" reveals more rows) so the iframe keeps growing
      // instead of clipping again.
      if (!securityFrameResizeObserver && window.ResizeObserver) {
        securityFrameResizeObserver = new ResizeObserver(() => {
          // Defer to the next animation frame instead of resizing
          // synchronously inside the observer callback - this is what
          // Chrome's loop-detection warning is guarding against.
          if (securityFrameResizeRaf) cancelAnimationFrame(securityFrameResizeRaf);
          securityFrameResizeRaf = requestAnimationFrame(() => {
            securityFrameResizeRaf = null;
            applyHeight();
          });
        });
        securityFrameResizeObserver.observe(doc.body);
      }
    } catch (e) { /* same-origin extension iframe, shouldn't throw */ }
  };
  if (frame.contentDocument && frame.contentDocument.readyState === "complete") applyHeight();
  frame.addEventListener("load", applyHeight);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.dashboardTheme) {
    applyTheme(changes.dashboardTheme.newValue);
  }
  if (area === 'local' && changes.uiDensity) {
    applyDensity(changes.uiDensity.newValue);
  }
});


/* ---------------- Simple Google Profile ---------------- */

function setAccountAvatar(img, fallback, url, letter) {
  if (url) {
    img.src = url;
    img.classList.remove('hidden');
    fallback.classList.add('hidden');
  } else {
    img.removeAttribute('src');
    img.classList.add('hidden');
    fallback.textContent = (letter || 'G').charAt(0).toUpperCase();
    fallback.classList.remove('hidden');
  }
}

function renderGoogleProfile(profile, driveStatus) {
  const connected = !!(profile && profile.email);
  const name = connected ? (profile.name || profile.email.split('@')[0]) : 'Continue with Google';
  const email = connected ? profile.email : '—';
  const picture = connected ? profile.picture : '';
  const letter = name || 'G';

  document.getElementById('accountTriggerName').textContent = name;
  document.getElementById('accountTriggerStatus').textContent = connected ? 'Google Account' : 'Not connected';
  setAccountAvatar(document.getElementById('accountAvatar'), document.getElementById('accountAvatarFallback'), picture, letter);
  setAccountAvatar(document.getElementById('accountModalAvatar'), document.getElementById('accountModalAvatarFallback'), picture, letter);

  document.getElementById('accountDisconnectedView').classList.toggle('hidden', connected);
  document.getElementById('accountConnectedView').classList.toggle('hidden', !connected);
  document.getElementById('accountModalTitle').textContent = connected ? name : 'Google Account';
  document.getElementById('accountModalSubtitle').textContent = connected ? email : 'Connect your Google account and Google Drive backup.';
  document.getElementById('accountNameValue').textContent = name;
  document.getElementById('accountEmailValue').textContent = email;
  document.getElementById('accountDriveValue').textContent = driveStatus && driveStatus.connected ? (driveStatus.needsReconnect ? 'Needs reconnect' : 'Connected') : 'Not connected';
  const syncBtn = document.getElementById('accountSyncBtn');
  if (syncBtn) syncBtn.textContent = connected && driveStatus && driveStatus.needsReconnect ? 'Reconnect Google & Drive' : 'Refresh profile';
}

async function fetchGoogleProfile(interactive = true) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await new Promise((resolve, reject) => {
      chrome.identity.getAuthToken({ interactive }, (t) => {
        if (chrome.runtime.lastError || !t) reject(new Error(chrome.runtime.lastError?.message || 'Google sign-in was cancelled.'));
        else resolve(t);
      });
    });
    const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (!data.email) throw new Error('Google did not return an account email.');
      await new Promise(resolve => chrome.storage.local.set({ googleProfileConnected: true, googleProfileName: data.name || '', googleProfileEmail: data.email, googleProfilePicture: data.picture || '' }, resolve));
      return data;
    }
    lastError = new Error('Google profile could not be loaded.');
    if (res.status !== 401 || attempt !== 0) break;
    await new Promise(resolve => chrome.identity.removeCachedAuthToken({ token }, resolve));
  }
  throw lastError || new Error('Google profile could not be loaded.');
}

async function loadGoogleProfile() {
  const stored = await new Promise(resolve => chrome.storage.local.get(['googleProfileConnected','googleProfileName','googleProfileEmail','googleProfilePicture'], resolve));
  const driveStatus = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_CHECK_CONNECTION' }, resolve));
  let profile = stored.googleProfileConnected && stored.googleProfileEmail ? { name: stored.googleProfileName, email: stored.googleProfileEmail, picture: stored.googleProfilePicture } : null;

  // Drive may already have a valid Google connection, but its cached token
  // does not necessarily include the optional userinfo scopes used by the
  // profile. Never trigger a non-interactive OAuth request just by opening
  // the profile modal: Chrome can return "OAuth2 not granted or revoked"
  // when those scopes have not yet been consented to. Use the Drive account
  // email as a safe lightweight fallback and let "Continue with Google"
  // explicitly request the richer profile interactively.
  if (!profile && driveStatus && driveStatus.connected && driveStatus.email) {
    profile = {
      email: driveStatus.email,
      name: driveStatus.email.split('@')[0],
      picture: ''
    };
    // Drive and the profile use the same Google OAuth identity. Persist the
    // lightweight profile fallback so a dashboard restart does not briefly
    // show the disconnected state when Drive is already connected.
    await new Promise(resolve => chrome.storage.local.set({
      googleProfileConnected: true,
      googleProfileName: profile.name,
      googleProfileEmail: profile.email,
      googleProfilePicture: ''
    }, resolve));
  }
  renderGoogleProfile(profile, driveStatus);
}

function bindGoogleProfile() {
  const modal = document.getElementById('accountModal');
  const open = () => { modal.classList.remove('hidden'); loadGoogleProfile(); };
  const close = () => modal.classList.add('hidden');
  document.getElementById('accountTrigger').addEventListener('click', open);
  document.getElementById('accountModalClose').addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

  document.getElementById('continueGoogleBtn').addEventListener('click', async () => {
    const btn = document.getElementById('continueGoogleBtn');
    btn.disabled = true; btn.textContent = 'Connecting…';
    try {
      const profile = await fetchGoogleProfile(true);
      // Google Profile is the single connection point. Once the user
      // explicitly completes "Continue with Google", connect Drive with
      // the same OAuth identity/token and start the existing encrypted sync.
      const driveResult = await new Promise(resolve =>
        chrome.runtime.sendMessage({ action: 'DRIVE_CONNECT' }, resolve)
      );
      if (!driveResult || driveResult.status !== 'OK') {
        // Keep the profile, but make the failure explicit because cloud
        // backup is intentionally tied to the same Google connection.
        const driveStatus = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_GET_STATUS' }, resolve));
        renderGoogleProfile(profile, driveStatus);
        throw new Error('Google profile connected, but Drive backup could not be connected: ' + (driveResult && driveResult.message ? driveResult.message : 'unknown error'));
      }
      const driveStatus = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_GET_STATUS' }, resolve));
      renderGoogleProfile(profile, driveStatus);
      refreshDriveSyncUI();
      refreshBackupOverallStatus();
      if (driveResult.restored) {
        await pvlAlert('Google connected. Your Drive backup was restored automatically and synced.');
        location.reload();
      }
    } catch (err) {
      await pvlAlert(err.message || 'Could not connect to Google.');
    } finally { btn.disabled = false; btn.textContent = 'Continue with Google'; }
  });

  document.getElementById('accountSyncBtn').addEventListener('click', async () => {
    const btn = document.getElementById('accountSyncBtn');
    btn.disabled = true; btn.textContent = 'Checking…';
    try {
      const before = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_GET_STATUS' }, resolve));
      const reconnect = !!(before && before.needsReconnect);
      const profile = await fetchGoogleProfile(reconnect);
      let driveStatus = before;
      if (reconnect || !before?.connected) {
        const driveResult = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_CONNECT' }, resolve));
        if (!driveResult || driveResult.status !== 'OK') throw new Error(driveResult?.message || 'Google Drive could not be connected.');
        driveStatus = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_CHECK_CONNECTION' }, resolve));
      }
      renderGoogleProfile(profile, driveStatus);
      refreshDriveSyncUI();
      refreshBackupOverallStatus();
    } catch (err) { await pvlAlert(err.message || 'Could not refresh the Google connection.'); }
    finally {
      btn.disabled = false;
      const current = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_GET_STATUS' }, resolve));
      btn.textContent = current && current.needsReconnect ? 'Reconnect Google & Drive' : 'Refresh profile';
    }
  });

  document.getElementById('accountSignOutBtn').addEventListener('click', async () => {
    if (!(await showConfirmModal('Sign out of Google? This also disconnects Google Drive backup because both now use the same Google connection.', { okLabel: 'Sign out' }))) return;
    const driveResult = await new Promise(resolve => chrome.runtime.sendMessage({ action: 'DRIVE_DISCONNECT' }, resolve));
    if (!driveResult || driveResult.status !== 'OK') {
      await pvlAlert('Could not sign out completely: ' + (driveResult && driveResult.message ? driveResult.message : 'Drive disconnect failed.'));
      return;
    }
    await new Promise(resolve => chrome.storage.local.remove(['googleProfileConnected','googleProfileName','googleProfileEmail','googleProfilePicture'], resolve));
    close();
    loadGoogleProfile();
    refreshDriveSyncUI();
    refreshBackupOverallStatus();
  });
}

function showSecurityAccessAlertToast(count) {
  const n = Math.max(1, Number(count) || 0);
  let el = document.getElementById("securityAccessAlertToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "securityAccessAlertToast";
    el.className = "security-access-alert-toast";
    el.setAttribute("role", "status");
    el.innerHTML = `<span class="security-alert-icon">${ICO.warning}</span><span class="security-alert-copy"><strong>Security Alert</strong><span></span></span><button type="button" aria-label="Dismiss">×</button>`;
    document.body.appendChild(el);
    el.querySelector("button").addEventListener("click", () => el.classList.remove("show"));
  }
  el.querySelector(".security-alert-copy span").textContent = `${n} failed access attempt${n === 1 ? "" : "s"} detected before this unlock. No access was granted.`;
  el.classList.remove("show");
  void el.offsetWidth;
  el.classList.add("show");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("show"), 6000);
}

function consumeSecurityAlertFromUrl() {
  const params = new URLSearchParams(location.search);
  const count = Number(params.get("securityAlert") || 0);
  if (count > 0) {
    setTimeout(() => showSecurityAccessAlertToast(count), 300);
    params.delete("securityAlert");
    const clean = location.pathname + (params.toString() ? "?" + params.toString() : "") + location.hash;
    history.replaceState(null, "", clean);
  }
}

(function init() {
  bindNav();
  bindGoogleProfile();
  // Hydrate the Google account chip immediately on dashboard startup.
  // Previously the profile was only loaded after clicking the chip, so a
  // browser/extension restart always displayed the static
  // "Continue with Google / Simple profile" placeholder. This is a
  // local-state/Drive-status read only and never opens an OAuth prompt.
  loadGoogleProfile().catch(() => { /* keep the static fallback UI */ });
  bindLockNowButton();
  bindSettings();
  bindBackupPanel();
  bindActivityPanel();
  consumeSecurityAlertFromUrl();
  loadSettings();
  loadHomeStats();
  renderSubnav("home");
  markVaultFrameLoaded();
  resizeSecurityFrame();
  const yearEl = document.getElementById("footerYear");
  if (yearEl) yearEl.textContent = new Date().getFullYear();
  const versionEl = document.getElementById("aboutVersion");
  if (versionEl) versionEl.textContent = "v" + chrome.runtime.getManifest().version;

  // Deep link support, e.g. dashboard.html#notes opens straight on a panel
  // instead of always landing on Home - used by the popup's Notes shortcuts.
  const hashPanel = (location.hash || "").replace("#", "");
  if (hashPanel && document.getElementById(`panel-${hashPanel}`)) {
    switchPanel(hashPanel);
  }

  // "Add New Login" quick-add from the popup: dashboard.html?action=add
  // lands straight on the Vault tab and tells the Vault iframe to open the
  // Add Credentials form itself (rather than the vault list) - the popup's
  // gate already unlocked the shared session key, so no second prompt here.
  if (new URLSearchParams(location.search).get("action") === "add") {
    switchPanel("vault");
    const vaultFrame = document.querySelector("#panel-vault iframe");
    if (vaultFrame) vaultFrame.src = "vault.html?action=add";
  }
})();
