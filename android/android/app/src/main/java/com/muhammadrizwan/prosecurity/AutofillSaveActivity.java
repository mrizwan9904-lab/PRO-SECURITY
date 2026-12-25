package com.muhammadrizwan.prosecurity;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Arrays;

/**
 * Autofill SAVE prompt (v2.5.21) — the Android twin of the extension's
 * top-right "Save login?" toast. Android's system save UI asks first;
 * onSaveRequest then hands the typed credentials to this activity.
 *
 * Nothing is stored until the user taps Save AND verifies
 * (fingerprint, else PIN / master password): the vault is decrypted
 * in memory, the login added (or its password updated when the same
 * account already exists), re-encrypted, and mirrored back with a
 * pending flag so the WebView core adopts it and marks sync pending.
 * Plaintext credentials live only in this activity's memory/extras
 * (exported=false) and are never logged or persisted.
 */
public class AutofillSaveActivity extends Activity {

    static final String EXTRA_PACKAGE = "savePkg";
    static final String EXTRA_DOMAIN = "saveDomain";
    static final String EXTRA_USERNAME = "saveUsername";
    static final String EXTRA_PASSWORD_TOKEN = "savePasswordToken";

    private static final int GOLD = 0xFFD4AF37;

    private String pkg;
    private String domain;
    private String username;
    private String password;
    private JSONObject meta;
    private LinearLayout root;
    private TextView status;
    private EditText secretInput;
    private boolean pinMode;
    private boolean saving;
    private boolean done;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ScreenshotPolicy.apply(this);
        Intent intent = getIntent();
        pkg = intent.getStringExtra(EXTRA_PACKAGE);
        domain = intent.getStringExtra(EXTRA_DOMAIN);
        username = intent.getStringExtra(EXTRA_USERNAME);
        String saveToken = intent.getStringExtra(EXTRA_PASSWORD_TOKEN);
        password = PendingSaveStore.take(saveToken);
        if (username == null) username = "";
        if (password == null) password = "";
        meta = VaultStore.loadMeta(this);
        buildUi();
    }

    // v3.3.12: URL title par ja rahi thi aur Website URL field
    // khali reh jati thi. Ab: domain -> URL field (https://host),
    // title -> saaf naam (Filen / Tuta / app ka naam). Browser
    // (Chrome etc) mein title browser ka naam kabhi nahi, site ka
    // naam hota hai.
    private String effectiveDomain() {
        String d = AutofillMatch.cleanDomain(domain);
        if (!d.isEmpty()) return d;
        if (!AutofillMatch.isBrowserPackage(pkg))
            return AutofillMatch.knownDomain(pkg);
        return "";
    }

    private String saveTitle() {
        String d = effectiveDomain();
        if (!AutofillMatch.isBrowserPackage(pkg)) {
            try {
                String label = String.valueOf(getPackageManager()
                        .getApplicationLabel(getPackageManager()
                                .getApplicationInfo(pkg, 0)));
                if (!label.isEmpty() && !AutofillMatch.titleLooksLikeUrl(label))
                    return label;
            } catch (Exception ignored) {}
        }
        String pretty = AutofillMatch.prettyTitleForDomain(d);
        if (!pretty.isEmpty()) return pretty;
        return pkg == null ? "Login" : pkg;
    }

    private String saveUrl() {
        String d = effectiveDomain();
        if (!d.isEmpty()) return "https://" + d;
        // Domain na mile (unknown app) to bhi URL field khali na
        // rahe: androidapp:// package URI se agli dafa match hoga.
        if (pkg != null && !pkg.isEmpty()
                && !AutofillMatch.isBrowserPackage(pkg))
            return "androidapp://" + pkg;
        return "";
    }

    private String appLabel() {
        return saveTitle();
    }

    private boolean fingerprintReady() {
        return meta != null && VaultStore.fingerprintEnabled(this)
                && BiometricHelper.unavailableReason(this) == null;
    }

    private void buildUi() {
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0x66000000);
        ScrollView scroll = new ScrollView(this);
        GradientDrawable card = new GradientDrawable();
        card.setColor(0xFF141414);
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
        setContentView(frame);

        TextView title = new TextView(this);
        title.setText("Save login to PRO SECURITY?");
        title.setTextColor(GOLD);
        title.setTextSize(19);
        title.setGravity(Gravity.CENTER);
        root.addView(title, matchWrap());

        TextView sub = new TextView(this);
        String urlLine = saveUrl();
        sub.setText(appLabel()
                + (urlLine.isEmpty() ? "" : "\n" + urlLine)
                + (username.isEmpty() ? "" : "\n" + username)
                + "\nPassword: ••••••••");
        sub.setTextColor(Color.LTGRAY);
        sub.setGravity(Gravity.CENTER);
        root.addView(sub, matchWrap());

        status = new TextView(this);
        status.setTextColor(Color.rgb(239, 68, 68));
        status.setGravity(Gravity.CENTER);
        root.addView(status, matchWrap());

        if (meta == null) {
            status.setText("Open PRO SECURITY and unlock it once, then save again.");
            Button close = new Button(this);
            close.setText("Close");
            close.setOnClickListener(v -> finish());
            root.addView(close, matchWrap());
            return;
        }

        boolean pinOn = meta.optBoolean("pinEnabled", false)
                && !meta.optString("vaultKeyEncByPin", "").isEmpty();
        pinMode = pinOn;

        if (fingerprintReady()) {
            Button save = new Button(this);
            save.setText("Save with fingerprint");
            save.setOnClickListener(v -> tryFingerprint());
            root.addView(save, matchWrap());
        }

        secretInput = new EditText(this);
        secretInput.setTextColor(Color.WHITE);
        secretInput.setHintTextColor(Color.GRAY);
        updateSecretHint();
        root.addView(secretInput, matchWrap());

        Button saveSecret = new Button(this);
        saveSecret.setText(pinMode ? "Save with PIN" : "Save with master password");
        saveSecret.setOnClickListener(v -> verifySecret());
        root.addView(saveSecret, matchWrap());

        if (pinOn) {
            Button toggle = new Button(this);
            toggle.setText("Use master password instead");
            toggle.setOnClickListener(v -> {
                pinMode = !pinMode;
                toggle.setText(pinMode ? "Use master password instead"
                        : "Use PIN instead");
                saveSecret.setText(pinMode ? "Save with PIN"
                        : "Save with master password");
                updateSecretHint();
            });
            root.addView(toggle, matchWrap());
        }

        Button notNow = new Button(this);
        notNow.setText("Not now");
        notNow.setOnClickListener(v -> {
            ProSecurityAutofillService.recordDiagResult(this, pkg,
                    "save prompt dismissed — nothing saved");
            finish();
        });
        root.addView(notNow, matchWrap());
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
                ? InputType.TYPE_CLASS_NUMBER
                        | InputType.TYPE_NUMBER_VARIATION_PASSWORD
                : InputType.TYPE_CLASS_TEXT
                        | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        secretInput.setText("");
    }

    private void tryFingerprint() {
        if (saving || done) return;
        BiometricHelper.unlock(this, new BiometricHelper.Callback() {
            @Override
            public void onSuccess(byte[] vaultKeyRaw) {
                saveIntoVault(vaultKeyRaw);
            }

            @Override
            public void onError(String message) {
                if (status != null) status.setText(message);
            }
        });
    }

    private void verifySecret() {
        if (saving || done || secretInput == null || meta == null) return;
        String secret = secretInput.getText().toString();
        if (secret.isEmpty()) {
            status.setText(pinMode ? "Enter your PIN."
                    : "Enter your master password.");
            return;
        }
        long lockSecs = AuthLockout.lockSecondsRemaining(this);
        if (lockSecs > 0) {
            status.setText("Too many failed attempts. Try again in " + lockSecs + "s.");
            return;
        }
        status.setText("Verifying…");
        new Thread(() -> {
            try {
                byte[] vaultKey = pinMode
                        ? VaultCrypto.unwrapVaultKey(
                                meta.getString("vaultKeyEncByPin"), secret,
                                VaultCrypto.saltFromJson(meta.optJSONArray("pinSalt")),
                                meta.optInt("pinIterations", 200000))
                        : VaultCrypto.unwrapVaultKey(
                                meta.getString("vaultKeyEncByMP"), secret,
                                VaultCrypto.saltFromJson(meta.optJSONArray("salt")),
                                meta.optInt("pbkdf2Iterations", 100000));
                AuthLockout.reset(this);
                runOnUiThread(() -> saveIntoVault(vaultKey));
            } catch (Exception e) {
                AuthLockout.recordFailure(this);
                runOnUiThread(() -> status.setText(pinMode
                        ? "Wrong PIN." : "Wrong master password."));
            }
        }).start();
    }

    private void saveIntoVault(byte[] vaultKeyRaw) {
        if (saving || done) { Arrays.fill(vaultKeyRaw, (byte) 0); return; }
        saving = true;
        status.setText("Saving…");
        new Thread(() -> {
            try {
                JSONObject vault = VaultCrypto.decryptVault(
                        meta.getString("encryptedVault"), vaultKeyRaw);
                JSONArray logins = vault.optJSONArray("logins");
                if (logins == null) {
                    logins = new JSONArray();
                    vault.put("logins", logins);
                }
                long now = System.currentTimeMillis();
                String title = saveTitle();
                String url = saveUrl();
                String effDomain = effectiveDomain();
                // Same account already saved? Update its password
                // instead of creating a duplicate.
                JSONObject existing = null;
                for (int i = 0; i < logins.length(); i++) {
                    JSONObject item = logins.optJSONObject(i);
                    if (item == null) continue;
                    if (!username.equalsIgnoreCase(
                            item.optString("username", ""))) continue;
                    String itemTitle = item.optString("title", "");
                    String itemUrl = item.optString("url", "");
                    if (title.equalsIgnoreCase(itemTitle)
                            || (!effDomain.isEmpty()
                                && (itemUrl.contains(effDomain)
                                    || AutofillMatch.cleanDomain(itemTitle)
                                            .equals(effDomain)))
                            || AutofillMatch.score(new AutofillMatch.Item(
                                    itemTitle, itemUrl, username, true, false),
                                    pkg, domain) > 0) {
                        existing = item;
                        break;
                    }
                }
                boolean updated = existing != null;
                if (updated) {
                    // v3.3.12 backfill: purani item ka URL khali /
                    // title mein URL ho to theek kar do.
                    String oldTitle = existing.optString("title", "");
                    String oldUrl = existing.optString("url", "");
                    if (oldUrl.isEmpty() && !url.isEmpty())
                        existing.put("url", url);
                    if (AutofillMatch.titleLooksLikeUrl(oldTitle)
                            || oldTitle.isEmpty())
                        existing.put("title", title);
                    existing.put("password", password);
                    existing.put("passwordUpdatedAt", now);
                    existing.put("updatedAt", now);
                } else {
                    JSONObject item = new JSONObject();
                    item.put("id", now + new java.security.SecureRandom().nextInt(1000000));
                    item.put("title", title);
                    item.put("url", url);
                    item.put("username", username);
                    item.put("password", password);
                    item.put("totp", "");
                    item.put("tags", new JSONArray());
                    item.put("notes", "");
                    item.put("favorite", false);
                    item.put("createdAt", now);
                    item.put("updatedAt", now);
                    item.put("passwordUpdatedAt", now);
                    logins.put(item);
                }
                String encrypted = VaultCrypto.encryptVault(vault, vaultKeyRaw);
                JSONObject newMeta = new JSONObject(meta.toString());
                newMeta.put("encryptedVault", encrypted);
                VaultStore.saveMetaWithPendingVault(this, newMeta.toString());
                VaultStore.saveMatchMetadata(this, vault);
                VaultStore.setDrivePending(this, true);
                ProSecurityAutofillService.recordDiagResult(this, pkg,
                        updated ? "save verified — existing login password updated, sync pending"
                                : "save verified — new login saved, sync pending");
                runOnUiThread(() -> {
                    done = true;
                    Toast.makeText(this, updated
                            ? "Password updated in PRO SECURITY"
                            : "Login saved to PRO SECURITY",
                            Toast.LENGTH_LONG).show();
                    finish();
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    saving = false;
                    status.setText("Could not save. Open PRO SECURITY, "
                            + "unlock it once, and try again.");
                });
            } finally {
                Arrays.fill(vaultKeyRaw, (byte) 0);
                password = "";
            }
        }).start();
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }
}
