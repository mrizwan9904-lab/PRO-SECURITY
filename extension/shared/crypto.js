/**
 * Pro Password Manager - Cryptographic Engine
 * Zero-Knowledge Architecture using Web Crypto API
 * AES-256-GCM + PBKDF2 (600,000 iterations for new vaults; existing vaults
 * keep unlocking with whatever count they were created with) + Native Web
 * Crypto TOTP
 */

// TOTP time correction is intentionally scoped to authenticator calculations.
// It never changes the operating system clock. Keep a tiny cache so live codes
// do not read extension storage every second.
let __totpOffsetCache = { loaded: false, offsetMs: 0, enabled: false };
async function getTotpAdjustedNow() {
  if (!__totpOffsetCache.loaded && typeof chrome !== "undefined" && chrome.storage?.local) {
    const data = await new Promise(resolve => chrome.storage.local.get(["totpClockOffsetMs", "totpClockCorrectionEnabled"], resolve));
    __totpOffsetCache.offsetMs = Number(data.totpClockOffsetMs) || 0;
    __totpOffsetCache.enabled = data.totpClockCorrectionEnabled === true;
    __totpOffsetCache.loaded = true;
  }
  return Date.now() + (__totpOffsetCache.enabled ? __totpOffsetCache.offsetMs : 0);
}
if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.totpClockOffsetMs) __totpOffsetCache.offsetMs = Number(changes.totpClockOffsetMs.newValue) || 0;
    if (changes.totpClockCorrectionEnabled) __totpOffsetCache.enabled = changes.totpClockCorrectionEnabled.newValue === true;
    if (changes.totpClockOffsetMs || changes.totpClockCorrectionEnabled) __totpOffsetCache.loaded = true;
  });
}

const CryptoEngine = {
  // PBKDF2-HMAC-SHA256 iteration counts for NEWLY created vaults/PINs, per
  // OWASP's current recommendation (raised from the original 100,000 /
  // 200,000 this app shipped with). Existing vaults are NEVER re-derived
  // with these - each vault records the iteration count it was actually
  // created with (see VaultManager.getMpIterations/getPinIterations) and
  // that stored value is always used to unlock it, so upgrading the app
  // never locks anyone out of their existing vault.
  MP_ITERATIONS: 600000,
  PIN_ITERATIONS: 600000,

  // Generate random salt (16 bytes)
  generateSalt() {
    const salt = new Uint8Array(16);
    crypto.getRandomValues(salt);
    return salt;
  },

  // Generic PBKDF2 key derivation (used for both Master Password and PIN)
  async deriveKeyFromSecret(secret, salt, iterations = 100000) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      "PBKDF2",
      false,
      ["deriveKey"]
    );

    return await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: salt,
        iterations: iterations,
        hash: "SHA-256"
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  },

  // Derive AES-GCM Key from Master Password and Salt using PBKDF2.
  // IMPORTANT: callers unlocking an EXISTING vault must pass that vault's
  // stored iteration count explicitly (VaultManager.getMpIterations()) -
  // the default here (MP_ITERATIONS) is only correct for a brand-new vault.
  async deriveMasterKey(password, salt, iterations = CryptoEngine.MP_ITERATIONS) {
    return this.deriveKeyFromSecret(password, salt, iterations);
  },

  // Derive AES-GCM Key from a short numeric PIN using a higher iteration count.
  // NOTE: A PIN has far less entropy than a Master Password. Extra iterations raise
  // the cost of offline brute-forcing, but a PIN alone should never be treated as
  // strong as the Master Password - that's why it is only allowed as a "quick unlock"
  // shortcut for a limited time window, never as a full replacement.
  // Same caveat as deriveMasterKey: pass the stored iteration count explicitly
  // when checking an existing PIN (VaultManager.getPinIterations()).
  async derivePinKey(pin, salt, iterations = CryptoEngine.PIN_ITERATIONS) {
    return this.deriveKeyFromSecret(pin, salt, iterations);
  },

  // Generate a random, extractable AES-256 key. This is the actual key that encrypts
  // the vault contents. It never leaves the device - it is only ever stored "wrapped"
  // (encrypted) by the Master Password key and, optionally, the PIN key.
  async generateVaultKey() {
    return await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"]
    );
  },

  // Wrap (encrypt) one key with another key. Used so the same vaultKey can be unlocked
  // either by the Master Password OR by the PIN, without the PIN ever being able to
  // derive the Master Password, and without weakening the vault's real encryption key.
  async wrapKey(keyToWrap, wrappingKey) {
    const raw = await crypto.subtle.exportKey("raw", keyToWrap);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wrappingKey, raw);
    return btoa(JSON.stringify({
      iv: Array.from(iv),
      cipher: Array.from(new Uint8Array(cipherBuffer))
    }));
  },

  // Unwrap (decrypt) a previously wrapped key back into a usable CryptoKey.
  async unwrapKey(wrappedBase64, wrappingKey) {
    const decoded = JSON.parse(atob(wrappedBase64));
    const iv = new Uint8Array(decoded.iv);
    const cipher = new Uint8Array(decoded.cipher);
    const rawBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, wrappingKey, cipher);
    return await crypto.subtle.importKey(
      "raw",
      rawBuffer,
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"]
    );
  },

  // Export/import a CryptoKey as raw base64 bytes. Used to persist the unlocked
  // vaultKey in chrome.storage.session (memory-only, survives MV3 service worker
  // restarts, cleared automatically when the browser closes).
  async exportKeyRaw(key) {
    const raw = await crypto.subtle.exportKey("raw", key);
    return btoa(String.fromCharCode(...new Uint8Array(raw)));
  },

  async importKeyRaw(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return await crypto.subtle.importKey(
      "raw",
      bytes.buffer,
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"]
    );
  },

  // Constant-time-ish comparison of two extractable CryptoKeys (used to confirm a
  // freshly-entered Master Password unwraps to the SAME vaultKey already in memory,
  // before allowing PIN changes/removal).
  async keysMatch(keyA, keyB) {
    const a = new Uint8Array(await crypto.subtle.exportKey("raw", keyA));
    const b = new Uint8Array(await crypto.subtle.exportKey("raw", keyB));
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  },

  // Encrypt JSON data object into Base64 payload
  async encrypt(dataObj, aesKey) {
    const enc = new TextEncoder();
    const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit IV for AES-GCM
    const plaintext = enc.encode(JSON.stringify(dataObj));

    const cipherBuffer = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      aesKey,
      plaintext
    );

    const ivArray = Array.from(iv);
    const cipherArray = Array.from(new Uint8Array(cipherBuffer));

    return btoa(JSON.stringify({ iv: ivArray, cipher: cipherArray }));
  },

  // Decrypt Base64 payload into original Object
  async decrypt(encryptedBase64, aesKey) {
    try {
      const decoded = JSON.parse(atob(encryptedBase64));
      const iv = new Uint8Array(decoded.iv);
      const cipher = new Uint8Array(decoded.cipher);

      const decryptedBuffer = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv },
        aesKey,
        cipher
      );

      const dec = new TextDecoder();
      return JSON.parse(dec.decode(decryptedBuffer));
    } catch (e) {
      console.error("Decryption failed:", e);
      throw new Error("Invalid Master Password or Corrupted Vault Data.");
    }
  },

  // Secure Password Generator
  // Returns { score: 0-100, label: 'Very Weak'|'Weak'|'Fair'|'Strong'|'Very Strong', color: '#hex' }
  calculatePasswordStrength(password) {
    if (!password) return { score: 0, label: "", color: "" };

    let score = 0;
    const len = password.length;

    // Length is the single biggest factor
    score += Math.min(len * 4, 40);

    const hasLower = /[a-z]/.test(password);
    const hasUpper = /[A-Z]/.test(password);
    const hasDigit = /[0-9]/.test(password);
    const hasSymbol = /[^a-zA-Z0-9]/.test(password);
    const varietyCount = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
    score += varietyCount * 10;

    // Penalize obvious weaknesses
    if (/^[a-zA-Z]+$/.test(password)) score -= 10;
    if (/^[0-9]+$/.test(password)) score -= 20;
    if (/(.)\1\1/.test(password)) score -= 10; // aaa, 111
    if (/^(123|abc|password|qwerty|admin|letmein|welcome)/i.test(password)) score -= 30;
    if (len < 8) score -= 20;

    score = Math.max(0, Math.min(100, score));

    let label, color;
    if (score < 25) { label = "Very Weak"; color = "#ef4444"; }
    else if (score < 50) { label = "Weak"; color = "#f97316"; }
    else if (score < 70) { label = "Fair"; color = "#eab308"; }
    else if (score < 90) { label = "Strong"; color = "#84cc16"; }
    else { label = "Very Strong"; color = "#22c55e"; }

    return { score, label, color };
  },



  generatePassphrase(options = {}) {
    const requested = Math.max(1, Math.min(256, Math.floor(Number(options.length) || 20)));
    // A passphrase still follows the same password policy as Random mode:
    // uppercase + lowercase + number + special character are all guaranteed.
    // Very short lengths cannot hold all four classes, so use the standard
    // generator there and let it include as many classes as the field allows.
    if (requested < 8) {
      return this.generatePassword({ length: requested, useUpper: true, useLower: true, useNumbers: true, useSymbols: true });
    }

    const words = [
      "amber","anchor","apple","arrow","atlas","autumn","bamboo","beacon","berry","breeze",
      "bridge","cactus","candle","canyon","cedar","circle","cloud","comet","coral","crystal",
      "dawn","delta","desert","dragon","eagle","ember","falcon","forest","frost","galaxy",
      "garden","glacier","harbor","hazel","island","jungle","lantern","lemon","maple","meadow",
      "meteor","midnight","mist","mountain","nebula","oasis","ocean","olive","orchid","panda",
      "pebble","phoenix","pine","planet","prism","quartz","raven","river","rocket","saffron",
      "shadow","silver","sky","solstice","sparrow","spring","star","stone","sunset","thunder",
      "tiger","violet","wave","willow","winter","zephyr"
    ];
    const secureIndex = (max) => {
      const limit = Math.floor(0x100000000 / max) * max;
      const buf = new Uint32Array(1);
      do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
      return buf[0] % max;
    };

    // Reserve two characters so the final passphrase always has a number and
    // a symbol. Build a memorable word-based core in the remaining space.
    const coreLimit = requested - 2;
    const sep = "-";
    let parts = [];
    while (parts.length < 4) {
      const w = words[secureIndex(words.length)];
      if (parts.includes(w)) continue;
      const candidate = parts.length ? parts.concat(w).join(sep) : w;
      if (candidate.length > coreLimit) break;
      parts.push(w);
    }
    if (!parts.length) parts = ["sky"];

    let core = parts.join(sep);
    // Guarantee uppercase while preserving lowercase letters in the phrase.
    // v2.4.30: pick among LETTER positions only - the old code could land on a
    // "-" separator, where toUpperCase() does nothing, so the promised
    // uppercase letter was missing and some sites rejected the passphrase.
    const letterPositions = [];
    for (let i = 0; i < core.length; i++) if (/[a-z]/.test(core[i])) letterPositions.push(i);
    const upperIndex = letterPositions[secureIndex(letterPositions.length)];
    core = core.slice(0, upperIndex) + core.charAt(upperIndex).toUpperCase() + core.slice(upperIndex + 1);

    // If the word core is shorter than the requested space, pad with lowercase
    // letters before the number/symbol suffix so all four classes survive.
    const lower = "abcdefghijklmnopqrstuvwxyz";
    while (core.length < coreLimit) core += lower[secureIndex(lower.length)];

    const numbers = "0123456789";
    const symbols = "!@#$*_-\.";
    return core.slice(0, coreLimit) + numbers[secureIndex(numbers.length)] + symbols[secureIndex(symbols.length)];
  },

  generatePassword(options = {}) {
    const {
      length = 16,
      useUpper = true,
      useLower = true,
      useNumbers = true,
      useSymbols = true
    } = options;

    const lower = "abcdefghijklmnopqrstuvwxyz";
    const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const numbers = "0123456789";
    const symbols = "!@#$*_-."; // conservative symbols accepted by most password policies

    let charset = "";
    const mandatorySets = [];

    if (useLower) { charset += lower; mandatorySets.push(lower); }
    if (useUpper) { charset += upper; mandatorySets.push(upper); }
    if (useNumbers) { charset += numbers; mandatorySets.push(numbers); }
    if (useSymbols) { charset += symbols; mandatorySets.push(symbols); }

    if (!charset) charset = lower + numbers;

    // Cryptographically secure integer selection with rejection sampling.
    // This avoids Math.random() and avoids modulo bias when charset.length
    // does not divide 2^32 evenly.
    const secureIndex = (maxExclusive) => {
      if (maxExclusive <= 1) return 0;
      const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
      const buf = new Uint32Array(1);
      do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
      return buf[0] % maxExclusive;
    };

    // Honor the requested field limit exactly, even for unusually short
    // password fields. Include as many character classes as fit, then fill
    // the remaining positions securely from the complete charset.
    const targetLength = Math.max(1, Math.min(256, Math.floor(Number(length) || 16)));
    const selectedSets = mandatorySets.slice(0, Math.min(targetLength, mandatorySets.length));

    // Guarantee every enabled character class. For normal-length passwords,
    // include a second character from each enabled class when space allows so
    // the result is visibly mixed (for example, it will not look like a
    // lowercase passphrase with only one accidental capital letter).
    const mandatory = selectedSets.map((set) => set[secureIndex(set.length)]);
    if (targetLength >= selectedSets.length * 2) {
      selectedSets.forEach((set) => mandatory.push(set[secureIndex(set.length)]));
    }

    let password = mandatory.slice(0, targetLength);
    while (password.length < targetLength) {
      password.push(charset[secureIndex(charset.length)]);
    }

    // Fisher-Yates using the same unbiased secure selector.
    for (let i = password.length - 1; i > 0; i--) {
      const j = secureIndex(i + 1);
      [password[i], password[j]] = [password[j], password[i]];
    }

    // Many enterprise/education portals require the password to start with a
    // letter. Keep the generated password strong while making that common
    // policy compatible whenever the requested length permits it.
    if (targetLength >= 1 && (useLower || useUpper)) {
      const letterSets = [];
      if (useLower) letterSets.push(lower);
      if (useUpper) letterSets.push(upper);
      if (letterSets.length) {
        // v2.4.30: just MOVE an existing letter to the front. The old code then
        // overwrote it with a fresh random letter, which could delete the only
        // character of a required class in short passwords (e.g. length 4 with
        // all four classes could end up with no uppercase letter).
        const letterIndex = password.findIndex(ch => /[A-Za-z]/.test(ch));
        if (letterIndex > 0) {
          [password[0], password[letterIndex]] = [password[letterIndex], password[0]];
        } else if (letterIndex < 0 && password.length) {
          // No letter present at all (only possible if letter classes were
          // squeezed out by a very short length): force one.
          const firstLetterSet = letterSets[secureIndex(letterSets.length)];
          password[0] = firstLetterSet[secureIndex(firstLetterSet.length)];
        }
      }
    }

    return password.slice(0, targetLength).join("");
  },

  // Password Health Audit
  evaluatePasswordHealth(password) {
    if (!password) return { score: 0, status: "Weak", issues: ["Password is empty"] };

    let score = 0;
    let issues = [];

    if (password.length >= 8) score += 20;
    if (password.length >= 12) score += 20;
    if (password.length >= 16) score += 10;

    if (/[a-z]/.test(password)) score += 10; else issues.push("Missing lowercase letter");
    if (/[A-Z]/.test(password)) score += 10; else issues.push("Missing uppercase letter");
    if (/[0-9]/.test(password)) score += 15; else issues.push("Missing number");
    if (/[^a-zA-Z0-9]/.test(password)) score += 15; else issues.push("Missing special symbol");

    let status = "Weak";
    if (score >= 80) status = "Strong";
    else if (score >= 50) status = "Fair";

    return { score, status, issues };
  },

  // Native Web Crypto TOTP / 2FA Authenticator Code Generator (RFC 6238)
  async generateTOTP(secretBase32, timeStep = 30) {
    if (!secretBase32) return { code: "------", remainingSeconds: 0 };
    try {
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
      // v2.4.30: strip spaces AND hyphens first (authenticator apps/services show
      // secrets like "ABCD-EFGH-..."), then trailing padding. js/totp.js already
      // did this; the vault generator did not and returned "ERROR" for such secrets.
      let cleanSecret = String(secretBase32).toUpperCase().replace(/[\s-]+/g, "").replace(/=+$/, "");
      if (!/^[A-Z2-7]+$/.test(cleanSecret) || cleanSecret.length < 8) throw new Error("Invalid Base32 TOTP secret");
      let bits = "";
      for (let i = 0; i < cleanSecret.length; i++) {
        const val = alphabet.indexOf(cleanSecret[i]);
        if (val === -1) throw new Error("Invalid Base32 TOTP secret");
        bits += val.toString(2).padStart(5, "0");
      }
      let bytes = new Uint8Array(Math.floor(bits.length / 8));
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(bits.substr(i * 8, 8), 2);
      }

      const epoch = Math.floor((await getTotpAdjustedNow()) / 1000);
      const counter = Math.floor(epoch / timeStep);
      const timeBuffer = new ArrayBuffer(8);
      const view = new DataView(timeBuffer);
      view.setBigUint64(0, BigInt(counter), false);

      const cryptoKey = await crypto.subtle.importKey(
        "raw",
        bytes.buffer,
        { name: "HMAC", hash: "SHA-1" },
        false,
        ["sign"]
      );

      const signature = await crypto.subtle.sign("HMAC", cryptoKey, timeBuffer);
      const sigBytes = new Uint8Array(signature);
      const offset = sigBytes[sigBytes.length - 1] & 0xf;
      const binary =
        ((sigBytes[offset] & 0x7f) << 24) |
        ((sigBytes[offset + 1] & 0xff) << 16) |
        ((sigBytes[offset + 2] & 0xff) << 8) |
        (sigBytes[offset + 3] & 0xff);

      const otp = (binary % 1000000).toString().padStart(6, "0");
      const remainingSeconds = timeStep - (epoch % timeStep);
      return { code: otp, remainingSeconds };
    } catch (err) {
      console.error("TOTP Generation Error:", err);
      return { code: "ERROR", remainingSeconds: 0 };
    }
  },

  // Get SHA-1 Prefix for HaveIBeenPwned k-Anonymity API
  async getSHA1Prefix(password) {
    const enc = new TextEncoder();
    const data = enc.encode(password);
    const hashBuffer = await crypto.subtle.digest("SHA-1", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    return {
      prefix: hashHex.substring(0, 5),
      suffix: hashHex.substring(5)
    };
  }
};

if (typeof module !== "undefined") {
  module.exports = CryptoEngine;
}
