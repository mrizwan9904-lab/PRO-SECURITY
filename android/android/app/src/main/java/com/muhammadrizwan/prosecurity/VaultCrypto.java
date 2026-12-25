package com.muhammadrizwan.prosecurity;

import android.os.Build;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Native mirror of core/shared/crypto.js formats.
 * Formats: PBKDF2-HMAC-SHA256 (password as UTF-8 bytes, as Web Crypto does)
 * -> AES-256-GCM; wrapped keys and the vault payload are
 * base64(JSON{iv:[...],cipher:[...]}) with a 128-bit GCM tag.
 * Nothing here logs or persists plaintext.
 */
final class VaultCrypto {

    private VaultCrypto() {}

    /**
     * PBKDF2-HMAC-SHA256, 32-byte output (exact UTF-8 password bytes).
     * Uses Android's native SecretKeyFactory on API 26+ for ASCII passwords
     * and falls back to the manual HMAC-SHA256 loop for non-ASCII UTF-8
     * passwords or pre-API-26 devices (preserving exact Web Crypto parity).
     */
    static byte[] pbkdf2(String secret, byte[] salt, int iterations)
            throws GeneralSecurityException {
        boolean ascii = true;
        for (int i = 0; i < secret.length(); i++) {
            if (secret.charAt(i) > 0x7f) {
                ascii = false;
                break;
            }
        }
        if (ascii && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            char[] chars = secret.toCharArray();
            PBEKeySpec spec = new PBEKeySpec(chars, salt, iterations, 256);
            try {
                SecretKeyFactory skf = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
                return skf.generateSecret(spec).getEncoded();
            } finally {
                spec.clearPassword();
                Arrays.fill(chars, '\0');
            }
        }
        byte[] keyBytes = secret.getBytes(StandardCharsets.UTF_8);
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(keyBytes, "HmacSHA256"));
            byte[] block = Arrays.copyOf(salt, salt.length + 4);
            block[salt.length + 3] = 1; // block index 1, big-endian
            byte[] u = mac.doFinal(block);
            byte[] out = u.clone();
            for (int i = 1; i < iterations; i++) {
                u = mac.doFinal(u);
                for (int j = 0; j < out.length; j++) out[j] ^= u[j];
            }
            return out;
        } finally {
            Arrays.fill(keyBytes, (byte) 0);
        }
    }

    private static byte[] jsonByteArray(JSONArray arr) {
        byte[] out = new byte[arr.length()];
        for (int i = 0; i < arr.length(); i++) out[i] = (byte) arr.optInt(i);
        return out;
    }

    /** Decrypt a base64(JSON{iv,cipher}) AES-GCM payload. */
    static byte[] decryptPayload(String payloadBase64, byte[] key)
            throws Exception {
        JSONObject decoded = new JSONObject(
                new String(Base64.decode(payloadBase64, Base64.DEFAULT),
                        StandardCharsets.UTF_8));
        byte[] iv = jsonByteArray(decoded.getJSONArray("iv"));
        byte[] cipherBytes = jsonByteArray(decoded.getJSONArray("cipher"));
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,
                new SecretKeySpec(key, "AES"),
                new GCMParameterSpec(128, iv));
        return cipher.doFinal(cipherBytes);
    }

    /** Unwrap the vault key with a master-password/PIN-derived key. */
    static byte[] unwrapVaultKey(String wrappedBase64, String secret,
                                 byte[] salt, int iterations) throws Exception {
        byte[] wrappingKey = pbkdf2(secret, salt, iterations);
        try {
            return decryptPayload(wrappedBase64, wrappingKey);
        } finally {
            Arrays.fill(wrappingKey, (byte) 0);
        }
    }

    /** Decrypt the vault JSON with the raw vault key. */
    static JSONObject decryptVault(String encryptedVault, byte[] vaultKey)
            throws Exception {
        byte[] plain = decryptPayload(encryptedVault, vaultKey);
        try {
            return new JSONObject(new String(plain, StandardCharsets.UTF_8));
        } finally {
            Arrays.fill(plain, (byte) 0);
        }
    }

    /** Encrypt to base64(JSON{iv:[...],cipher:[...]}) — crypto.js format. */
    static String encryptPayload(byte[] plain, byte[] key) throws Exception {
        byte[] iv = new byte[12];
        new java.security.SecureRandom().nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"),
                new GCMParameterSpec(128, iv));
        byte[] cipherBytes = cipher.doFinal(plain);
        JSONObject decoded = new JSONObject();
        JSONArray ivArr = new JSONArray();
        for (byte b : iv) ivArr.put(b & 0xff);
        JSONArray cipherArr = new JSONArray();
        for (byte b : cipherBytes) cipherArr.put(b & 0xff);
        decoded.put("iv", ivArr);
        decoded.put("cipher", cipherArr);
        return Base64.encodeToString(
                decoded.toString().getBytes(StandardCharsets.UTF_8),
                Base64.NO_WRAP);
    }

    /** Encrypt the vault JSON with the raw vault key. */
    static String encryptVault(JSONObject vault, byte[] vaultKey)
            throws Exception {
        byte[] plain = vault.toString().getBytes(StandardCharsets.UTF_8);
        try { return encryptPayload(plain, vaultKey); }
        finally { Arrays.fill(plain, (byte) 0); }
    }

    static byte[] saltFromJson(JSONArray arr) {
        return arr == null ? new byte[0] : jsonByteArray(arr);
    }

    /**
     * RFC 6238 TOTP — same as crypto.js. Accepts a plain Base32
     * secret or a full otpauth://totp/...?secret=XYZ URI
     * (digits/period/algorithm params honored, v2.5.16).
     */
    static String totpCode(String secretBase32, long epochSeconds) {
        if (secretBase32 == null) return null;
        String secret = secretBase32.trim();
        int digits = 6;
        long period = 30;
        String macAlgo = "HmacSHA1";
        if (secret.regionMatches(true, 0, "otpauth://", 0, 10)) {
            java.util.Map<String, String> params = new java.util.HashMap<>();
            int q = secret.indexOf('?');
            if (q >= 0) {
                for (String pair : secret.substring(q + 1).split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq > 0) {
                        try {
                            params.put(pair.substring(0, eq).toLowerCase(
                                            java.util.Locale.US),
                                    java.net.URLDecoder.decode(
                                            pair.substring(eq + 1), "UTF-8"));
                        } catch (Exception ignored) {}
                    }
                }
            }
            secret = params.getOrDefault("secret", "");
            try {
                int d = Integer.parseInt(params.getOrDefault("digits", "6"));
                if (d >= 6 && d <= 8) digits = d;
                long per = Long.parseLong(params.getOrDefault("period", "30"));
                if (per >= 5 && per <= 300) period = per;
            } catch (NumberFormatException ignored) {}
            String algo = params.getOrDefault("algorithm", "")
                    .toUpperCase(java.util.Locale.US).replaceAll("[^A-Z0-9]", "");
            if (algo.equals("SHA256")) macAlgo = "HmacSHA256";
            else if (algo.equals("SHA512")) macAlgo = "HmacSHA512";
        }
        String clean = secret.toUpperCase()
                .replaceAll("[\\s-]+", "").replaceAll("=+$", "");
        if (!clean.matches("[A-Z2-7]+") || clean.length() < 8) return null;
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
        int buffer = 0, bits = 0;
        for (int i = 0; i < clean.length(); i++) {
            buffer = (buffer << 5) | alphabet.indexOf(clean.charAt(i));
            bits += 5;
            if (bits >= 8) {
                bits -= 8;
                bytes.write((buffer >> bits) & 0xff);
            }
        }
        try {
            long counter = epochSeconds / period;
            byte[] msg = new byte[8];
            for (int i = 7; i >= 0; i--) {
                msg[i] = (byte) (counter & 0xff);
                counter >>= 8;
            }
            Mac mac = Mac.getInstance(macAlgo);
            mac.init(new SecretKeySpec(bytes.toByteArray(), macAlgo));
            byte[] sig = mac.doFinal(msg);
            int offset = sig[sig.length - 1] & 0x0f;
            int binary = ((sig[offset] & 0x7f) << 24)
                    | ((sig[offset + 1] & 0xff) << 16)
                    | ((sig[offset + 2] & 0xff) << 8)
                    | (sig[offset + 3] & 0xff);
            int mod = (int) Math.pow(10, digits);
            return String.format(java.util.Locale.US, "%0" + digits + "d", binary % mod);
        } catch (Exception e) {
            return null;
        }
    }
}
