/* PRO SECURITY v1.4.0 — password visibility controls
 * Adds a themed show/hide button to password fields inside extension pages.
 * It deliberately does not run in content.js, so it never alters password
 * fields on third-party websites.
 */
(() => {
  const ICON_SHOW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.8 12s3.2-5 9.2-5 9.2 5 9.2 5-3.2 5-9.2 5-9.2-5-9.2-5Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>';
  const ICON_HIDE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 4 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M3.2 12s3.2-5 8.8-5c1.1 0 2.1.2 3 .5M20.8 12s-3.2 5-8.8 5c-1.1 0-2.1-.2-3-.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.6 9.6a3 3 0 0 0 4.8 4.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

  function isEligible(input) {
    if (!input || input.tagName !== 'INPUT') return false;
    if (input.type !== 'password') return false;
    if (input.disabled) return false;
    if (input.dataset.noPasswordToggle === 'true') return false;
    return !input.dataset.passwordToggleReady;
  }

  function makeButton(input) {
    if (!isEligible(input)) return;

    // Existing lock-screen eye controls are already purpose-built.
    const existingEye = input.parentElement && input.parentElement.querySelector('.eye-btn');
    if (existingEye) {
      input.dataset.passwordToggleReady = 'existing';
      return;
    }

    const parent = input.parentElement;
    if (!parent) return;

    // The lock screen's password-field already has a keyboard button at the
    // right. Add our eye beside it without disturbing that layout.
    if (parent.classList.contains('password-field')) {
      parent.classList.add('password-visibility-host');
      input.classList.add('password-visibility-input');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'password-visibility-toggle password-visibility-in-field';
      btn.setAttribute('aria-label', 'Show password');
      btn.title = 'Show password';
      btn.setAttribute('aria-pressed', 'false');
      btn.innerHTML = ICON_SHOW;
      parent.appendChild(btn);
      bind(btn, input);
      input.dataset.passwordToggleReady = 'true';
      return;
    }

    // Wrap ordinary inputs individually. This also handles two password
    // fields sharing the same form group (e.g. backup + confirmation).
    const wrap = document.createElement('span');
    wrap.className = 'password-visibility-wrap';
    parent.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.classList.add('password-visibility-input');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'password-visibility-toggle';
    btn.setAttribute('aria-label', 'Show password');
    btn.title = 'Show password';
    btn.innerHTML = ICON_SHOW;
    wrap.appendChild(btn);
    bind(btn, input);
    input.dataset.passwordToggleReady = 'true';
  }

  function bind(btn, input) {
    btn.addEventListener('click', () => {
      const visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      btn.innerHTML = visible ? ICON_SHOW : ICON_HIDE;
      btn.setAttribute('aria-label', visible ? 'Show password' : 'Hide password');
      btn.title = visible ? 'Show password' : 'Hide password';
      btn.setAttribute('aria-pressed', visible ? 'false' : 'true');
      input.focus({ preventScroll: true });
    });
  }

  function scan(root = document) {
    root.querySelectorAll?.('input[type="password"]').forEach(makeButton);
  }

  function init() {
    scan();
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (node.matches?.('input[type="password"]')) makeButton(node);
          scan(node);
        });
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
