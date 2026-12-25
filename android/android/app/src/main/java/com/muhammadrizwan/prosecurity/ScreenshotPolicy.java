package com.muhammadrizwan.prosecurity;

import android.app.Activity;
import android.content.Context;
import android.view.WindowManager;

/** FLAG_SECURE unless the user enabled Allow screenshots in Settings. */
final class ScreenshotPolicy {
    private ScreenshotPolicy() {}

    static void apply(Activity activity) {
        boolean allow = activity.getSharedPreferences("prosecurity",
                Context.MODE_PRIVATE).getBoolean("allow_screenshots", false);
        if (allow) {
            activity.getWindow().clearFlags(
                    WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            activity.getWindow().setFlags(
                    WindowManager.LayoutParams.FLAG_SECURE,
                    WindowManager.LayoutParams.FLAG_SECURE);
        }
    }
}
