package com.muhammadrizwan.prosecurity;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashSet;
import java.util.Set;

/**
 * Private on-device storage for the native shell:
 *  - encrypted vault meta (ciphertext + wrapped keys only), mirrored
 *    from the WebView core on unlock/save so the autofill service can
 *    offer datasets and the unlock activity can decrypt after auth;
 *  - fingerprint-wrapped vault key (Android Keystore AES-GCM, key
 *    requires fingerprint per use; only IV+ciphertext stored here).
 * No plaintext secret is ever written here.
 */
final class VaultStore {

    private static final String PREFS = "prosecurity_native";
    private static final String KEY_META = "vaultMetaJson";
    private static final String KEY_FP_IV = "fpIv";
    private static final String KEY_FP_CIPHER = "fpCipher";
    private static final String KEY_FP_NEEDS_REENABLE = "fpNeedsReenable";

    private VaultStore() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void saveMeta(Context ctx, String metaJson) {
        if (metaJson == null || metaJson.isEmpty()) return;
        // commit (not apply): the autofill service may run in a
        // fresh process right after; metadata must be durable.
        prefs(ctx).edit().putString(KEY_META, metaJson)
                .putLong("vaultMetaAt", System.currentTimeMillis()).commit();
    }

    static JSONObject loadMeta(Context ctx) {
        String json = prefs(ctx).getString(KEY_META, null);
        if (json == null) return null;
        try {
            JSONObject meta = new JSONObject(json);
            if (!meta.has("encryptedVault") || !meta.has("vaultKeyEncByMP")) return null;
            return meta;
        } catch (Exception e) {
            return null;
        }
    }

    // v2.5.21 autofill-save: native code added a login and updated
    // the encrypted vault in this mirror. The WebView core must adopt
    // it (merge + sync pending) before mirroring its older copy back,
    // or the saved login would be silently lost.
    private static final String KEY_PENDING_VAULT_AT = "pendingNativeVaultAt";

    static void saveMetaWithPendingVault(Context ctx, String metaJson) {
        prefs(ctx).edit().putString(KEY_META, metaJson)
                .putLong("vaultMetaAt", System.currentTimeMillis())
                .putLong(KEY_PENDING_VAULT_AT, System.currentTimeMillis())
                .commit();
    }

    static String pendingNativeVault(Context ctx) {
        if (prefs(ctx).getLong(KEY_PENDING_VAULT_AT, 0) == 0) return null;
        JSONObject meta = loadMeta(ctx);
        return meta == null ? null : meta.optString("encryptedVault", null);
    }

    static void clearPendingNativeVault(Context ctx) {
        prefs(ctx).edit().remove(KEY_PENDING_VAULT_AT).commit();
    }

    static long metaUpdatedAt(Context ctx) {
        return prefs(ctx).getLong("vaultMetaAt", 0);
    }



    // v3.3.0 strict autofill metadata: SHA-256 hashes of login
    // domains/packages/title tokens only. No usernames/passwords.
    static void saveMatchMetadata(Context ctx, JSONObject vault) {
        try {
            Set<String> login = new HashSet<>(), totp = new HashSet<>();
            JSONArray logins = vault == null ? null : vault.optJSONArray("logins");
            if (logins != null) for (int i = 0; i < logins.length(); i++) {
                JSONObject e = logins.optJSONObject(i); if (e == null) continue;
                if (e.optString("password","").isEmpty() && e.optString("username","").isEmpty() && e.optString("totp","").isEmpty()) continue;
                for (String id : AutofillMatch.identifiersForItem(e.optString("title",""), e.optString("url",""))) {
                    login.add(AutofillMatch.hashIdentifier(id));
                    if (!e.optString("totp","").isEmpty()) totp.add(AutofillMatch.hashIdentifier(id));
                }
            }
            JSONObject meta = loadMeta(ctx);
            String fp = meta == null ? ""
                    : AutofillMatch.hashIdentifier(
                            meta.optString("encryptedVault", ""));
            boolean ok = prefs(ctx).edit()
                .putStringSet("matchHashes", login)
                .putStringSet("matchHashesTotp", totp)
                .putString("matchVaultFp", fp)
                .putLong("matchMetaAt", System.currentTimeMillis()).commit();
            if (!ok) clearMatchMetadata(ctx);
        } catch (Exception ignored) {
            try { clearMatchMetadata(ctx); } catch (Exception ignored2) {}
        }
    }
    static Set<String> matchHashes(Context ctx, boolean totpOnly) {
        Set<String> v = prefs(ctx).getStringSet(totpOnly ? "matchHashesTotp" : "matchHashes", null);
        return v == null ? null : new HashSet<>(v);
    }
    static boolean hasMatchMetadata(Context ctx) {
        return prefs(ctx).contains("matchHashes");
    }
    static long matchMetaAt(Context ctx) {
        return prefs(ctx).getLong("matchMetaAt", 0);
    }
    /** Vault badla (import/restore) lekin unlock nahi hua: purane
     *  vault ke hashes strict match ko sab apps par band kar dete
     *  thay. Metadata saaf karo; agle unlock par dobara banegi,
     *  tab tak auth-gated chip offer hogi (chooser filter karega). */
    static void clearMatchMetadata(Context ctx) {
        prefs(ctx).edit().remove("matchHashes")
            .remove("matchHashesTotp").remove("matchMetaAt")
            .remove("matchVaultFp").commit();
    }
    /** v3.3.15: metadata usi vault se bani hai ya nahi — timestamp
     *  nahi, encryptedVault fingerprint. Purani build ki metadata
     *  (fp nahi) stale hai: ek dafa auth-gated chip, unlock par
     *  dobara banegi. PIN change se stale nahi hoti. */
    static boolean matchMetadataStale(Context ctx) {
        try {
            if (matchMetaAt(ctx) == 0) return true;
            String fp = prefs(ctx).getString("matchVaultFp", "");
            JSONObject meta = loadMeta(ctx);
            if (meta == null) return false;
            if (fp == null || fp.isEmpty()) return true;
            return !fp.equals(AutofillMatch.hashIdentifier(
                    meta.optString("encryptedVault", "")));
        } catch (Exception e) { return true; }
    }
    // Drive sync state (no token stored)
    static void saveDriveState(Context ctx, boolean connected, String email, long lastSync, boolean pending) {
        prefs(ctx).edit().putBoolean("driveConnected", connected)
            .putString("driveEmail", email == null ? "" : email)
            .putLong("driveLastSyncAt", lastSync)
            .putBoolean("drivePending", pending).commit();
    }
    static boolean driveConnected(Context ctx){ return prefs(ctx).getBoolean("driveConnected", false); }
    static String driveEmail(Context ctx){ return prefs(ctx).getString("driveEmail",""); }
    static long driveLastSyncAt(Context ctx){ return prefs(ctx).getLong("driveLastSyncAt",0); }
    static boolean drivePending(Context ctx){ return prefs(ctx).getBoolean("drivePending", false); }
    static void setDrivePending(Context ctx, boolean p){ prefs(ctx).edit().putBoolean("drivePending",p).commit(); }

    static boolean fingerprintEnabled(Context ctx) {
        SharedPreferences p = prefs(ctx);
        return p.getString(KEY_FP_IV, null) != null
                && p.getString(KEY_FP_CIPHER, null) != null;
    }

    static void saveFingerprintWrap(Context ctx, String ivB64, String cipherB64) {
        prefs(ctx).edit()
                .putString(KEY_FP_IV, ivB64)
                .putString(KEY_FP_CIPHER, cipherB64)
                .remove(KEY_FP_NEEDS_REENABLE)
                .apply();
    }

    static boolean fingerprintNeedsReenable(Context ctx) {
        return prefs(ctx).getBoolean(KEY_FP_NEEDS_REENABLE, false);
    }

    /** Old/invalidated wrap removed, but remember to guide re-enable. */
    static void markFingerprintNeedsReenable(Context ctx) {
        prefs(ctx).edit()
                .remove(KEY_FP_IV).remove(KEY_FP_CIPHER)
                .putBoolean(KEY_FP_NEEDS_REENABLE, true)
                .apply();
    }

    static String fingerprintIv(Context ctx) {
        return prefs(ctx).getString(KEY_FP_IV, null);
    }

    static String fingerprintCipher(Context ctx) {
        return prefs(ctx).getString(KEY_FP_CIPHER, null);
    }

    static void clearFingerprintWrap(Context ctx) {
        prefs(ctx).edit().remove(KEY_FP_IV).remove(KEY_FP_CIPHER)
                .remove(KEY_FP_NEEDS_REENABLE).apply();
    }
}
