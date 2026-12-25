package com.muhammadrizwan.prosecurity;

import java.security.SecureRandom;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Short-lived in-memory handoff for autofill save passwords so plaintext
 * credentials are never placed into Android Intent / PendingIntent extras
 * or notification records. Tokens expire after 2 minutes and are removed
 * immediately upon consumption.
 */
final class PendingSaveStore {

    private static final long TTL_MS = 120_000L;
    private static final SecureRandom RNG = new SecureRandom();
    private static final ConcurrentHashMap<String, Entry> STORE = new ConcurrentHashMap<>();

    private static final class Entry {
        final String password;
        final long expiresAt;

        Entry(String password, long expiresAt) {
            this.password = password;
            this.expiresAt = expiresAt;
        }
    }

    private PendingSaveStore() {}

    static String put(String password) {
        purgeExpired();
        if (password == null || password.isEmpty()) return "";
        byte[] raw = new byte[16];
        RNG.nextBytes(raw);
        StringBuilder sb = new StringBuilder(32);
        for (byte b : raw) {
            sb.append(String.format(java.util.Locale.US, "%02x", b & 0xff));
        }
        String token = sb.toString();
        STORE.put(token, new Entry(password, System.currentTimeMillis() + TTL_MS));
        return token;
    }

    static String take(String token) {
        purgeExpired();
        if (token == null || token.isEmpty()) return "";
        Entry e = STORE.remove(token);
        if (e == null || System.currentTimeMillis() > e.expiresAt) return "";
        return e.password;
    }

    private static void purgeExpired() {
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, Entry>> it = STORE.entrySet().iterator();
        while (it.hasNext()) {
            if (now > it.next().getValue().expiresAt) {
                it.remove();
            }
        }
    }
}
