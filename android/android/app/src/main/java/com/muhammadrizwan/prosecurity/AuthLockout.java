package com.muhammadrizwan.prosecurity;

import android.content.Context;
import android.content.SharedPreferences;

/** Shared brute-force lockout for PIN / master-password verification. */
final class AuthLockout {
    private static final String PREFS = "prosecurity_native";
    private static final String KEY_FAIL_COUNT = "authFailCount";
    private static final String KEY_LOCK_UNTIL = "authLockUntil";
    private static final int MAX_FREE_FAILS = 5;

    private AuthLockout() {}

    /** Seconds remaining, or 0 when verification may proceed. */
    static long lockSecondsRemaining(Context ctx) {
        long until = prefs(ctx).getLong(KEY_LOCK_UNTIL, 0L);
        long now = System.currentTimeMillis();
        if (until <= now) return 0L;
        return Math.max(1L, (until - now + 999L) / 1000L);
    }

    static void recordFailure(Context ctx) {
        SharedPreferences p = prefs(ctx);
        int fails = p.getInt(KEY_FAIL_COUNT, 0) + 1;
        SharedPreferences.Editor e = p.edit().putInt(KEY_FAIL_COUNT, fails);
        if (fails >= MAX_FREE_FAILS) {
            int exponent = Math.min(fails - MAX_FREE_FAILS, 4);
            long delayMs = Math.min(30_000L << exponent, 300_000L);
            e.putLong(KEY_LOCK_UNTIL, System.currentTimeMillis() + delayMs);
        }
        e.commit();
    }

    static void reset(Context ctx) {
        prefs(ctx).edit().remove(KEY_FAIL_COUNT).remove(KEY_LOCK_UNTIL).commit();
    }

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
