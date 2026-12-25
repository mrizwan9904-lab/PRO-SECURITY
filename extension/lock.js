/* PRO SECURITY v1.6.2 — theme fix */
// ---- Pro Browser Lock: lock screen logic (multi-method: PIN / password / TOTP / fingerprint) ----

const MAX_ATTEMPTS_DEFAULT = 3;
const T = {
  dir: 'ltr',
  locked_title: 'Browser Locked',
  wrong_pin: 'Incorrect. Try again.',
  attempts_remaining: (n) => `${n} attempts remaining`,
  locked_out: (sec) => `Too many attempts. Wait ${sec}s`,
  forgot_pin: 'Lost access?',
  change_pin: 'Reset method',
  unlocking: 'Unlocking…',
};
let pendingMethodPayload = null;
let pendingRecoveryKey = null;

// If opened as chrome.windows.create({ url: 'lock.html?flow=reset&method=X' })
// from the Dashboard's Browser Lock method cards, this tells startMethodFlow()
// to skip the "choose a method" screen and jump straight into enrolling
// method X once the existing credential has been verified. Verification
// itself is never skipped - this only pre-picks which card gets clicked.
const PRESELECT_METHOD = new URLSearchParams(location.search).get('method');


const screens = {
  methodFlow: document.getElementById('methodFlowScreen'),
  recovery: document.getElementById('recoveryScreen'),
  lock: document.getElementById('lockScreen'),
  unlocking: document.getElementById('unlockingScreen'),
  forgot: document.getElementById('forgotScreen'),
  verifyOld: document.getElementById('verifyOldScreen'),
};

function showScreen(name) {
  Object.values(screens).forEach((el) => el.classList.add('hidden'));
  screens[name].classList.remove('hidden');
}

// Plays the same gold ring+checkmark success animation used on the main
// unlock screen, then calls `then`. For flows where verification already
// happened synchronously (reset-method / recovery-key checks) there's no
// "verifying…" delay - the spinner is skipped and the check shows right away.
function playSuccessAnimation(labelText, then) {
  showScreen('unlocking');
  document.getElementById('unlockSpinner').classList.add('hidden');
  document.getElementById('unlockingLabel').textContent = labelText;
  const check = document.getElementById('unlockCheck');
  check.classList.remove('hidden');
  check.classList.remove('animate');
  void check.offsetWidth; // force reflow so the animation replays every time
  check.classList.add('animate');
  setTimeout(() => {
    document.getElementById('unlockSpinner').classList.remove('hidden');
    check.classList.add('hidden');
    then();
  }, 950);
}

function spawnParticles() {
  const container = document.getElementById('particles');
  for (let i = 0; i < 18; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    p.style.left = Math.random() * 100 + '%';
    p.style.bottom = '-10px';
    p.style.animationDuration = 6 + Math.random() * 8 + 's';
    p.style.animationDelay = Math.random() * 8 + 's';
    container.appendChild(p);
  }
}

// ---- Modern micro-interaction: a single delegated ripple handler covers
// every current and future button in the flow (method cards, keypad keys,
// fingerprint button, more-methods toggle, eye/keyboard toggles) without
// needing to bind each one individually. ----
function initRippleDelegation() {
  const selector = '.method-btn, .key, .fingerprint-btn, .more-methods-toggle, .eye-btn, .kbd-toggle-btn, .ripple-host';
  document.addEventListener('click', (e) => {
    const el = e.target.closest(selector);
    if (!el || el.disabled || el.classList.contains('method-btn-disabled')) return;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.style.overflow = 'hidden';
    const rect = el.getBoundingClientRect();
    const ripple = document.createElement('span');
    ripple.className = 'ripple-el';
    const size = Math.max(rect.width, rect.height);
    ripple.style.width = ripple.style.height = size + 'px';
    ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
    ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
    el.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
  });
}

function shakeBox() {
  const box = document.querySelector('.box');
  box.classList.add('shake');
  setTimeout(() => box.classList.remove('shake'), 450);
}

function setEyeIcon(el, revealed) {
  el.innerHTML = '<span class="material-symbols-rounded">' + (revealed ? PVL_ICON.visibility_off : PVL_ICON.visibility) + '</span>';
}

// ---- Reusable N-digit code entry (dots + on-screen keypad, with reveal toggle) ----
function createPinEntry(dotsEl, keypadEl, { onComplete, maxLen = 6 }) {
  let value = '';
  let disabled = false;
  let revealed = false;

  function render() {
    const dots = dotsEl.querySelectorAll('.dot');
    dots.forEach((d, i) => {
      const filled = i < value.length;
      d.classList.toggle('filled', filled && !revealed);
      d.classList.toggle('reveal', filled && revealed);
      d.textContent = filled && revealed ? value[i] : '';
    });
  }

  function press(digit) {
    if (disabled || value.length >= maxLen) return;
    value += digit;
    render();
    if (value.length === maxLen) onComplete(value);
  }

  function backspace() {
    if (disabled) return;
    value = value.slice(0, -1);
    render();
  }

  function reset() {
    value = '';
    render();
  }

  function shake() {
    dotsEl.classList.add('shake');
    setTimeout(() => dotsEl.classList.remove('shake'), 400);
    reset();
  }

  function setDisabled(v) {
    disabled = v;
    keypadEl.querySelectorAll('button').forEach((b) => (b.disabled = v));
  }

  function setRevealed(v) {
    revealed = v;
    render();
  }

  const layout = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  keypadEl.innerHTML = '';
  layout.forEach((label) => {
    const btn = document.createElement('button');
    btn.className = 'key' + (label === '' ? ' ghost' : '');
    btn.textContent = label;
    if (label === '') {
      btn.style.visibility = 'hidden';
      btn.disabled = true;
    } else if (label === '⌫') {
      btn.addEventListener('click', backspace);
    } else {
      btn.addEventListener('click', () => press(label));
    }
    keypadEl.appendChild(btn);
  });

  const keydownHandler = (e) => {
    if (keypadEl.closest('.hidden')) return;
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') backspace();
  };
  if (keypadEl._pinKeydownHandler) {
    document.removeEventListener('keydown', keypadEl._pinKeydownHandler);
  }
  keypadEl._pinKeydownHandler = keydownHandler;
  document.addEventListener('keydown', keydownHandler);

  return { reset, shake, setDisabled, setRevealed, getValue: () => value };
}

// ---- 3x3 Pattern Lock widget ----
// Connects dots by drag (mouse or touch); returns the visited order as a
// comma-separated string of node indices (e.g. "0,4,8,6,2") for hashing
// through the same saltedHash() used for PIN/password.
function createPatternEntry(gridEl, svgEl, { minLen = 4, onComplete }) {
  const dots = Array.from(gridEl.querySelectorAll('.pattern-dot'));
  let visited = [];
  let drawing = false;
  let disabled = false;

  function dotCenter(dot) {
    const gridRect = gridEl.getBoundingClientRect();
    const r = dot.getBoundingClientRect();
    return { x: r.left - gridRect.left + r.width / 2, y: r.top - gridRect.top + r.height / 2 };
  }

  function render(cursor) {
    svgEl.innerHTML = '';
    const pts = visited.map((i) => dotCenter(dots[i]));
    if (cursor) pts.push(cursor);
    if (pts.length > 1) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      path.setAttribute('points', pts.map((p) => `${p.x},${p.y}`).join(' '));
      path.setAttribute('class', 'pattern-path');
      svgEl.appendChild(path);
    }
    dots.forEach((d, i) => d.classList.toggle('visited', visited.includes(i)));
  }

  function dotAtPoint(clientX, clientY) {
    return dots.find((d) => {
      const r = d.getBoundingClientRect();
      return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
    });
  }

  function pointFromEvent(e) {
    const t = e.touches && e.touches[0] ? e.touches[0] : e;
    return { x: t.clientX, y: t.clientY };
  }

  function start(e) {
    if (disabled) return;
    const p = pointFromEvent(e);
    const dot = dotAtPoint(p.x, p.y);
    if (!dot) return;
    e.preventDefault();
    drawing = true;
    visited = [Number(dot.dataset.idx)];
    render();
  }

  function move(e) {
    if (!drawing || disabled) return;
    e.preventDefault();
    const p = pointFromEvent(e);
    const gridRect = gridEl.getBoundingClientRect();
    const dot = dotAtPoint(p.x, p.y);
    if (dot) {
      const idx = Number(dot.dataset.idx);
      if (!visited.includes(idx)) visited.push(idx);
    }
    render({ x: p.x - gridRect.left, y: p.y - gridRect.top });
  }

  function end() {
    if (!drawing || disabled) return;
    drawing = false;
    render();
    if (visited.length >= minLen) {
      onComplete(visited.join(','));
    } else {
      shake();
    }
  }

  function reset() {
    visited = [];
    drawing = false;
    render();
  }

  function shake() {
    gridEl.classList.add('shake');
    setTimeout(() => gridEl.classList.remove('shake'), 400);
    reset();
  }

  function setDisabled(v) {
    disabled = v;
  }

  gridEl.addEventListener('mousedown', start);
  gridEl.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  gridEl.addEventListener('touchstart', start, { passive: false });
  gridEl.addEventListener('touchmove', move, { passive: false });
  gridEl.addEventListener('touchend', end);

  return { reset, shake, setDisabled };
}

// ---- On-screen QWERTY keyboard for password fields ----
function createOnscreenKeyboard(targetInput, containerEl) {
  let shifted = false;
  let symbolMode = false;

  const rows = {
    normal:  [['q','w','e','r','t','y','u','i','o','p'], ['a','s','d','f','g','h','j','k','l'], ['z','x','c','v','b','n','m']],
    shifted: [['Q','W','E','R','T','Y','U','I','O','P'], ['A','S','D','F','G','H','J','K','L'], ['Z','X','C','V','B','N','M']],
    symbols: [['1','2','3','4','5','6','7','8','9','0'], ['!','@','#','$','%','^','&','*','(',')'],['-','_','=','+','[',']',';',':']],
  };

  function render() {
    containerEl.innerHTML = '';
    const grid = document.createElement('div');
    grid.className = 'kbd-grid';

    const activeRows = symbolMode ? rows.symbols : (shifted ? rows.shifted : rows.normal);
    activeRows.forEach((row, ri) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'kbd-row';
      if (ri === 2) {
        // shift / symbol toggle on row 3
        const shiftBtn = document.createElement('button');
        shiftBtn.className = 'kbd-key kbd-mod' + (shifted && !symbolMode ? ' kbd-mod-active' : '');
        shiftBtn.textContent = '⇧';
        shiftBtn.addEventListener('click', () => { shifted = !shifted; symbolMode = false; render(); });
        rowEl.appendChild(shiftBtn);
      }
      row.forEach((ch) => {
        const btn = document.createElement('button');
        btn.className = 'kbd-key';
        btn.textContent = ch;
        btn.addEventListener('click', () => {
          const s = targetInput.selectionStart;
          const e = targetInput.selectionEnd;
          const v = targetInput.value;
          targetInput.value = v.slice(0, s) + ch + v.slice(e);
          targetInput.selectionStart = targetInput.selectionEnd = s + 1;
          targetInput.focus();
          if (shifted && !symbolMode) { shifted = false; render(); }
        });
        rowEl.appendChild(btn);
      });
      if (ri === 2) {
        const bsBtn = document.createElement('button');
        bsBtn.className = 'kbd-key kbd-mod';
        bsBtn.textContent = '⌫';
        bsBtn.addEventListener('click', () => {
          const s = targetInput.selectionStart;
          const e = targetInput.selectionEnd;
          const v = targetInput.value;
          if (s !== e) targetInput.value = v.slice(0, s) + v.slice(e);
          else if (s > 0) { targetInput.value = v.slice(0, s - 1) + v.slice(s); targetInput.selectionStart = targetInput.selectionEnd = s - 1; }
          targetInput.focus();
        });
        rowEl.appendChild(bsBtn);
      }
      grid.appendChild(rowEl);
    });

    // Bottom row: symbol toggle + space
    const bottomRow = document.createElement('div');
    bottomRow.className = 'kbd-row';
    const symBtn = document.createElement('button');
    symBtn.className = 'kbd-key kbd-sym' + (symbolMode ? ' kbd-mod-active' : '');
    symBtn.textContent = symbolMode ? 'ABC' : '!@#';
    symBtn.addEventListener('click', () => { symbolMode = !symbolMode; shifted = false; render(); });
    bottomRow.appendChild(symBtn);

    const spaceBtn = document.createElement('button');
    spaceBtn.className = 'kbd-key kbd-space';
    spaceBtn.textContent = 'space';
    spaceBtn.addEventListener('click', () => {
      const s = targetInput.selectionStart;
      const v = targetInput.value;
      targetInput.value = v.slice(0, s) + ' ' + v.slice(s);
      targetInput.selectionStart = targetInput.selectionEnd = s + 1;
      targetInput.focus();
    });
    bottomRow.appendChild(spaceBtn);
    grid.appendChild(bottomRow);

    containerEl.appendChild(grid);
  }

  render();
}

function attachKbdToggle(toggleBtnId, kbdContainerId, inputId) {
  const btn = document.getElementById(toggleBtnId);
  const container = document.getElementById(kbdContainerId);
  const input = document.getElementById(inputId);
  if (!btn || !container || !input) return;

  let initialized = false;
  btn.addEventListener('click', () => {
    const open = container.classList.toggle('hidden');
    btn.classList.toggle('kbd-toggle-active', !open);
    if (!initialized && !open) {
      createOnscreenKeyboard(input, container);
      initialized = true;
    } else if (!initialized === false && !open) {
      // already initialized, keyboard is in container
    }
  });
}

// ================= APPLY FIXED ENGLISH UI =================
function applyPreferences() {
  document.documentElement.dir = T.dir;
  document.getElementById('lockTitle').textContent = T.locked_title;
  document.getElementById('changePinLink').textContent = T.change_pin;
  document.getElementById('forgotPinLink').textContent = T.forgot_pin;
}

function setDotsLength(dotsEl, len) {
  dotsEl.className = 'dots' + (len === 6 ? ' dots6' : '');
  dotsEl.innerHTML = Array.from({ length: len }).map(() => '<div class="dot"></div>').join('');
}

// ================= METHOD FLOW: choose + enroll an unlock method =================
function startMethodFlow({ isInitialSetup }) {
  const chooseArea = document.getElementById('mfChooseMethod');
  const title = document.getElementById('mfTitle');
  const subtitle = document.getElementById('mfSubtitle');
  const stepLabel = document.getElementById('mfStepLabel');
  const backRow = document.getElementById('mfBackLinkRow');
  const enrollAreas = {
    pin: document.getElementById('mfEnrollPin'),
    password: document.getElementById('mfEnrollPassword'),
    totp: document.getElementById('mfEnrollTotp'),
    fingerprint: document.getElementById('mfEnrollFingerprint'),
    pattern: document.getElementById('mfEnrollPattern'),
  };

  const progressSeg2 = document.getElementById('mfProgressSeg2');
  const moreToggle = document.getElementById('mfMoreToggle');
  const moreGroup = document.getElementById('mfMoreGroup');
  const chevron = document.getElementById('mfChevron');

  if (moreToggle && !moreToggle.dataset.bound) {
    moreToggle.dataset.bound = '1';
    moreToggle.addEventListener('click', () => {
      const nowHidden = moreGroup.classList.toggle('hidden');
      chevron.classList.toggle('mf-chevron-open', !nowHidden);
      if (!nowHidden) moreGroup.querySelectorAll('.method-btn').forEach((b, i) => {
        b.style.animation = 'none';
        void b.offsetWidth;
        b.style.animation = '';
      });
    });
  }

  function resetToChoice() {
    chooseArea.classList.remove('hidden');
    Object.values(enrollAreas).forEach((el) => el.classList.add('hidden'));
    backRow.classList.add('hidden');
    title.textContent = 'How do you want to unlock?';
    subtitle.textContent = 'You can change this later in Settings';
    stepLabel.textContent = 'Choose an unlock method';
    if (progressSeg2) progressSeg2.classList.remove('filled');
  }
  resetToChoice();

  let fingerprintAvailable = false;
  isFingerprintAvailable().then((available) => {
    fingerprintAvailable = available;
    const btn = document.getElementById('fingerprintMethodBtn');
    btn.classList.toggle('method-btn-disabled', !available);
    if (!available) {
      document.getElementById('fingerprintMethodDesc').textContent =
        'Not available - no fingerprint sensor set up on this device';
    }
    maybePreselectMethod();
  });

  // Jumps straight to a specific method's enroll screen (used when the
  // Dashboard's method cards send the person here to switch to a
  // specific method) once fingerprint availability is known, so the
  // fingerprint card's disabled state is respected the same way a real
  // click would.
  function maybePreselectMethod() {
    if (!PRESELECT_METHOD || !enrollAreas[PRESELECT_METHOD]) return;
    const btn = document.querySelector(`.method-btn[data-method="${PRESELECT_METHOD}"]`);
    if (btn && !btn.classList.contains('method-btn-disabled')) {
      if (moreGroup && moreGroup.contains(btn)) moreGroup.classList.remove('hidden');
      btn.click();
    }
  }

  async function finishEnrollment(methodData) {
    const clear = { userSecretHash: null, authHashScheme: null, authSalt: null, totpSecret: null, fingerprintCredentialId: null, pinLength: null };
    const payload = { ...clear, ...methodData, totalFails: 0, lockoutUntil: 0 };

    if (isInitialSetup) {
      pendingMethodPayload = payload;
      pendingRecoveryKey = generateRecoveryKey();
      document.getElementById('recoveryKeyBox').textContent = pendingRecoveryKey;
      showScreen('recovery');
    } else {
      await Store.set(payload);
      await logActivity('method_change');
      toast('Unlock method updated');
      location.reload();
    }
  }

  document.querySelectorAll('.method-btn').forEach((btn) => {
    btn.onclick = () => {
      const method = btn.dataset.method;
      if (method === 'fingerprint' && !fingerprintAvailable) {
        btn.classList.remove('shake');
        void btn.offsetWidth;
        btn.classList.add('shake');
        setTimeout(() => btn.classList.remove('shake'), 400);
        return;
      }
      chooseArea.classList.add('hidden');
      backRow.classList.remove('hidden');
      if (progressSeg2) progressSeg2.classList.add('filled');
      Object.values(enrollAreas).forEach((el) => el.classList.add('hidden'));
      enrollAreas[method].classList.remove('hidden');
      startEnroll[method]();
    };
  });

  document.getElementById('mfBackLink').onclick = () => resetToChoice();

  const startEnroll = {
    pin: () => {
      title.textContent = 'Create a PIN';
      subtitle.textContent = 'Choose a 4-digit code';
      stepLabel.textContent = 'PIN setup';
      startPinEnroll();
    },
    password: () => {
      title.textContent = 'Create a password';
      subtitle.textContent = 'At least 6 characters';
      stepLabel.textContent = 'Password setup';
      startPasswordEnroll();
    },
    totp: () => startTotpEnroll(),
    fingerprint: () => {
      title.textContent = 'Set up fingerprint unlock';
      subtitle.textContent = '';
      stepLabel.textContent = 'Fingerprint setup';
      startFingerprintEnroll();
    },
    pattern: () => {
      title.textContent = 'Draw a pattern';
      subtitle.textContent = 'Connect at least 4 dots';
      stepLabel.textContent = 'Pattern setup';
      startPatternEnroll();
    },
  };

  // -- PIN --
  function startPinEnroll() {
    const dots = document.getElementById('mfPinDots');
    const keypad = document.getElementById('mfPinKeypad');
    const hint = document.getElementById('mfPinLengthHint');
    const picker = document.querySelectorAll('#mfEnrollPin .pin-length-btn');
    let pinLength = 4;
    let pending = null;
    let entry = null;

    const mount = () => {
      if (entry) entry.setDisabled(true);
      setDotsLength(dots, pinLength);
      picker.forEach((b) => b.classList.toggle('active', Number(b.dataset.pinLength) === pinLength));
      if (hint) hint.textContent = `Choose ${pinLength} digits. The dots always match your selected PIN length.`;
      pending = null;
      entry = createPinEntry(dots, keypad, {
        maxLen: pinLength,
        onComplete: async (pin) => {
          if (pending === null) {
            pending = pin;
            subtitle.textContent = `Confirm your ${pinLength}-digit PIN`;
            entry.reset();
          } else if (pin === pending) {
            const authSalt = generateSalt();
            const userSecretHash = await saltedHash(pin, authSalt);
            finishEnrollment({ authMethod: 'pin', authSalt, userSecretHash, authHashScheme: 'pbkdf2-sha256-600000', pinLength });
          } else {
            entry.shake();
            shakeBox();
            subtitle.textContent = `Didn't match — choose a ${pinLength}-digit code`;
            pending = null;
          }
        },
      });
    };

    picker.forEach((btn) => {
      btn.onclick = () => {
        pinLength = Math.min(6, Math.max(4, Number(btn.dataset.pinLength) || 4));
        subtitle.textContent = `Choose a ${pinLength}-digit PIN`;
        mount();
      };
    });
    subtitle.textContent = 'Choose a 4-digit PIN';
    mount();
  }

  // -- Password --
  function startPasswordEnroll() {
    const input = document.getElementById('mfPasswordInput');
    const eye = document.getElementById('mfPasswordEye');
    const continueBtn = document.getElementById('mfPasswordContinue');
    const pMsg = document.getElementById('mfPasswordMsg');
    let pending = null;
    input.value = '';
    input.type = 'password';
    input.placeholder = 'New password';
    setEyeIcon(eye, false);
    pMsg.textContent = '';

    eye.onclick = () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      setEyeIcon(eye, input.type !== 'password');
    };

    // Attach on-screen keyboard
    attachKbdToggle('mfPasswordKbdToggle', 'mfPasswordKbd', 'mfPasswordInput');

    continueBtn.onclick = async () => {
      const val = input.value;
      if (pending === null) {
        if (val.length < 6) {
          pMsg.textContent = 'Use at least 6 characters.';
          return;
        }
        pending = val;
        input.value = '';
        input.placeholder = 'Confirm password';
        pMsg.textContent = '';
        // Reset keyboard for confirm step
        const kbdC = document.getElementById('mfPasswordKbd');
        kbdC.innerHTML = '';
        kbdC.classList.add('hidden');
        document.getElementById('mfPasswordKbdToggle').classList.remove('kbd-toggle-active');
      } else if (val === pending) {
        const authSalt = generateSalt();
        const userSecretHash = await saltedHash(val, authSalt);
        finishEnrollment({ authMethod: 'password', authSalt, userSecretHash, authHashScheme: 'pbkdf2-sha256-600000' });
      } else {
        shakeBox();
        pMsg.textContent = "Didn't match — try again.";
        pending = null;
        input.value = '';
        input.placeholder = 'New password';
      }
    };

    input.onkeydown = (e) => {
      if (e.key === 'Enter') continueBtn.click();
    };
  }

  // -- TOTP (authenticator app) --
  function startTotpEnroll() {
    const secretStep = document.getElementById('mfTotpSecretStep');
    const verifyStep = document.getElementById('mfTotpVerifyStep');
    const secretBox = document.getElementById('mfSecretBox');
    const qrContainer = document.getElementById('mfTotpQr');
    const dots = document.getElementById('mfTotpDots');
    const keypad = document.getElementById('mfTotpKeypad');
    const tMsg = document.getElementById('mfTotpMsg');

    secretStep.classList.remove('hidden');
    verifyStep.classList.add('hidden');
    tMsg.textContent = '';

    const pendingSecret = generateTotpSecret();
    secretBox.textContent = pendingSecret.match(/.{1,4}/g).join(' ');
    title.textContent = 'Set up your authenticator';
    subtitle.textContent = '';
    stepLabel.textContent = 'Step 1 of 2';

    // Generate QR code using qrcode-generator library
    try {
      const uri = otpauthUri(pendingSecret, 'Pro Browser Lock', 'Pro Browser Lock');
      const qr = qrcode(0, 'M');
      qr.addData(uri);
      qr.make();
      qrContainer.innerHTML = qr.createSvgTag(4, 10);
      qrContainer.querySelector('svg').style.borderRadius = '4px';
    } catch (e) {
      qrContainer.style.display = 'none';
    }

    document.getElementById('mfCopySecretBtn').onclick = () => {
      navigator.clipboard.writeText(pendingSecret).then(() => toast('Copied'));
    };
    document.getElementById('mfContinueSecretBtn').onclick = () => {
      secretStep.classList.add('hidden');
      verifyStep.classList.remove('hidden');
      title.textContent = 'Enter the code';
      subtitle.textContent = 'Type the 6-digit code your app is showing now';
      stepLabel.textContent = 'Step 2 of 2';
    };

    createPinEntry(dots, keypad, {
      maxLen: 6,
      onComplete: async (code) => {
        const ok = await verifyTotpCode(pendingSecret, code);
        if (ok) {
          finishEnrollment({ authMethod: 'totp', totpSecret: pendingSecret });
        } else {
          shakeBox();
          tMsg.textContent = "That code doesn't match — try the current one.";
        }
      },
    });
  }

  // -- Fingerprint --
  function startFingerprintEnroll() {
    const btn = document.getElementById('mfFingerprintBtn');
    const fMsg = document.getElementById('mfFingerprintMsg');
    fMsg.textContent = '';
    btn.onclick = async () => {
      btn.disabled = true;
      fMsg.textContent = '';
      try {
        const credentialId = await enrollFingerprint();
        finishEnrollment({ authMethod: 'fingerprint', fingerprintCredentialId: credentialId });
      } catch (e) {
        fMsg.textContent = 'Enrollment failed or was cancelled. Try again.';
      } finally {
        btn.disabled = false;
      }
    };
  }

  // -- Pattern --
  function startPatternEnroll() {
    const grid = document.getElementById('mfPatternGrid');
    const svg = document.getElementById('mfPatternSvg');
    const pMsg = document.getElementById('mfPatternMsg');
    let pending = null;
    pMsg.textContent = '';
    const entry = createPatternEntry(grid, svg, {
      minLen: 4,
      onComplete: async (pattern) => {
        if (pending === null) {
          pending = pattern;
          subtitle.textContent = 'Confirm your pattern';
          entry.reset();
        } else if (pattern === pending) {
          const authSalt = generateSalt();
          const userSecretHash = await saltedHash(pattern, authSalt);
          finishEnrollment({ authMethod: 'pattern', authSalt, userSecretHash, authHashScheme: 'pbkdf2-sha256-600000' });
        } else {
          entry.shake();
          shakeBox();
          subtitle.textContent = "Didn't match — draw at least 4 dots";
          pMsg.textContent = '';
          pending = null;
        }
      },
    });
  }
}

// ================= RECOVERY KEY SCREEN (initial setup only) =================
function initRecoveryScreen() {
  document.getElementById('copyKeyBtn').addEventListener('click', () => {
    navigator.clipboard.writeText(pendingRecoveryKey).then(() => toast('Copied'));
  });
  document.getElementById('finishSetupBtn').addEventListener('click', async () => {
    const recoveryKeyHash = await sha256(pendingRecoveryKey);
    const idleMinutes = parseInt(document.getElementById('idleSelect').value, 10) || 0;
    await Store.set({ ...pendingMethodPayload, recoveryKeyHash, autoLockMinutes: idleMinutes });
    location.reload();
  });
}

// ================= LOCK SCREEN =================
function initLock() {
  const msg = document.getElementById('msg');
  const attemptsLine = document.getElementById('attemptsLine');
  let countdownTimer = null;

  const pinArea = document.getElementById('lockPinArea');
  const pinDots = document.getElementById('lockDots');
  const pinKeypad = document.getElementById('lockKeypad');
  const eyeToggle = document.getElementById('eyeToggle');
  let pinEntry = null;
  let revealed = false;

  const passwordArea = document.getElementById('lockPasswordArea');
  const pwInput = document.getElementById('lockPasswordInput');
  const pwEye = document.getElementById('lockPasswordEye');
  const pwSubmit = document.getElementById('lockPasswordSubmit');

  const fingerprintArea = document.getElementById('lockFingerprintArea');
  const fpBtn = document.getElementById('lockFingerprintBtn');

  const patternArea = document.getElementById('lockPatternArea');
  const patternGrid = document.getElementById('lockPatternGrid');
  const patternSvg = document.getElementById('lockPatternSvg');
  let patternEntry = null;

  // Tracks the two independent reasons the credential entry controls
  // (PIN keypad, password field/submit, pattern grid, fingerprint button)
  // might need to be locked out: an active timed lockout, and an unsolved
  // CAPTCHA the user hasn't filled in yet. Either one disables entry.
  let cooldownActive = false;
  let captchaBlocking = false;
  function applyEntryLock() {
    const locked = cooldownActive || captchaBlocking;
    if (pinEntry) pinEntry.setDisabled(locked);
    if (patternEntry) patternEntry.setDisabled(locked);
    patternGrid.classList.toggle('locked-dim', locked);
    pwInput.disabled = locked;
    pwSubmit.disabled = locked;
    fpBtn.disabled = locked;
  }

  eyeToggle.addEventListener('click', () => {
    if (!pinEntry) return;
    revealed = !revealed;
    pinEntry.setRevealed(revealed);
    setEyeIcon(eyeToggle, revealed);
  });

  pwEye.addEventListener('click', () => {
    pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
    setEyeIcon(pwEye, pwInput.type !== 'password');
  });

  // CAPTCHA gate: once repeated wrong attempts have been made, require
  // solving a locally-rendered CAPTCHA (js/captcha.js) before the next
  // credential attempt is even checked - separate from, and in addition
  // to, the escalating timed lockout below. Threshold of 2 means it
  // appears starting on the 3rd attempt.
  const CAPTCHA_THRESHOLD = 2;
  let lockCaptchaEngine = null;

  const lockCaptchaInput = document.getElementById('lockCaptchaInput');
  const lockCaptchaHeading = document.getElementById('lockCaptchaHeading');
  const lockCaptchaSubtext = document.getElementById('lockCaptchaSubtext');

  // Recomputes whether the CAPTCHA is currently "unfilled" (blocking) based
  // on how many characters are in the field, so the credential controls
  // only unlock once there's actually something to check - the PIN/password/
  // pattern must never even attempt a submit while the box sits empty.
  function updateCaptchaFillState() {
    const box = document.getElementById('lockCaptchaBox');
    const visible = box && !box.classList.contains('hidden');
    if (!visible) { captchaBlocking = false; applyEntryLock(); return; }
    const needed = lockCaptchaEngine ? lockCaptchaEngine.length : 4;
    const filled = lockCaptchaInput.value.trim().length >= needed;
    captchaBlocking = !filled;
    if (lockCaptchaHeading) {
      lockCaptchaHeading.textContent = filled ? 'Captcha ready - go ahead' : 'Fill the captcha first';
    }
    applyEntryLock();
  }

  async function refreshLockCaptcha(totalFails) {
    const box = document.getElementById('lockCaptchaBox');
    if (!box) return;
    if ((totalFails || 0) >= CAPTCHA_THRESHOLD) {
      box.classList.remove('hidden');
      if (!lockCaptchaEngine) lockCaptchaEngine = CaptchaEngine.create(document.getElementById('lockCaptchaCanvas'));
      else lockCaptchaEngine.refresh();
      lockCaptchaInput.value = '';
      if (lockCaptchaSubtext) lockCaptchaSubtext.textContent = 'Too many wrong attempts - solve this to continue';
    } else {
      box.classList.add('hidden');
    }
    updateCaptchaFillState();
  }

  const lockCaptchaRefreshBtn = document.getElementById('lockCaptchaRefreshBtn');
  if (lockCaptchaRefreshBtn) {
    lockCaptchaRefreshBtn.addEventListener('click', () => {
      if (lockCaptchaEngine) lockCaptchaEngine.refresh();
      lockCaptchaInput.value = '';
      updateCaptchaFillState();
    });
  }

  if (lockCaptchaInput) {
    lockCaptchaInput.addEventListener('input', updateCaptchaFillState);
  }

  // Wraps a credential check (computeOk) so it only runs once any
  // required CAPTCHA has been solved for this round. Returns 'captcha'
  // when blocked, so callers can reset their own input (PIN dots /
  // pattern) without counting it as a wrong-credential attempt.
  //
  // In normal use this branch is essentially unreachable via the UI now,
  // because applyEntryLock() disables the PIN keypad / password field /
  // pattern grid / fingerprint button entirely while captchaBlocking is
  // true - so a credential attempt simply can't be made until the CAPTCHA
  // field has enough characters in it. This check remains as a defensive
  // fallback (e.g. a stale/cached DOM state).
  async function withCaptchaGate(computeOk) {
    const { totalFails } = await Store.get(['totalFails']);
    const before = totalFails || 0;
    if (before >= CAPTCHA_THRESHOLD) {
      if (!lockCaptchaEngine) await refreshLockCaptcha(before);
      const raw = lockCaptchaInput.value;
      if (!raw || !raw.trim()) {
        msg.textContent = 'Please fill the CAPTCHA above to continue.';
        const box = document.getElementById('lockCaptchaBox');
        if (box) {
          box.classList.add('captcha-shake');
          setTimeout(() => box.classList.remove('captcha-shake'), 400);
        }
        lockCaptchaInput.focus();
        updateCaptchaFillState();
        return 'captcha';
      }
      const captchaOk = lockCaptchaEngine.verify(raw);
      if (!captchaOk) {
        lockCaptchaEngine.refresh();
        lockCaptchaInput.value = '';
        msg.textContent = 'That did not match the CAPTCHA.';
        updateCaptchaFillState();
        return 'captcha';
      }
    }
    const ok = await computeOk();
    const result = await attemptUnlock(ok);
    const after = await Store.get(['totalFails']);
    await refreshLockCaptcha(after.totalFails || 0);
    return result;
  }

  async function attemptUnlock(isCorrect) {
    const data = await Store.get([
      'totalFails', 'lockoutUntil', 'maxAttempts', 'soundEnabled',
      'deleteHistoryOnMaxFail', 'deleteHistoryAttempts',
    ]);
    const now = Date.now();
    if (data.lockoutUntil && data.lockoutUntil > now) return 'locked';
    const maxAttempts = data.maxAttempts || MAX_ATTEMPTS_DEFAULT;

    if (isCorrect) {
      // Preserve failed attempts for the owner to see after an unauthorized
      // user has left. This is metadata only; credentials are never stored.
      try {
        const historyData = await Store.get(['activityLog']);
        const history = Array.isArray(historyData.activityLog) ? historyData.activityLog : [];
        const lastUnlock = history.find((e) => e && e.type === 'unlock');
        const cutoff = Number(lastUnlock?.ts || 0);
        const pending = history.filter((e) => e && Number(e.ts) > cutoff && e.type === 'fail').length;
        if (pending > 0) {
          await Store.set({ pendingSecurityAlertCount: pending });
          // The lock page closes immediately after a successful unlock, so a
          // browser notification is the reliable owner-facing alert. The
          // pending counter is also retained for the mini-popup toast.
          try {
            chrome.runtime.sendMessage({
              action: 'SHOW_NOTIFICATION',
              title: 'PRO SECURITY — Security Alert',
              message: `${pending} failed access attempt${pending === 1 ? '' : 's'} detected. No access was granted.`
            });
          } catch (_) {}
        }
      } catch (_) {}
      await Store.set({ totalFails: 0, lockoutUntil: 0 });
      await logActivity('unlock');
      if (data.soundEnabled !== false) playTone(660, 150);
      Store.get(['disableSessionRestore']).then(({ disableSessionRestore }) => {
        if (disableSessionRestore) {
          chrome.storage.session.remove(['savedWindows']);
          runUnlockSequence([]);
        } else {
          chrome.storage.session.get(['savedWindows'], (sessionData) => runUnlockSequence(sessionData.savedWindows || []));
        }
      });
      return 'success';
    }

    const totalFails = (data.totalFails || 0) + 1;
    await logActivity('fail');
    shakeBox();
    if (data.soundEnabled !== false) playTone(220, 180);
    if (data.deleteHistoryOnMaxFail && totalFails === (data.deleteHistoryAttempts || 10)) {
      chrome.history.deleteAll(() => {});
      await logActivity('history_wiped');
    }
    const lockoutSeconds = getLockoutSeconds(totalFails);
    if (lockoutSeconds > 0) {
      const lockoutUntil = now + lockoutSeconds * 1000;
      await Store.set({ totalFails, lockoutUntil });
      startCooldown(lockoutUntil);
      // Someone is actively failing to unlock this - worth a real system
      // notification, not just an in-app message, since the owner may not
      // even be looking at the screen right now.
      const { notifySecurityAlerts } = await Store.get(['notifySecurityAlerts']);
      if (notifySecurityAlerts !== false) {
        chrome.notifications.create("lockout_" + now, {
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: "PRO SECURITY — Repeated failed unlock attempts",
          message: `${totalFails} wrong attempts in a row. Locked for ${lockoutSeconds}s.`,
          priority: 2,
        });
      }
    } else {
      await Store.set({ totalFails });
      msg.textContent = T.wrong_pin;
      attemptsLine.textContent = T.attempts_remaining(maxAttempts - totalFails);
    }
    return 'fail';
  }

  function startCooldown(lockoutUntil) {
    cooldownActive = true;
    applyEntryLock();
    const tick = () => {
      const remaining = Math.ceil((lockoutUntil - Date.now()) / 1000);
      if (remaining <= 0) {
        clearInterval(countdownTimer);
        msg.textContent = '';
        Store.get(['maxAttempts']).then(({ maxAttempts }) => {
          attemptsLine.textContent = T.attempts_remaining(maxAttempts || MAX_ATTEMPTS_DEFAULT);
        });
        cooldownActive = false;
        applyEntryLock();
        return;
      }
      msg.textContent = T.locked_out(remaining);
      attemptsLine.textContent = 'Locked';
    };
    tick();
    countdownTimer = setInterval(tick, 500);
  }

  function runUnlockSequence(savedWindows) {
    showScreen('unlocking');
    document.getElementById('unlockingLabel').textContent = T.unlocking;
    setTimeout(() => {
      document.getElementById('unlockSpinner').classList.add('hidden');
      const check = document.getElementById('unlockCheck');
      check.classList.remove('hidden');
      check.classList.remove('animate');
      void check.offsetWidth; // force reflow so the animation replays every time
      check.classList.add('animate');
      document.getElementById('unlockingLabel').textContent = 'Welcome back';
      // Let the gold ring+checkmark animation actually finish playing before
      // restoring windows - chrome.windows.create() steals focus immediately,
      // which was covering this screen and hiding the animation before the
      // user ever saw it.
      setTimeout(async () => {
        await restoreWindows(savedWindows);
        await closeOtherLockWindows();
        window.close();
      }, 1150);
    }, 500);
  }

  // v2.4.29: safety net - once the browser is unlocked, close any OTHER
  // lock-screen window that a racing startup trigger may have left behind
  // (it would otherwise sit hidden behind the restored Chrome window and
  // ask for the password a second time).
  async function closeOtherLockWindows() {
    try {
      const me = await chrome.windows.getCurrent();
      const lockUrl = chrome.runtime.getURL('lock.html');
      const wins = await chrome.windows.getAll({ populate: true });
      for (const w of wins) {
        if (w.id === me.id) continue;
        const isLock = (w.tabs || []).some((t) => {
          const u = String(t.url || t.pendingUrl || '');
          return u.startsWith(lockUrl) && !u.includes('flow=');
        });
        if (isLock) await chrome.windows.remove(w.id).catch(() => {});
      }
    } catch (e) { /* best effort */ }
  }

  async function restoreWindows(savedWindows) {
    if (!savedWindows || savedWindows.length === 0) {
      chrome.windows.create({ state: 'maximized' });
      await new Promise(resolve => chrome.storage.session.remove('savedWindows', resolve));
      return;
    }
    for (const win of savedWindows) {
      const tabs = win.tabs && win.tabs.length ? win.tabs : (win.urls || []).map((u) => ({ url: u }));
      if (!tabs.length) continue;
      const createOpts = { url: tabs[0].url, focused: win.focused, incognito: !!win.incognito };

      // Prefer the window's actual previous state. Only fall back to
      // recreating exact bounds when we know it was a plain 'normal' window -
      // recreating a maximized window's raw width/height as 'normal' just
      // produces a full-screen-sized-but-not-actually-maximized window.
      if (win.state === 'maximized' || win.state === 'fullscreen' || !win.width || !win.height) {
        createOpts.state = win.state === 'fullscreen' ? 'fullscreen' : 'maximized';
      } else {
        createOpts.width = win.width;
        createOpts.height = win.height;
        createOpts.left = win.left;
        createOpts.top = win.top;
        createOpts.state = 'normal';
      }
      await new Promise((resolve) => {
        chrome.windows.create(createOpts, async (newWin) => {
          const createErr = chrome.runtime.lastError;
          if (createErr || !newWin || !newWin.tabs || !newWin.tabs[0]) { resolve(); return; }
          const firstTab = newWin.tabs[0];
          if (tabs[0].pinned) chrome.tabs.update(firstTab.id, { pinned: true });
          for (let i = 1; i < tabs.length; i++) {
            await new Promise((res) =>
              chrome.tabs.create({ windowId: newWin.id, url: tabs[i].url, pinned: !!tabs[i].pinned, active: false }, res)
            );
          }
          const activeIdx = tabs.findIndex((t) => t.active);
          if (activeIdx > 0) {
            const created = await chrome.tabs.query({ windowId: newWin.id });
            if (created[activeIdx]) chrome.tabs.update(created[activeIdx].id, { active: true });
          }
          resolve();
        });
      });
    }
    await new Promise(resolve => chrome.storage.session.remove('savedWindows', resolve));
  }

  async function setupForMethod(method) {
    pinArea.classList.add('hidden');
    passwordArea.classList.add('hidden');
    fingerprintArea.classList.add('hidden');
    patternArea.classList.add('hidden');
    msg.textContent = '';

    if (method === 'pin' || method === 'totp') {
      const maxLen = method === 'totp' ? 6 : (Number((await Store.get(['pinLength'])).pinLength) || 4);
      setDotsLength(pinDots, Math.min(6, Math.max(4, maxLen)));
      pinArea.classList.remove('hidden');
      document.getElementById('lockSubtitle').textContent =
        method === 'totp' ? 'Enter the 6-digit code from your authenticator app' : 'Enter your PIN to continue';
      pinEntry = createPinEntry(pinDots, pinKeypad, {
        maxLen,
        onComplete: async (code) => {
          const result = await withCaptchaGate(async () => {
            const data = await Store.get(['userSecretHash', 'authHashScheme', 'authSalt', 'totpSecret']);
            return method === 'pin'
              ? (await verifySecretHash(code, data.authSalt, data.userSecretHash, data.authHashScheme)).ok
              : await verifyTotpCode(data.totpSecret, code);
          });
          if (result !== 'success' && result !== 'locked') pinEntry.reset();
        },
      });
    } else if (method === 'password') {
      passwordArea.classList.remove('hidden');
      document.getElementById('lockSubtitle').textContent = 'Enter your password to continue';
      pwInput.value = '';
      // Attach on-screen keyboard
      attachKbdToggle('lockPasswordKbdToggle', 'lockPasswordKbd', 'lockPasswordInput');
    } else if (method === 'fingerprint') {
      fingerprintArea.classList.remove('hidden');
      document.getElementById('lockSubtitle').textContent = 'Use your fingerprint sensor to continue';
    } else if (method === 'pattern') {
      patternArea.classList.remove('hidden');
      document.getElementById('lockSubtitle').textContent = 'Draw your pattern to continue';
      patternEntry = createPatternEntry(patternGrid, patternSvg, {
        minLen: 4,
        onComplete: async (pattern) => {
          const result = await withCaptchaGate(async () => {
            const data = await Store.get(['userSecretHash', 'authHashScheme', 'authSalt']);
            const verify = await verifySecretHash(pattern, data.authSalt, data.userSecretHash, data.authHashScheme);
            return verify.ok;
          });
          if (result !== 'success' && result !== 'locked') patternEntry.reset();
        },
      });
    }
  }

  async function submitPassword() {
    const val = pwInput.value;
    const result = await withCaptchaGate(async () => {
      const data = await Store.get(['userSecretHash', 'authHashScheme', 'authSalt']);
      const verify = await verifySecretHash(val, data.authSalt, data.userSecretHash, data.authHashScheme);
      return verify.ok;
    });
    if (result !== 'success' && result !== 'locked') pwInput.value = '';
  }
  pwSubmit.addEventListener('click', submitPassword);
  pwInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitPassword();
  });

  fpBtn.addEventListener('click', async () => {
    const { fingerprintCredentialId } = await Store.get(['fingerprintCredentialId']);
    fpBtn.disabled = true;
    try {
      const ok = await verifyFingerprint(fingerprintCredentialId);
      await attemptUnlock(ok);
    } catch (e) {
      msg.textContent = 'Fingerprint sensor error. Try "Lost access?" below.';
    } finally {
      fpBtn.disabled = false;
    }
  });

  Store.get(['authMethod', 'lockoutUntil', 'totalFails', 'maxAttempts']).then(async (data) => {
    if (data.authMethod) await setupForMethod(data.authMethod);
    const now = Date.now();
    if (data.lockoutUntil && data.lockoutUntil > now) {
      startCooldown(data.lockoutUntil);
    } else if (data.totalFails) {
      const max = data.maxAttempts || MAX_ATTEMPTS_DEFAULT;
      attemptsLine.textContent = T.attempts_remaining(Math.max(0, max - data.totalFails));
    }
    await refreshLockCaptcha(data.totalFails || 0);
  });
}

// ================= FORGOT (recovery key -> re-enroll) =================
function initForgot() {
  document.getElementById('forgotSubmitBtn').addEventListener('click', async () => {
    const key = normalizeRecoveryKey(document.getElementById('forgotAnswer').value);
    const { recoveryKeyHash } = await Store.get(['recoveryKeyHash']);
    const hash = await sha256(key);
    if (hash === recoveryKeyHash) {
      playSuccessAnimation('Verified', () => {
        showScreen('methodFlow');
        startMethodFlow({ isInitialSetup: false });
      });
    } else {
      document.getElementById('forgotMsg').textContent = 'That recovery key is incorrect.';
    }
  });
  document.getElementById('cancelForgotLink').addEventListener('click', () => showScreen('lock'));
  document.getElementById('forgotPinLink').addEventListener('click', () => {
    document.getElementById('forgotAnswer').value = '';
    document.getElementById('forgotMsg').textContent = '';
    showScreen('forgot');
  });
}

// ================= RESET METHOD (verify current method, then re-enroll) =================
function initChangePin() {
  const voMsg = document.getElementById('verifyOldMsg');
  const voSubtitle = document.getElementById('voSubtitle');
  const voPinArea = document.getElementById('voPinArea');
  const voPasswordArea = document.getElementById('voPasswordArea');
  const voFingerprintArea = document.getElementById('voFingerprintArea');
  const voPatternArea = document.getElementById('voPatternArea');
  const voPatternGrid = document.getElementById('voPatternGrid');
  const voPatternSvg = document.getElementById('voPatternSvg');
  const voDots = document.getElementById('verifyOldDots');
  const voKeypad = document.getElementById('verifyOldKeypad');
  const voPwInput = document.getElementById('voPasswordInput');
  const voPwSubmit = document.getElementById('voPasswordSubmit');
  const voFpBtn = document.getElementById('voFingerprintBtn');

  let voEntry = null;
  let voPatternEntry = null;

  function onVerified() {
    voMsg.textContent = '';
    playSuccessAnimation('Verified', () => {
      showScreen('methodFlow');
      startMethodFlow({ isInitialSetup: false });
    });
  }

  async function configureVerifyOld(method) {
    voPinArea.classList.add('hidden');
    voPasswordArea.classList.add('hidden');
    voFingerprintArea.classList.add('hidden');
    voPatternArea.classList.add('hidden');
    voMsg.textContent = '';

    if (method === 'pin' || method === 'totp') {
      const maxLen = method === 'totp' ? 6 : (Number((await Store.get(['pinLength'])).pinLength) || 4);
      setDotsLength(voDots, maxLen);
      voPinArea.classList.remove('hidden');
      voSubtitle.textContent = method === 'totp' ? 'Enter your current authenticator code' : 'Enter your current PIN';
      voEntry = createPinEntry(voDots, voKeypad, {
        maxLen,
        onComplete: async (code) => {
          const data = await Store.get(['userSecretHash', 'authHashScheme', 'authSalt', 'totpSecret']);
          const ok =
            method === 'pin'
              ? (await verifySecretHash(code, data.authSalt, data.userSecretHash, data.authHashScheme)).ok
              : await verifyTotpCode(data.totpSecret, code);
          if (ok) onVerified();
          else {
            voEntry.shake();
            shakeBox();
            voMsg.textContent = 'Incorrect';
          }
        },
      });
    } else if (method === 'password') {
      voPasswordArea.classList.remove('hidden');
      voSubtitle.textContent = 'Enter your current password';
      voPwInput.value = '';
      // Attach on-screen keyboard
      attachKbdToggle('voPasswordKbdToggle', 'voPasswordKbd', 'voPasswordInput');
      voPwSubmit.onclick = async () => {
        const data = await Store.get(['userSecretHash', 'authHashScheme', 'authSalt']);
        const verify = await verifySecretHash(voPwInput.value, data.authSalt, data.userSecretHash, data.authHashScheme);
          const ok = verify.ok;
        if (ok) onVerified();
        else {
          shakeBox();
          voMsg.textContent = 'Incorrect password';
          voPwInput.value = '';
        }
      };
    } else if (method === 'fingerprint') {
      voFingerprintArea.classList.remove('hidden');
      voSubtitle.textContent = 'Verify your fingerprint to continue';
      voFpBtn.onclick = async () => {
        const { fingerprintCredentialId } = await Store.get(['fingerprintCredentialId']);
        try {
          const ok = await verifyFingerprint(fingerprintCredentialId);
          if (ok) onVerified();
          else {
            shakeBox();
            voMsg.textContent = 'Fingerprint did not match';
          }
        } catch (e) {
          voMsg.textContent = 'Fingerprint sensor error';
        }
      };
    } else if (method === 'pattern') {
      voPatternArea.classList.remove('hidden');
      voSubtitle.textContent = 'Draw your current pattern';
      voPatternEntry = createPatternEntry(voPatternGrid, voPatternSvg, {
        minLen: 4,
        onComplete: async (pattern) => {
          const data = await Store.get(['userSecretHash', 'authHashScheme', 'authSalt']);
          const verify = await verifySecretHash(pattern, data.authSalt, data.userSecretHash, data.authHashScheme);
          const ok = verify.ok;
          if (ok) onVerified();
          else {
            voPatternEntry.shake();
            shakeBox();
            voMsg.textContent = 'Incorrect pattern';
          }
        },
      });
    }
  }

  document.getElementById('changePinLink').addEventListener('click', async () => {
    const { authMethod } = await Store.get(['authMethod']);
    configureVerifyOld(authMethod);
    showScreen('verifyOld');
  });

  document.getElementById('cancelChangeLink').addEventListener('click', () => {
    if (voEntry) voEntry.reset();
    voMsg.textContent = '';
    showScreen('lock');
  });
}

// ================= ENTRY POINT =================
const PVL_VALID_THEMES = ['gold', 'midnight', 'cybergreen', 'purple', 'red', 'lightgold', 'orange', 'silver'];

async function applyStoredDashboardTheme() {
  const stored = await new Promise((resolve) => chrome.storage.local.get(['dashboardTheme'], resolve));
  document.documentElement.setAttribute('data-theme', PVL_VALID_THEMES.includes(stored.dashboardTheme) ? stored.dashboardTheme : 'lightgold');
}

(async function init() {
  applyStoredDashboardTheme();
  spawnParticles();
  initRippleDelegation();
  await applyPreferences();
  initRecoveryScreen();
  initLock();
  initForgot();
  initChangePin();

  // Set copyright year
  const footerYearEl = document.getElementById('footerYear');
  if (footerYearEl) footerYearEl.textContent = new Date().getFullYear();

  const { authMethod } = await Store.get(['authMethod']);
  if (authMethod) {
    const wantsReset = new URLSearchParams(location.search).get('flow') === 'reset';
    if (wantsReset) {
      // Same verification the "Reset method" link on the lock screen does -
      // entering the credential here re-enrolls a new one, it does NOT
      // unlock/close the browser the way the plain lock screen would.
      showScreen('lock');
      document.getElementById('changePinLink').click();
    } else {
      showScreen('lock');
    }
  } else {
    showScreen('methodFlow');
    startMethodFlow({ isInitialSetup: true });
  }
})();

window.onload = function () {
  const width = 700;
  const height = 700;
  chrome.windows.getCurrent((win) => {
    chrome.windows.update(win.id, {
      width,
      height,
      left: Math.round((screen.availWidth - width) / 2),
      top: Math.round((screen.availHeight - height) / 2),
    });
  });
};
