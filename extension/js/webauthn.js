// ---- webauthn.js: platform authenticator (fingerprint) support ----
// This never leaves any secret in extension storage — only a public
// credential ID, which is useless without the physical sensor/private key
// held in the device's secure hardware (TPM / Secure Enclave / etc).
// We don't verify signatures against a server since there is no server —
// a resolved navigator.credentials.get() call means the OS itself confirmed
// the fingerprint locally, which is what we rely on here.

async function isFingerprintAvailable() {
  try {
    if (!window.PublicKeyCredential) return false;
    if (!PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch (e) {
    return false;
  }
}

function randomChallenge() {
  return crypto.getRandomValues(new Uint8Array(32));
}

function toBase64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function fromBase64(str) {
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
}

// Registers a new platform credential. Returns a base64 credential ID to store.
async function enrollFingerprint() {
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomChallenge(),
      rp: { name: 'Pro Browser Lock' },
      user: { id: userId, name: 'local-user', displayName: 'Pro Browser Lock' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60000,
      attestation: 'none',
    },
  });
  if (!credential) throw new Error('No credential returned');
  return toBase64(credential.rawId);
}

// Prompts the fingerprint/biometric sensor. Resolves true on success, false on
// user cancellation, throws on hard errors (e.g. sensor unavailable).
async function verifyFingerprint(credentialIdBase64) {
  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: randomChallenge(),
        allowCredentials: [{ type: 'public-key', id: fromBase64(credentialIdBase64) }],
        userVerification: 'required',
        timeout: 60000,
      },
    });
    return !!assertion;
  } catch (e) {
    if (e.name === 'NotAllowedError') return false; // user cancelled / didn't match
    throw e;
  }
}
