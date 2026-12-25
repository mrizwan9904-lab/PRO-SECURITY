package com.muhammadrizwan.prosecurity;

import android.app.PendingIntent;
import android.app.assist.AssistStructure;
import android.content.Intent;
import android.content.IntentSender;
import android.os.Build;
import android.os.CancellationSignal;
import android.service.autofill.AutofillService;
import android.service.autofill.Dataset;
import android.service.autofill.FillCallback;
import android.service.autofill.FillContext;
import android.service.autofill.FillRequest;
import android.service.autofill.FillResponse;
import android.service.autofill.SaveCallback;
import android.service.autofill.SaveInfo;
import android.service.autofill.SaveRequest;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillValue;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * PRO SECURITY autofill (API 26+; the app itself supports older).
 *
 * Privacy/security model:
 *  - The service only ever sees the encrypted vault meta mirrored by
 *    the app (VaultStore). It cannot decrypt anything by itself.
 *  - Datasets NEVER contain plaintext: every suggestion requires
 *    authentication, opening AutofillUnlockActivity (fingerprint /
 *    PIN / master password). Only after successful auth does that
 *    activity decrypt the vault in memory and return the fill values
 *    for the chosen item. Presentation shows title + username only.
 *  - If the vault meta is not mirrored yet (app never unlocked since
 *    install/update), one dataset opens the app to set up.
 */
public class ProSecurityAutofillService extends AutofillService {

    // v2.5.40 anti-flicker: Android/Gboard re-asks onFillRequest on
    // focus/text/window changes. Rebuilding the response with a NEW
    // authentication PendingIntent (nanoTime request code +
    // FLAG_CANCEL_CURRENT) every time cancelled the shown suggestion
    // and redrew it — the visible "jhapak" (flicker). Now: stable
    // PendingIntent identity per package+mode+field-ids, cached
    // response for identical requests, and short hysteresis so a
    // momentary no-fields scan does not make the suggestion vanish.
    private static String cachedSignature;
    private static FillResponse cachedResponse;
    private static long cachedAt;
    private static String lastOfferPkg;
    private static long lastOfferAt;
    private static String lastOfferDomain;
    private static String lastDiagKey;
    // v3.3.15 diag: inline asal mein bana ya nahi
    private static int diagInlineBuilt;
    private static int diagInlineMax;
    private static int diagSpecCount;
    private static String diagInlineError = "";
    private static long lastDiagAt;
    // v2.5.42: short grace window so a transient empty/incomplete
    // rescan on the same app (e.g. Compose keyboard animation on
    // Filen) reuses the existing response instead of sending null
    // and flickering the strip.
    private static final long HYSTERESIS_MS = 2500L;
    private static final long CACHE_TTL_MS = 120000L;

    // v2.5.42: order-independent field-id key. addCandidate() puts
    // the focused field at index 0, so [A,B] -> [B,A] on focus
    // change used to change the cache signature AND the
    // PendingIntent identity, forcing Gboard to destroy/redraw the
    // suggestion strip. Sorting makes both stable.
    private static String stableIdsKey(List<AutofillId> ids) {
        if (ids == null || ids.isEmpty()) return "";
        List<String> sorted = new ArrayList<>(ids.size());
        for (AutofillId id : ids) sorted.add(String.valueOf(id));
        java.util.Collections.sort(sorted);
        return sorted.toString();
    }

    // v2.5.13 diagnostics: last fill request outcome, shown in
    // Settings so "autofill not working" is checkable on-device.
    // Stores only counts/app package/result — never field contents.
    static void recordDiag(android.content.Context ctx, String pkg,
                           int user, int pass, int otp, boolean inline,
                           String result) {
        try {
            String key = pkg + "|" + user + "|" + pass + "|" + otp
                    + "|" + inline + "|" + result;
            long now = System.currentTimeMillis();
            if (key.equals(lastDiagKey) && now - lastDiagAt < 5000) return;
            lastDiagKey = key; lastDiagAt = now;
            ctx.getSharedPreferences("prosecurity_native",
                    android.content.Context.MODE_PRIVATE).edit()
                .putLong("afDiagAt", System.currentTimeMillis())
                .putString("afDiagPkg", pkg == null ? "" : pkg)
                .putInt("afDiagUser", user).putInt("afDiagPass", pass)
                .putInt("afDiagOtp", otp).putBoolean("afDiagInline", inline)
                .putInt("afDiagInlineMax", diagInlineMax)
                .putInt("afDiagSpecCount", diagSpecCount)
                .putInt("afDiagInlineBuilt", diagInlineBuilt)
                .putString("afDiagInlineError", diagInlineError)
                .putString("afDiagResult", result).apply();
        } catch (Exception ignored) {}
    }

    /** Update only the result text, keeping field counts/strip flag. */
    static void recordDiagResult(android.content.Context ctx, String pkg,
                                 String result) {
        try {
            android.content.SharedPreferences p = ctx.getSharedPreferences(
                    "prosecurity_native", android.content.Context.MODE_PRIVATE);
            recordDiag(ctx, pkg, p.getInt("afDiagUser", 0),
                    p.getInt("afDiagPass", 0), p.getInt("afDiagOtp", 0),
                    p.getBoolean("afDiagInline", false), result);
        } catch (Exception ignored) {}
    }

    static String diagnosticsJson(android.content.Context ctx) {
        try {
            android.content.SharedPreferences p = ctx.getSharedPreferences(
                    "prosecurity_native", android.content.Context.MODE_PRIVATE);
            JSONObject o = new JSONObject();
            o.put("at", p.getLong("afDiagAt", 0));
            o.put("pkg", p.getString("afDiagPkg", ""));
            o.put("usernameFields", p.getInt("afDiagUser", 0));
            o.put("passwordFields", p.getInt("afDiagPass", 0));
            o.put("otpFields", p.getInt("afDiagOtp", 0));
            o.put("inlineRequested", p.getBoolean("afDiagInline", false));
            o.put("inlineMax", p.getInt("afDiagInlineMax", 0));
            o.put("specCount", p.getInt("afDiagSpecCount", 0));
            o.put("inlineBuilt", p.getInt("afDiagInlineBuilt", 0));
            o.put("inlineError", p.getString("afDiagInlineError", ""));
            o.put("result", p.getString("afDiagResult", ""));
            o.put("connectedAt", p.getLong("afConnectedAt", 0));
            o.put("metaPresent", loadMetaSafe(ctx));
            o.put("metaAt", VaultStore.metaUpdatedAt(ctx));
            return o.toString();
        } catch (Exception e) { return "{}"; }
    }

    private static boolean loadMetaSafe(android.content.Context ctx) {
        try { return VaultStore.loadMeta(ctx) != null; }
        catch (Exception e) { return false; }
    }

    static final String EXTRA_MODE = "mode";           // "login" | "otp" | "setup"
    static final String EXTRA_ITEM_ID = "itemId";
    static final String EXTRA_USERNAME_ID = "usernameId";
    static final String EXTRA_PASSWORD_ID = "passwordId";
    static final String EXTRA_OTP_ID = "otpId";
    static final String EXTRA_PACKAGE = "pkg";
    static final String EXTRA_DOMAIN = "domain";
    static final String EXTRA_USERNAME_IDS = "usernameIds";
    static final String EXTRA_PASSWORD_IDS = "passwordIds";
    static final String EXTRA_OTP_IDS = "otpIds";

    // v3.3.12: site domain resolve — webDomain, warna browser
    // address bar, warna known app domain. Browser mein package
    // (Chrome) kabhi domain/title nahi banta.
    private static String resolveDomain(Fields fields, String pkg) {
        return resolveDomain(fields, pkg, null);
    }

    // v3.3.13 CHIP REGRESSION FIX: pehla webDomain aksar subframe/
    // asset/ad domain hota hai (browser + WebView apps dono mein);
    // usi ko site domain maan lene se strict match fail ho jata tha
    // aur chip hi gayab ho jati thi. Ab saaray collected domains
    // mein se woh chuno jis ka credential saved hai; na mile to
    // address bar (browser ka asal site), phir pehla webDomain,
    // phir known app domain.
    private static String resolveDomain(Fields fields, String pkg,
            java.util.Set<String> matchHashes) {
        java.util.List<String> candidates = new ArrayList<>();
        String urlBar = AutofillMatch.cleanDomain(fields.urlBarDomain);
        if (!urlBar.isEmpty()) candidates.add(urlBar);
        for (String d : fields.allDomains)
            if (!candidates.contains(d)) candidates.add(d);
        String first = AutofillMatch.cleanDomain(fields.webDomain);
        if (!first.isEmpty() && !candidates.contains(first))
            candidates.add(first);
        if (!AutofillMatch.isBrowserPackage(pkg)) {
            String known = AutofillMatch.knownDomain(pkg);
            if (!known.isEmpty() && !candidates.contains(known))
                candidates.add(known);
        }
        if (matchHashes != null && !matchHashes.isEmpty()) {
            for (String d : candidates)
                if (AutofillMatch.hasMatchingCredential(matchHashes, pkg, d))
                    return d;
        }
        return candidates.isEmpty() ? "" : candidates.get(0);
    }

    @Override
    public void onConnected() {
        super.onConnected();
        // v2.6.2: binding proof in Settings diagnostics — if this
        // never appears after selecting PRO SECURITY as the autofill
        // service, MIUI is blocking the service from starting
        // (Autostart / Battery: No restrictions), not a dataset bug.
        // v2.6.6: keep binding proof separate — overwriting the
        // last fill diag hid the Filen result in Settings.
        try {
            getSharedPreferences("prosecurity_native", MODE_PRIVATE)
                .edit().putLong("afConnectedAt", System.currentTimeMillis())
                .apply();
        } catch (Exception ignored) {}
    }

    @Override
    public void onFillRequest(FillRequest request, CancellationSignal cancellationSignal,
                              FillCallback callback) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                callback.onSuccess(null);
                return;
            }
            List<FillContext> contexts = request.getFillContexts();
            AssistStructure structure = contexts.get(contexts.size() - 1).getStructure();
            String pkg = structure.getActivityComponent() != null
                    ? structure.getActivityComponent().getPackageName() : null;
            if (getPackageName().equals(pkg)) {
                callback.onSuccess(null); // never autofill ourselves
                return;
            }
            diagInlineBuilt = 0; diagInlineError = "";
            diagInlineMax = 0; diagSpecCount = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    && request.getInlineSuggestionsRequest() != null) {
                diagInlineMax = request.getInlineSuggestionsRequest()
                        .getMaxSuggestionCount();
                diagSpecCount = request.getInlineSuggestionsRequest()
                        .getInlinePresentationSpecs().size();
            }
            boolean inlineAsked = diagInlineMax > 0 && diagSpecCount > 0;

            Fields fields = new Fields();
            fields.knownPkg = AutofillMatch.isKnownPackage(pkg);
            for (int i = 0; i < structure.getWindowNodeCount(); i++) {
                collect(structure.getWindowNodeAt(i).getRootViewNode(), fields);
            }
            boolean browser = AutofillMatch.isBrowserPackage(pkg);
            String resolvedDomain = resolveDomain(fields, pkg,
                    VaultStore.matchHashes(this, false));
            if (!resolvedDomain.isEmpty()) fields.webDomain = resolvedDomain;
            // Browser login panel: HTML username/password fields
            // proper hote hain; label-only panel bhi loginLike se
            // handle ho (address-bar search par chip nahi: wahan
            // password field/label nahi hota).
            boolean browserLogin = browser && !resolvedDomain.isEmpty()
                    && (fields.loginLike || fields.sawPasswordLabel
                        || !fields.passwordIds.isEmpty()
                        || !fields.truePasswordIds.isEmpty());
            // v2.5.41: NO forced/generic dataset. The generic
            // "Pick from vault" offer on every login-like screen
            // (incl. the v2.5.17 focused-field anchor and the
            // v2.5.40 hysteresis re-offer) made the Gboard inline
            // strip appear/disappear (jhapak) on apps like Filen
            // whose Compose fields carry no autofill hints and
            // never properly support autofill. Now a dataset is
            // offered ONLY when at least one field is properly
            // labelled by the app itself (autofillHints, HTML
            // autocomplete/type, password/email input variation,
            // or a real EditText/TextField classified as
            // username/password/OTP) — the Facebook-style flow.
            // Label-inherited / position-guessed fields alone do
            // not count — EXCEPT a known package (io.filen.app ->
            // filen.io, Facebook) with classified login fields:
            // autofill must NOT go away there; the matched login
            // (app.filen.io) is offered after verify, with the
            // stable PendingIntent + response cache keeping the
            // strip still. Unknown apps with only guessed fields
            // get no dataset = no strip = no flicker.
            // (The service cannot check vault matches before auth:
            // it only holds ciphertext, by design.)
            // Resolve weak signup: sign-up text + 2 password fields
            // and no Login button = signup; Welcome back + Login +
            // Sign up link = login (Verify chip, not Generate).
            if (!fields.strongSignup)
                fields.signupLike = fields.signupText
                    && (fields.passwordClassifiedIds.size() >= 2
                        || fields.truePasswordIds.size() >= 2
                        // v3.3.7 Filen signup: Password/Confirm fields
                        // Compose mein classify hi nahi hote, lekin
                        // Sign up text + password label + 3 field rows
                        // (Email/Password/Confirm) signup hai.
                        // v3.3.8 REGRESSION FIX: ye clause Filen SIGN IN
                        // (Welcome back + "Don't have an account? Sign
                        // up" link + Password label + 3 candidate rows)
                        // ko bhi signup bana rahi thi — Verify chip band,
                        // sign-in chip chala gaya. Welcome back / Forgot
                        // password login screen ki nishani hain, signup
                        // par nahi hote, is liye in par clause band.
                        || (fields.sawPasswordLabel
                            && fields.candidateIds.size() >= 3
                            && !fields.welcomeBack
                            && !fields.forgotPassword))
                    && !fields.loginButtonText
                    && !fields.welcomeBack
                    && !fields.forgotPassword;
            // v3.3.5: 2+ true password fields = signup/change-password,
            // kabhi login nahi (Tuta signup par saved login credentials
            // put ho rahe thay). Aisi screen par sirf Generate chip.
            if (fields.truePasswordIds.size() >= 2)
                fields.signupLike = true;
            // v3.3.6 Filen login: Welcome back screen par duplicate/
            // hidden password nodes ki wajah se 2+ true password ids
            // ban jati hain aur login screen signup samjhi jati thi —
            // Verify chip band, Password field par koi chip nahi.
            // Asal Login button ho aur Set/Repeat/Confirm/Create/New
            // password jaisa strong signup signal na ho to ye LOGIN
            // hai, signup nahi. Tuta signup (Set+Repeat) unaffected.
            // v3.3.8: Welcome back / Forgot password bhi login screen
            // ke strong signals hain (Filen sign in). Set/Repeat/
            // Confirm/Create/New password ho to signup hi rahega —
            // Tuta/Filen signup generator barqarar.
            // v3.3.9 Filen signup: neeche "Already have an account?
            // Log in" link loginButtonText set kar deta tha aur
            // "Create your account" screen login ban jati thi.
            // Signup heading ho to akela Log in link override na kare.
            if (((fields.loginButtonText && !fields.signupHeading)
                    || fields.welcomeBack || fields.forgotPassword)
                    && !fields.strongPasswordSignup) {
                fields.signupLike = false;
                fields.strongSignup = false;
            }
            // v3.3.16 Filen: login screen par duplicate/hidden ya
            // 2FA password nodes se truePasswordIds >= 2 ban jati
            // hain aur upar wala "2+ password = signup" rule Verify
            // chip band kar deta tha (Generate sirf password field
            // par, email tap par kuch nahi) — jab ke Tuta/Facebook
            // login theek thay. Email+Password labels + login-like
            // screen aur Set/Repeat/Confirm/Create/New jaisa koi
            // strong signup signal na ho to ye LOGIN hai. Asal
            // signup (Filen Confirm / Tuta Set+Repeat) par
            // strongPasswordSignup hota hai, Generate barqarar.
            if (fields.loginLike && fields.sawEmailLabel
                    && fields.sawPasswordLabel
                    && !fields.strongPasswordSignup
                    && !fields.signupHeading) {
                fields.signupLike = false;
                fields.strongSignup = false;
            }
            boolean knownPkg = AutofillMatch.isKnownPackage(pkg);
            // v2.6.2 Filen regression: Compose fields may report
            // neither hints/inputType nor isFocused in the assist
            // structure (focus sits in the IME window), so nothing
            // classified and no dataset was offered even though the
            // Welcome-back login form + candidate rows were present.
            // A known package on a login-like screen with at least
            // two wide candidate rows (Email + Password), or one
            // focused candidate, is enough: finishCollect assigns
            // them by position and the dataset stays auth-gated.
            // v2.6.6 Filen: React Native fields can arrive with no
            // hints, no focus flag and no readable "Welcome back"
            // text node, so loginLike stayed false and the rescue
            // never fired. A known package with ANY field-ish node
            // is enough — dataset is auth-gated, chooser after
            // verify, stable identity keeps strip still.
            boolean knownClassified = (knownPkg || browserLogin)
                    && (!fields.passwordIds.isEmpty()
                        || !fields.otpIds.isEmpty()
                        || !fields.usernameIds.isEmpty()
                        || !fields.otherIds.isEmpty()
                        || !fields.candidateIds.isEmpty()
                        || !fields.focusedIds.isEmpty());
            // v2.6.7 (user's pasted patch, adapted): explicit
            // VerifyFallback chip, scoped — known package, or a
            // login-like screen with real field-ish nodes, and
            // only when vault metadata is mirrored. Unknown apps
            // with merely guessed fields still get NO dataset
            // (v2.5.41 anti-flicker rule kept).
            JSONObject meta = VaultStore.loadMeta(this);
            int fieldish = fields.usernameIds.size()
                    + fields.passwordIds.size() + fields.otpIds.size()
                    + fields.otherIds.size() + fields.candidateIds.size();
            boolean manualEarly = (request.getFlags()
                    & FillRequest.FLAG_MANUAL_REQUEST) != 0;
            // v2.8.1 HARD exclusion: messaging packages NEVER get a
            // dataset (WhatsApp was in KNOWN_PACKAGES, which defeated
            // the old !knownPkg guard and put whatsapp.com Verify +
            // Open chips on the message field). Only a manual
            // long-press request or a real password/OTP field wins.
            // v2.9.1: payment/account/IBAN/amount screen with no
            // password (label or field) NEVER gets a chip, known
            // package or not. A bank login (account no + password
            // label) still does.
            boolean paymentScreen = (fields.paymentLike
                    || fields.focusedPaymentField)
                    && fields.passwordIds.isEmpty()
                    && fields.otpIds.isEmpty()
                    && !fields.sawPasswordLabel;
            // v3.3.13: browser login panel par address-bar/search
            // node focusedNonLoginField set kar sakta hai jab ke
            // page par asal login panel hai — browserLogin ho to
            // ye exclusion chip na mare. WhatsApp/payment rule
            // app side par barqarar hai.
            boolean strongLoginEarly = fields.loginLike
                    && fields.sawEmailLabel && fields.sawPasswordLabel;
            boolean excludedScreen = !manualEarly && !browserLogin
                    && fields.passwordIds.isEmpty() && fields.otpIds.isEmpty()
                    && (AutofillMatch.isMessagingPackage(pkg)
                        || (fields.focusedNonLoginField && !strongLoginEarly)
                        || paymentScreen);
            // v2.9.1 strong login: Welcome back / Log in + Email
            // label + Password label = login panel, chip ALWAYS
            // (Compose fields may carry no hints/proper signal and
            // importantForAutofill=NO, which starved the old gates).
            boolean strongLogin = fields.loginLike
                    && fields.sawEmailLabel && fields.sawPasswordLabel;
            boolean verifyFallback = !excludedScreen
                    && (AutofillMatch.shouldOfferVerifyFallback(
                    meta != null, knownPkg || browserLogin, fields.loginLike,
                    fields.properFields, fieldish,
                    !fields.focusedIds.isEmpty())
                    || (meta != null && strongLogin));
            AutofillMatch.VerifyFallback fallback = verifyFallback
                    ? AutofillMatch.createVerifyFallback(pkg, fields.webDomain)
                    : null;
            long now = System.currentTimeMillis();
            // The user asked for autofill by hand (long-press > Autofill):
            // offer it even when no field could be recognised.
            boolean manual = (request.getFlags()
                    & FillRequest.FLAG_MANUAL_REQUEST) != 0;
            if (excludedScreen) {
                if (pkg != null && pkg.equals(lastOfferPkg)) {
                    cachedResponse = null; cachedSignature = null; lastOfferPkg = null;
                }
                recordDiag(this, pkg, fields.usernameIds.size(),
                        fields.passwordIds.size(), fields.otpIds.size(),
                        inlineAsked,
                        paymentScreen ? "payment/account/IBAN field — suggestion not offered (login panel only)" : "messaging/search/chat field — suggestion not offered");
                callback.onSuccess(null);
                return;
            }
            if (!manual && fields.properFields == 0 && !knownClassified
                    && fallback == null) {
                // v2.5.42 hysteresis: transient rescan during
                // keyboard animation on a known app — reuse the
                // shown response instead of null (strip flicker).
                if (knownPkg && cachedResponse != null
                        && pkg != null && pkg.equals(lastOfferPkg)
                        && (now - lastOfferAt) < HYSTERESIS_MS) {
                    callback.onSuccess(cachedResponse);
                    return;
                }
                recordDiag(this, pkg, fields.usernameIds.size(),
                        fields.passwordIds.size(), fields.otpIds.size(),
                        inlineAsked,
                        "no properly-labelled login fields (no autofill "
                        + "hints/input type) — suggestion not offered, "
                        + "candidates: " + fields.candidateIds.size()
                        + ", other: " + fields.otherIds.size()
                        + ", focused: " + fields.focusedIds.size()
                        + ", proper: " + fields.properFields
                        + ", known: " + knownPkg
                        + ", login-like: " + fields.loginLike);
                callback.onSuccess(null);
                return;
            }
            finishCollect(fields, true, knownPkg || browserLogin || fallback != null || manual);
            if (manual && !fields.focusedIds.isEmpty()) {
                AutofillId focusedId = fields.focusedIds.get(0);
                if (!fields.usernameIds.contains(focusedId)
                        && !fields.passwordIds.contains(focusedId)
                        && !fields.otpIds.contains(focusedId)) {
                    fields.usernameIds.add(focusedId);
                }
            }
            // v2.6.7: fallback chip must still anchor somewhere —
            // if position assignment found nothing but a focused/
            // candidate anchor exists, offer on that anchor.
            if (fallback != null && fields.usernameIds.isEmpty()
                    && fields.passwordIds.isEmpty()
                    && fields.otpIds.isEmpty()
                    && !fields.anchorIds().isEmpty()) {
                fields.usernameIds.add(fields.anchorIds().get(0));
            }
            if (fields.usernameIds.isEmpty() && fields.passwordIds.isEmpty()
                    && fields.otpIds.isEmpty()) {
                if (knownPkg && cachedResponse != null
                        && pkg != null && pkg.equals(lastOfferPkg)
                        && (now - lastOfferAt) < HYSTERESIS_MS) {
                    callback.onSuccess(cachedResponse);
                    return;
                }
                recordDiag(this, pkg, 0, 0, 0, inlineAsked,
                        "no login fields found on that screen "
                        + "(username: 0, password: 0, code: 0, candidates: "
                        + fields.candidateIds.size() + ", login-like: "
                        + fields.loginLike + ")");
                callback.onSuccess(null);
                return;
            }

            // v3.3.0 STRICT: Verify chip only if a matching credential
            // exists (hashed domain/package/title metadata). Signup
            // Generate and manual long-press are exempt. No match =
            // no chip, but SaveInfo-only response so Android can still
            // offer "Save to PRO SECURITY?" for new credentials.
            java.util.Set<String> loginHashes =
                    VaultStore.matchHashes(this, false);
            java.util.Set<String> totpHashes =
                    VaultStore.matchHashes(this, true);
            // v3.3.13: match metadata hi na bani ho (update ke baad
            // unlock nahi hua / metadata wipe) to chip band karna
            // ghalat hai — service ko pata hi nahi credential hai
            // ya nahi. Auth-gated Verify chip offer karo; unlock par
            // metadata ban jayegi aur chooser sirf matching
            // credentials dikhayega. Metadata mojood ho aur match
            // na ho to strict rule barqarar: koi chip nahi.
            // v3.3.14: metadata vault se purani ho (import/restore/
            // sync ke baad unlock nahi hua) to purane hashes sab
            // apps ko strict-no-match bana dete thay — chip kahin
            // nahi aati thi. Aisi metadata ko missing samjho:
            // auth-gated chip offer hogi, unlock par metadata
            // dobara banegi aur chooser sirf matching dikhayega.
            boolean metaStale = VaultStore.matchMetadataStale(this);
            boolean metaMissing = loginHashes == null
                    || VaultStore.matchMetaAt(this) == 0 || metaStale;
            boolean hasMatch = manual || fields.signupLike || metaMissing
                || AutofillMatch.hasMatchingCredential(
                    loginHashes, pkg, fields.webDomain);
            // v3.3.11: Claude ka Filen always-chip merge nahi kiya —
            // strict rule: chip sirf jab us app/domain ka credential
            // saved ho (URL add karne se Filen match ho jata hai).
            boolean hasTotpMatch = manual || metaMissing
                || AutofillMatch.hasMatchingCredential(
                    totpHashes, pkg, fields.webDomain);
            if (!hasMatch && meta != null) {
                recordDiag(this, pkg, fields.usernameIds.size(),
                    fields.passwordIds.size(), fields.otpIds.size(), inlineAsked,
                    "no saved credential for this app/site — suggestion not offered (strict)");
                FillResponse.Builder saveOnly = new FillResponse.Builder();
                try {
                    if (!fields.passwordIds.isEmpty()) {
                        java.util.List<AutofillId> saveIds = new ArrayList<>();
                        int saveType = SaveInfo.SAVE_DATA_TYPE_PASSWORD;
                        if (!fields.usernameIds.isEmpty()) {
                            saveIds.add(fields.usernameIds.get(0));
                            saveType |= SaveInfo.SAVE_DATA_TYPE_USERNAME;
                        }
                        saveIds.add(fields.passwordIds.get(0));
                        saveOnly.setSaveInfo(new SaveInfo.Builder(saveType,
                            saveIds.toArray(new AutofillId[0]))
                            .setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE).build());
                        callback.onSuccess(saveOnly.build());
                        return;
                    }
                } catch (Exception ignored) {}
                callback.onSuccess(null);
                return;
            }
            // v2.5.42: order-independent IDs + no volatile
            // inlineSpecKey in cache key (breaks the focus-reorder
            // and Gboard resize redraw loop).
            int inlineMax = diagInlineMax;
            String signature = pkg + "|" + fields.webDomain + "|"
                    + stableIdsKey(fields.usernameIds) + "|"
                    + stableIdsKey(fields.passwordIds) + "|"
                    + stableIdsKey(fields.otpIds) + "|"
                    + stableIdsKey(fields.anchorIds()) + "|" + inlineAsked + "|"
                    + inlineMax + "|" + diagSpecCount + "|"
                    + stableIdsKey(fields.focusedIds) + "|"
                    + (meta == null ? "nometa" : VaultStore.metaUpdatedAt(this))
                    + "|fb=" + (fallback != null ? "1" : "0")
                    + "|mm=" + VaultStore.matchMetaAt(this)
                    + "|su=" + (fields.signupLike ? "1" : "0") + "|v347";
            if (!manual && signature.equals(cachedSignature) && cachedResponse != null
                    && now - cachedAt < CACHE_TTL_MS) {
                lastOfferPkg = pkg;
                lastOfferDomain = fields.webDomain;
                lastOfferAt = now;
                recordDiag(this, pkg, fields.usernameIds.size(),
                        fields.passwordIds.size(), fields.otpIds.size(),
                        inlineAsked, "suggestion offered (cached) — inlineMax="
                        + inlineMax + ", specs=" + diagSpecCount);
                callback.onSuccess(cachedResponse);
                return;
            }
            FillResponse.Builder response = new FillResponse.Builder();
            boolean added = false;

            if (meta == null) {
                // Vault not mirrored yet: offer to open the app once.
                Intent intent = new Intent(this, MainActivity.class)
                        .setData(android.net.Uri.parse(
                                "prosecurity://autofill-setup"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                PendingIntent pi = PendingIntent.getActivity(this, 1, intent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Dataset.Builder ds = new Dataset.Builder(
                        presentation("Open PRO SECURITY once to set up autofill"));
                AutofillId anchor = firstNonNull(
                        fields.passwordIds.isEmpty() ? null : fields.passwordIds.get(0),
                        fields.usernameIds.isEmpty() ? null : fields.usernameIds.get(0),
                        fields.otpIds.isEmpty() ? null : fields.otpIds.get(0));
                // v3.3.14: setup dataset par bhi inline presentation,
                // warna Gboard strip par kuch nazar hi nahi aata tha.
                android.service.autofill.InlinePresentation setupInline =
                        inlinePresentation("PRO SECURITY",
                                "Open once to set up autofill", request);
                setAuthValue(ds, anchor,
                        "Open PRO SECURITY once to set up autofill",
                        setupInline);
                ds.setAuthentication(pi.getIntentSender());
                if (setupInline != null
                        && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                    ds.setInlinePresentation(setupInline);
                response.addDataset(ds.build());
                added = true;
            } else {
                // We cannot read item titles without decrypting, and the
                // service must not decrypt. So the dataset is generic;
                // after authentication the unlock activity matches the
                // vault against this package/domain and lets the user
                // pick when more than one login matches.
                // v2.7.1 Proton-style presentation: chip title is the
                // matched domain/app (e.g. assets.tutanota.com /
                // filen.io), subtitle is the verify action. The
                // service holds only ciphertext, so no username can
                // be shown pre-auth safely; after fingerprint the
                // chooser shows accounts. Plus an "Open PRO
                // SECURITY" chip like Proton's, opening the app.
                String chipTitle = AutofillMatch.chipTitle(pkg, fields.webDomain);
                if (chipTitle.isEmpty()) chipTitle = appLabel(pkg);
                if (chipTitle.isEmpty()) chipTitle = "PRO SECURITY";
                // v2.8.4 signup (Tuta): Set/Repeat fields may classify
                // as other/candidate, leaving passwordIds empty so the
                // Generate chip never appeared and only Verify showed.
                // Assign the last field-ish ids as password targets.
                if (fields.signupLike && fields.passwordIds.isEmpty()) {
                    java.util.List<AutofillId> pool = new ArrayList<>();
                    for (AutofillId id : fields.otherIds)
                        if (!fields.usernameIds.contains(id) && !pool.contains(id)) pool.add(id);
                    for (AutofillId id : fields.candidateIds)
                        if (!fields.usernameIds.contains(id) && !pool.contains(id)) pool.add(id);
                    for (int i = Math.max(0, pool.size() - 2); i < pool.size(); i++)
                        fields.passwordIds.add(pool.get(i));
                }
                // v2.9.2 Filen signup: Generate ONLY. Adding
                // Generate+Verify+Open crowded Gboard's inline
                // slots (widest spec each) and the strip showed
                // clipboard instead of any chip. Signup has no
                // saved login to verify-fill yet anyway.
                fields.passwordIds.removeAll(fields.usernameIds);
                // v3.3.0 generator STRICT: only fields classified
                // PASSWORD by hint/label/inputType, never username,
                // never position-guessed pool fields (Tuta signup
                // filled Username). Fallback: last 2 password ids
                // excluding first field-ish id, only on signup.
                // v3.3.1: STRICT generator targets — ONLY true password inputs
                // (inputType/HTML type="password"/autofillHints password), NEVER
                // username/email, NEVER pendingLabel-inherited or position-guessed fields.
                java.util.List<AutofillId> generateIds = new ArrayList<>();
                for (AutofillId id : fields.truePasswordIds)
                    if (!fields.usernameClassifiedIds.contains(id)
                        && !fields.usernameLikeIds.contains(id)
                        && !fields.usernameIds.contains(id)
                        && !generateIds.contains(id)) generateIds.add(id);
                // v3.3.4: NO fallback guessing. Generate sirf true
                // password inputs (inputType password variation /
                // HTML type=password / exact password autofill hint).
                // Classified-by-label/position fields kabhi nahi —
                // Tuta Username mein password ja raha tha.
                // Set + Repeat = last 2 true password fields.
                // v3.3.5: true signal na mile to sirf PASSWORD-classified
                // fields (kind==PASSWORD, username kabhi nahi, pool/position
                // kabhi nahi) taake signup par Generate chip zaroor aaye
                // aur Verify login chip ki jagah na le.
                if (generateIds.isEmpty() && fields.signupLike) {
                    for (AutofillId id : fields.passwordClassifiedIds)
                        if (!fields.usernameClassifiedIds.contains(id)
                            && !fields.usernameLikeIds.contains(id)
                            && !fields.usernameIds.contains(id)
                            && !generateIds.contains(id)) generateIds.add(id);
                }
                // v3.3.7 Filen signup: Password/Confirm na true na
                // classified — Generate chip hi nahi aati thi. Signup
                // screen par field rows ke LAST 2 (Password+Confirm;
                // Email pehla hota hai / username-classified excluded)
                // generate targets + anchors hain. Username kabhi nahi.
                if (generateIds.isEmpty() && fields.signupLike) {
                    java.util.List<AutofillId> pool = new ArrayList<>();
                    for (java.util.List<AutofillId> src : java.util.Arrays.asList(
                            fields.candidateIds, fields.otherIds,
                            fields.passwordIds))
                        for (AutofillId id : src)
                            if (!fields.usernameClassifiedIds.contains(id)
                                && !fields.usernameLikeIds.contains(id)
                                && !fields.usernameIds.contains(id)
                                && !pool.contains(id)) pool.add(id);
                    // Pehli row Username/Email hoti hai — pool
                    // fallback mein use kabhi target na banao.
                    if (pool.size() > 2) pool.remove(0);
                    generateIds.addAll(pool);
                }
                // v3.3.8 CENTER FIELD FIX: "last 2" blindly lene se
                // center Set/Password field chhoot jata tha aur
                // Username fill ho jata tha. Ab focused password
                // field + us ka neighbour (Set+Repeat / Password+
                // Confirm) pair banta hai; focused na mile to last 2.
                generateIds = pickGeneratePair(generateIds, fields.focusedIds);
                // v3.3.7: ANCHOR both password fields. Tuta signup:
                // Repeat is a true password input but Set is only
                // label-classified PASSWORD, so the dataset carried
                // only Repeat's id and Gboard showed no chip on Set.
                // Fill targets stay generateIds (last 2, username
                // never); dataset values additionally anchor every
                // password-ish id (true + classified + passwordIds)
                // so the chip shows on Set AND Repeat.
                java.util.List<AutofillId> generateAnchors = new ArrayList<>();
                for (java.util.List<AutofillId> pool : java.util.Arrays.asList(
                        generateIds, fields.truePasswordIds,
                        fields.passwordClassifiedIds, fields.passwordIds))
                    for (AutofillId id : pool)
                        if (!fields.usernameClassifiedIds.contains(id)
                            && !fields.usernameLikeIds.contains(id)
                            && !fields.usernameIds.contains(id)
                            && !generateAnchors.contains(id)
                            && generateAnchors.size() < 6)
                            generateAnchors.add(id);
                boolean signupGenerate = fields.signupLike
                        && !generateIds.isEmpty();
                if (signupGenerate) {
                    response.addDataset(authDataset("generate",
                            "Generate password", "PRO SECURITY",
                            fields, pkg, request, generateIds,
                            generateAnchors));
                    added = true;
                }
                // v3.3.5: signup par Verify login chip BAND — sirf
                // Generate. Generate na ban sake tab bhi login
                // credentials signup par put nahi honge.
                // v3.3.17 TOTP scoping (Tuta authenticator dialog):
                // code field focused ho to SIRF "Verify to fill
                // code", login option nahi; username/password
                // focused ho to sirf login, code nahi. Pehle dono
                // datasets har field par anchor thay, is liye code
                // field par dono options aate thay.
                AutofillMatch.FieldKind focusedKind =
                        AutofillMatch.FieldKind.OTHER;
                for (AutofillId id : fields.focusedIds) {
                    if (fields.otpIds.contains(id)) {
                        focusedKind = AutofillMatch.FieldKind.OTP;
                        break;
                    }
                    if (fields.usernameIds.contains(id))
                        focusedKind = AutofillMatch.FieldKind.USERNAME;
                    else if (fields.passwordIds.contains(id)
                            && focusedKind == AutofillMatch.FieldKind.OTHER)
                        focusedKind = AutofillMatch.FieldKind.PASSWORD;
                }
                int offer = signupGenerate ? 0 : AutofillMatch.offerMask(
                        focusedKind,
                        !fields.passwordIds.isEmpty()
                                || !fields.usernameIds.isEmpty(),
                        !fields.otpIds.isEmpty(), hasTotpMatch,
                        fields.signupLike, inlineMax);
                if ((offer & AutofillMatch.OFFER_LOGIN) != 0) {
                    response.addDataset(authDataset("login",
                            chipTitle, "Verify to fill login",
                            fields, pkg, request));
                    added = true;
                    // v2.8.4: Open chip must not crowd out Verify/
                    // Generate when Gboard offers few slots (Tuta
                    // login showed ONLY Open). Keep it only with
                    // room for all three.
                    if (inlineMax == 0)
                        response.addDataset(openAppDataset(fields, request));
                }
                if ((offer & AutofillMatch.OFFER_CODE) != 0) {
                    // inlineMax==1 aur code hi wahid option ho to
                    // pehla spec (index 0); login ke saath ho to
                    // doosra (index 1), pehle jaisa.
                    int otpInlineIndex =
                            (offer & AutofillMatch.OFFER_LOGIN) != 0 ? 1 : 0;
                    response.addDataset(authDataset("otp",
                            chipTitle, "Verify to fill code",
                            fields, pkg, request, null, null,
                            otpInlineIndex));
                    added = true;
                }
            }
            boolean saveInfoBuilt = false;
            // v2.5.21 SAVE: tell Android which fields hold a login so
            // it shows the system "Save to PRO SECURITY?" prompt when
            // the user submits/leaves with NEW typed credentials
            // (extension save-toast twin). onSaveRequest below then
            // hands them to the gated save activity.
            try {
                java.util.List<AutofillId> savePwList = fields.truePasswordIds;
                if (savePwList.isEmpty()) {
                    // Browser/classified password: Save prompt phir
                    // bhi aaye (username-like kabhi nahi).
                    savePwList = new ArrayList<>();
                    for (AutofillId id : fields.passwordClassifiedIds)
                        if (!fields.usernameLikeIds.contains(id)
                                && !fields.usernameIds.contains(id)
                                && !savePwList.contains(id))
                            savePwList.add(id);
                    if (savePwList.isEmpty())
                        for (AutofillId id : fields.passwordIds)
                            if (!fields.usernameLikeIds.contains(id)
                                    && !fields.usernameIds.contains(id)
                                    && !savePwList.contains(id))
                                savePwList.add(id);
                }
                if (!savePwList.isEmpty()) {
                    java.util.List<AutofillId> saveIds = new ArrayList<>();
                    int saveType = SaveInfo.SAVE_DATA_TYPE_PASSWORD;
                    if (!fields.usernameIds.isEmpty()) {
                        AutofillId uId = fields.usernameIds.get(0);
                        if (!savePwList.contains(uId)) {
                            saveIds.add(uId);
                            saveType |= SaveInfo.SAVE_DATA_TYPE_USERNAME;
                        }
                    }
                    saveIds.add(savePwList.get(0));
                    SaveInfo.Builder sib = new SaveInfo.Builder(saveType,
                            saveIds.toArray(new AutofillId[0]))
                            .setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE);
                    if (savePwList.size() > 1) {
                        java.util.List<AutofillId> optIds = new ArrayList<>();
                        for (int i = 1; i < savePwList.size(); i++) {
                            AutofillId extra = savePwList.get(i);
                            if (!saveIds.contains(extra)) optIds.add(extra);
                        }
                        if (!optIds.isEmpty()) {
                            sib.setOptionalIds(optIds.toArray(new AutofillId[0]));
                        }
                    }
                    response.setSaveInfo(sib.build());
                    saveInfoBuilt = true;
                }
            } catch (Exception ignored) {}
            recordDiag(this, pkg, fields.usernameIds.size(),
                    fields.passwordIds.size(), fields.otpIds.size(),
                    inlineAsked, added
                            ? "suggestion offered"
                              + (fallback != null
                                  ? " (verify fallback chip)" : "")
                              + " — tap it and verify; "
                              + "candidates: " + fields.candidateIds.size()
                              + ", other: " + fields.otherIds.size()
                              + ", focused: " + fields.focusedIds.size()
                              + ", anchors: " + fields.anchorIds().size()
                              + ", meta: " + (meta != null)
                              + ", match: " + (metaMissing ? "metadata-missing/stale"
                                  : "saved-credential")
                              + ", login-like: " + fields.loginLike + ", signup: " + fields.signupLike + "; "
                              + ", inlineMax=" + inlineMax
                              + ", specs=" + diagSpecCount
                              + ", inlineBuilt=" + diagInlineBuilt
                              + (diagInlineError.isEmpty() ? ""
                                  : ", inlineError=" + diagInlineError)
                              + (diagInlineBuilt > 0
                                  ? " — keyboard strip offered, dropdown also offered"
                                  : inlineAsked
                                    ? " — dropdown only, inline not built"
                                    : " — keyboard strip not requested, dropdown offered")
                            : "no suggestion could be built");
            FillResponse built = (added || saveInfoBuilt) ? response.build() : null;
            // v3.1.0 Facebook first-try: first request often arrives
            // before Gboard strip is ready (inlineMax=0); caching that
            // strip-less response made chip appear after 2-4 tries.
            if (built != null && (!inlineAsked || diagInlineBuilt > 0)) {
                cachedSignature = signature;
                cachedResponse = built;
                cachedAt = System.currentTimeMillis();
                lastOfferPkg = pkg;
                lastOfferDomain = fields.webDomain;
                lastOfferAt = cachedAt;
            } else if (built != null) {
                lastOfferPkg = pkg; lastOfferAt = System.currentTimeMillis();
            }
            callback.onSuccess(built);
        } catch (Throwable e) {
            // v3.3.14: Error (NoClassDefFoundError waghaira) pehle
            // catch hi nahi hota tha — callback kabhi nahi jata tha
            // aur Gboard par chip kahin nahi aati thi.
            try {
                recordDiag(this, null, 0, 0, 0, false,
                        "error: " + e.getClass().getSimpleName());
            } catch (Throwable ignored) {}
            try { callback.onSuccess(null); } catch (Throwable ignored) {}
        }
    }

    /** v3.3.8: Set+Repeat / Password+Confirm pair. Focused field
     *  hamesha shamil; us ke baad wala neighbour pehle, warna peeche
     *  wala. Focused list mein na ho to last 2 (visual order). */
    static java.util.List<AutofillId> pickGeneratePair(
            java.util.List<AutofillId> ids,
            java.util.List<AutofillId> focusedIds) {
        if (ids.size() <= 2) return ids;
        for (AutofillId f : focusedIds) {
            int i = ids.indexOf(f);
            if (i >= 0) {
                java.util.List<AutofillId> pair = new ArrayList<>();
                if (i + 1 < ids.size()) {
                    pair.add(ids.get(i)); pair.add(ids.get(i + 1));
                } else {
                    pair.add(ids.get(i - 1)); pair.add(ids.get(i));
                }
                return pair;
            }
        }
        return new ArrayList<>(ids.subList(ids.size() - 2, ids.size()));
    }

    private Dataset authDataset(String mode, String title, String subtitle, Fields fields,
                                String pkg, FillRequest request) {
        return authDataset(mode, title, subtitle, fields, pkg, request, null);
    }
    private Dataset authDataset(String mode, String title, String subtitle, Fields fields,
                                String pkg, FillRequest request,
                                java.util.List<AutofillId> onlyPasswordIds) {
        return authDataset(mode, title, subtitle, fields, pkg, request,
                onlyPasswordIds, null);
    }
    private Dataset authDataset(String mode, String title, String subtitle, Fields fields,
                                String pkg, FillRequest request,
                                java.util.List<AutofillId> onlyPasswordIds,
                                java.util.List<AutofillId> extraAnchorIds) {
        return authDataset(mode, title, subtitle, fields, pkg, request,
                onlyPasswordIds, extraAnchorIds, 0);
    }
    private Dataset authDataset(String mode, String title, String subtitle, Fields fields,
                                String pkg, FillRequest request,
                                java.util.List<AutofillId> onlyPasswordIds,
                                java.util.List<AutofillId> extraAnchorIds,
                                int inlineIndex) {
        Intent intent = new Intent(this, AutofillUnlockActivity.class);
        intent.putExtra(EXTRA_MODE, mode);
        intent.putExtra(EXTRA_PACKAGE, pkg);
        intent.putExtra(EXTRA_DOMAIN, fields.webDomain);
        if (!"generate".equals(mode) && !fields.usernameIds.isEmpty()) {
            intent.putExtra(EXTRA_USERNAME_ID, fields.usernameIds.get(0));
            intent.putParcelableArrayListExtra(EXTRA_USERNAME_IDS,
                    new ArrayList<>(fields.usernameIds));
        }
        java.util.List<AutofillId> pwIds = onlyPasswordIds != null
                ? onlyPasswordIds : fields.passwordIds;
        if (!pwIds.isEmpty()) {
            intent.putExtra(EXTRA_PASSWORD_ID, pwIds.get(0));
            intent.putParcelableArrayListExtra(EXTRA_PASSWORD_IDS,
                    new ArrayList<>(pwIds));
        }
        if (!"generate".equals(mode) && !fields.otpIds.isEmpty()) {
            intent.putExtra(EXTRA_OTP_ID, fields.otpIds.get(0));
            intent.putParcelableArrayListExtra(EXTRA_OTP_IDS,
                    new ArrayList<>(fields.otpIds));
        }
        // (Old fix used a unique nanoTime request code +
        // CANCEL_CURRENT so extras never went stale; that cancelled
        // the shown suggestion on every rescan = flicker. Identity
        // below includes the field ids, fixing both.)
        // v2.5.40: STABLE identity. Field ids go in the data URI
        // (part of Intent.filterEquals), so the same fields reuse
        // the same PendingIntent — no cancel/redraw flicker — while
        // different fields get a different one, so extras (the
        // AutofillIds) can never be stale for that identity.
        String identity = mode + "/" + pkg + "/" + fields.webDomain + "/"
                + stableIdsKey(fields.usernameIds) + "/"
                + stableIdsKey(pwIds) + "/"
                + stableIdsKey(fields.otpIds);
        intent.setData(android.net.Uri.parse(
                "prosecurity://autofill/" + identity.hashCode()));
        int requestCode = 0x50530000 | (identity.hashCode() & 0x0000ffff);
        PendingIntent pi = PendingIntent.getActivity(this, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        IntentSender sender = pi.getIntentSender();
        // Dropdown fallback ALWAYS: RemoteViews presentation on the
        // dataset and on every value, returned whether or not an
        // InlinePresentation is attached below — if Gboard inline
        // suggestions are off/fail, Android shows this dropdown.
        String label = title + " — " + subtitle;
        Dataset.Builder ds = new Dataset.Builder(presentation(label));
        // v2.6.7 (user's pasted patch, adapted): InlinePresentation
        // attached PER VALUE (email + password + otp + anchors),
        // not only at dataset level — some IMEs only render the
        // strip for the focused field when that field's own value
        // carries the inline presentation. Attribution PendingIntent
        // inside inlinePresentation() stays MainActivity (patch used
        // the auth intent there; that slot is attribution, auth is
        // the dataset authentication sender below).
        android.service.autofill.InlinePresentation inline =
                inlinePresentation(title, subtitle, request, inlineIndex);
        // Placeholder empty values only — real values come from the
        // authenticated unlock activity, never from this dataset.
        // v3.3.17 anchor scoping: dataset sirf apne fields par
        // anchor hoga. "otp" dataset sirf code fields par, "login"
        // sirf username/password par — warna Android code field
        // par login option bhi dikha deta tha (Tuta dialog).
        boolean otpMode = "otp".equals(mode);
        if (!"generate".equals(mode) && !otpMode) {
            for (AutofillId id : fields.usernameIds)
                setAuthValue(ds, id, label, inline);
        }
        if (!otpMode)
            for (AutofillId id : pwIds)
                setAuthValue(ds, id, label, inline);
        if (otpMode)
            for (AutofillId id : fields.otpIds)
                setAuthValue(ds, id, label, inline);
        // v2.6.6: Gboard only shows the strip when the dataset
        // contains the FOCUSED field's id. Filen's focused RN field
        // can be an unclassified candidate while username/password
        // were position-assigned to other nodes — anchor the
        // dataset on every field-ish id (capped) so the focused
        // one is always covered. Fill still targets the classified
        // username/password ids after auth.
        if (onlyPasswordIds == null && !otpMode) {
            // v3.3.17: login anchors mein OTP field kabhi nahi —
            // code field par sirf code option aayega. Unclassified
            // candidate anchors (Filen) barqarar hain.
            for (AutofillId id : fields.anchorIds())
                if (!fields.otpIds.contains(id))
                    setAuthValue(ds, id, label, inline);
        }
        // v3.3.7: extra anchors (Set + Repeat) carry the chip on
        // every password field; fill still targets pwIds only.
        if (extraAnchorIds != null) {
            for (AutofillId id : extraAnchorIds)
                if (!pwIds.contains(id))
                    setAuthValue(ds, id, label, inline);
        }
        ds.setAuthentication(sender);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try { ds.setId(mode + ":" + pkg + ":" + fields.webDomain); }
            catch (Throwable ignored) {}
        }
        // Dataset-level inline too (belt and braces; per-value
        // above is what focused-field IMEs look at). RemoteViews
        // presentation remains the dropdown fallback.
        if (inline != null
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            ds.setInlinePresentation(inline);
        return ds.build();
    }

    private void setAuthValue(Dataset.Builder ds, AutofillId id,
            String label,
            android.service.autofill.InlinePresentation inline) {
        try {
            if (inline != null
                    && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ds.setValue(id, null, presentation(label), inline);
                return;
            }
        } catch (Throwable ignored) {
            // Inline attach fail ho to dropdown value lazmi lage.
        }
        ds.setValue(id, null, presentation(label));
    }

    private String appLabel(String pkg) {
        try {
            if (pkg == null) return "";
            android.content.pm.ApplicationInfo ai =
                    getPackageManager().getApplicationInfo(pkg, 0);
            CharSequence label = getPackageManager().getApplicationLabel(ai);
            return label == null ? "" : label.toString();
        } catch (Exception e) { return ""; }
    }

    /** v2.7.1: Proton-style "Open PRO SECURITY" chip dataset. */
    private Dataset openAppDataset(Fields fields, FillRequest request) {
        Intent intent = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.setData(android.net.Uri.parse("prosecurity://autofill-open"));
        PendingIntent pi = PendingIntent.getActivity(this, 4712, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        String label = "Open PRO SECURITY";
        Dataset.Builder ds = new Dataset.Builder(presentation(label));
        android.service.autofill.InlinePresentation inline =
                inlinePresentation(label, "Tap to open", request);
        for (AutofillId id : fields.anchorIds())
            setAuthValue(ds, id, label, inline);
        ds.setAuthentication(pi.getIntentSender());
        if (inline != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            ds.setInlinePresentation(inline);
        return ds.build();
    }

    private android.service.autofill.InlinePresentation inlinePresentation(
            String title, String subtitle, FillRequest request) {
        return inlinePresentation(title, subtitle, request, 0);
    }
    private android.service.autofill.InlinePresentation inlinePresentation(
            String title, String subtitle, FillRequest request, int index) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || request == null)
            return null;
        try {
            android.view.inputmethod.InlineSuggestionsRequest inlineReq =
                    request.getInlineSuggestionsRequest();
            if (inlineReq == null
                    || inlineReq.getMaxSuggestionCount() <= 0
                    || inlineReq.getInlinePresentationSpecs().isEmpty())
                return null;
            // v3.3.15: specs per-suggestion ordered hain — spec[i]
            // i-th suggestion ke liye hai. Width se spec chunna
            // (v3.3.14) oversized minWidth de kar Gboard se chip
            // girwa deta tha. Apna index wala spec hi istemal karo.
            java.util.List<android.widget.inline.InlinePresentationSpec> specs =
                    inlineReq.getInlinePresentationSpecs();
            android.widget.inline.InlinePresentationSpec spec =
                    specs.get(Math.min(index, specs.size() - 1));
            if (spec == null) return null;
            // UiVersions gate: style v1 accept na kare to inline
            // mat bhejo, dropdown fallback show hoga.
            try {
                if (!androidx.autofill.inline.UiVersions
                        .getVersions(spec.getStyle()).contains(
                            androidx.autofill.inline.UiVersions
                                    .INLINE_UI_VERSION_1)) {
                    diagInlineError = "UiVersionsNoV1";
                    return null;
                }
            } catch (Throwable e) {
                diagInlineError = e.getClass().getSimpleName();
                return null;
            }
            Intent attribution = new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            attribution.setData(android.net.Uri.parse(
                    "prosecurity://autofill-attribution"));
            PendingIntent attributionPi = PendingIntent.getActivity(
                    this, 4711, attribution,
                    PendingIntent.FLAG_UPDATE_CURRENT
                            | PendingIntent.FLAG_IMMUTABLE);
            androidx.autofill.inline.v1.InlineSuggestionUi.Content.Builder cb =
                    androidx.autofill.inline.v1.InlineSuggestionUi
                            .newContentBuilder(attributionPi)
                            .setTitle(title)
                            .setSubtitle(subtitle)
                            .setContentDescription(title + " — " + subtitle);
            // v3.3.15: adaptive-icon mipmap start icon hata diya —
            // Gboard slice renderer us par fail ho kar poori
            // suggestion gira sakta tha (v3.3.13 mein icon tha hi nahi).
            android.app.slice.Slice slice = cb.build().getSlice();
            diagInlineBuilt++;
            return new android.service.autofill.InlinePresentation(
                    slice, spec, false);
        } catch (Throwable e) {
            diagInlineError = e.getClass().getSimpleName();
            return null; // dropdown presentation still works
        }
    }

    private RemoteViews presentation(String text) {
        // v2.5.17 REGRESSION FIX: was RemoteViews(appPackage,
        // android.R.layout.simple_list_item_1) — a framework layout
        // inflated under our package can fail to inflate in the
        // system/Gboard process, silently dropping the suggestion
        // (it appeared in earlier versions on some devices, then
        // stopped). Use our own layout resource instead.
        RemoteViews views = new RemoteViews(getPackageName(),
                R.layout.autofill_dataset);
        views.setTextViewText(R.id.autofill_label, text);
        return views;
    }

    private static AutofillId firstNonNull(AutofillId... ids) {
        for (AutofillId id : ids) if (id != null) return id;
        return null;
    }

    private static final class Fields {
        // ALL candidates per kind (focused first): apps like Facebook
        // have hidden/duplicate fields, and filling only the first
        // match can land in an invisible field while the visible one
        // stays empty.
        final List<AutofillId> usernameIds = new ArrayList<>();
        final List<AutofillId> passwordIds = new ArrayList<>();
        final List<AutofillId> otpIds = new ArrayList<>();
        // Editable fields we could not classify (Compose/custom
        // fields with no hints), in traversal order, for the
        // login-form fallback in finishCollect().
        final List<AutofillId> otherIds = new ArrayList<>();
        final List<AutofillId> focusedIds = new ArrayList<>();
        // v2.5.26: Compose/custom fields (icon + "Email"/"Password"
        // underline rows, no hint) report className=android.view.View,
        // inputType=0, AUTOFILL_TYPE_NONE — the textField gate below
        // skipped them entirely, so a login-like screen produced no
        // dataset at all (Facebook worked, Welcome-back app did not).
        // Any visible, enabled, focusable node with an AutofillId that
        // is not a button/checkable/image is kept here as a candidate;
        // finishCollect() only uses them on login-like screens.
        final List<AutofillId> candidateIds = new ArrayList<>();
        int pendingLabelAge = 99;
        String pendingLabel = "";
        // Typed values, read ONLY in onSaveRequest to hand to the
        // gated save activity. Never logged or persisted here.
        String usernameValue = "";
        String passwordValue = "";
        boolean loginLike;
        boolean signupLike;
        boolean strongSignup;
        boolean strongPasswordSignup;
        boolean signupText;
        boolean loginButtonText;
        boolean signupHeading;
        // v3.3.8 login-screen signals (Filen sign in regression)
        boolean welcomeBack;
        boolean forgotPassword;
        final List<AutofillId> passwordClassifiedIds = new ArrayList<>();
        final List<AutofillId> truePasswordIds = new ArrayList<>();
        final List<AutofillId> usernameClassifiedIds = new ArrayList<>();
        // v3.3.8: ids whose OWN hint/id/text says username/email,
        // whatever kind classification gave them. Generate must
        // NEVER fill these (Tuta Username fill regression).
        final List<AutofillId> usernameLikeIds = new ArrayList<>();
        boolean focusedNonLoginField;
        // v2.9.1 payment screen (Easypaisa receiver account/IBAN)
        // vs strong login (Welcome back + Email + Password labels).
        boolean paymentLike;
        boolean focusedPaymentField;
        boolean sawEmailLabel;
        boolean sawPasswordLabel;
        String webDomain;
        // v3.3.12 browser address-bar domain (webDomain na mile to)
        String urlBarDomain;
        // v3.3.13: saaray node webDomains (subframe/asset समेत) —
        // resolveDomain in mein se matching site chunta hai.
        final List<String> allDomains = new ArrayList<>();
        // v2.5.41: fields the app itself properly labelled
        // (hints / HTML autocomplete / input variation / real
        // EditText classified username/password/OTP). Zero means
        // only label-inherited or guessed fields — no dataset.
        int properFields;
        boolean knownPkg;
        /** Focused first, then classified/other/candidate ids, capped. */
        List<AutofillId> anchorIds() {
            List<AutofillId> out = new ArrayList<>();
            List<List<AutofillId>> pools = java.util.Arrays.asList(
                    focusedIds, usernameIds, passwordIds, otpIds,
                    otherIds, candidateIds);
            for (List<AutofillId> pool : pools)
                for (AutofillId id : pool)
                    if (!out.contains(id) && out.size() < 12) out.add(id);
            return out;
        }
    }

    private static void addCandidate(List<AutofillId> list, AutofillId id,
                                     boolean focused) {
        if (list.contains(id)) return;
        if (focused) list.add(0, id); else list.add(id);
    }

    private void collect(AssistStructure.ViewNode node, Fields fields) {
        if (node == null) return;
        String nodeWebDomain = AutofillMatch.cleanDomain(node.getWebDomain());
        if (!nodeWebDomain.isEmpty()) {
            if (fields.webDomain == null) fields.webDomain = nodeWebDomain;
            if (!fields.allDomains.contains(nodeWebDomain)
                    && fields.allDomains.size() < 12)
                fields.allDomains.add(nodeWebDomain);
        }
        // v3.3.12: kuch browsers webDomain nahi dete; address bar
        // ka text/id (url_bar / address) site domain bata deta hai.
        if (fields.urlBarDomain == null) {
            String idEntry = node.getIdEntry() == null ? ""
                    : node.getIdEntry().toLowerCase(java.util.Locale.US);
            CharSequence nt = node.getText();
            if (nt != null && (idEntry.contains("url")
                    || idEntry.contains("address")
                    || idEntry.contains("location")
                    || idEntry.contains("omnibox"))) {
                String d = AutofillMatch.cleanDomain(nt.toString());
                if (!d.isEmpty()) fields.urlBarDomain = d;
            }
        }
        boolean nodeVisible = node.getVisibility() == android.view.View.VISIBLE
                && node.isEnabled();
        String nodeText = joinNonNull(
                node.getText() != null ? node.getText().toString() : null,
                node.getContentDescription() != null
                        ? node.getContentDescription().toString() : null);
        String lowerText = nodeText.toLowerCase(java.util.Locale.US);
        // Only short label/button nodes count: chat history or page
        // body text containing "login" must not make a screen login-like.
        if (nodeVisible && lowerText.trim().length() <= 40
                && (lowerText.contains("log in") || lowerText.contains("login")
                || lowerText.contains("sign in") || lowerText.contains("welcome back")
                || lowerText.contains("forgot password"))) {
            fields.loginLike = true;
        }
        // v2.8.2 signup: Set/Repeat/Confirm/Create/New password,
        // Sign up / Create account screens get a generator chip.
        if (nodeVisible && lowerText.trim().length() <= 60) {
            // v3.3.0: "Sign up" LINK on a login screen (Filen Welcome
            // back) is NOT signup. Only strong signals count alone.
            if (lowerText.contains("set password")
                || lowerText.contains("repeat password")
                || lowerText.contains("confirm password")
                || lowerText.contains("create password")
                || lowerText.contains("new password")
                || lowerText.contains("create account")
                || lowerText.contains("create your account")) {
                fields.strongSignup = true;
                if (!lowerText.contains("create account")
                        && !lowerText.contains("create your account"))
                    fields.strongPasswordSignup = true;
                fields.signupLike = true;
                fields.loginLike = true;
            }
            if (lowerText.contains("sign up") || lowerText.contains("signup"))
                fields.signupText = true;
            if (lowerText.contains("welcome back"))
                fields.welcomeBack = true;
            if (lowerText.contains("forgot password")
                    || lowerText.contains("forgot your password")
                    || lowerText.contains("lost account access"))
                fields.forgotPassword = true;
            String tt = lowerText.trim();
            // v3.3.8: nodeText text+contentDescription join hai, is
            // liye button aksar "login login" ya "log in to your
            // account" ban jata hai aur exact match fail ho jata tha.
            // Short node mein login/log in/sign in = login button,
            // lekin "Already have an account? Log in" (signup screen
            // ka link) nahi.
            if (tt.equals("login") || tt.equals("log in") || tt.equals("sign in")
                    || (tt.length() <= 24
                        && (tt.contains("login") || tt.contains("log in")
                            || tt.contains("sign in"))
                        && !tt.contains("already")
                        && !tt.contains("have an account")
                        && !tt.contains("don't") && !tt.contains("dont")))
                fields.loginButtonText = true;
        }

        // v3.3.9: React Native / Compose (Filen) placeholder text
        // nahi, HINT mein hota hai. "Confirm password" hint signup
        // ka pakka nishan hai.
        String hintLower = node.getHint() == null ? ""
                : node.getHint().toLowerCase(java.util.Locale.US);
        if (nodeVisible && (hintLower.contains("email")
                    || hintLower.contains("e-mail")))
            fields.sawEmailLabel = true;
        if (nodeVisible && (hintLower.contains("password")
                    || hintLower.contains("passcode")))
            fields.sawPasswordLabel = true;
        if (node.getVisibility() == android.view.View.VISIBLE
                && (hintLower.contains("confirm password")
                    || hintLower.contains("repeat password"))) {
            fields.strongSignup = true;
            fields.strongPasswordSignup = true;
            fields.signupLike = true;
            fields.loginLike = true;
            fields.sawPasswordLabel = true;
        }
        if (nodeVisible && lowerText.trim().length() <= 60
                && (lowerText.contains("create your account")
                    || lowerText.trim().equals("create account")
                    || lowerText.contains("sign up for a free"))) {
            fields.signupHeading = true;
            fields.strongSignup = true;
            fields.signupLike = true;
            fields.loginLike = true;
        }

        // v2.9.1 label/payment screen detection (short nodes only).
        String trimmed = lowerText.trim();
        if (nodeVisible && trimmed.length() <= 60) {
            if (trimmed.contains("email") || trimmed.contains("e-mail"))
                fields.sawEmailLabel = true;
            if (trimmed.contains("password") || trimmed.contains("passcode"))
                fields.sawPasswordLabel = true;
            if (AutofillMatch.isPaymentText(trimmed))
                fields.paymentLike = true;
        }
        AutofillId id = node.getAutofillId();
        // Focused field id is the Gboard anchor — capture it even
        // when Compose/importance flags exclude it from candidates.
        if (id != null && node.isFocused()
                && !(node.getClassName() != null
                     && node.getClassName().toString().contains("Button")))
            addCandidate(fields.focusedIds, id, false);
        int inputType = node.getInputType();
        int inputClass = inputType & android.text.InputType.TYPE_MASK_CLASS;
        int variation = inputType & android.text.InputType.TYPE_MASK_VARIATION;
        String className = node.getClassName() == null ? ""
                : node.getClassName().toString();
        // v2.5.12: do NOT require AUTOFILL_TYPE_TEXT. Compose and
        // custom fields (the circuit-logo login screen: Email /
        // Password with no autofillHints) often report
        // AUTOFILL_TYPE_NONE, so the old gate collected nothing and
        // no suggestion (dropdown or Gboard inline) ever appeared.
        String[] rawHints = node.getAutofillHints();
        boolean hasHints = rawHints != null && rawHints.length > 0;
        boolean textField = id != null && nodeVisible && (
                node.getAutofillType() == android.view.View.AUTOFILL_TYPE_TEXT
                || inputClass == android.text.InputType.TYPE_CLASS_TEXT
                || inputClass == android.text.InputType.TYPE_CLASS_NUMBER
                || inputClass == android.text.InputType.TYPE_CLASS_PHONE
                || className.contains("EditText")
                || className.contains("TextField")
                // v2.5.26: hint-bearing or focused focusable nodes are
                // fields even when Compose reports View/0/NONE.
                || hasHints
                || (node.isFocused() && node.isFocusable()
                    && !className.contains("Button")));
        // Candidate pool for the login-like fallback (see Fields).
        if (id != null && node.isEnabled() && node.getVisibility() == 0
                && (node.isFocusable() || fields.knownPkg || fields.loginLike)
                && !node.isCheckable()
                && (fields.knownPkg || fields.loginLike
                    || (node.getImportantForAutofill()
                            != android.view.View.IMPORTANT_FOR_AUTOFILL_NO
                        && node.getImportantForAutofill()
                            != android.view.View
                                    .IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS))
                && !className.contains("Button")
                && !className.contains("CheckBox")
                && !className.contains("Switch")
                && !className.contains("Image")
                // v3.3.15: label/heading TextView candidate nahi —
                // editable signal lazmi, warna asal focused field
                // 12-anchor cap se bahar reh jata tha.
                && (node.getAutofillType() == android.view.View.AUTOFILL_TYPE_TEXT
                    || inputClass == android.text.InputType.TYPE_CLASS_TEXT
                    || inputClass == android.text.InputType.TYPE_CLASS_NUMBER
                    || inputClass == android.text.InputType.TYPE_CLASS_PHONE
                    || className.contains("EditText")
                    || className.contains("TextField")
                    || hasHints
                    || node.isFocused()
                    || (node.isFocusable()
                        && !className.contains("TextView")
                        && (!hintLower.isEmpty()
                            || node.getContentDescription() != null)))
                && !lowerText.trim().equals("login")
                && !lowerText.trim().equals("log in")
                && !lowerText.trim().equals("sign in")
                && !lowerText.trim().equals("sign up")
                && !lowerText.trim().equals("forgot password?")
                && !lowerText.trim().equals("forgot password")
                // Real fields are wide rows; icons/small containers are not.
                // Also allow width==0 during early Compose layout if typed as EditText/TextField.
                && (node.getHeight() == 0 || node.getHeight() <= 140 * getResources().getDisplayMetrics().density || node.isFocused())
                && (node.isFocused() || node.getWidth() >= ((fields.knownPkg || fields.loginLike) ? 80 : 120)
                    || (node.getWidth() == 0
                        && (className.contains("EditText")
                            || className.contains("TextField"))))) {
            addCandidate(fields.candidateIds, id, false);
            if (node.isFocused())
                addCandidate(fields.focusedIds, id, false);
        }
        fields.pendingLabelAge++;
        if (textField) {
            List<String> hints = new ArrayList<>();
            String[] nodeHints = node.getAutofillHints();
            if (nodeHints != null) for (String h : nodeHints) hints.add(h);
            String ownText = joinNonNull(node.getHint(), node.getIdEntry(), nodeText);
            String ownLower = ownText.toLowerCase(java.util.Locale.US);
            String inheritedLabel = fields.pendingLabelAge <= 6 ? fields.pendingLabel : "";
            // v3.3.1: never leak a "password" pendingLabel onto a field whose own
            // hint/id/text looks like username/email.
            if (inheritedLabel.contains("password")
                    && (ownLower.contains("user") || ownLower.contains("email")
                        || ownLower.contains("e-mail") || ownLower.contains("mail"))) {
                inheritedLabel = "";
            }
            String text = joinNonNull(ownText, inheritedLabel);
            String htmlType = "";
            if (node.getHtmlInfo() != null && node.getHtmlInfo().getAttributes() != null) {
                for (android.util.Pair<String, String> attr
                        : node.getHtmlInfo().getAttributes()) {
                    if ("type".equals(attr.first) || "name".equals(attr.first)
                            || "id".equals(attr.first) || "autocomplete".equals(attr.first)) {
                        htmlType += " " + attr.second;
                        hints.add(attr.second);
                    }
                }
            }
            // Proper variation decoding (old bit test also matched
            // unrelated variations and missed email entirely).
            String typeTokens = htmlType;
            if (variation == android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                    || variation == android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD) {
                typeTokens += " password";
            } else if (variation == android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS) {
                typeTokens += " email";
            } else if (variation == android.text.InputType.TYPE_TEXT_VARIATION_PERSON_NAME) {
                typeTokens += " username";
            }
            // v3.3.4 TRUE password only: exact signals, no substring
            // guessing. hints list toString contains("password") could
            // match unrelated hints; htmlType contains name/id attrs
            // too, so a username field in a password form could leak.
            String htmlLower = htmlType.toLowerCase(java.util.Locale.US);
            boolean exactPasswordHint = false;
            for (String h : hints) {
                String hl = h == null ? "" : h.trim().toLowerCase(java.util.Locale.US);
                if (hl.equals("password") || hl.equals("new-password")
                        || hl.equals("current-password")
                        || hl.equals(android.view.View.AUTOFILL_HINT_PASSWORD)) {
                    exactPasswordHint = true;
                }
            }
            boolean directPassword =
                    variation == android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                    || variation == android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
                    || htmlLower.contains(" password")
                    || exactPasswordHint;
            boolean directUsername =
                    variation == android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
                    || htmlLower.contains("email")
                    || htmlLower.contains("username")
                    || ownLower.contains("username") || ownLower.contains("user name")
                    || ownLower.contains("email") || ownLower.contains("e-mail")
                    || ownLower.contains("mail address");
            AutofillMatch.FieldKind kind = AutofillMatch.classify(
                    hints, text, typeTokens);
            if (directUsername)
                addCandidate(fields.usernameLikeIds, id, false);
            if (directPassword && !directUsername
                    && kind != AutofillMatch.FieldKind.USERNAME) {
                // v3.3.8: traversal (visual) order, NOT focused-first.
                // Focused-first moved Set password to front, then
                // "last 2" picked Username+Repeat and left the
                // center Set field empty.
                addCandidate(fields.truePasswordIds, id, false);
            }
            boolean properSignal = hasHints || !htmlType.trim().isEmpty()
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                    || variation == android.text.InputType.TYPE_NUMBER_VARIATION_PASSWORD
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
                    || variation == android.text.InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS
                    || inputClass == android.text.InputType.TYPE_CLASS_TEXT
                    || inputClass == android.text.InputType.TYPE_CLASS_NUMBER
                    || className.contains("EditText")
                    || className.contains("TextField")
                    || node.getAutofillType()
                            == android.view.View.AUTOFILL_TYPE_TEXT;
            if (properSignal && kind != AutofillMatch.FieldKind.OTHER)
                fields.properFields++;
            boolean focused = node.isFocused();
            if (focused) addCandidate(fields.focusedIds, id, false);
            String allText = (text + " " + typeTokens).toLowerCase(
                    java.util.Locale.US);
            if (kind == AutofillMatch.FieldKind.OTHER
                    && AutofillMatch.isPaymentText(allText)) {
                if (focused) fields.focusedPaymentField = true;
                fields.paymentLike = true;
            }
            if (focused && kind == AutofillMatch.FieldKind.OTHER
                    && (allText.contains("message") || allText.contains("chat")
                        || allText.contains("search") || allText.contains("comment")
                        || allText.contains("reply") || allText.contains("caption")
                        || allText.contains("type here")
                        || allText.contains("write something"))) {
                fields.focusedNonLoginField = true;
            }
            if (kind == AutofillMatch.FieldKind.OTHER
                    && (allText.contains("search")
                        || variation == android.text.InputType
                                .TYPE_TEXT_VARIATION_FILTER)) {
                fields.pendingLabel = "";
                for (int i = 0; i < node.getChildCount(); i++)
                    collect(node.getChildAt(i), fields);
                return;
            }
            String hintJoined = hints.toString().toLowerCase(java.util.Locale.US);
            if (hintJoined.contains("new-password") || hintJoined.contains("newpassword"))
                fields.signupLike = true;
            String typedValue = "";
            try {
                if (node.getAutofillValue() != null
                        && node.getAutofillValue().isText()
                        && node.getAutofillValue().getTextValue() != null) {
                    typedValue = node.getAutofillValue().getTextValue().toString();
                }
            } catch (Exception ignored) {}
            switch (kind) {
                case USERNAME:
                    addCandidate(fields.usernameIds, id, focused);
                    addCandidate(fields.usernameClassifiedIds, id, false);
                    if (!typedValue.isEmpty() && fields.usernameValue.isEmpty())
                        fields.usernameValue = typedValue;
                    break;
                case PASSWORD:
                    addCandidate(fields.passwordIds, id, focused);
                    // v3.3.8: own text username/email hai to ye
                    // password-classified nahi — inherited "password"
                    // label ne Username ko PASSWORD bana diya tha.
                    if (directUsername)
                        addCandidate(fields.usernameClassifiedIds, id, false);
                    else
                        addCandidate(fields.passwordClassifiedIds, id, false);
                    if (!typedValue.isEmpty() && fields.passwordValue.isEmpty())
                        fields.passwordValue = typedValue;
                    break;
                case OTP:
                    addCandidate(fields.otpIds, id, focused);
                    break;
                default:
                    addCandidate(fields.otherIds, id, focused);
                    if (!typedValue.isEmpty() && fields.usernameValue.isEmpty()
                            && !directPassword && (directUsername || typedValue.contains("@"))) {
                        fields.usernameValue = typedValue;
                    }
                    break;
            }
            fields.pendingLabel = "";
        } else {
            // Label inheritance: many login screens render "Email" /
            // "Password" as a separate label node right before the
            // field, which itself carries no hint at all.
            String label = lowerText.trim();
            if (label.length() <= 40 && (label.contains("email")
                    || label.contains("password") || label.contains("username")
                    || label.contains("user name") || label.contains("otp")
                    || label.contains("totp") || label.contains("2fa")
                    || label.contains("one-time") || label.contains("verification")
                    || label.contains("code")
                    || AutofillMatch.isPaymentText(label))) {
                fields.pendingLabel = label;
                fields.pendingLabelAge = 0;
            }
        }
        for (int i = 0; i < node.getChildCount(); i++) {
            collect(node.getChildAt(i), fields);
        }
    }

    /**
     * Login-form fallback: if classification found only part of the
     * form (or nothing) but the screen looks like a login and there
     * are unclassified editable fields, assign them by position —
     * field before the password is the username, field after the
     * username is the password, focused field first. The dataset is
     * still auth-gated and the user picks the account after verify,
     * so a generic offer here cannot leak anything.
     */
    private void finishCollect(Fields fields, boolean forFill,
                               boolean knownPkg) {
        // v2.5.41: position-guessed fallback only completes a form
        // that already has a properly-labelled field; it never
        // creates an offer by itself. Save capture (forFill=false)
        // keeps the old behaviour so typed credentials can save.
        if (forFill && fields.properFields == 0 && !knownPkg) return;
        if (!fields.loginLike && !knownPkg
                && fields.passwordIds.isEmpty()
                && fields.usernameIds.isEmpty()) {
            return;
        }
        // Pool = unclassified text fields + Compose/custom candidates,
        // in traversal (visual) order, minus already-classified ids.
        // Position-based: first pool field is the username, next is
        // the password — focused-first would misassign when the user
        // taps Password first. Both ids end up in the dataset, so
        // Gboard inline shows on whichever field is focused and the
        // dropdown fallback is always present too.
        List<AutofillId> pool = new ArrayList<>();
        for (AutofillId id : fields.otherIds)
            if (!pool.contains(id) && !fields.usernameIds.contains(id)
                    && !fields.passwordIds.contains(id)
                    && !fields.otpIds.contains(id)) pool.add(id);
        for (AutofillId id : fields.candidateIds)
            if (!pool.contains(id)
                    && !fields.usernameIds.contains(id)
                    && !fields.passwordIds.contains(id)
                    && !fields.otpIds.contains(id)) pool.add(id);
        if (fields.usernameIds.isEmpty() && !pool.isEmpty()) {
            AutofillId pick = pool.remove(0);
            fields.otherIds.remove(pick);
            addCandidate(fields.usernameIds, pick, false);
        }
        if (fields.passwordIds.isEmpty() && !pool.isEmpty()
                && (fields.loginLike || knownPkg
                    || !fields.usernameIds.isEmpty())) {
            AutofillId pick = pool.remove(0);
            fields.otherIds.remove(pick);
            addCandidate(fields.passwordIds, pick, false);
        }
        // v2.9.2 signup: Confirm/Repeat field must also be a
        // password target, else Generate fills only the first
        // password field. Remaining pool fields on a signup
        // screen are the confirm field(s).
        if (fields.signupLike) {
            for (AutofillId id : pool) {
                if (fields.passwordIds.size() >= 3) break;
                if (!fields.usernameIds.contains(id)
                        && !fields.passwordIds.contains(id))
                    addCandidate(fields.passwordIds, id, false);
            }
        }
    }

    private static String joinNonNull(String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) if (p != null) sb.append(' ').append(p);
        return sb.toString();
    }

    @Override
    public void onSaveRequest(SaveRequest request, SaveCallback callback) {
        // v2.5.21: user accepted Android's "Save to PRO SECURITY?"
        // prompt after typing new credentials. Capture them and open
        // the gated save activity (fingerprint/PIN/master password);
        // nothing is stored until verification succeeds there.
        try {
            List<FillContext> contexts = request.getFillContexts();
            AssistStructure structure =
                    contexts.get(contexts.size() - 1).getStructure();
            String pkg = structure.getActivityComponent() != null
                    ? structure.getActivityComponent().getPackageName() : null;
            if (getPackageName().equals(pkg)) { callback.onSuccess(); return; }
            Fields fields = new Fields();
            fields.knownPkg = AutofillMatch.isKnownPackage(pkg);
            for (int i = 0; i < structure.getWindowNodeCount(); i++) {
                collect(structure.getWindowNodeAt(i).getRootViewNode(), fields);
            }
            // v3.3.12: browser save mein site domain lazmi pass ho
            // taake URL field bhare, title par URL na jaye.
            String resolvedDomain = resolveDomain(fields, pkg);
            if (!resolvedDomain.isEmpty()) fields.webDomain = resolvedDomain;
            finishCollect(fields, false,
                    AutofillMatch.isBrowserPackage(pkg)
                            || AutofillMatch.isKnownPackage(pkg));
            if (fields.passwordValue.isEmpty()) {
                recordDiagResult(this, pkg,
                        "save requested but no password value was captured");
                callback.onSuccess();
                return;
            }
            Intent save = new Intent(this, AutofillSaveActivity.class);
            save.putExtra(AutofillSaveActivity.EXTRA_PACKAGE, pkg);
            save.putExtra(AutofillSaveActivity.EXTRA_DOMAIN, fields.webDomain);
            save.putExtra(AutofillSaveActivity.EXTRA_USERNAME,
                    fields.usernameValue);
            String saveToken = PendingSaveStore.put(fields.passwordValue);
            save.putExtra(AutofillSaveActivity.EXTRA_PASSWORD_TOKEN, saveToken);
            save.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
                    | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            boolean launched = false;
            try { startActivity(save); launched = true; }
            catch (Exception ignored) {}
            if (!launched) postSaveNotification(save);
            recordDiagResult(this, pkg, launched
                    ? "save prompt opened — verify to save the new login"
                    : "save prompt sent as notification — tap to verify and save");
            callback.onSuccess();
        } catch (Throwable e) {
            recordDiagResult(this, null,
                    "save failed: " + e.getClass().getSimpleName());
            callback.onSuccess();
        }
    }

    /** MIUI may block the direct start; notification is the fallback. */
    private void postSaveNotification(Intent saveIntent) {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager)
                    getSystemService(NOTIFICATION_SERVICE);
            if (nm == null) return;
            String channelId = "autofill_save";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                android.app.NotificationChannel ch =
                        new android.app.NotificationChannel(channelId,
                                "Save login",
                                android.app.NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("Save a new login to PRO SECURITY");
                nm.createNotificationChannel(ch);
            }
            PendingIntent pi = PendingIntent.getActivity(this, 4712,
                    saveIntent, PendingIntent.FLAG_UPDATE_CURRENT
                            | PendingIntent.FLAG_IMMUTABLE);
            android.app.Notification.Builder b =
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? new android.app.Notification.Builder(this, channelId)
                            : new android.app.Notification.Builder(this);
            b.setSmallIcon(android.R.drawable.ic_lock_lock)
                    .setContentTitle("PRO SECURITY")
                    .setContentText("Save this login? Tap to verify and save.")
                    .setContentIntent(pi)
                    .setAutoCancel(true);
            nm.notify(4712, b.build());
        } catch (Exception ignored) {}
    }

    /** Helper for the unlock activity: matching login items from a decrypted vault. */
    static JSONArray matchingLogins(JSONObject vault, String pkg, String domain,
                                    boolean needTotp) {
        return matchingLogins(null, vault, pkg, domain, needTotp);
    }

    static JSONArray matchingLogins(android.content.Context ctx, JSONObject vault,
                                    String pkg, String domain, boolean needTotp) {
        JSONArray out = new JSONArray();
        try {
            JSONArray logins = vault.optJSONArray("logins");
            if (logins == null) return out;
            List<AutofillMatch.Item> items = new ArrayList<>();
            List<JSONObject> objs = new ArrayList<>();
            for (int i = 0; i < logins.length(); i++) {
                JSONObject item = logins.optJSONObject(i);
                if (item == null) continue;
                if (needTotp && item.optString("totp", "").isEmpty()) continue;
                items.add(new AutofillMatch.Item(
                        item.optString("title", ""), item.optString("url", ""),
                        item.optString("username", ""),
                        !item.optString("password", "").isEmpty(),
                        !item.optString("totp", "").isEmpty()));
                objs.add(item);
            }
            List<AutofillMatch.Item> matched = AutofillMatch.match(items, pkg, domain, 10);
            boolean autoMatched = !matched.isEmpty();
            if (matched.isEmpty()) {
                // "Pick from vault": no auto-match (e.g. package/domain
                // mismatch) — after fingerprint/PIN verification let
                // the user search and pick from the entire vault (capped
                // safely at 200 instead of 20).
                matched = items.size() > 200 ? new ArrayList<>(items.subList(0, 200)) : items;
            }
            if (ctx != null) {
                recordDiagResult(ctx, pkg,
                        matched.isEmpty()
                            ? "no match in vault for this app"
                            : autoMatched
                                ? "auto-matched " + matched.size()
                                  + " login(s) for this app"
                                : "no auto-match — Pick from vault shown ("
                                  + matched.size() + " login(s))");
            }
            for (AutofillMatch.Item m : matched) {
                out.put(objs.get(items.indexOf(m)));
            }
        } catch (Exception ignored) {
        }
        return out;
    }
}
