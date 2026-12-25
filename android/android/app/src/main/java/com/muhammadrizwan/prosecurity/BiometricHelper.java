package com.muhammadrizwan.prosecurity;

import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.hardware.fingerprint.FingerprintManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.security.KeyStore;
import java.util.concurrent.Executor;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Fingerprint unlock / verification via platform BiometricPrompt
 * (API 28+; no AndroidX dependency in this build).
 *
 * The vault key is wrapped with an Android Keystore AES-256-GCM key
 * that requires fingerprint authentication for EVERY use and is
 * invalidated when a new fingerprint is enrolled. Only IV+ciphertext
 * are stored (VaultStore). PIN / master password always remain as
 * fallback, and fingerprint never replaces the master password for
 * sensitive changes (enforced in the core UI).
 */
final class BiometricHelper {

    static final String KEY_ALIAS = "prosecurity_biometric_vaultkey";

    interface Callback {
        void onSuccess(byte[] vaultKeyRaw); // null for plain verify
        void onError(String message);
        // Platform error code (5=system-cancelled, 10=user-cancelled,
        // 13=negative button...). Default keeps old callers working;
        // App Lock uses it to auto-retry a system-cancelled prompt.
        default void onErrorCode(int code, String message) { onError(message); }
    }

    private BiometricHelper() {}

    // Exactly one system prompt at a time: a second authenticate()
    // cancels the first on many phones (intermittent "cancelled").
    private static boolean promptActive = false;
    private static long promptStartedAt = 0;
    private static int promptGeneration = 0;
    private static CancellationSignal activeSignal = null;
    private static volatile boolean promptShown = false;
    // Watchdog/launch MUST run on a plain main Handler, not on the
    // activity decorView: postDelayed on a view that gets detached
    // (lock activity finishes / is recreated) can be dropped, which
    // left promptActive stuck true forever — every later fingerprint
    // attempt then refused with "already showing" and no prompt ever
    // appeared again (App Lock "fingerprint sahi call ni kr rha").
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /** True once the system sheet is actually on screen (auth
     *  failed/succeeded/error callback, or caller saw focus leave). */
    static boolean isPromptShown() { return promptShown; }
    static void markPromptShown() { promptShown = true; }
    /** Cancel a prompt that never appeared so a retry can fire. */
    static synchronized void cancelPrompt() {
        try { if (activeSignal != null) activeSignal.cancel(); }
        catch (Exception ignored) {}
        promptActive = false; activeSignal = null; promptShown = false;
        promptGeneration++;
    }

    static synchronized boolean isPromptActive() {
        return promptActive
                && System.currentTimeMillis() - promptStartedAt < 45_000;
    }

    private static synchronized int beginPrompt(Callback cb) {
        if (promptActive) {
            long age = System.currentTimeMillis() - promptStartedAt;
            // v2.5.43: a prompt that was begun but whose sheet never
            // appeared (system-cancelled during window transition,
            // no callback) must not block the auto-call and force
            // the user onto a "Use fingerprint" button. After 1.5s
            // unseen it is stuck: cancel/reset and let this call
            // prompt for real. A sheet actually on screen
            // (promptShown) is never pre-empted.
            if (age < 45_000 && promptShown) {
                cb.onError("Fingerprint prompt is already showing. Use it, or tap Use PIN / password.");
                return -1;
            }
            if (age < 800) {
                // v2.6.2: a just-begun prompt whose sheet is not up
                // yet (previous flow still tearing down) must not
                // dump the user on a "Use fingerprint" button.
                // Code -2 = caller auto-retries silently.
                cb.onErrorCode(-2, "Fingerprint prompt is already opening. Wait a moment, or tap Use PIN / password.");
                return -1;
            }
            // Stuck prompt (system never called back): cancel and reset
            // instead of refusing fingerprint for the rest of the process.
            try { if (activeSignal != null) activeSignal.cancel(); }
            catch (Exception ignored) {}
            promptActive = false;
            activeSignal = null;
        }
        promptActive = true;
        promptShown = false;
        promptStartedAt = System.currentTimeMillis();
        return ++promptGeneration;
    }

    private static synchronized void endPrompt() {
        promptActive = false;
        activeSignal = null;
    }

    private static synchronized void endPromptIfGeneration(int gen) {
        if (gen == promptGeneration) endPrompt();
    }

    private static void authenticate(Activity activity, String title,
                                     String subtitle, Callback cb,
                                     Runnable onAuthenticated) {
        if (activity.isFinishing() || activity.isDestroyed()) {
            cb.onError("Fingerprint prompt could not open because the app was closing. Reopen PRO SECURITY and tap the fingerprint button.");
            return;
        }
        final int gen = beginPrompt(cb);
        if (gen < 0) return;
        // Fail-safe: if the system never calls back (prompt killed by
        // OEM/activity teardown), promptActive would stick forever and
        // every later fingerprint attempt would refuse. Reset after 60s
        // (generation-checked so an old watchdog cannot clear a new prompt).
        MAIN.postDelayed(() -> endPromptIfGeneration(gen), 60_000);
        // v2.5.27: post (async, next loop) without the old 150ms
        // wait; callers gate on window focus and App Lock retries a
        // system-cancel once.
        MAIN.postDelayed(() -> {
            if (gen != promptGeneration) return;
            if (activity.isFinishing() || activity.isDestroyed()) {
                endPromptIfGeneration(gen);
                cb.onErrorCode(5, "Fingerprint prompt was interrupted. Tap the fingerprint button to try again, or use PIN.");
                return;
            }
            try {
                CancellationSignal signal = new CancellationSignal();
                synchronized (BiometricHelper.class) { activeSignal = signal; }
                prompt(activity, title, subtitle).authenticate(
                        signal, activity.getMainExecutor(),
                        authCallback(cb, onAuthenticated, gen));
            } catch (Exception e) {
                endPromptIfGeneration(gen);
                cb.onError("Fingerprint prompt could not open (" +
                        e.getClass().getSimpleName() + "). Tap the fingerprint button to try again, or use PIN.");
            }
        }, 0);
    }

    /** @return null if usable, else reason: old-android/no-hardware/none-enrolled/unavailable */
    static String unavailableReason(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return "old-android";
        if (!ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_FINGERPRINT)) {
            // Some devices report biometric hardware without the legacy flag.
            BiometricManager bm = ctx.getSystemService(BiometricManager.class);
            if (bm == null) return "no-hardware";
            int r = canAuth(bm);
            if (r == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) return "no-hardware";
            if (r == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return "none-enrolled";
            return r == BiometricManager.BIOMETRIC_SUCCESS ? null : "unavailable";
        }
        BiometricManager bm = ctx.getSystemService(BiometricManager.class);
        if (bm != null) {
            int r = canAuth(bm);
            if (r == BiometricManager.BIOMETRIC_SUCCESS) return null;
            if (r == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) return "none-enrolled";
            if (r == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) return "no-hardware";
            return "unavailable";
        }
        FingerprintManager fm = ctx.getSystemService(FingerprintManager.class);
        if (fm == null || !fm.isHardwareDetected()) return "no-hardware";
        if (!fm.hasEnrolledFingerprints()) return "none-enrolled";
        return null;
    }

    /** STRONG or WEAK: budget-phone fingerprint sensors are often
     *  Class 2 (WEAK); requiring STRONG made the prompt never appear
     *  even though a fingerprint was enrolled and enabled. */
    private static int canAuth(BiometricManager bm) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return bm.canAuthenticate(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK);
        }
        return bm.canAuthenticate();
    }

    private static SecretKey getOrCreateKey(boolean create) throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        if (!create) return null;
        KeyGenerator gen = KeyGenerator.getInstance(
                KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true);
        // 30-second authentication validity: the user authenticates with
        // the system prompt first, then the key can be used once inside
        // that window. This is what makes Class-2 (weak) fingerprint
        // sensors work; per-use STRONG-only keys silently never prompt
        // on those phones.
        spec.setUserAuthenticationValidityDurationSeconds(30);
        gen.init(spec.build());
        return gen.generateKey();
    }

    private static void deleteKey() {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) ks.deleteEntry(KEY_ALIAS);
        } catch (Exception ignored) {
        }
    }

    static void disable(Context ctx) {
        VaultStore.clearFingerprintWrap(ctx);
        deleteKey();
    }

    private static BiometricPrompt prompt(Activity activity, String title,
                                          String subtitle) {
        Executor executor = activity.getMainExecutor();
        BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity)
                .setTitle(title)
                .setSubtitle(subtitle)
                // No description: duplicated "PRO SECURITY" lines in sheet.
                .setNegativeButton("Use PIN / password", executor,
                        (dialog, which) -> { /* error callback fires */ });
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // v2.5.31 SECURITY: confirmation REQUIRED. With WEAK
            // allowed (budget fingerprint sensors are Class 2), weak
            // FACE unlock is an implicit modality: with confirmation
            // off it succeeded silently the moment the sheet appeared
            // — App Lock opened with no fingerprint touch at all
            // (user video). Confirmation only adds a tap after an
            // implicit (face) match; explicit fingerprint is
            // unaffected.
            builder.setConfirmationRequired(true);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK);
        }
        return builder.build();
    }

    private static BiometricPrompt.AuthenticationCallback authCallback(
            final Callback cb, final Runnable onAuthenticatedCipher,
            final int gen) {
        return new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationError(int errorCode, CharSequence errString) {
                // Stale prompt (watchdog/user cancelled it and a retry
                // superseded it): its callbacks must do NOTHING — in
                // particular a late success from a cancelled prompt
                // must never unlock anything (v2.5.31).
                if (gen != promptGeneration) return;
                promptShown = true;
                endPrompt();
                // Platform error codes (constants are not public API):
                // 5=ERROR_CANCELED, 10=ERROR_USER_CANCELED, 13=ERROR_NEGATIVE_BUTTON
                if (errorCode == 10 || errorCode == 13 || errorCode == 5)
                    cb.onErrorCode(errorCode, "Fingerprint cancelled. Tap the fingerprint button to try again, or use PIN.");
                else if (errorCode == 7) // ERROR_LOCKOUT
                    cb.onErrorCode(errorCode, "Too many fingerprint attempts. Wait a little, or use PIN.");
                else if (errorCode == 9) // ERROR_LOCKOUT_PERMANENT
                    cb.onErrorCode(errorCode, "Fingerprint is locked on this phone. Unlock the phone with its PIN/pattern once, or use PIN here.");
                else if (errorCode == 11) // ERROR_NO_BIOMETRICS
                    cb.onErrorCode(errorCode, "No fingerprint is set up on this phone. Add one in phone Settings, or use PIN.");
                else if (errorCode == 12 || errorCode == 1) // HW unavailable / not present
                    cb.onErrorCode(errorCode, "Fingerprint sensor is not available right now. Use PIN.");
                else if (errorCode == 3) // ERROR_TIMEOUT
                    cb.onErrorCode(errorCode, "Fingerprint prompt timed out. Tap the fingerprint button to try again, or use PIN.");
                else if (errorCode == 8) // ERROR_VENDOR / sensor-specific
                    cb.onErrorCode(errorCode, "Fingerprint sensor error: " + errString + ". Tap the fingerprint button to try again, or use PIN.");
                else
                    cb.onErrorCode(errorCode, "Fingerprint did not work: " + errString +
                            " (code " + errorCode + "). Tap the fingerprint button to try again, or use PIN.");
            }

            @Override
            public void onAuthenticationSucceeded(
                    BiometricPrompt.AuthenticationResult result) {
                if (gen != promptGeneration) return; // stale: never succeed
                promptShown = true;
                endPrompt();
                onAuthenticatedCipher.run();
            }
            @Override
            public void onAuthenticationFailed() {
                if (gen != promptGeneration) return;
                promptShown = true; // sheet is definitely on screen
            }
        };
    }

    /** Enable: prompt, then encrypt the raw vault key under the Keystore key. */
    static void enable(Activity activity, byte[] vaultKeyRaw, Callback cb) {
        String reason = unavailableReason(activity);
        if (reason != null) {
            cb.onError(reasonText(reason));
            return;
        }
        final boolean hadExistingWrap = VaultStore.fingerprintEnabled(activity);
        try {
            deleteKey(); // fresh key bound to current enrollments
            SecretKey key = getOrCreateKey(true);
            Callback enableCb = new Callback() {
                @Override
                public void onSuccess(byte[] vaultKeyRaw) {
                    cb.onSuccess(vaultKeyRaw);
                }
                @Override
                public void onError(String message) {
                    if (hadExistingWrap) VaultStore.markFingerprintNeedsReenable(activity);
                    cb.onError(message);
                }
                @Override
                public void onErrorCode(int code, String message) {
                    if (hadExistingWrap) VaultStore.markFingerprintNeedsReenable(activity);
                    cb.onErrorCode(code, message);
                }
            };
            authenticate(activity, "Enable fingerprint unlock",
                    "Confirm your fingerprint", enableCb, () -> {
                                try {
                                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                                    cipher.init(Cipher.ENCRYPT_MODE, key);
                                    byte[] iv = cipher.getIV();
                                    byte[] wrapped = cipher.doFinal(vaultKeyRaw);
                                    VaultStore.saveFingerprintWrap(activity,
                                            Base64.encodeToString(iv, Base64.NO_WRAP),
                                            Base64.encodeToString(wrapped, Base64.NO_WRAP));
                                    cb.onSuccess(null);
                                } catch (Exception e) {
                                    if (hadExistingWrap) VaultStore.markFingerprintNeedsReenable(activity);
                                    cb.onError("Fingerprint was accepted but could not be saved (" +
                                            e.getClass().getSimpleName() + "). Unlock the phone with fingerprint once, then try again in Settings.");
                                }
                            });
        } catch (Exception e) {
            if (hadExistingWrap) VaultStore.markFingerprintNeedsReenable(activity);
            cb.onError("Fingerprint could not be turned on on this phone.");
        }
    }

    /** Unlock: prompt, then decrypt and return the raw vault key. */
    static void unlock(Activity activity, Callback cb) {
        String reason = unavailableReason(activity);
        if (reason != null) {
            cb.onError(reasonText(reason));
            return;
        }
        String ivB64 = VaultStore.fingerprintIv(activity);
        String cipherB64 = VaultStore.fingerprintCipher(activity);
        if (ivB64 == null || cipherB64 == null) {
            cb.onError("Fingerprint unlock is not turned on.");
            return;
        }
        try {
            SecretKey key = getOrCreateKey(false);
            if (key == null) throw new KeyPermanentlyInvalidatedException();
            byte[] wrapped = Base64.decode(cipherB64, Base64.DEFAULT);
            byte[] iv = Base64.decode(ivB64, Base64.DEFAULT);
            authenticate(activity, "Unlock PRO SECURITY", "Touch the fingerprint sensor",
                    cb, () -> {
                                try {
                                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                                    cipher.init(Cipher.DECRYPT_MODE, key,
                                            new GCMParameterSpec(128, iv));
                                    cb.onSuccess(cipher.doFinal(wrapped));
                                } catch (android.security.keystore.UserNotAuthenticatedException e) {
                                    // Wrap was made with an older strong-only
                                    // key this sensor cannot authorize.
                                    VaultStore.markFingerprintNeedsReenable(activity);
                                    deleteKey();
                                    cb.onError("Fingerprint was accepted, but its old setup cannot open the vault on this sensor. Unlock with PIN or master password once, then enable fingerprint again in Settings.");
                                } catch (Exception e) {
                                    VaultStore.markFingerprintNeedsReenable(activity);
                                    deleteKey();
                                    cb.onError("Fingerprint was accepted, but the vault key could not be opened (" +
                                            e.getClass().getSimpleName() + "). Unlock with PIN or master password once, then enable fingerprint again in Settings.");
                                }
                            });
        } catch (KeyPermanentlyInvalidatedException e) {
            // New fingerprint enrolled / lock screen changed: wrap is dead.
            VaultStore.markFingerprintNeedsReenable(activity);
            deleteKey();
            cb.onError("Fingerprint changed on this phone, so fingerprint unlock "
                    + "was turned off. Unlock with PIN or master password, then "
                    + "enable fingerprint again in Settings.");
        } catch (Exception e) {
            cb.onError("Fingerprint unlock could not start (" +
                    e.getClass().getSimpleName() + "). Tap the fingerprint button to try again, or use PIN.");
        }
    }

    /** App Lock, WhatsApp-style: system sheet "Unlock to use <App> /
     *  Touch the fingerprint sensor / Use pattern" — device credential
     *  (pattern/PIN/password) is the in-sheet fallback, no custom PIN
     *  screen. Falls back to plain verify (negative button) when the
     *  device has no lock credential set. */
    static void verifyDevice(Activity activity, String appLabel, Callback cb) {
        // Plain prompt, NO CryptoObject: the 30s Keystore auth
        // validity window (vault-key wrap only) can never authorize
        // App Lock; every unlock needs a fresh success in THIS
        // prompt (fingerprint, confirmed face, or device credential).
        String reason = unavailableReason(activity);
        android.app.KeyguardManager km = (android.app.KeyguardManager)
                activity.getSystemService(Context.KEYGUARD_SERVICE);
        boolean deviceSecure = km != null && km.isDeviceSecure();
        if (reason != null && !deviceSecure) {
            cb.onError(reasonText(reason));
            return;
        }
        if (!deviceSecure || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // No device credential: PRO SECURITY PIN is the fallback.
            authenticate(activity, "Unlock to use " + appLabel,
                    "Touch the fingerprint sensor", cb, () -> cb.onSuccess(null));
            return;
        }
        final int gen = beginPrompt(cb);
        if (gen < 0) return;
        MAIN.postDelayed(() -> endPromptIfGeneration(gen), 60_000);
        MAIN.post(() -> {
            if (gen != promptGeneration) return;
            if (activity.isFinishing() || activity.isDestroyed()) {
                endPromptIfGeneration(gen);
                cb.onErrorCode(5, "Fingerprint prompt was interrupted.");
                return;
            }
            try {
                CancellationSignal signal = new CancellationSignal();
                synchronized (BiometricHelper.class) { activeSignal = signal; }
                BiometricPrompt.Builder b = new BiometricPrompt.Builder(activity)
                        .setTitle("Unlock to use " + appLabel)
                        .setSubtitle("Touch the fingerprint sensor");
                // No setDescription: it duplicated "PRO SECURITY"
                // under the subtitle in the sheet.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    b.setAllowedAuthenticators(
                            BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.BIOMETRIC_WEAK
                            | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
                } else {
                    b.setDeviceCredentialAllowed(true); // API 29
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q)
                    // See prompt(): weak face must not silently
                    // succeed; explicit fingerprint unaffected.
                    b.setConfirmationRequired(true);
                b.build().authenticate(signal, activity.getMainExecutor(),
                        authCallback(cb, () -> cb.onSuccess(null), gen));
            } catch (Exception e) {
                endPromptIfGeneration(gen);
                cb.onError("Fingerprint prompt could not open (" +
                        e.getClass().getSimpleName() + "). Use PIN instead.");
            }
        });
    }

    /** Plain verification for reveal/copy/autofill (vault already open). */
    static void verify(Activity activity, String actionLabel, Callback cb) {
        String reason = unavailableReason(activity);
        if (reason != null) {
            cb.onError(reasonText(reason));
            return;
        }
        authenticate(activity, "Verify to " + actionLabel, "Use your fingerprint",
                cb, () -> cb.onSuccess(null));
    }

    static String reasonText(String reason) {
        if ("none-enrolled".equals(reason))
            return "No fingerprint is set up on this phone. Add one in the phone "
                    + "Settings (Security / Fingerprint), then come back.";
        if ("no-hardware".equals(reason))
            return "This phone has no fingerprint sensor.";
        if ("old-android".equals(reason))
            return "Fingerprint unlock needs Android 9 or newer.";
        return "Fingerprint is not available right now.";
    }
}
