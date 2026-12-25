/**
 * Onboarding Tour - a lightweight "spotlight" walkthrough, the kind mobile
 * apps show the first time you open them ("tap here", "this is X").
 *
 * Works by drawing a highlighted box (via box-shadow) around a target
 * element plus a tooltip with Back/Next/Skip. Runs automatically the first
 * time the Dashboard is opened, and can be replayed any time from the
 * "🎓 Tour" button in the top bar.
 *
 * Steps only ever target whole panel containers / nav items (never elements
 * *inside* the vault/notes/lock iframes) so the tour never depends on
 * those panels being unlocked or finished loading - it's just pointing at
 * "this tab is where that lives".
 */
const ProTour = (() => {
  const DONE_KEY = "onboardingTourCompleted";
  let steps = [];
  let idx = 0;
  let blockerEl, spotlightEl, tooltipEl;
  let resizeHandler = null;
  let isRunning = false;

  function defaultSteps() {
    return [
      {
        selector: ".top-tabs",
        title: "Welcome to PRO SECURITY",
        text: "Ye aapka main navigation hai — yahan se Password Vault, Notes, Browser Lock, Security, Backup, Trash aur Settings, sab kuch milega."
      },
      {
        panel: "home",
        selector: "#panel-home .card-grid",
        title: "Quick Overview",
        text: "Yahan aapke saved passwords, weak/reused/purane passwords, aur Browser Lock status ka ek nazar mein overview milta hai."
      },
      {
        panel: "home",
        selector: "#accountTrigger",
        title: "Google Profile",
        text: "Profile icon par click karke Continue with Google karein. Google sign-in complete hote hi profile aur Google Drive backup connection ek saath activate ho jata hai — Backup tab mein alag Connect/Disconnect ki zaroorat nahi."
      },
      {
        panel: "vault",
        selector: "#panel-vault",
        title: '<span class="material-symbols-rounded" style="font-size:15px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="7.5" cy="14.5" r="3.3" stroke="currentColor" stroke-width="1.6"/><path d="M9.7 12.3L17.5 4.5M17.5 4.5H14M17.5 4.5V8M15 7L16.5 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span> Password Vault',
        text: "Yahan naye logins save karein, strong passwords generate karein, aur websites pe autofill istemal karein — sab kuch zero-knowledge encryption ke sath. Kisi bhi item pe right-click karke Edit, Duplicate, ya Trash jaise quick actions bhi milte hain."
      },
      {
        panel: "notes",
        selector: "#panel-notes",
        title: "<svg class=\"pn-icon\" viewBox=\"0 0 24 24\" fill=\"none\" xmlns=\"http://www.w3.org/2000/svg\" aria-hidden=\"true\"><circle cx=\"8.5\" cy=\"3.4\" r=\"1\" fill=\"currentColor\"/><circle cx=\"12\" cy=\"3.4\" r=\"1\" fill=\"currentColor\"/><circle cx=\"15.5\" cy=\"3.4\" r=\"1\" fill=\"currentColor\"/><path d=\"M6 5.6C6 4.77157 6.67157 4.1 7.5 4.1H16.5C17.3284 4.1 18 4.77157 18 5.6V19.5C18 20.3284 17.3284 21 16.5 21H7.5C6.67157 21 6 20.3284 6 19.5V5.6Z\" stroke=\"currentColor\" stroke-width=\"1.4\"/><path d=\"M8.75 10.25H15.25\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"/><path d=\"M8.75 13H15.25\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"/><path d=\"M8.75 15.75H12.5\" stroke=\"currentColor\" stroke-width=\"1.3\" stroke-linecap=\"round\"/></svg> Pro Notes",
        text: "Sticky ya Full notes banayein, tags aur folders se organize karein, aur kisi bhi note ko .txt file ke roop mein export bhi kar sakte hain. Saved notes vault key se encrypted hote hain. Popup se ek tap mein bhi note bana sakte hain — vault unlocked ho to woh bhi encrypted save hoga, warna temporarily (browser band hone tak) save hoga."
      },
      {
        panel: "lock",
        selector: "#panel-lock",
        title: '<span class="material-symbols-rounded" style="font-size:15px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3.5l6.5 2.4v5.3c0 4.3-2.7 7.6-6.5 9.3-3.8-1.7-6.5-5-6.5-9.3V5.9L12 3.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg></span> Browser Lock',
        text: "Apna poora browser PIN, password, ya fingerprint se lock karein — bilkul phone lock ki tarah. Ek fixed waqt pe roz khud lock hone ka schedule bhi laga sakte hain, aur ek keyboard shortcut se kahin se bhi turant 'Panic Lock' kar sakte hain."
      },
      {
        panel: "security",
        selector: "#panel-security",
        title: '<span class="material-symbols-rounded" style="font-size:15px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 3.2l6.2 2.3v5c0 4.1-2.6 7.3-6.2 8.9-3.6-1.6-6.2-4.8-6.2-8.9v-5L12 3.2z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><rect x="9.6" y="11.5" width="4.8" height="3.6" rx="0.8" stroke="currentColor" stroke-width="1.3"/><path d="M10.5 11.5v-1.2a1.5 1.5 0 0 1 3 0v1.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></span> Security Dashboard',
        text: "Weak, reused, aur purane passwords check karein, apni overall security score dekhein, aur Recovery Key manage karein."
      },
      {
        panel: "backup",
        selector: "#panel-backup",
        title: '<span class="material-symbols-rounded" style="font-size:15px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 3.5h11l3.5 3.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M7.5 3.5V8.5h7V3.5" stroke="currentColor" stroke-width="1.5"/><path d="M7.5 20v-6h9v6" stroke="currentColor" stroke-width="1.5"/></svg></span> Backup & Restore',
        text: "Apna vault, settings, aur notes ka encrypted backup Google Drive ke sath sync karein. Google Profile ko Continue with Google se connect karte hi Drive backup bhi automatically connect ho jata hai."
      },
      {
        panel: "trash",
        selector: "#panel-trash",
        title: '<span class="material-symbols-rounded" style="font-size:15px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 7h14M9.5 7V5.3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7M9 7v11.5a1.3 1.3 0 0 0 1.3 1.3h3.4A1.3 1.3 0 0 0 15 18.5V7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span> Trash',
        text: "Delete kiya hua koi bhi login ya note yahan 30 din tak rehta hai — ghalti se delete kuch bhi hamesha ke liye nahi hota. Vault aur Notes ke alag folders khol kar restore ya permanently delete kar sakte hain."
      },
      {
        panel: "settings",
        selector: "#panel-settings",
        title: '<span class="material-symbols-rounded" style="font-size:15px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="12" cy="12" r="2.6" stroke="currentColor" stroke-width="1.6"/><path d="M12 3.8v2M12 18.2v2M20.2 12h-2M5.8 12h-2M17.5 6.5l-1.4 1.4M7.9 16.1l-1.4 1.4M17.5 17.5l-1.4-1.4M7.9 7.9L6.5 6.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span> Settings',
        text: "Theme, notification preferences (Security alerts, Backup alerts, Weekly checkup) aur password-expiry reminders — sab yahan customize karein."
      },
      {
        panel: "home",
        selector: "#lockNowBtn",
        title: "Quick Lock",
        text: "Home screen ke bottom-left mein sirf tala icon hai. Is par click karke turant browser lock karein; hover karne par “Lock Browser Now” label nazar aayega."
      }
    ];
  }

  function build() {
    blockerEl = document.createElement("div");
    blockerEl.className = "tour-blocker";

    spotlightEl = document.createElement("div");
    spotlightEl.className = "tour-spotlight";

    tooltipEl = document.createElement("div");
    tooltipEl.className = "tour-tooltip";

    document.body.appendChild(blockerEl);
    document.body.appendChild(spotlightEl);
    document.body.appendChild(tooltipEl);
  }

  function teardown() {
    [blockerEl, spotlightEl, tooltipEl].forEach((el) => el && el.remove());
    blockerEl = spotlightEl = tooltipEl = null;
    if (resizeHandler) {
      window.removeEventListener("resize", resizeHandler);
      resizeHandler = null;
    }
  }

  function positionFor(step) {
    const target = document.querySelector(step.selector);
    if (!target) return null;
    const r = target.getBoundingClientRect();
    const pad = 8;
    return {
      top: Math.max(6, r.top - pad),
      left: Math.max(6, r.left - pad),
      width: r.width + pad * 2,
      height: r.height + pad * 2,
      rectBottom: r.bottom,
      rectTop: r.top,
      rectLeft: r.left,
      rectRight: r.right
    };
  }

  function renderTooltip(step, pos) {
    tooltipEl.innerHTML = `
      <button class="tour-close" id="tourCloseBtn" title="Close tour"><span class="material-symbols-rounded" style="font-size:13px;vertical-align:-2px;"><svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span></button>
      <div class="tour-tooltip-step">Step ${idx + 1} of ${steps.length}</div>
      <div class="tour-tooltip-title">${step.title}</div>
      <div class="tour-tooltip-text">${step.text}</div>
      <div class="tour-tooltip-footer">
        <div class="tour-dots">${steps.map((_, i) => `<span class="tour-dot${i === idx ? " active" : ""}"></span>`).join("")}</div>
        <div class="tour-btn-row">
          ${idx > 0 ? '<button class="tour-btn" id="tourBackBtn">Back</button>' : ""}
          <button class="tour-btn tour-btn-skip" id="tourSkipBtn">Skip</button>
          <button class="tour-btn tour-btn-primary" id="tourNextBtn">${idx === steps.length - 1 ? "Finish" : "Next"}</button>
        </div>
      </div>
    `;

    // Position: below the target if there's room, otherwise above it.
    const ttHeight = tooltipEl.offsetHeight || 160;
    const ttWidth = tooltipEl.offsetWidth || 300;
    let top = pos.rectBottom + 14;
    if (top + ttHeight > window.innerHeight - 10) top = Math.max(10, pos.rectTop - ttHeight - 14);
    let left = pos.rectLeft;
    if (left + ttWidth > window.innerWidth - 10) left = window.innerWidth - ttWidth - 10;
    if (left < 10) left = 10;

    tooltipEl.style.top = top + "px";
    tooltipEl.style.left = left + "px";

    document.getElementById("tourCloseBtn").addEventListener("click", end);
    document.getElementById("tourSkipBtn").addEventListener("click", end);
    document.getElementById("tourNextBtn").addEventListener("click", next);
    const backBtn = document.getElementById("tourBackBtn");
    if (backBtn) backBtn.addEventListener("click", back);
  }

  function reposition() {
    if (!spotlightEl) return;
    const step = steps[idx];
    const pos = positionFor(step);
    if (!pos) return;
    spotlightEl.style.top = pos.top + "px";
    spotlightEl.style.left = pos.left + "px";
    spotlightEl.style.width = pos.width + "px";
    spotlightEl.style.height = pos.height + "px";
    renderTooltip(step, pos);
  }

  function renderStep() {
    const step = steps[idx];
    const switchingPanel = !!(step.panel && typeof window.switchPanel === "function");
    if (switchingPanel) window.switchPanel(step.panel);

    // Panels fade/slide in via a .3s CSS animation when switched to - measure
    // only after that settles, otherwise the spotlight lands on the panel's
    // mid-animation (slightly offset) position instead of its final one.
    const measure = () => {
      const pos = positionFor(step);
      if (!pos) { next(); return; } // target not found - don't get stuck, just skip it
      spotlightEl.style.top = pos.top + "px";
      spotlightEl.style.left = pos.left + "px";
      spotlightEl.style.width = pos.width + "px";
      spotlightEl.style.height = pos.height + "px";
      renderTooltip(step, pos);
    };
    if (switchingPanel) setTimeout(measure, 320);
    else requestAnimationFrame(measure);
  }

  function next() {
    if (idx >= steps.length - 1) { end(true); return; }
    idx++;
    renderStep();
  }

  function back() {
    if (idx <= 0) return;
    idx--;
    renderStep();
  }

  function end(completed) {
    teardown();
    isRunning = false;
    chrome.storage.local.set({ [DONE_KEY]: true });
  }

  function start(customSteps) {
    if (isRunning) return; // already touring - ignore (e.g. auto-start racing a manual click)
    steps = customSteps || defaultSteps();
    idx = 0;
    if (!steps.length) return;
    isRunning = true;
    build();
    resizeHandler = () => reposition();
    window.addEventListener("resize", resizeHandler);
    renderStep();
  }

  async function startIfFirstRun() {
    const stored = await new Promise((resolve) => chrome.storage.local.get([DONE_KEY], resolve));
    if (!stored[DONE_KEY]) {
      // Small delay so the dashboard's own first paint/data-loading settles
      // before we start measuring element positions.
      setTimeout(() => start(), 500);
    }
  }

  return { start, startIfFirstRun };
})();

document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("startTourBtn");
  if (btn) btn.addEventListener("click", () => ProTour.start());
  ProTour.startIfFirstRun();
});
