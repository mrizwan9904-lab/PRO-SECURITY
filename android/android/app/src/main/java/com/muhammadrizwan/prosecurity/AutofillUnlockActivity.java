package com.muhammadrizwan.prosecurity;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.service.autofill.Dataset;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillManager;
import android.view.autofill.AutofillValue;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Authentication gate for autofill — Proton-style (v2.5.20).
 *
 * This activity is translucent with NO UI of its own. Tapping a
 * Gboard/dropdown suggestion shows ONLY the system fingerprint
 * prompt over the target app; as soon as the fingerprint matches,
 * credentials are filled and this activity finishes silently —
 * no intermediate unlock/vault screen, no screen change.
 *
 * A compact PIN / master-password fallback card appears ONLY if
 * biometrics fail, are cancelled, or are not enabled/available.
 * A compact chooser appears ONLY after verification when several
 * logins match; a single match fills directly.
 *
 * The vault is decrypted in memory only. Plaintext is never
 * logged or stored.
 */
public class AutofillUnlockActivity extends Activity {

    private static final int GOLD = 0xFFD4AF37;
    private static final int CARD_BG = 0xFF141414;

    private String mode;
    private String pkg;
    private String domain;
    private AutofillId usernameId;
    private AutofillId passwordId;
    private AutofillId otpId;
    private List<AutofillId> usernameIds = new ArrayList<>();
    private List<AutofillId> passwordIds = new ArrayList<>();
    private List<AutofillId> otpIds = new ArrayList<>();
    private JSONObject meta;
    private LinearLayout root;
    private TextView status;
    private EditText secretInput;
    private boolean pinMode;
    private boolean finished;
    private boolean bioAutoTried;
    private boolean chooserShown;
    private boolean fallbackShown;
    private boolean verifying;
    private int bioRetryCount;
    private boolean windowFocused;
    private final android.os.Handler handler =
            new android.os.Handler(android.os.Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ScreenshotPolicy.apply(this);
        // Transparent, empty content: the target app stays visible
        // behind us; only the system fingerprint prompt appears.
        FrameLayout blank = new FrameLayout(this);
        blank.setBackgroundColor(Color.TRANSPARENT);
        setContentView(blank);
        initFromIntent(getIntent());
        meta = VaultStore.loadMeta(this);
        if (meta == null) {
            showFallback("Open PRO SECURITY and unlock it once, then try autofill again.");
            return;
        }
        ProSecurityAutofillService.recordDiagResult(this, pkg,
                "suggestion tapped — fingerprint prompt only, no screen");
    }

    // singleTop reuse: a second suggestion tap delivers a NEW intent
    // with FRESH AutofillIds via onNewIntent, not onCreate. Ignoring
    // it filled stale/dead field IDs and looked stuck.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handler.removeCallbacksAndMessages(null);
        finished = false; chooserShown = false; bioAutoTried = false;
        fallbackShown = false; verifying = false; bioRetryCount = 0;
        windowFocused = hasWindowFocus(); root = null; status = null; secretInput = null;
        FrameLayout blank = new FrameLayout(this);
        blank.setBackgroundColor(Color.TRANSPARENT);
        setContentView(blank);
        initFromIntent(intent);
        meta = VaultStore.loadMeta(this);
        ProSecurityAutofillService.recordDiagResult(this, pkg,
                "suggestion tapped again — fingerprint prompt only, no screen");
        if (meta == null) {
            showFallback("Open PRO SECURITY and unlock it once, then try autofill again.");
            return;
        }
        // onResume may not re-fire if we were already resumed.
        getWindow().getDecorView().post(this::maybeAutoFingerprint);
    }

    private void initFromIntent(Intent intent) {
        mode = intent.getStringExtra(ProSecurityAutofillService.EXTRA_MODE);
        if (mode == null) mode = "login";
        pkg = intent.getStringExtra(ProSecurityAutofillService.EXTRA_PACKAGE);
        domain = intent.getStringExtra(ProSecurityAutofillService.EXTRA_DOMAIN);
        usernameId = intent.getParcelableExtra(ProSecurityAutofillService.EXTRA_USERNAME_ID);
        passwordId = intent.getParcelableExtra(ProSecurityAutofillService.EXTRA_PASSWORD_ID);
        otpId = intent.getParcelableExtra(ProSecurityAutofillService.EXTRA_OTP_ID);
        usernameIds = idList(intent, ProSecurityAutofillService.EXTRA_USERNAME_IDS, usernameId);
        passwordIds = idList(intent, ProSecurityAutofillService.EXTRA_PASSWORD_IDS, passwordId);
        otpIds = idList(intent, ProSecurityAutofillService.EXTRA_OTP_IDS, otpId);
    }

    private boolean fingerprintReady() {
        return meta != null && VaultStore.fingerprintEnabled(this)
                && BiometricHelper.unavailableReason(this) == null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        maybeAutoFingerprint();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        windowFocused = hasFocus;
        // v2.5.43: prompt the moment the window really has focus.
        // Calling it in onResume while Gboard/the target app is
        // still transitioning got it system-cancelled (code 5) on
        // MIUI, so the fallback card with a "Use fingerprint"
        // button appeared and only tapping THAT called the sheet.
        if (hasFocus) maybeAutoFingerprint();
        else if (BiometricHelper.isPromptActive())
            BiometricHelper.markPromptShown(); // sheet took focus
    }

    private void maybeAutoFingerprint() {
        if (finished || bioAutoTried || meta == null) return;
        if (fingerprintReady()) {
            if (!windowFocused && !hasWindowFocus()) {
                // Wait briefly for focus; if it never arrives
                // (translucent window), prompt anyway after 700ms
                // so the sheet still auto-calls with no tap.
                handler.postDelayed(() -> {
                    if (!finished && !bioAutoTried) {
                        bioAutoTried = true; bioRetryCount = 0;
                        tryFingerprint();
                    }
                }, 700);
                return;
            }
            // Fingerprint ONLY — prompt immediately, no UI first.
            bioAutoTried = true; bioRetryCount = 0;
            tryFingerprint();
        } else if (VaultStore.fingerprintEnabled(this)
                && bioRetryCount < 3) {
            // Transient sensor-unavailable while the keyboard is
            // animating must not dump the user on the fallback
            // button: re-check a few times first.
            bioRetryCount++;
            handler.postDelayed(this::maybeAutoFingerprint, 400);
        } else {
            // No fingerprint available/enabled: PIN/password is the
            // only way in, so the compact fallback is shown.
            bioAutoTried = true;
            showFallback(null);
        }
    }

    private static List<AutofillId> idList(Intent intent, String key,
                                           AutofillId single) {
        ArrayList<AutofillId> list = intent.getParcelableArrayListExtra(key);
        if (list == null || list.isEmpty()) {
            list = new ArrayList<>();
            if (single != null) list.add(single);
        }
        return list;
    }

    private android.widget.RemoteViews presentation(String text) {
        android.widget.RemoteViews views = new android.widget.RemoteViews(
                getPackageName(), R.layout.autofill_dataset);
        views.setTextViewText(R.id.autofill_label, text);
        return views;
    }

    /**
     * Compact fallback card, built ONLY when needed: fingerprint
     * failed/cancelled/unavailable, meta missing, or chooser.
     * Centered card over the (still visible) target app — never a
     * full-screen vault/unlock screen.
     */
    private void buildCardUi() {
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0x66000000);
        ScrollView scroll = new ScrollView(this);
        GradientDrawable card = new GradientDrawable();
        card.setColor(CARD_BG);
        card.setCornerRadius(dp(20));
        card.setStroke(dp(1), 0xFF333333);
        scroll.setBackground(card);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(24), dp(24), dp(24), dp(20));
        scroll.addView(root);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        lp.leftMargin = dp(28); lp.rightMargin = dp(28);
        frame.addView(scroll, lp);
        getWindow().getDecorView().setFilterTouchesWhenObscured(true);
        setContentView(frame);
    }

    private void showFallback(String message) {
        if (finished) return;
        if (fallbackShown && root != null) {
            if (message != null && status != null) status.setText(message);
            return;
        }
        fallbackShown = true;
        buildCardUi();

        TextView title = new TextView(this);
        title.setText("PRO SECURITY");
        title.setTextColor(GOLD);
        title.setTextSize(20);
        title.setGravity(Gravity.CENTER);
        root.addView(title, matchWrap());

        TextView subtitle = new TextView(this);
        subtitle.setText("otp".equals(mode)
                ? "Verify to fill the one-time code"
                : "Verify to fill your login");
        subtitle.setTextColor(Color.LTGRAY);
        subtitle.setGravity(Gravity.CENTER);
        root.addView(subtitle, matchWrap());

        status = new TextView(this);
        status.setTextColor(Color.rgb(239, 68, 68));
        status.setGravity(Gravity.CENTER);
        if (message != null) status.setText(message);
        root.addView(status, matchWrap());

        if (meta == null) {
            Button cancel = new Button(this);
            cancel.setText("Cancel");
            cancel.setOnClickListener(v -> cancelAndFinish());
            root.addView(cancel, matchWrap());
            return;
        }

        boolean pinOn = meta.optBoolean("pinEnabled", false)
                && !meta.optString("vaultKeyEncByPin", "").isEmpty();
        pinMode = pinOn;

        secretInput = new EditText(this);
        secretInput.setTextColor(Color.WHITE);
        secretInput.setHintTextColor(Color.GRAY);
        updateSecretHint();
        root.addView(secretInput, matchWrap());

        Button unlock = new Button(this);
        unlock.setText("Verify and fill");
        unlock.setOnClickListener(v -> verifySecret());
        root.addView(unlock, matchWrap());

        if (fingerprintReady()) {
            Button fp = new Button(this);
            fp.setText("Use fingerprint");
            fp.setOnClickListener(v -> { bioRetryCount = 0; tryFingerprint(); });
            root.addView(fp, matchWrap());
        }
        if (pinOn) {
            Button toggle = new Button(this);
            toggle.setText("Use master password instead");
            toggle.setOnClickListener(v -> {
                pinMode = !pinMode;
                toggle.setText(pinMode ? "Use master password instead"
                        : "Use quick PIN instead");
                updateSecretHint();
            });
            root.addView(toggle, matchWrap());
        }
        Button cancel = new Button(this);
        cancel.setText("Cancel");
        cancel.setOnClickListener(v -> cancelAndFinish());
        root.addView(cancel, matchWrap());
    }

    private void cancelAndFinish() {
        finished = true;
        handler.removeCallbacksAndMessages(null);
        BiometricHelper.cancelPrompt();
        setResult(RESULT_CANCELED);
        finish();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (!finished) BiometricHelper.cancelPrompt();
        super.onDestroy();
    }

    private LinearLayout.LayoutParams matchWrap() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(12);
        return lp;
    }

    private void updateSecretHint() {
        if (secretInput == null) return;
        secretInput.setHint(pinMode ? "Quick PIN" : "Master password");
        secretInput.setInputType(pinMode
                ? InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_VARIATION_PASSWORD
                : InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        secretInput.setText("");
    }

    private void tryFingerprint() {
        if (finished) return;
        BiometricHelper.unlock(this, new BiometricHelper.Callback() {
            @Override
            public void onSuccess(byte[] vaultKeyRaw) {
                // Match -> fill immediately, no screen in between.
                decryptAndFill(vaultKeyRaw);
            }

            @Override
            public void onError(String message) {
                // Only now does any UI of ours appear.
                ProSecurityAutofillService.recordDiagResult(
                        AutofillUnlockActivity.this, pkg,
                        "fingerprint verify did not complete — PIN/password fallback shown");
                showFallback(message);
            }

            @Override
            public void onErrorCode(int code, String message) {
                // v2.5.43: code 5 = system-cancelled during the
                // window/keyboard transition, NOT the user. Retry
                // automatically (settled window) instead of showing
                // the fallback "Use fingerprint" button. User-cancel
                // (10) / negative button (13) still go to fallback.
                if ((code == 5 || code == -2) && !finished && bioRetryCount < 5) {
                    bioRetryCount++;
                    handler.postDelayed(() -> {
                        if (!finished) tryFingerprint();
                    }, 350L * bioRetryCount);
                    return;
                }
                onError(message);
            }
        });
    }

    private void verifySecret() {
        if (verifying || finished || secretInput == null || meta == null) return;
        String secret = secretInput.getText().toString();
        if (secret.isEmpty()) {
            if (status != null) status.setText(
                    pinMode ? "Enter your PIN." : "Enter your master password.");
            return;
        }
        long lockSecs = AuthLockout.lockSecondsRemaining(this);
        if (lockSecs > 0) {
            if (status != null) status.setText(
                    "Too many failed attempts. Try again in " + lockSecs + "s.");
            return;
        }
        verifying = true;
        if (status != null) status.setText("Verifying…");
        new Thread(() -> {
            try {
                byte[] vaultKey;
                if (pinMode) {
                    vaultKey = VaultCrypto.unwrapVaultKey(
                            meta.getString("vaultKeyEncByPin"), secret,
                            VaultCrypto.saltFromJson(meta.optJSONArray("pinSalt")),
                            meta.optInt("pinIterations", 200000));
                } else {
                    vaultKey = VaultCrypto.unwrapVaultKey(
                            meta.getString("vaultKeyEncByMP"), secret,
                            VaultCrypto.saltFromJson(meta.optJSONArray("salt")),
                            meta.optInt("pbkdf2Iterations", 100000));
                }
                AuthLockout.reset(this);
                runOnUiThread(() -> decryptAndFill(vaultKey));
            } catch (Exception e) {
                AuthLockout.recordFailure(this);
                runOnUiThread(() -> {
                    verifying = false;
                    if (status != null) status.setText(
                            pinMode ? "Wrong PIN." : "Wrong master password.");
                });
            }
        }).start();
    }

    private void decryptAndFill(byte[] vaultKeyRaw) {
        verifying = false;
        if (finished) {
            if (vaultKeyRaw != null) Arrays.fill(vaultKeyRaw, (byte) 0);
            return;
        }
        ProSecurityAutofillService.recordDiagResult(this, pkg,
                "verified — opening vault to fill");
        final boolean[] done = {false};
        getWindow().getDecorView().postDelayed(() -> {
            if (!done[0] && !finished) {
                Toast.makeText(this, "Autofill is taking long — tap the field and retry",
                        Toast.LENGTH_LONG).show();
            }
        }, 15000);
        new Thread(() -> {
            try {
                JSONObject vault = VaultCrypto.decryptVault(
                        meta.getString("encryptedVault"), vaultKeyRaw);
                // v3.3.15: chip-unlock par bhi match metadata dobara
                // banao — pehle sirf main app unlock banata tha, is
                // liye purani/ghalat metadata hamesha rehti thi.
                VaultStore.saveMatchMetadata(this, vault);
                if ("generate".equals(mode)) {
                    final String generated = generateStrongPassword();
                    runOnUiThread(() -> { done[0] = true; fillGenerated(generated); });
                    return;
                }
                JSONArray matches = ProSecurityAutofillService.matchingLogins(
                        this, vault, pkg, domain, "otp".equals(mode));
                runOnUiThread(() -> { done[0] = true; offerMatches(matches); });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    done[0] = true;
                    Toast.makeText(this,
                            "Vault could not be opened. Open PRO SECURITY and unlock it once.",
                            Toast.LENGTH_LONG).show();
                    showFallback("Vault could not be opened. Try PIN / master password, "
                            + "or open PRO SECURITY and unlock it once.");
                });
            } finally {
                Arrays.fill(vaultKeyRaw, (byte) 0);
            }
        }).start();
    }

    private void offerMatches(JSONArray matches) {
        if (finished) return;
        if (matches.length() == 0) {
            Toast.makeText(this, "otp".equals(mode)
                    ? "No matching login with a one-time code in PRO SECURITY"
                    : "No matching login in PRO SECURITY for this app",
                    Toast.LENGTH_LONG).show();
            ProSecurityAutofillService.recordDiagResult(this, pkg,
                    "verified — no matching login");
            cancelAndFinish();
            return;
        }
        if (matches.length() == 1) {
            // Single match: fill directly, silently back to the app.
            fillWith(matches.optJSONObject(0));
            return;
        }
        // Remembered choice for this app/site. Only an item that is already
        // in this request's match list can be filled.
        JSONObject saved = rememberedItem(matches);
        if (saved != null && !tappedAgain()) {
            fillWith(saved);
            return;
        }
        if (chooserShown) return;
        chooserShown = true;
        // Multiple matches: compact chooser AFTER fingerprint.
        fallbackShown = false;
        buildCardUi();
        status = new TextView(this);
        status.setTextColor(GOLD);
        status.setTextSize(16);
        status.setGravity(Gravity.CENTER);
        status.setText("Choose the login to fill:");
        root.addView(status, matchWrap());
        ProSecurityAutofillService.recordDiagResult(this, pkg,
                "verified — chooser shown (" + matches.length() + " logins)");
        final LinearLayout listBox = new LinearLayout(this);
        listBox.setOrientation(LinearLayout.VERTICAL);
        if (matches.length() > 4) {
            EditText search = new EditText(this);
            search.setHint("Search title, URL, or username…");
            search.setTextColor(Color.WHITE);
            search.setHintTextColor(Color.GRAY);
            search.setSingleLine(true);
            root.addView(search, matchWrap());
            search.addTextChangedListener(new android.text.TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
                @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
                @Override public void afterTextChanged(android.text.Editable s) {
                    populateChooser(listBox, matches, s == null ? "" : s.toString());
                }
            });
        }
        root.addView(listBox, matchWrap());
        populateChooser(listBox, matches, "");
        Button cancel = new Button(this);
        cancel.setText("Cancel");
        cancel.setOnClickListener(v -> cancelAndFinish());
        root.addView(cancel, matchWrap());
    }

    /** v2.8.2: 20-char SecureRandom password, all classes present. */
    static String generateStrongPassword() {
        String lower = "abcdefghijkmnopqrstuvwxyz";
        String upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
        String digits = "23456789";
        String symbols = "!@#$%^&*()-_=+";
        String all = lower + upper + digits + symbols;
        java.security.SecureRandom rnd = new java.security.SecureRandom();
        char[] pw = new char[20];
        pw[0] = lower.charAt(rnd.nextInt(lower.length()));
        pw[1] = upper.charAt(rnd.nextInt(upper.length()));
        pw[2] = digits.charAt(rnd.nextInt(digits.length()));
        pw[3] = symbols.charAt(rnd.nextInt(symbols.length()));
        for (int i = 4; i < pw.length; i++)
            pw[i] = all.charAt(rnd.nextInt(all.length()));
        for (int i = pw.length - 1; i > 0; i--) {
            int j = rnd.nextInt(i + 1);
            char tmp = pw[i]; pw[i] = pw[j]; pw[j] = tmp;
        }
        return new String(pw);
    }

    /** Fill Set + Repeat password (all password ids) with the
     *  generated password. The response SaveInfo makes Android
     *  show the "Save to PRO SECURITY?" prompt on submit. */
    private void fillGenerated(String password) {
        if (finished) return;
        try {
            // v3.1.0: generated password ONLY into password fields,
            // never username/email (Tuta signup filled username).
            passwordIds.removeAll(usernameIds);
            // v3.3.4: Set + Repeat only — last 2 ids, never a third
            // (username) field even if an old PendingIntent carried it.
            if (passwordIds.size() > 2)
                passwordIds = new ArrayList<>(
                    passwordIds.subList(passwordIds.size() - 2, passwordIds.size()));
            if (passwordIds.isEmpty()) { cancelAndFinish(); return; }
            Dataset.Builder ds = new Dataset.Builder(
                    presentation("PRO SECURITY generated password"));
            for (AutofillId id : passwordIds)
                ds.setValue(id, AutofillValue.forText(password),
                        presentation("PRO SECURITY generated password"));
            markFilled();
            Intent result = new Intent();
            result.putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, ds.build());
            finished = true;
            handler.removeCallbacksAndMessages(null);
            ProSecurityAutofillService.recordDiagResult(this, pkg,
                    "verified — generated password filled into "
                    + passwordIds.size() + " field(s); save prompt on submit");
            setResult(RESULT_OK, result);
            Toast.makeText(this,
                    "Strong password filled — submit to save it in PRO SECURITY",
                    Toast.LENGTH_LONG).show();
            finish();
        } catch (Exception e) {
            Toast.makeText(this, "Generate failed — tap the field and retry",
                    Toast.LENGTH_LONG).show();
            cancelAndFinish();
        }
    }

    private void fillWith(JSONObject item) {
        if (finished || item == null) return;
        try {
            Dataset.Builder ds = new Dataset.Builder(
                    presentation("PRO SECURITY login"));
            if ("otp".equals(mode)) {
                String code = VaultCrypto.totpCode(item.optString("totp", ""),
                        System.currentTimeMillis() / 1000);
                if (code == null || otpIds.isEmpty()) {
                    Toast.makeText(this, "One-time code could not be generated",
                            Toast.LENGTH_LONG).show();
                    cancelAndFinish();
                    return;
                }
                for (AutofillId id : otpIds)
                    ds.setValue(id, AutofillValue.forText(code),
                            presentation("PRO SECURITY one-time code"));
            } else {
                String username = item.optString("username", "");
                String password = item.optString("password", "");
                if (username.isEmpty() && password.isEmpty()) {
                    Toast.makeText(this, "Saved login is empty — edit it in PRO SECURITY",
                            Toast.LENGTH_LONG).show();
                    cancelAndFinish();
                    return;
                }
                if (usernameIds.isEmpty() && passwordIds.isEmpty()) {
                    Toast.makeText(this, "Login fields not found — tap the username field and retry",
                            Toast.LENGTH_LONG).show();
                    cancelAndFinish();
                    return;
                }
                for (AutofillId id : usernameIds)
                    ds.setValue(id, AutofillValue.forText(username),
                            presentation("PRO SECURITY login"));
                for (AutofillId id : passwordIds)
                    ds.setValue(id, AutofillValue.forText(password),
                            presentation("PRO SECURITY login"));
                if (!otpIds.isEmpty() && !item.optString("totp", "").isEmpty()) {
                    String code = VaultCrypto.totpCode(item.optString("totp", ""),
                            System.currentTimeMillis() / 1000);
                    if (code != null)
                        for (AutofillId id : otpIds)
                            ds.setValue(id, AutofillValue.forText(code),
                                    presentation("PRO SECURITY one-time code"));
                }
            }
            markFilled();
            Intent result = new Intent();
            result.putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, ds.build());
            finished = true;
            handler.removeCallbacksAndMessages(null);
            ProSecurityAutofillService.recordDiagResult(this, pkg,
                    "verified — credentials filled");
            setResult(RESULT_OK, result);
            // Silent finish: straight back to the target app with
            // credentials already in the fields. No toast, no screen.
            finish();
        } catch (Exception e) {
            Toast.makeText(this, "Autofill fill failed — tap the field and retry",
                    Toast.LENGTH_LONG).show();
            ProSecurityAutofillService.recordDiagResult(this, pkg,
                    "fill failed: " + e.getClass().getSimpleName());
            cancelAndFinish();
        }
    }


    private void populateChooser(LinearLayout container, JSONArray matches, String query) {
        container.removeAllViews();
        String q = query == null ? "" : query.trim().toLowerCase(java.util.Locale.US);
        int shown = 0;
        for (int i = 0; i < matches.length(); i++) {
            JSONObject item = matches.optJSONObject(i);
            if (item == null) continue;
            String label = item.optString("title", "Login");
            String user = item.optString("username", "");
            String url = item.optString("url", "");
            if (!q.isEmpty()) {
                String hay = (label + " " + user + " " + url).toLowerCase(java.util.Locale.US);
                if (!hay.contains(q)) continue;
            }
            Button choice = new Button(this);
            choice.setText(user.isEmpty() ? label : label + " — " + user);
            choice.setOnClickListener(v -> {
                remember(item);
                fillWith(item);
            });
            container.addView(choice, matchWrap());
            shown++;
            if (shown >= 50) break;
        }
        if (shown == 0) {
            TextView empty = new TextView(this);
            empty.setTextColor(Color.LTGRAY);
            empty.setGravity(Gravity.CENTER);
            empty.setText("No matching logins");
            container.addView(empty, matchWrap());
        }
    }

    private android.content.SharedPreferences choices() {
        return getSharedPreferences("prosecurity_autofill_choices", MODE_PRIVATE);
    }

    private String choiceKey() {
        return (pkg == null ? "" : pkg) + "|"
                + (domain == null ? "" : domain.toLowerCase(java.util.Locale.US));
    }

    private static String itemKey(JSONObject item) {
        String id = item.optString("id", "");
        String raw = !id.isEmpty() ? id : item.optString("title", "") + "|"
                + item.optString("username", "") + "|" + item.optString("url", "");
        // Store only a hash: no title/username in plain preferences.
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(raw.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception e) {
            return Integer.toHexString(raw.hashCode());
        }
    }

    private void remember(JSONObject item) {
        choices().edit().putString(choiceKey(), itemKey(item)).apply();
    }

    private JSONObject rememberedItem(JSONArray matches) {
        String wanted = choices().getString(choiceKey(), null);
        if (wanted == null) return null;
        for (int i = 0; i < matches.length(); i++) {
            JSONObject item = matches.optJSONObject(i);
            if (item != null && wanted.equals(itemKey(item))) return item;
        }
        return null;
    }

    /** Which kind of form this is, so two-step logins are not seen as a repeat. */
    private String formKey() {
        return choiceKey() + "|" + mode + "|" + !usernameIds.isEmpty()
                + "|" + !passwordIds.isEmpty();
    }

    private void markFilled() {
        choices().edit().putString("last_form", formKey())
                .putLong("last_at", System.currentTimeMillis()).apply();
    }

    /** Same form again within 30 s: the user wants a different login. */
    private boolean tappedAgain() {
        return formKey().equals(choices().getString("last_form", ""))
                && System.currentTimeMillis() - choices().getLong("last_at", 0) < 30000;
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }
}
