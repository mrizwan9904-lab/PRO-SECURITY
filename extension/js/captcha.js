/**
 * CaptchaEngine - a small, fully offline, self-contained CAPTCHA.
 *
 * Draws a distorted alphanumeric challenge onto a <canvas> using nothing
 * but the Canvas 2D API - no network request, no third-party service
 * (reCAPTCHA/hCaptcha etc. would break PRO SECURITY's offline-first design
 * and would leak the fact that an unlock attempt is happening to a third
 * party). This exists purely as friction against *scripted* brute-force
 * attempts against the unlock screens (PIN / Master Password / Browser
 * Lock) once the existing attempt-based lockout has already kicked in - a
 * program hammering the input field can wait out a timer, but it can't
 * read a distorted image without OCR. It is not a defense against a human
 * attacker who has unlimited patience, and it is not a substitute for the
 * lockout timers - it supplements them.
 *
 * The correct answer is kept only in this module's closure, never written
 * to a DOM attribute or exposed on `window`, so it isn't trivially
 * readable by inspecting the page/extension page's HTML.
 */
const CaptchaEngine = (() => {
  // Excludes visually ambiguous characters (0/O, 1/l/I) so a human solving
  // it isn't fighting the font as much as the distortion.
  const CHARS = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const LENGTH = 5;

  function randomString(len) {
    const bytes = new Uint32Array(len);
    (window.crypto || window.msCrypto).getRandomValues(bytes);
    let s = "";
    for (let i = 0; i < len; i++) s += CHARS[bytes[i] % CHARS.length];
    return s;
  }

  function render(canvas, text) {
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "#15130c";
    ctx.fillRect(0, 0, w, h);

    // Background clutter lines - drawn first so characters sit on top and
    // stay readable.
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = `rgba(212,175,55,${0.10 + Math.random() * 0.14})`;
      ctx.lineWidth = 1 + Math.random();
      ctx.beginPath();
      ctx.moveTo(Math.random() * w, Math.random() * h);
      ctx.bezierCurveTo(
        Math.random() * w, Math.random() * h,
        Math.random() * w, Math.random() * h,
        Math.random() * w, Math.random() * h
      );
      ctx.stroke();
    }

    const cellW = w / text.length;
    for (let i = 0; i < text.length; i++) {
      ctx.save();
      const x = cellW * i + cellW / 2;
      const y = h / 2 + (Math.random() * 8 - 4);
      ctx.translate(x, y);
      ctx.rotate(((Math.random() * 34) - 17) * Math.PI / 180);
      const scale = 0.9 + Math.random() * 0.25;
      ctx.scale(scale, scale);
      ctx.font = `bold ${Math.floor(h * 0.58)}px 'Courier New', monospace`;
      ctx.fillStyle = `hsl(${30 + Math.random() * 40}, 70%, ${60 + Math.random() * 20}%)`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text[i], 0, 0);
      ctx.restore();
    }

    // Speckle noise on top, light enough not to obscure the characters.
    for (let i = 0; i < 35; i++) {
      ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.18})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
    }
  }

  /**
   * Wires a <canvas> element into a live CAPTCHA challenge.
   * Returns { refresh(), verify(input) }.
   */
  function create(canvas) {
    let answer = "";

    function refresh() {
      answer = randomString(LENGTH);
      render(canvas, answer);
    }

    refresh();

    return {
      refresh,
      // Exposed so callers (lock.js) can tell when the field has enough
      // characters to be worth checking, without needing to know the
      // answer itself.
      length: LENGTH,
      verify(input) {
        // CAPTCHA is intentionally case-sensitive.
        return typeof input === "string" && input.trim().length > 0
          && input.trim() === answer;
      }
    };
  }

  return { create };
})();
