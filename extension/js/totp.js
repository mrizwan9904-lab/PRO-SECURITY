// ---- totp.js: TOTP (RFC 6238) using Web Crypto, no external libraries ----

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

async function getTotpCorrectionTime(now = Date.now()) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return now;
  const data = await new Promise(resolve => chrome.storage.local.get(['totpClockOffsetMs','totpClockCorrectionEnabled'], resolve));
  return now + (data.totpClockCorrectionEnabled ? (Number(data.totpClockOffsetMs) || 0) : 0);
}

function base32Encode(bytes) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    const chunk = bits.slice(i, i + 5).padEnd(5, '0');
    out += BASE32_ALPHABET[parseInt(chunk, 2)];
  }
  return out;
}

function base32Decode(str) {
  const raw = String(str || '').trim().replace(/[\s-]/g, '').toUpperCase();
  if (!raw || !/^[A-Z2-7]+=*$/.test(raw)) throw new Error('Invalid Base32 TOTP secret.');
  const firstPad = raw.indexOf('=');
  if (firstPad >= 0 && /[^=]/.test(raw.slice(firstPad))) throw new Error('Invalid Base32 padding.');
  const clean = firstPad >= 0 ? raw.slice(0, firstPad) : raw;
  if (!clean.length || clean.length % 8 === 1) throw new Error('Invalid Base32 length.');
  let bits = '';
  for (const c of clean) {
    const idx = BASE32_ALPHABET.indexOf(c);
    if (idx < 0) throw new Error('Invalid Base32 character.');
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  if (!bytes.length) throw new Error('Invalid Base32 secret.');
  return new Uint8Array(bytes);
}

// 20 random bytes = a standard-strength TOTP secret
function generateTotpSecret() {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

function otpauthUri(secretBase32, label = 'Pro Browser Lock', issuer = 'Pro Browser Lock') {
  const params = new URLSearchParams({ secret: secretBase32, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(label)}?${params.toString()}`;
}

async function totpCodeForCounter(secretBase32, counter) {
  const keyBytes = base32Decode(secretBase32);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  // JS numbers are safe up to 2^53; counter won't realistically overflow 32 bits for centuries
  view.setUint32(4, counter, false);

  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, counterBuf));

  const offset = sig[19] & 0x0f;
  const binary =
    ((sig[offset] & 0x7f) << 24) | ((sig[offset + 1] & 0xff) << 16) | ((sig[offset + 2] & 0xff) << 8) | (sig[offset + 3] & 0xff);
  const code = binary % 1000000;
  return String(code).padStart(6, '0');
}

async function currentTotpCode(secretBase32, stepSeconds = 30, forTime = null) {
  if (forTime == null) forTime = await getTotpCorrectionTime();
  const counter = Math.floor(forTime / 1000 / stepSeconds);
  return totpCodeForCounter(secretBase32, counter);
}

// Accepts a code if it matches the current step or one step before/after,
// to tolerate small clock drift between the device and the authenticator app.
async function verifyTotpCode(secretBase32, inputCode, stepSeconds = 30, window = 1, forTime = null) {
  if (forTime == null) forTime = await getTotpCorrectionTime();
  const cleanInput = String(inputCode).trim();
  const counter = Math.floor(forTime / 1000 / stepSeconds);
  for (let i = -window; i <= window; i++) {
    const code = await totpCodeForCounter(secretBase32, counter + i);
    if (code === cleanInput) return true;
  }
  return false;
}
