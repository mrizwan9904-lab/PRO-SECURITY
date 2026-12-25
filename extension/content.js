/**
 * Pro Password Manager - Content Script
 * Injects an in-field icon on login forms for Autofill / Password Generation
 * (opens automatically on focus, like Proton Pass / Bitwarden overlays), and
 * captures newly typed logins to offer Auto-Save / Auto-Update on the next
 * page load.
 */

(function () {
  // Prevent duplicate initialization on SPA pages or accidental reinjection.
  if (window.__PRO_SECURITY_CONTENT_INITIALIZED__) return;
  window.__PRO_SECURITY_CONTENT_INITIALIZED__ = true;

  // All UI this content script shows on the visited page (the in-field
  // icon, the autofill dropdown, and save/update toasts) renders inside a
  // closed Shadow DOM instead of directly in the page's own DOM. Before
  // this, a malicious page's CSS could target the ppm-* class names
  // directly (light-DOM globals, styled via manifest content_scripts.css)
  // to hide, reposition, or overlay this UI - a real clickjacking risk on
  // a password manager's autofill/save prompts. A closed shadow root is
  // opaque to page CSS selectors and to page JS (element.shadowRoot
  // returns null from the page's side), while position:fixed children
  // inside it still position correctly against the viewport as before.
  let __ppmShadowHost = null;
  let __ppmShadowRoot = null;
  let __ppmShadowObserver = null;
  let __ppmShadowRepairQueued = false;
  let __ppmShadowRepairAttempts = 0;
  let __ppmPendingTotpGateToken = null;

  function createShadowHost() {
    const host = document.createElement("div");
    host.id = "pro-security-shadow-host";
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = [
      "all: initial !important", "position: fixed !important", "inset: 0 !important",
      "width: 0 !important", "height: 0 !important", "min-width: 0 !important",
      "min-height: 0 !important", "margin: 0 !important", "padding: 0 !important",
      "border: 0 !important", "display: block !important", "visibility: visible !important",
      "opacity: 1 !important", "pointer-events: auto !important",
      "z-index: 2147483647 !important",
      "--ppm-accent: #D4AF37 !important",
      "--ppm-accent-hover: #E5C158 !important",
      "--ppm-accent-rgb: 212,175,55 !important",
      "--ppm-surface: #0A0A0A !important",
      "--ppm-text: #F5F5F5 !important",
      "--ppm-text-muted: #B8B8B8 !important",
      "--ppm-on-accent: #08110c !important"
    ].join("; ");
    (document.body || document.documentElement).appendChild(host);
    return host;
  }

  function scheduleShadowRepair() {
    if (__ppmShadowRepairQueued) return;
    __ppmShadowRepairQueued = true;
    const delay = Math.min(1000, 25 * Math.pow(2, Math.min(__ppmShadowRepairAttempts, 5)));
    setTimeout(() => {
      __ppmShadowRepairQueued = false;
      if (!__ppmShadowHost || __ppmShadowHost.isConnected) { __ppmShadowRepairAttempts = 0; return; }
      try {
        const parent = document.body || document.documentElement;
        if (!parent) return;
        parent.appendChild(__ppmShadowHost);
        __ppmShadowRepairAttempts = 0;
      } catch (_) {
        __ppmShadowRepairAttempts++;
        scheduleShadowRepair();
      }
    }, delay);
  }

  function getShadowRoot() {
    if (__ppmShadowRoot && __ppmShadowHost && __ppmShadowHost.isConnected) return __ppmShadowRoot;
    if (!__ppmShadowHost) {
      try {
        __ppmShadowHost = createShadowHost();
        if (!__ppmShadowHost || typeof __ppmShadowHost.attachShadow !== "function") {
          __ppmShadowHost = null;
          return null;
        }
        __ppmShadowRoot = __ppmShadowHost.attachShadow({ mode: "closed" });
        if (!__ppmShadowRoot || typeof __ppmShadowRoot.appendChild !== "function") {
          __ppmShadowHost.remove();
          __ppmShadowHost = null;
          __ppmShadowRoot = null;
          return null;
        }
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = chrome.runtime.getURL("content.css");
        __ppmShadowRoot.appendChild(link);
      } catch (error) {
        // Fail closed instead of breaking the rest of the page's content script.
        try { if (__ppmShadowHost && __ppmShadowHost.isConnected) __ppmShadowHost.remove(); } catch (_) {}
        __ppmShadowHost = null;
        __ppmShadowRoot = null;
        console.warn("PRO SECURITY: unable to initialize autofill shadow UI", error);
        return null;
      }

      // The host is intentionally visible to page DOM APIs, so a hostile SPA
      // can remove it. Observe only the host's parent and repair removal; never
      // expose the closed ShadowRoot itself.
      __ppmShadowObserver = new MutationObserver(() => {
        if (__ppmShadowHost && !__ppmShadowHost.isConnected) scheduleShadowRepair();
      });
      const observeTarget = document.documentElement;
      if (observeTarget) __ppmShadowObserver.observe(observeTarget, { childList: true, subtree: true });
    }
    if (__ppmShadowHost && !__ppmShadowHost.isConnected) scheduleShadowRepair();
    return __ppmShadowRoot;
  }

  const PPM_LIGHT_THEMES = new Set(['lightgold', 'orange', 'silver']);
  const PPM_THEMES = {
    gold:       { accent: '#D4AF37', hover: '#E5C158', rgb: '212,175,55' },
    midnight:   { accent: '#3B82F6', hover: '#60A5FA', rgb: '59,130,246' },
    cybergreen: { accent: '#00E676', hover: '#66FFA6', rgb: '0,230,118' },
    purple:     { accent: '#8B5CF6', hover: '#A78BFA', rgb: '139,92,246' },
    red:        { accent: '#DC2626', hover: '#F87171', rgb: '220,38,38' },
    lightgold:  { accent: '#B8952C', hover: '#D4AF37', rgb: '184,149,44' },
    orange:     { accent: '#FF5A1F', hover: '#FF8555', rgb: '255,90,31' },
    silver:     { accent: '#6B7280', hover: '#9CA3AF', rgb: '107,114,128' }
  };

  function applyContentTheme(name) {
    const t = PPM_THEMES[name] || PPM_THEMES.gold;
    const isLight = PPM_LIGHT_THEMES.has(name);
    const surface = isLight ? '#FFFFFF' : '#0A0A0A';
    const text = isLight ? '#18202A' : '#F5F5F5';
    const muted = isLight ? '#596575' : '#B8B8B8';
    const onAccent = isLight ? '#111827' : '#08110c';
    // Keep theme variables on the extension-owned host instead of :root.
    // CSS custom properties inherit across a Shadow boundary, so putting them
    // on documentElement would let the visited page influence our UI.
    const host = __ppmShadowHost || (getShadowRoot(), __ppmShadowHost);
    if (!host) return;
    host.style.setProperty('--ppm-accent', t.accent, 'important');
    host.style.setProperty('--ppm-accent-hover', t.hover, 'important');
    host.style.setProperty('--ppm-accent-rgb', t.rgb, 'important');
    host.style.setProperty('--ppm-surface', surface, 'important');
    host.style.setProperty('--ppm-text', text, 'important');
    host.style.setProperty('--ppm-text-muted', muted, 'important');
    host.style.setProperty('--ppm-on-accent', onAccent, 'important');
  }

  chrome.storage.local.get(['dashboardTheme'], ({ dashboardTheme }) => applyContentTheme(dashboardTheme));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.dashboardTheme) applyContentTheme(changes.dashboardTheme.newValue);
  });
  const PPM_PASS_ATTR = "data-ppm-pass-attached";
  const PPM_USER_ATTR = "data-ppm-user-attached";
  let activeDropdown = null;
  // The last password generated on this page is kept only in memory and only
  // for a short time. This lets a confirmation-password field reuse the exact
  // same generated password without exposing or persisting it to the website.
  let lastGeneratedPassword = null;
  const GENERATED_PASSWORD_TTL_MS = 5 * 60 * 1000;

  function rememberGeneratedPassword(password, sourceInput) {
    if (!password) return;
    lastGeneratedPassword = {
      password: String(password),
      sourceInput,
      form: sourceInput && sourceInput.closest("form"),
      createdAt: Date.now()
    };
  }

  function getReusableGeneratedPassword(targetInput) {
    const item = lastGeneratedPassword;
    if (!item) return null;
    if (Date.now() - item.createdAt > GENERATED_PASSWORD_TTL_MS) {
      lastGeneratedPassword = null;
      return null;
    }
    // Do not offer "use generated" on the same field that created it.
    if (item.sourceInput === targetInput) return null;
    const targetForm = targetInput && targetInput.closest("form");
    // Confirmation fields are normally in the same form. Do not leak the
    // generated value into an unrelated password form on the same page.
    if (item.form !== targetForm) return null; // no-form + no-form is not a match
    return item;
  }

  // -------------------------------------------------------------------------
  // Field detection
  // -------------------------------------------------------------------------

  function isConfidentUsernameField(input) {
    if (!(input instanceof HTMLInputElement)) return false;
    if (input.type === "password" || input.type === "hidden") return false;
    const meta = [
      input.getAttribute("autocomplete"), input.name, input.id,
      input.getAttribute("aria-label"), input.placeholder
    ].filter(Boolean).join(" ");
    // Explicit username/account/email signals only. Never treat arbitrary text
    // controls such as security-question answers, search boxes or profile fields
    // as a username merely because they appear before a password input.
    if (/question|answer|search|captcha|code|otp|token|secret/i.test(meta)) return false;
    // v2.5.38: never treat payment/message fields as username
    // (card/IBAN/account-number/message/compose/search boxes).
    if (/cc-|card|iban|account[-_ ]?(no|number)|payment|message|compose|chat|whatsapp/i.test(meta)) return false;
    if (input.type === "search" || input.type === "number") return false;
    const labelText = (input.labels && input.labels[0] ? input.labels[0].textContent : "") || "";
    const allMeta = meta + " " + labelText;
    if (/cc-|card|iban|payment|message|compose|search/i.test(allMeta)) return false;
    return input.type === "email" || input.getAttribute("autocomplete") === "username" ||
      /(^|[^a-z])(user(name)?|login|email|e-mail|identifier|uname|mobile|phone)([^a-z]|$)/i.test(allMeta);
  }

  function findUsernameField(passwordInput) {
    const form = passwordInput.closest("form") || document;
    const candidates = Array.from(form.querySelectorAll('input:not([type="hidden"])'))
      .filter(el => el !== passwordInput && el.isConnected && isConfidentUsernameField(el));
    const score = (el) => {
      let s = 0;
      if (passwordInput.form && el.form === passwordInput.form) s += 100;
      if (el.compareDocumentPosition(passwordInput) & Node.DOCUMENT_POSITION_FOLLOWING) s += 50;
      const all = Array.from(document.querySelectorAll("input"));
      s -= Math.min(40, Math.abs(all.indexOf(el) - all.indexOf(passwordInput)));
      if (getStableFieldRect(el)) s += 10;
      return s;
    };
    return candidates.sort((a, b) => score(b) - score(a))[0] || null;
  }
  function classifyPasswordField(input) {
    if (!input) return "login";
    const meta = [input.getAttribute("autocomplete"), input.name, input.id,
      input.getAttribute("aria-label"), input.placeholder,
      input.labels && input.labels[0] ? input.labels[0].textContent : ""].filter(Boolean).join(" ");
    if (/current-password/i.test(meta)) return "login";
    if (/new-password|set password|create password|confirm|repeat|re-enter|choose password/i.test(meta)) return "signup";
    const scope = input.closest("form") || document;
    const passes = Array.from(scope.querySelectorAll('input[type="password"]')).filter(isUsablePasswordField);
    const path = (window.location.pathname || "").toLowerCase();
    if (passes.length >= 2 && /sign.?up|register|create|join/.test(path + " " + document.title.toLowerCase())) return "signup";
    if (passes.length >= 2 && passes.some(p => /confirm|repeat|new-password/i.test([p.name,p.id,p.getAttribute("autocomplete")].join(" ")))) return "signup";
    return "login";
  }

  function getPreferredPasswordField(formOrDoc) {
    const fields = Array.from((formOrDoc || document).querySelectorAll('input[type="password"]'))
      .filter(isUsablePasswordField);
    if (!fields.length) return null;
    if (fields.length === 1) return fields[0];
    const newField = fields.find((el) => {
      const meta = [el.name, el.id, el.getAttribute("autocomplete"), el.getAttribute("aria-label"), el.placeholder].filter(Boolean).join(" ");
      return el.getAttribute("autocomplete") === "new-password" || /new|change|create|set|confirm/i.test(meta);
    });
    // On change-password forms, never default to the first field (usually old/current password).
    return newField || fields[fields.length - 1];
  }

  function getStableFieldRect(input) {
    if (!input || !input.isConnected || input.disabled) return null;
    const style = window.getComputedStyle(input);
    const rect = input.getBoundingClientRect();
    // Only touch real, currently rendered controls. Offset checks catch
    // collapsed/zero-width clones that some ASP.NET/mobile layouts keep alive.
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return null;
    if (rect.width < 80 || rect.height < 20 || input.offsetWidth < 80 || input.offsetHeight < 20) return null;
    return { width: rect.width, height: rect.height };
  }

  function isUsablePasswordField(input) {
    // v2.5.38: a password-type field that is really a payment PIN /
    // card field never gets the autofill chip or Generate row.
    const meta = [input.getAttribute("autocomplete"), input.name, input.id,
      input.getAttribute("aria-label"), input.placeholder].filter(Boolean).join(" ");
    if (/cc-|card|iban|payment|transaction[-_ ]?pin|mpin|cvv|cvc|security[-_ ]?code|one[-_ ]?time|otp|passcode|easypaisa|jazzcash/i.test(meta)) return false;
    if (input.getAttribute("autocomplete") === "one-time-code") return false;
    return !!getStableFieldRect(input);
  }

  // Some older pages react badly when any third-party element is added while a
  // login form is being reflowed. Keep a pre-injection size snapshot and
  // immediately roll our overlay back if the host field collapses.
  function rollbackIfFieldCollapsed(input, icon, markerAttr, baseline) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!input.isConnected) { icon.remove(); return; }
      const now = input.getBoundingClientRect();
      const collapsed = !baseline || now.width < 80 || now.height < 20 ||
        now.width < baseline.width * 0.70 || now.height < baseline.height * 0.70;
      if (collapsed) {
        icon.remove();
        input.removeAttribute(markerAttr);
        input.dataset.ppmOverlayBlocked = "true";
      }
    }));
  }

  function findExistingOverlay(fieldId) {
    return fieldId ? getShadowRoot().querySelector(`.ppm-autofill-icon[data-ppm-field-id="${fieldId}"]`) : null;
  }

  function queryAllDeep(selector, root) {
    const out = [];
    const walk = (node) => {
      if (!node || !node.querySelectorAll) return;
      node.querySelectorAll(selector).forEach(el => out.push(el));
      node.querySelectorAll("*").forEach(el => { if (el.shadowRoot) walk(el.shadowRoot); });
    };
    walk(root || document);
    return out;
  }
  function attachFieldOverlay() {
    // IMPORTANT: PRO SECURITY must not modify, wrap, move, resize, clone, or
    // otherwise interfere with website inputs. We only READ the username/
    // password relationship and place one fixed, out-of-flow control beside a
    // real password field. This keeps the host page fully in control of its UI.
    queryAllDeep('input[type="password"]').forEach((passInput) => {
      if (!isUsablePasswordField(passInput)) return;
      const userInput = findUsernameField(passInput); // read-only detection

      if (passInput.dataset.ppmOverlayBlocked === "true") return;
      if (passInput.hasAttribute(PPM_PASS_ATTR) && findExistingOverlay(passInput.dataset.ppmFieldId)) return;

      const fieldId = ensureFieldId(passInput);
      // Remove only our own stale fixed overlay, never any website element.
      getShadowRoot().querySelectorAll(`.ppm-autofill-icon[data-ppm-field-id="${fieldId}"]`).forEach(el => el.remove());

      passInput.setAttribute(PPM_PASS_ATTR, "true");
      const passIcon = createIcon(fieldId);
      passIcon.classList.add("ppm-password-icon");
      positionIconOverInput(passIcon, passInput);
      trackReposition(passIcon, passInput);

      const open = () => openDropdown(userInput, passInput, passIcon);
      passIcon.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        open();
      });
    });
  }

  // Username-first / multi-step sign-in pages often render no password field
  // until after the email step. Offer saved-login selection on those username
  // fields too, without adding a generator or touching unrelated forms.
  function attachUsernameOverlay() {
    queryAllDeep('input:not([type="hidden"]):not([type="password"])').forEach((userInput) => {
      if (!isConfidentUsernameField(userInput) || !getStableFieldRect(userInput)) return;
      const form = userInput.closest("form");
      const scope = form || document;
      if (Array.from(scope.querySelectorAll('input[type="password"]')).some(isUsablePasswordField)) return;
      if (userInput.dataset.ppmOverlayBlocked === "true") return;
      if (userInput.hasAttribute(PPM_USER_ATTR) && findExistingOverlay(userInput.dataset.ppmFieldId)) return;

      const fieldId = ensureFieldId(userInput);
      getShadowRoot().querySelectorAll(`.ppm-autofill-icon[data-ppm-field-id="${fieldId}"]`).forEach(el => el.remove());
      userInput.setAttribute(PPM_USER_ATTR, "true");
      const icon = createIcon(fieldId);
      icon.classList.add("ppm-username-icon");
      positionIconOverInput(icon, userInput);
      trackReposition(icon, userInput);
      icon.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDropdown(userInput, null, icon);
      });
    });
  }

  // -------------------------------------------------------------------------
  // Icon overlay (positioned with `fixed` + getBoundingClientRect so we never
  // touch the host page's own DOM structure/layout)
  // -------------------------------------------------------------------------

  function ensureFieldId(input) {
    if (!input.dataset.ppmFieldId) {
      input.dataset.ppmFieldId = "ppmfield_" + crypto.getRandomValues(new Uint32Array(2)).join("");
    }
    return input.dataset.ppmFieldId;
  }

  function createIcon(fieldId) {
    const icon = document.createElement("button");
    icon.type = "button";
    icon.className = "ppm-autofill-icon";
    if (fieldId) icon.dataset.ppmFieldId = fieldId;
    icon.title = "PRO SECURITY — open saved logins";
    icon.setAttribute("aria-label", "PRO SECURITY saved logins");
    icon.tabIndex = -1;

    // Inline SVG is intentionally used instead of the raster extension logo.
    // It stays crisp on every website and always inherits the active theme.
    icon.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 2.8 19 5.7v5.2c0 4.4-2.8 8.2-7 10.3-4.2-2.1-7-5.9-7-10.3V5.7L12 2.8Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="m8.1 12.1 2.35 2.35 5.25-5.25" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    getShadowRoot().appendChild(icon);
    return icon;
  }

  function positionIconOverInput(icon, input) {
    const rect = input.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      icon.style.display = "none";
      return;
    }
    icon.style.display = "block";
    const rightInset = icon.classList.contains("ppm-password-icon") ? 48 : 30;
    icon.style.top = `${rect.top + rect.height / 2}px`;
    icon.style.left = `${Math.max(rect.left + 6, rect.right - rightInset)}px`;
  }

  function trackReposition(icon, input) {
    const reposition = () => positionIconOverInput(icon, input);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    const ro = new ResizeObserver(reposition);
    ro.observe(input);
    // Periodic fallback for layout shifts we can't otherwise observe.
    // BUGFIX: this interval used to run forever, once per field, and was
    // never cleared even after the field left the page. On SPA sites that
    // repeatedly re-render forms (Gmail, chat apps, dashboards) that meant
    // one permanent 1s interval accumulating per old, already-gone field
    // for the entire lifetime of the tab - a real, growing CPU/battery
    // drain the longer a tab stayed open. Now it self-checks and tears
    // itself down (interval, listeners, ResizeObserver, and the orphaned
    // icon element) the moment its input is no longer in the document.
    const intervalId = setInterval(() => {
      if (!input.isConnected) {
        clearInterval(intervalId);
        window.removeEventListener("scroll", reposition, true);
        window.removeEventListener("resize", reposition);
        ro.disconnect();
        icon.remove();
        return;
      }
      reposition();
    }, 1000);
  }

  // -------------------------------------------------------------------------
  // Dropdown menu (saved logins for this domain + "Generate Password")
  // -------------------------------------------------------------------------

  function closeDropdown() {
    if (activeDropdown) {
      dismissWithFade(activeDropdown, 150);
      activeDropdown = null;
      document.removeEventListener("mousedown", handleOutsideClick, true);
    }
  }

  function handleOutsideClick(e) {
    // With a closed Shadow DOM, e.target on a document-level listener is
    // retargeted to the shadow host for anything that happened inside the
    // shadow tree - so a plain activeDropdown.contains(e.target) check
    // would wrongly treat every click inside the dropdown itself as an
    // "outside" click. composedPath() gives the real, un-retargeted path
    // (our own script has access into the shadow tree it created), so use
    // that instead.
    const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
    if (activeDropdown && !path.includes(activeDropdown)) closeDropdown();
  }

  function openDropdown(userInput, passInput, anchorIcon) {
    if (activeDropdown && activeDropdown.dataset.anchor === anchorIcon.dataset.ppmId) return;
    closeDropdown();
    if (!anchorIcon.dataset.ppmId) anchorIcon.dataset.ppmId = "ppm_" + crypto.getRandomValues(new Uint32Array(2)).join("");

    const menu = document.createElement("div");
    menu.className = "ppm-dropdown";
    menu.dataset.anchor = anchorIcon.dataset.ppmId;
    const rect = anchorIcon.getBoundingClientRect();
    const menuH = 320;
    menu.style.top = `${rect.bottom + menuH > window.innerHeight && rect.top > menuH ? rect.top - menuH : rect.bottom + 6}px`;
    menu.style.left = `${Math.min(Math.max(8, rect.left - 220), Math.max(8, window.innerWidth - 268))}px`;
    menu.innerHTML = `<div class="ppm-dropdown-header">Pro Password Manager</div><div class="ppm-dropdown-body">Loading...</div>`;
    getShadowRoot().appendChild(menu);
    activeDropdown = menu;
    setTimeout(() => document.addEventListener("mousedown", handleOutsideClick, true), 0);

    chrome.runtime.sendMessage(
      { action: "GET_LOGIN_LIST_FOR_DOMAIN", domain: window.location.hostname },
      (response) => renderDropdownBody(menu, response, userInput, passInput)
    );
  }

  function renderDropdownBody(menu, response, userInput, passInput) {
    const body = menu.querySelector(".ppm-dropdown-body");
    if (!body) return; // dropdown may have been closed while we were waiting
    body.innerHTML = "";

    if (response && response.status === "FIREWALL") {
      // PRO SECURITY Firewall refused to hand credentials to this page.
      const why = response.reason === "INSECURE_PAGE" ? "This page is not secure (http://), so autofill is turned off."
        : response.reason === "BLOCKLIST" ? "This site is on your Firewall block list."
        : "Autofill was blocked by the PRO SECURITY Firewall.";
      body.innerHTML = `<div class="ppm-dropdown-empty">${escapeHtml(why)}</div>`;
      if (passInput) appendGenerateRow(body, passInput);
    } else if (!response || response.status === "LOCKED") {
      renderInlinePinUnlock(body, userInput, passInput, menu, response && response.pinLength);
      if (passInput) appendGenerateRow(body, passInput);
    } else if (response.items && response.items.length > 0) {
      response.items.forEach((item) => {
        const row = document.createElement("div");
        row.className = "ppm-dropdown-item";
        const ageLabel = item.passwordUpdatedAt ? `<span class="ppm-item-age">${formatRelativeAgeShort(item.passwordUpdatedAt)}</span>` : "";
        row.innerHTML = `<span class="ppm-item-title">${escapeHtml(item.title)}</span><span class="ppm-item-sub">${escapeHtml(item.username || "")}</span>${ageLabel}`;
        row.addEventListener("mousedown", (e) => {
          e.preventDefault();
          chrome.runtime.sendMessage({ action: "GET_LOGIN_SECRET", id: item.id, domain: window.location.hostname }, (secret) => {
            if (secret && secret.status === "OK") {
              const freshUser = passInput ? findUsernameField(passInput) : userInput;
              if (freshUser && freshUser.isConnected && isConfidentUsernameField(freshUser)) fillField(freshUser, secret.username);
              else if (userInput && userInput.isConnected && isConfidentUsernameField(userInput)) fillField(userInput, secret.username);
              if (passInput && passInput.isConnected) fillField(passInput, secret.password);
              if (secret.username) { __ppmLastUsername = secret.username; __ppmLastUsernameAt = Date.now(); }
            }
            closeDropdown();
          });
        });
        body.appendChild(row);
      });
      if (passInput) appendGenerateRow(body, passInput);
    } else {
      body.innerHTML = `<div class="ppm-dropdown-empty">No saved login found for this site.</div>`;
      if (passInput) appendGenerateRow(body, passInput);
    }
  }

  // Small self-contained icon set for the injected page UI. Kept local
  // (rather than pulling in icons.js) because this file runs as a content
  // script on every webpage with no access to the extension's other pages.
  const CS_ICON = {
    dice: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" stroke="currentColor" stroke-width="1.6"/><circle cx="8.3" cy="8.3" r="1.15" fill="currentColor"/><circle cx="15.7" cy="8.3" r="1.15" fill="currentColor"/><circle cx="12" cy="12" r="1.15" fill="currentColor"/><circle cx="8.3" cy="15.7" r="1.15" fill="currentColor"/><circle cx="15.7" cy="15.7" r="1.15" fill="currentColor"/></svg>',
    lock: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="5.5" y="10.5" width="13" height="9" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="15" r="1.3" fill="currentColor"/></svg>',
    key: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="7.5" cy="14.5" r="3.3" stroke="currentColor" stroke-width="1.6"/><path d="M9.7 12.3L17.5 4.5M17.5 4.5H14M17.5 4.5V8M15 7L16.5 8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    save: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M5 3.5h11l3.5 3.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M7.5 3.5V8.5h7V3.5" stroke="currentColor" stroke-width="1.5"/><path d="M7.5 20v-6h9v6" stroke="currentColor" stroke-width="1.5"/></svg>',
    refresh: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4.5 9.5A8 8 0 1 1 4 15" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M4.5 4.5v5h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    plus: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M12 4.5v15M4.5 12h15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    close: '<svg class="icon-svg" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
  };

  function detectPasswordLengthLimit(input) {
    // Only trust explicit HTML constraints. CSS width/size is not a password
    // limit, and guessing from it could generate a password the site rejects.
    const candidates = [
      Number(input && input.maxLength),
      Number(input && input.getAttribute && input.getAttribute("maxlength")),
      Number(input && input.getAttribute && input.getAttribute("data-maxlength"))
    ].filter(n => Number.isFinite(n) && n > 0 && n <= 256);
    return candidates.length ? Math.min(...candidates) : null;
  }

  function appendGenerateRow(body, passInput) {
    if (classifyPasswordField(passInput) !== "signup") return; // Generate sirf signup Set/Repeat par
    const reusable = getReusableGeneratedPassword(passInput);
    if (reusable) {
      const targetMax = detectPasswordLengthLimit(passInput);
      const canReuse = !targetMax || reusable.password.length <= targetMax;
      if (canReuse) {
        const reuseRow = document.createElement("div");
        reuseRow.className = "ppm-dropdown-item ppm-dropdown-action ppm-reuse-generated";
        reuseRow.innerHTML = `<span class="ppm-icon-inline">${CS_ICON.key}</span><span>Use generated password</span>`;
        reuseRow.title = "Fill this confirmation field with the password you just generated.";
        reuseRow.addEventListener("mousedown", (e) => {
          e.preventDefault();
          fillField(passInput, reusable.password);
          closeDropdown();
        });
        body.appendChild(reuseRow);
      }
    }

    const maxLength = detectPasswordLengthLimit(passInput);
    const requestedLength = Math.min(64, Math.max(12, maxLength || 18));

    // Keep both generators available, but use compact side-by-side buttons so
    // the inline menu stays small and does not cover the website form.
    const generatorBar = document.createElement("div");
    generatorBar.className = "ppm-generator-bar";

    const makeGeneratorButton = (mode, label, icon, action, title) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ppm-generator-btn ppm-generator-btn-" + mode;
      button.innerHTML = `<span class="ppm-icon-inline">${icon}</span><span>${label}</span>`;
      button.title = title;
      button.setAttribute("aria-label", title);
      button.addEventListener("mousedown", (e) => {
        e.preventDefault();
        chrome.runtime.sendMessage({ action, options: { length: requestedLength } }, (res) => {
          if (res && res.password) {
            rememberGeneratedPassword(res.password, passInput);
            fillField(passInput, res.password);
          }
          closeDropdown();
        });
      });
      return button;
    };

    generatorBar.appendChild(makeGeneratorButton(
      "random",
      "Random",
      CS_ICON.dice,
      "GENERATE_PASSWORD",
      maxLength
        ? `Generate a random password exactly ${maxLength} characters long.`
        : "Generate an 18-character random password with uppercase, lowercase, numbers and symbols."
    ));
    generatorBar.appendChild(makeGeneratorButton(
      "passphrase",
      "Passphrase",
      CS_ICON.key,
      "GENERATE_PASSPHRASE",
      maxLength
        ? `Generate a memorable passphrase up to ${maxLength} characters long.`
        : "Generate a memorable word-based passphrase with uppercase, lowercase, numbers and symbols."
    ));
    body.appendChild(generatorBar);

  }

  // Instead of just saying "locked, go open the extension", let the person
  // type their PIN right here and unlock in place - no context switch needed.
  // Never collect a vault PIN inside an untrusted webpage. The page only gets a
  // button that opens an extension-owned popup; credentials stay in the extension origin.
  function renderInlinePinUnlock(body, userInput, passInput, menu, pinLength) {
    body.innerHTML = `
      <div class="ppm-inline-unlock">
        <div class="ppm-dropdown-empty"><span class="ppm-icon-inline">${CS_ICON.lock}</span> Vault locked</div>
        <button class="ppm-pin-btn">Unlock securely</button>
        <div class="ppm-pin-msg">Authentication opens in a protected PRO SECURITY window.</div>
      </div>
    `;
    const unlockBtn = body.querySelector(".ppm-pin-btn");
    unlockBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      chrome.runtime.sendMessage({ action: "OPEN_VAULT_UNLOCK_GATE", domain: window.location.hostname });
      closeDropdown();
    });
  }

  function fillField(input, value) {
    if (!input || value === undefined || value === null) return false;

    const valueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, "value"
    )?.set;
    if (valueSetter) valueSetter.call(input, String(value));
    else input.value = String(value);

    // Notify native validation, ASP.NET/jQuery validation, and React/Vue/Angular
    // controlled inputs. Some sites only revalidate after blur/keyup.
    const events = [
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: null }),
      new Event("change", { bubbles: true }),
      new KeyboardEvent("keyup", { bubbles: true, key: "End", code: "End" })
    ];
    for (const event of events) {
      try { input.dispatchEvent(event); } catch (_) {}
    }

    // A second microtask gives framework listeners time to observe the value
    // before the final change/blur notification.
    queueMicrotask(() => {
      if (!input.isConnected) return;
      try { input.dispatchEvent(new Event("input", { bubbles: true })); } catch (_) {}
      try { input.dispatchEvent(new Event("change", { bubbles: true })); } catch (_) {}
    });
    return true;
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }

  // Short "Xd/Xmo/Xy ago" label for the autofill dropdown row - lets the
  // person tell two same-username entries apart at a glance when a site has
  // more than one saved login (see PRO-SECURITY README v1.5.6).
  function formatRelativeAgeShort(timestamp) {
    const diffMs = Date.now() - timestamp;
    const day = 24 * 60 * 60 * 1000;
    if (diffMs < day) return "today";
    const days = Math.floor(diffMs / day);
    if (days < 30) return `${days}d`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo`;
    return `${Math.floor(months / 12)}y`;
  }

  // -------------------------------------------------------------------------
  // Auto-Save / Auto-Update capture. Two capture paths, because many modern
  // sites (MEGA included) are single-page apps that log in via JS/fetch and
  // never fire a native <form> "submit" event:
  //   1) A real form submit event (works on classic sites).
  //   2) A click on anything that looks like a submit/login button, captured
  //      just before the click is handled by the page's own JS.
  // Either way we just stash the typed username+password; the page usually
  // navigates or re-renders right after, so we show the save prompt on the
  // NEXT matching page load instead of trying to show it mid-navigation.
  // -------------------------------------------------------------------------

  // Last username/email typed on this page. Multi-step logins (Google,
  // Microsoft, MEGA...) remove the username field before the password step, so
  // the value has to be remembered in memory (never written to page storage).
  let __ppmLastUsernameAt = 0;
  let __ppmLastUsername = "";
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el instanceof HTMLInputElement && el.value && isConfidentUsernameField(el)) {
      __ppmLastUsername = el.value; __ppmLastUsernameAt = Date.now();
    }
  }, true);

  // Decide from the form's own attributes only. The previous version also
  // searched form.innerText, so any login form containing a "Forgot password?"
  // link matched "forgot password" and was silently never offered for saving;
  // forms without a <form> element (single-page apps) had no hint text at all
  // and were rejected unless they set autocomplete="current-password".
  async function isAutoSaveAllowed(password) {
    if (!password) return false;
    try {
      const data = await chrome.storage.local.get(["autoSaveEnabled"]);
      if (data.autoSaveEnabled === false) return false;
    } catch (_) {}
    return true;
  }

  function looksLikePasswordChangeForm(passInput) {
    const form = passInput && passInput.form;
    const attrs = form
      ? [form.getAttribute("action"), form.getAttribute("name"), form.id].filter(Boolean).join(" ").toLowerCase()
      : "";
    const path = (window.location.pathname || "").toLowerCase();
    const re = /change.?password|reset.?password|forgot.?password|new.?password/;
    return re.test(attrs) || re.test(path);
  }

  async function stashFromPasswordField(passInput, snapshot) {
    // Read the values NOW (or use the snapshot taken synchronously at click/
    // submit time): by the time an async check finishes, many pages have
    // already cleared or removed the fields.
    const snap = snapshot || (() => {
      const userInput = findUsernameField(passInput);
      return { username: userInput ? userInput.value : "", password: passInput.value };
    })();
    if (!(await isAutoSaveAllowed(snap.password))) return;
    if (looksLikePasswordChangeForm(passInput)) return;
    const username = snap.username || (Date.now() - __ppmLastUsernameAt < 10*60*1000 ? __ppmLastUsername : "") || "";
    chrome.runtime.sendMessage({
      action: "STASH_PENDING_SAVE",
      data: {
        url: window.location.origin + window.location.pathname,
        username,
        password: snap.password
      }
    }, () => { void chrome.runtime.lastError; });

    // Many modern login forms (Gmail, Facebook, Instagram, banking apps, etc.)
    // are single-page apps that never trigger a real page navigation after
    // login - they just swap DOM content via JS. checkForPendingSaveToast()
    // normally only runs once at page-load (see "Boot" below), so on those
    // sites it would run BEFORE the password was even typed and the save
    // toast would never appear. To cover this case, also re-check a couple
    // of seconds after the stash, directly on the current page, giving the
    // SPA time to finish its own login/redirect logic first.
    setTimeout(checkForPendingSaveToast, 2500);
    setTimeout(checkForPendingSaveToast, 7000); // slow logins / redirects
  }

  function snapshotFields(passInput) {
    const userInput = findUsernameField(passInput);
    return { username: userInput ? userInput.value : "", password: passInput.value };
  }

  document.addEventListener(
    "submit",
    (e) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      const passInput = getPreferredPasswordField(form);
      if (passInput && passInput.value) stashFromPasswordField(passInput, snapshotFields(passInput));
    },
    true
  );

  document.addEventListener(
    "click",
    (e) => {
      const target = e.target.closest('button, input[type="submit"], input[type="button"], [role="button"]');
      if (!target) return;
      const looksLikeSubmit =
        target.type === "submit" ||
        /log ?in|sign ?in|sign ?up|create account|register|join|submit|continue|next|verify|confirm|لاگ ان|داخل/i.test(target.textContent || target.value || "");
      if (!looksLikeSubmit) return;

      const container = target.closest("form") || target.closest("div,section,main") || document;
      const passInput = getPreferredPasswordField(container);
      if (passInput && passInput.value) {
        // Snapshot synchronously (capture phase, before the page's own click
        // handler can clear or remove the fields).
        stashFromPasswordField(passInput, snapshotFields(passInput));
      }
    },
    true
  );

  // Extra safety net: pressing Enter inside the password (or username) field
  // submits most login forms even without a button click ever firing.
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Enter") return;
      const active = document.activeElement;
      if (!(active instanceof HTMLInputElement)) return;
      if (active.type !== "password" && active.type !== "email" && active.type !== "text") return;
      const form = active.closest("form") || document;
      const passInput = getPreferredPasswordField(form);
      if (passInput && passInput.value) {
        stashFromPasswordField(passInput, snapshotFields(passInput));
      }
    },
    true
  );

  function checkForPendingSaveToast() {
    chrome.runtime.sendMessage(
      { action: "GET_PENDING_SAVE_FOR_DOMAIN", domain: window.location.hostname },
      (response) => {
        void chrome.runtime.lastError;
        if (!response || !response.found) return;
        chrome.runtime.sendMessage(
          {
            action: "CHECK_EXISTING_LOGIN",
            domain: window.location.hostname,
            username: response.candidate.username,
            password: response.candidate.password
          },
          (match) => {
            void chrome.runtime.lastError;
            // Password-change pages often have no username field. If this site
            // has exactly one saved account, reuse that account identity for an
            // update prompt instead of saving an arbitrary text field as username.
            if ((!response.candidate.username || !String(response.candidate.username).trim()) && match && match.soleUsername) {
              response.candidate.username = match.soleUsername;
              match.exists = true;
              match.matchId = match.soleMatchId;
              match.samePassword = Boolean(match.soleSamePassword);
            }
            // If this exact credential is already saved, silently clear the
            // pending candidate. Otherwise always explain the available action.
            if (match && match.exists && match.samePassword) {
              chrome.runtime.sendMessage({ action: "DISMISS_PENDING_SAVE" });
              return;
            }
            showSaveToast(response.candidate, match || { exists: false, domainExists: false });
          }
        );
      }
    );
  }

  function dismissWithFade(el, duration = 200) {
    if (!el || !el.isConnected) return;
    el.classList.add("ppm-closing");
    setTimeout(() => el.remove(), duration);
  }

  function setToastBusy(toast, text) {
    toast.querySelectorAll("button").forEach(b => b.disabled = true);
    const textEl = toast.querySelector(".ppm-toast-text");
    if (textEl) textEl.innerHTML = text;
  }

  // v2.5.5: a Save tapped while the vault is locked asks for the PIN/Master
  // Password ONCE (the extension-owned unlock gate) and then completes this
  // exact save automatically when VAULT_UNLOCKED arrives - previously it
  // just said "unlock first, then try again", the toast timed out, and the
  // captured login was never saved. While unlocked, Save never prompts.
  let pendingToastRetry = null;
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.action !== "VAULT_UNLOCKED" || !pendingToastRetry) return;
    const retry = pendingToastRetry;
    pendingToastRetry = null;
    if (retry.toast && retry.toast.isConnected) {
      toastAction(retry.toast, retry.action, retry.payload, retry.successText, true);
    }
  });

  function toastAction(toast, action, payload, successText, isRetryAfterUnlock = false) {
    setToastBusy(toast, `<span class="ppm-icon-inline">${CS_ICON.lock}</span> Saving securely…`);
    chrome.runtime.sendMessage({ action, ...payload }, (res) => {
      if (res && res.status === "SAVED") {
        const textEl = toast.querySelector(".ppm-toast-text");
        if (textEl) textEl.innerHTML = `<span class="ppm-icon-inline">${CS_ICON.save}</span> ${successText}`;
        setTimeout(() => dismissWithFade(toast), 700);
      } else if (res && res.status === "LOCKED" && !isRetryAfterUnlock) {
        const textEl = toast.querySelector(".ppm-toast-text");
        if (textEl) textEl.innerHTML = `<span class="ppm-icon-inline">${CS_ICON.lock}</span> Vault is locked — enter your PIN once and this will save automatically.`;
        // Keep the toast (and the captured login) alive while the unlock
        // gate is open instead of letting the 30s auto-dismiss drop it.
        if (toast._ppmDismissTimer) clearTimeout(toast._ppmDismissTimer);
        pendingToastRetry = { toast, action, payload, successText };
        chrome.runtime.sendMessage({ action: "OPEN_VAULT_UNLOCK_GATE", domain: window.location.hostname }, () => { void chrome.runtime.lastError; });
      } else if (res && res.status === "LOCKED") {
        const textEl = toast.querySelector(".ppm-toast-text");
        if (textEl) textEl.innerHTML = `<span class="ppm-icon-inline">${CS_ICON.lock}</span> Unlock the vault first, then try again.`;
        toast.querySelectorAll("button").forEach(b => b.disabled = false);
        toast._ppmDismissTimer = setTimeout(() => dismissWithFade(toast), 30000);
      } else {
        const textEl = toast.querySelector(".ppm-toast-text");
        if (textEl) textEl.textContent = "Could not save this password. Please try again.";
        toast.querySelectorAll("button").forEach(b => b.disabled = false);
      }
    });
  }

  function showSaveToast(candidate, match) {
    const shadow = getShadowRoot();
    if (!shadow) return; // shadow UI could not be created on this page
    if (shadow.querySelector(".ppm-save-toast")) return;
    const toast = document.createElement("div");
    toast.className = "ppm-save-toast";
    const exactUserMatch = Boolean(match && match.exists && match.matchId);
    const sameSite = Boolean(match && match.domainExists);
    let message;
    if (exactUserMatch) {
      message = `<span class="ppm-icon-inline">${CS_ICON.key}</span> Password changed for <b>${escapeHtml(candidate.username || "this login")}</b>. Choose what to do.`;
      toast.innerHTML = `
        <div class="ppm-toast-title">Password changed</div>
        <div class="ppm-toast-text">${message}</div>
        <div class="ppm-toast-actions ppm-toast-actions-labeled">
          <button class="ppm-toast-save ppm-btn-update" title="Replace the old saved password"><span class="ppm-btn-icon">${CS_ICON.refresh}</span><span>Update password</span></button>
          <button class="ppm-toast-saveasnew" title="Keep the old login and add this one separately"><span class="ppm-btn-icon">${CS_ICON.plus}</span><span>Save as new</span></button>
          <button class="ppm-toast-dismiss ppm-btn-cancel" title="Do not save now"><span class="ppm-btn-icon">${CS_ICON.close}</span><span>Not now</span></button>
        </div>`;
      toast.querySelector(".ppm-toast-save").addEventListener("click", () =>
        toastAction(toast, "UPDATE_EXISTING_LOGIN", { data: candidate, targetId: match.matchId }, "Saved password updated.")
      );
    } else if (sameSite) {
      message = `<span class="ppm-icon-inline">${CS_ICON.key}</span> A saved login already exists for this website, but this appears to be a different account.`;
      toast.innerHTML = `
        <div class="ppm-toast-title">Existing website found</div>
        <div class="ppm-toast-text">${message}</div>
        <div class="ppm-toast-actions ppm-toast-actions-labeled">
          <button class="ppm-toast-save ppm-btn-new" title="Keep existing logins and add this account"><span class="ppm-btn-icon">${CS_ICON.plus}</span><span>Save as new</span></button>
          <button class="ppm-toast-dismiss ppm-btn-cancel"><span class="ppm-btn-icon">${CS_ICON.close}</span><span>Not now</span></button>
        </div>`;
      toast.querySelector(".ppm-toast-save").addEventListener("click", () =>
        toastAction(toast, "SAVE_AS_NEW_LOGIN", { data: candidate }, "New login saved.")
      );
    } else {
      message = `<span class="ppm-icon-inline">${CS_ICON.key}</span> Save a new password for <b>${escapeHtml(candidate.username || "this login")}</b>?`;
      toast.innerHTML = `
        <div class="ppm-toast-title">New password detected</div>
        <div class="ppm-toast-text">${message}</div>
        <div class="ppm-toast-actions ppm-toast-actions-labeled">
          <button class="ppm-toast-save ppm-btn-new"><span class="ppm-btn-icon">${CS_ICON.save}</span><span>Save password</span></button>
          <button class="ppm-toast-dismiss ppm-btn-cancel"><span class="ppm-btn-icon">${CS_ICON.close}</span><span>Not now</span></button>
        </div>`;
      toast.querySelector(".ppm-toast-save").addEventListener("click", () =>
        toastAction(toast, "SAVE_AS_NEW_LOGIN", { data: candidate }, "Password saved.")
      );
    }
    shadow.appendChild(toast);
    toast.querySelector(".ppm-toast-dismiss").addEventListener("click", () => {
      if (pendingToastRetry && pendingToastRetry.toast === toast) pendingToastRetry = null;
      chrome.runtime.sendMessage({ action: "DISMISS_PENDING_SAVE" });
      dismissWithFade(toast);
    });
    toast._ppmDismissTimer = setTimeout(() => { chrome.runtime.sendMessage({ action: "DISMISS_PENDING_SAVE" }); dismissWithFade(toast); }, 30000);
  }

  // -------------------------------------------------------------------------
  // 2FA / OTP field autofill
  //
  // Covers three patterns, from most to least common in the wild:
  //   1) A single plain input for the code - by far the most common pattern
  //      on real sites (name/id/placeholder/aria-label/nearby label text
  //      mentions "otp", "2fa", "verification code", "authenticator", etc).
  //      The old version of this only matched autocomplete="one-time-code",
  //      which almost no real sites actually set - that's why it mostly
  //      wasn't showing up.
  //   2) A row of individual 1-character boxes (MEGA, GitHub, many banks).
  //   3) autocomplete="one-time-code" (the modern standard, still checked,
  //      just no longer the *only* thing checked).
  // This is a heuristic, so it can occasionally show the icon on a field
  // that isn't actually a 2FA field - the failure mode there is harmless
  // (clicking it just reports no matching saved code), so it's tuned to
  // favor catching real OTP fields over avoiding rare false positives.
  // Filling a code is treated as sensitive as copying one, so it's gated
  // behind the same PIN/Master-Password re-verification, via a small
  // dedicated popup window rather than injecting a password field into an
  // arbitrary page.
  // -------------------------------------------------------------------------

  const PPM_OTP_ATTR = "data-ppm-otp-attached";
  const OTP_KEYWORD_RE = /otp|2fa|totp|one[-_]?time|verif(y|ication)|auth(entic)?(ator)?|security[-_ ]?code|passcode|token|mfa/i;

  function textLooksLikeOtp(el) {
    const attrs = [el.id, el.name, el.placeholder, el.getAttribute("aria-label"), el.className]
      .filter(Boolean).join(" ");
    if (OTP_KEYWORD_RE.test(attrs)) return true;

    // Check an associated <label for="id">, a wrapping <label>, or the
    // nearest heading/paragraph above the field - covers markup like
    // "Enter the 6-digit code from your authenticator app" with a plain,
    // unlabeled <input> right below it.
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label && OTP_KEYWORD_RE.test(label.textContent || "")) return true;
    }
    const wrappingLabel = el.closest("label");
    if (wrappingLabel && OTP_KEYWORD_RE.test(wrappingLabel.textContent || "")) return true;

    let node = el;
    for (let i = 0; i < 4 && node; i++) {
      node = node.parentElement;
      if (!node) break;
      const heading = node.querySelector("h1, h2, h3, label, p");
      if (heading && OTP_KEYWORD_RE.test(heading.textContent || "")) return true;
    }
    return false;
  }

  function findOtpTargets() {
    const targets = [];
    const seenAnchors = new Set();

    // --- Pattern 1 & 3: single input, either the modern autocomplete
    // standard or a keyword match on its own attributes/label/context. ---
    document.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input[type="password"], input:not([type])').forEach((input) => {
      if (input.hasAttribute(PPM_OTP_ATTR) || seenAnchors.has(input)) return;
      // Skip inputs that are clearly too long to be a short OTP/TOTP code
      // (a maxlength like a full password or search box), unless the
      // autocomplete attribute makes it unambiguous.
      const maxLen = parseInt(input.getAttribute("maxlength") || "0", 10);
      const isOneTimeCode = input.getAttribute("autocomplete") === "one-time-code";
      if (!isOneTimeCode && maxLen && (maxLen < 4 || maxLen > 8)) return;

      if ((isOneTimeCode || textLooksLikeOtp(input)) && getStableFieldRect(input)) {
        targets.push({ anchor: input, boxes: [input] });
        seenAnchors.add(input);
      }
    });

    // --- Pattern 2: a row of individual single-character boxes. The old
    // version required maxlength="1" as an HTML attribute, but a lot of
    // real OTP-box implementations (React/Vue component libraries, custom
    // widgets - this is what MEGA uses) enforce single-character entry via
    // JS on keyup/input instead of ever setting that attribute, so relying
    // on it missed them entirely. Now: group short/narrow text-like inputs
    // by shared ancestor, and require the group's container to mention an
    // OTP-related keyword nearby - shape (small cluster of narrow inputs)
    // plus context (verification/2FA copy nearby) together, since neither
    // signal alone is reliable across this many different implementations.
    const candidateInputs = Array.from(
      document.querySelectorAll('input[type="text"], input[type="tel"], input[type="number"], input[type="password"], input:not([type])')
    ).filter((el) => {
      if (el.hasAttribute(PPM_OTP_ATTR) || seenAnchors.has(el)) return false;
      const maxLen = parseInt(el.getAttribute("maxlength") || "0", 10);
      if (maxLen === 1) return true; // the old, still-valid signal
      if (maxLen > 1) return false; // e.g. maxlength=4 groups (card numbers) - not single-char boxes
      // No maxlength set at all - fall back to visual width as the signal
      // that this is a small single-digit box rather than a normal field.
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.width <= 64;
    });

    const byAncestor = new Map();
    candidateInputs.forEach((el) => {
      let container = el.parentElement;
      for (let i = 0; i < 3 && container && container.parentElement; i++) {
        const candidatesHere = container.parentElement.querySelectorAll("input").length;
        if (candidatesHere > 8) break; // too broad a container - stop here
        container = container.parentElement;
      }
      if (!byAncestor.has(container)) byAncestor.set(container, []);
      byAncestor.get(container).push(el);
    });

    byAncestor.forEach((group, container) => {
      const unique = Array.from(new Set(group));
      if (unique.length < 4 || unique.length > 8) return;
      // All boxes in the group should look alike (same type, similar
      // width) - a real segmented-OTP row is visually uniform, which helps
      // rule out grabbing an unrelated cluster of mixed form fields.
      const widths = unique.map((el) => el.getBoundingClientRect().width);
      const maxLenIsOne = unique.every((el) => el.getAttribute("maxlength") === "1");
      const widthsUniform = Math.max(...widths) - Math.min(...widths) < 20;
      if (!maxLenIsOne && !widthsUniform) return;
      if (!maxLenIsOne && !textLooksLikeOtp(container)) return; // need context when going by width alone
      targets.push({ anchor: unique[0], boxes: unique });
    });

    return targets;
  }

  function attachOtpOverlay() {
    findOtpTargets().forEach(({ anchor, boxes }) => {
      boxes.forEach((b) => b.setAttribute(PPM_OTP_ATTR, "true"));
      const icon = createIcon();
      icon.classList.add("ppm-otp-icon");
      // Use a real inline SVG instead of CSS masking. Some websites override
      // mask rendering and make the 2FA icon appear as a tiny/blank glyph.
      icon.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5v4.8l3.25 2.15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      icon.title = "Fill 2FA code (PIN required)";
      positionIconOverInput(icon, anchor);
      trackReposition(icon, anchor);
      icon.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        requestOtpFill(boxes);
      });
    });
  }

  function requestOtpFill(boxes) {
    pendingOtpBoxes = boxes;
    __ppmPendingTotpGateToken = null;
    chrome.runtime.sendMessage({ action: "OPEN_TOTP_FILL_GATE", domain: window.location.hostname }, (res) => {
      if (!res || res.status !== "OPENED" || !res.gateToken) {
        pendingOtpBoxes = null;
        __ppmPendingTotpGateToken = null;
        return;
      }
      __ppmPendingTotpGateToken = String(res.gateToken);
    });
  }

  let pendingOtpBoxes = null;

  chrome.runtime.onMessage.addListener((request) => {
    if (request.action === "FILL_TOTP_CODE" && pendingOtpBoxes && pendingOtpBoxes.length) {
      if (!request.gateToken || String(request.gateToken) !== __ppmPendingTotpGateToken) return;
      const liveBoxes = pendingOtpBoxes.filter(box => box && box.isConnected);
      const code = String(request.code || "").replace(/\D/g, "");
      if (!liveBoxes.length || !code) { pendingOtpBoxes = null; __ppmPendingTotpGateToken = null; return; }
      if (liveBoxes.length === 1) {
        fillField(liveBoxes[0], code);
      } else {
        liveBoxes.forEach((box, i) => fillField(box, code[i] || ""));
      }
      pendingOtpBoxes = null;
      __ppmPendingTotpGateToken = null;
    }
  });

  // -------------------------------------------------------------------------
  // Boot (must run after every function/const above this point is declared -
  // in particular attachOtpOverlay() and PPM_OTP_ATTR, otherwise this throws
  // "Cannot access 'PPM_OTP_ATTR' before initialization" on every page load)
  // -------------------------------------------------------------------------

  let scanQueued = false;
  const queueScan = () => {
    if (document.hidden || scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => {
      scanQueued = false;
      attachFieldOverlay();
      attachUsernameOverlay();
      attachOtpOverlay();
    });
  };
  const observer = new MutationObserver(queueScan);
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["type","class","style","hidden","disabled"] });
  let __ppmLastPath = window.location.pathname;
  const __ppmRouteCheck = () => {
    if (window.location.pathname === __ppmLastPath) return;
    __ppmLastPath = window.location.pathname;
    closeDropdown(); lastGeneratedPassword = null; __ppmLastUsername = ""; pendingOtpBoxes = null;
    queueScan();
  };
  window.addEventListener("popstate", __ppmRouteCheck);
  window.addEventListener("hashchange", __ppmRouteCheck);
  setInterval(__ppmRouteCheck, 1000);

  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDropdown(); }, true);
  attachFieldOverlay();
  attachUsernameOverlay();
  attachOtpOverlay();
  checkForPendingSaveToast();
})();

// Refresh is intentionally user-driven after secure unlock; the content script never receives the PIN.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.action === "VAULT_UNLOCKED") {
    // Keep page secrets out of messages; this is only a harmless unlock notification.
    console.debug("PRO SECURITY vault unlocked for", msg.domain || "current site");
  }
});
