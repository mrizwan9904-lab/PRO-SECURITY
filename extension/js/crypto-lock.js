// ---- crypto-lock.js: PIN/password verification hashing ----
// Note: this hashes PINs/answers so nothing is stored in plain text.
// It is NOT full disk encryption — a browser extension can't provide that.
//
// saltedHash() used to be a single SHA-256(salt + ':' + secret) pass. That's
// fast to compute, which is exactly the problem: a 4-6 digit PIN only has
// 10,000-1,000,000 possibilities, and a single SHA-256 hash can be brute-
// forced against all of them in well under a second on commodity GPU
// hardware if someone gets the stored hash out of chrome.storage.local.
// PBKDF2 with a high iteration count makes each guess deliberately slow,
// which is the whole point for low-entropy secrets like PINs.
//
// The function signatures remain compatible. Existing pre-2.3.41 credentials
// are verified with the legacy SHA-256 scheme and transparently migrated to
// PBKDF2 after a successful verification, so upgrading the extension does not
// lock an existing user out.


const PBKDF2_ITERATIONS = 600000;

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bytesToHex(new Uint8Array(buf));
}

function generateSalt() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return bytesToHex(bytes);
}

async function saltedHash(secret, saltHex) {
  const saltBytes = hexToBytes(saltHex);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256 // 256 bits = 32 bytes, same output length as the old SHA-256 hash
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

function bytesToHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

async function legacySaltedHash(secret, saltHex) {
  return sha256(saltHex + ':' + secret);
}

// Verifies both the current PBKDF2 scheme and the pre-2.3.41 SHA-256 scheme.
// Legacy credentials are transparently upgraded after a successful match.
async function verifySecretHash(secret, saltHex, storedHash, scheme) {
  if (!saltHex || !storedHash) return { ok: false, needsUpgrade: false };

  if (scheme === 'pbkdf2-sha256-600000') {
    return { ok: (await saltedHash(secret, saltHex)) === storedHash, needsUpgrade: false };
  }

  // Pre-2.3.41 used SHA-256(salt + ':' + secret). A successful legacy
  // verification must be upgraded immediately; otherwise users upgrading
  // from an older build would be told that their correct PIN/password is
  // wrong forever. Keep the same salt during migration.
  const legacyOk = (await legacySaltedHash(secret, saltHex)) === storedHash;
  if (!legacyOk) return { ok: false, needsUpgrade: false };

  const upgradedHash = await saltedHash(secret, saltHex);
  const upgrade = {
    userSecretHash: upgradedHash,
    authHashScheme: 'pbkdf2-sha256-600000',
  };

  // Older Browser Lock records did not persist pinLength. Recover it from
  // the successfully verified PIN so the lock screen shows the right number
  // of dots after an upgrade. Never infer it for passwords/patterns.
  try {
    if (typeof Store !== 'undefined' && Store && typeof Store.get === 'function') {
      const current = await Store.get(['authMethod', 'pinLength']);
      if (current?.authMethod === 'pin' && !current.pinLength && /^[0-9]{4,6}$/.test(secret)) {
        upgrade.pinLength = secret.length;
      }
    }
  } catch (_) {}

  try {
    if (typeof Store !== 'undefined' && Store && typeof Store.set === 'function') {
      await Store.set(upgrade);
    }
  } catch (_) {
    // Verification already succeeded; a storage migration failure must not
    // turn a valid credential into a false authentication failure.
  }

  return { ok: true, needsUpgrade: true };
}
