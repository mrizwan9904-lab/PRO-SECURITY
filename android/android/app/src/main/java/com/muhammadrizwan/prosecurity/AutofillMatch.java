package com.muhammadrizwan.prosecurity;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Pure autofill field classification + vault-item matching (no Android
 * dependencies, unit-tested on the JVM).
 *
 * Supports cross-matching between:
 *  - web-saved URLs (including subdomains like app.filen.io / drive.filen.io)
 *  - Android app package names (e.g. io.filen.app <-> filen.io)
 *  - explicit androidapp://<package> URIs saved in vault URL fields
 */
final class AutofillMatch {

    enum FieldKind { USERNAME, PASSWORD, OTP, OTHER }

    /** v2.5.41: known app (e.g. io.filen.app -> filen.io,
     *  com.facebook.katana -> facebook.com) whose saved web login
     *  confidently matches after auth. */
    static boolean isKnownPackage(String pkg) {
        return pkg != null
                && KNOWN_PACKAGES.containsKey(pkg.toLowerCase(Locale.US));
    }

    // v3.3.12: browsers. Chrome/Firefox/etc mein login panel WEBSITE
    // ka hota hai, browser app ka nahi — match/save hamesha site
    // domain se, browser package/title (Chrome) se kabhi nahi.
    private static final Set<String> BROWSER_PACKAGES = new HashSet<>(Arrays.asList(
            "com.android.chrome", "com.chrome.beta", "com.chrome.dev",
            "com.chrome.canary", "com.brave.browser", "com.brave.browser_beta",
            "org.mozilla.firefox", "org.mozilla.firefox_beta",
            "org.mozilla.fenix", "org.mozilla.focus",
            "com.opera.browser", "com.opera.mini.native", "com.opera.touch",
            "com.microsoft.emmx", "com.sec.android.app.sbrowser",
            "com.sec.android.app.sbrowser.beta", "com.duckduckgo.mobile.android",
            "com.vivaldi.browser", "com.kiwibrowser.browser",
            "com.yandex.browser", "com.ecosia.android",
            "com.mi.globalbrowser", "com.miui.browser",
            "com.huawei.browser", "com.samsung.android.sbrowser",
            "org.torproject.torbrowser", "com.aloha.browser",
            "com.puffin.browser", "com.jio.web", "com.ucmobile.intl",
            "com.mx.browser", "com.cloudmosa.puffinFree"));

    static boolean isBrowserPackage(String pkg) {
        return pkg != null && BROWSER_PACKAGES.contains(pkg.toLowerCase(Locale.US));
    }

    /** Clean host from a domain/URL/address-bar text, "" if not a host. */
    static String cleanDomain(String raw) {
        if (raw == null) return "";
        String u = raw.trim().toLowerCase(Locale.US);
        if (u.isEmpty() || u.contains(" ")) return "";
        int scheme = u.indexOf("://");
        if (scheme >= 0) u = u.substring(scheme + 3);
        int slash = u.indexOf('/');
        if (slash >= 0) u = u.substring(0, slash);
        int at = u.lastIndexOf('@');
        if (at >= 0) u = u.substring(at + 1);
        int colon = u.indexOf(':');
        if (colon >= 0) u = u.substring(0, colon);
        if (u.startsWith("www.")) u = u.substring(4);
        while (u.endsWith(".")) u = u.substring(0, u.length() - 1);
        if (!u.matches("[a-z0-9-]+(\\.[a-z0-9-]+)+")) return "";
        String tld = u.substring(u.lastIndexOf('.') + 1);
        if (tld.length() < 2 || tld.matches("[0-9]+")) return "";
        return u;
    }

    /** Save title from a domain: filen.io -> Filen, app.tuta.com -> Tuta.
     *  URL kabhi title nahi banti (v3.3.12 bug). */
    static String prettyTitleForDomain(String domain) {
        String host = cleanDomain(domain);
        if (host.isEmpty()) return "";
        String base = baseDomain(host);
        String label = base.split("\\.")[0];
        if (label.isEmpty()) return host;
        return label.substring(0, 1).toUpperCase(Locale.US) + label.substring(1);
    }

    /** Title khud URL/domain hai? (purani save bug wali items) */
    static boolean titleLooksLikeUrl(String title) {
        return !cleanDomain(title).isEmpty();
    }

    /** v2.7.1 Proton-style chip title: known domain for a package, else "". */
    static String knownDomain(String pkg) {
        if (pkg == null) return "";
        String[] known = KNOWN_PACKAGES.get(pkg.toLowerCase(Locale.US));
        if (known == null) return "";
        for (String k : known) if (k.contains(".")) return k;
        return "";
    }

    /** Chip title like Proton Pass: site domain first, else known-app domain. */
    static String chipTitle(String pkg, String webDomain) {
        // Known app: clean brand domain (tuta.com), not an asset
        // subdomain the WebView reports (assets.tutanota.com).
        if (isBrowserPackage(pkg)) {
            String d = cleanDomain(webDomain);
            return d;
        }
        String known = knownDomain(pkg);
        if (!known.isEmpty()) return known;
        if (webDomain != null && !webDomain.trim().isEmpty())
            return webDomain.trim().toLowerCase(Locale.US).replaceFirst("^www\\.", "");
        String d = knownDomain(pkg);
        return d;
    }

    static final class Item {
        final String title;
        final String url;
        final String username;
        final boolean hasPassword;
        final boolean hasTotp;

        Item(String title, String url, String username,
             boolean hasPassword, boolean hasTotp) {
            this.title = title == null ? "" : title;
            this.url = url == null ? "" : url;
            this.username = username == null ? "" : username;
            this.hasPassword = hasPassword;
            this.hasTotp = hasTotp;
        }
    }

    /** Multi-part public suffixes so baseDomain() extracts the true registrable domain. */
    private static final Set<String> SECOND_LEVEL_SUFFIXES = new HashSet<>(Arrays.asList(
            "co.uk", "ac.uk", "org.uk", "gov.uk", "me.uk", "net.uk",
            "com.pk", "org.pk", "net.pk", "gov.pk", "edu.pk",
            "com.au", "net.au", "org.au", "edu.au", "gov.au",
            "co.in", "net.in", "org.in", "gov.in", "ac.in",
            "co.jp", "ne.jp", "or.jp", "go.jp", "ac.jp",
            "co.nz", "net.nz", "org.nz",
            "com.br", "org.br", "net.br",
            "com.sg", "org.sg", "edu.sg",
            "co.za", "org.za", "net.za",
            "com.mx", "co.kr", "com.tr", "com.sa", "com.eg", "com.ua", "com.hk", "com.tw",
            "co.id", "co.th", "com.my", "com.ph", "com.vn", "com.ar", "com.co"
    ));

    /** Very short (2-char) TLDs that must not be treated as brand tokens. */
    private static final Set<String> SHORT_NON_BRAND = new HashSet<>(Arrays.asList(
            "io", "co", "me", "tv", "cc", "ly", "gg", "sh", "ai", "to", "is", "it",
            "uk", "pk", "us", "de", "fr", "in", "au", "ca", "jp", "cn", "ru", "br",
            "nl", "es", "se", "no", "fi", "ch", "at", "be", "pl", "tr", "sa", "ae",
            "eu", "nz", "sg", "za", "mx", "kr", "id", "th", "my", "ph", "vn", "ar"
    ));

    /** Well-known app package -> domain + display-name keywords. */
    private static final Map<String, String[]> KNOWN_PACKAGES = new HashMap<>();
    static {
        KNOWN_PACKAGES.put("io.filen.app", new String[]{"filen.io", "app.filen.io", "drive.filen.io", "filen", "filendrive"});
        // v2.8.4 Tuta: app login must match saved app.tuta.com /
        // tutanota.com credentials (package de.tutao.tutanota).
        KNOWN_PACKAGES.put("de.tutao.tutanota", new String[]{"tuta.com", "app.tuta.com", "tutanota.com", "tutamail.com", "tuta", "tutanota"});
        KNOWN_PACKAGES.put("com.facebook.katana", new String[]{"facebook.com", "facebook"});
        KNOWN_PACKAGES.put("com.facebook.lite", new String[]{"facebook.com", "facebook"});
        KNOWN_PACKAGES.put("com.facebook.orca", new String[]{"facebook.com", "messenger.com", "facebook", "messenger"});
        KNOWN_PACKAGES.put("com.instagram.android", new String[]{"instagram.com", "instagram"});
        KNOWN_PACKAGES.put("com.instagram.barcelona", new String[]{"threads.net", "threads.com", "instagram.com", "threads"});
                KNOWN_PACKAGES.put("com.vkontakte.android", new String[]{"vk.com", "vk"});
        KNOWN_PACKAGES.put("com.twitter.android", new String[]{"twitter.com", "twitter", "x.com"});
        KNOWN_PACKAGES.put("org.telegram.messenger", new String[]{"telegram.org", "telegram"});
        KNOWN_PACKAGES.put("com.google.android.gm", new String[]{"gmail.com", "google.com", "gmail", "google"});
        KNOWN_PACKAGES.put("com.google.android.youtube", new String[]{"youtube.com", "google.com", "youtube", "google"});
        KNOWN_PACKAGES.put("com.google.android.apps.docs", new String[]{"google.com", "drive.google.com", "google"});
        KNOWN_PACKAGES.put("com.amazon.mshop.android.shopping", new String[]{"amazon.com", "amazon"});
        KNOWN_PACKAGES.put("com.netflix.mediaclient", new String[]{"netflix.com", "netflix"});
        KNOWN_PACKAGES.put("com.spotify.music", new String[]{"spotify.com", "spotify"});
        KNOWN_PACKAGES.put("com.linkedin.android", new String[]{"linkedin.com", "linkedin"});
        KNOWN_PACKAGES.put("com.snapchat.android", new String[]{"snapchat.com", "snapchat"});
        KNOWN_PACKAGES.put("com.zhiliaoapp.musically", new String[]{"tiktok.com", "tiktok"});
        KNOWN_PACKAGES.put("com.ss.android.ugc.trill", new String[]{"tiktok.com", "tiktok"});
        KNOWN_PACKAGES.put("com.microsoft.office.outlook", new String[]{"outlook.com", "live.com", "microsoftonline.com", "microsoft.com", "outlook", "microsoft"});
        KNOWN_PACKAGES.put("com.microsoft.teams", new String[]{"microsoft.com", "microsoftonline.com", "teams.microsoft.com", "microsoft"});
        KNOWN_PACKAGES.put("com.microsoft.skydrive", new String[]{"onedrive.com", "live.com", "microsoft.com", "onedrive"});
        KNOWN_PACKAGES.put("com.paypal.android.p2pmobile", new String[]{"paypal.com", "paypal"});
        KNOWN_PACKAGES.put("com.discord", new String[]{"discord.com", "discordapp.com", "discord"});
        KNOWN_PACKAGES.put("com.github.android", new String[]{"github.com", "github"});
        KNOWN_PACKAGES.put("com.dropbox.android", new String[]{"dropbox.com", "dropbox"});
        KNOWN_PACKAGES.put("ch.protonmail.android", new String[]{"proton.me", "protonmail.com", "proton"});
        KNOWN_PACKAGES.put("me.proton.android.drive", new String[]{"proton.me", "drive.proton.me", "proton"});
        KNOWN_PACKAGES.put("com.reddit.frontpage", new String[]{"reddit.com", "reddit"});
        KNOWN_PACKAGES.put("com.pinterest", new String[]{"pinterest.com", "pinterest"});
        KNOWN_PACKAGES.put("com.ubercab", new String[]{"uber.com", "uber"});
        KNOWN_PACKAGES.put("com.daraz.android", new String[]{"daraz.pk", "daraz"});
        KNOWN_PACKAGES.put("pk.com.telenor.phoenix", new String[]{"easypaisa.com.pk", "easypaisa"});
        KNOWN_PACKAGES.put("com.jazzcash.customerapp", new String[]{"jazzcash.com.pk", "jazzcash"});
        KNOWN_PACKAGES.put("com.nayapay.app", new String[]{"nayapay.com", "nayapay"});
        KNOWN_PACKAGES.put("com.sadapay.app", new String[]{"sadapay.pk", "sadapay"});
        KNOWN_PACKAGES.put("com.binance.dev", new String[]{"binance.com", "binance"});
        KNOWN_PACKAGES.put("com.coinbase.android", new String[]{"coinbase.com", "coinbase"});
    }

    private AutofillMatch() {}

    /**
     * v2.6.7 (adapted from user's pasted patch): generic
     * "Verify to fill login" fallback descriptor. The service
     * cannot decrypt the vault, so it can never know pre-auth
     * whether a strict match exists — every dataset it offers is
     * already this auth-gated verify chip, and matching/Pick-from-
     * vault happens in AutofillUnlockActivity after fingerprint.
     * This type just names that fallback explicitly; it carries
     * NO credentials (username/password stay null by design).
     */
    static final class VerifyFallback {
        final String label = "Verify to fill login";
        final String packageName;
        final String domain;
        final boolean fallbackOnly = true;
        VerifyFallback(String packageName, String domain) {
            this.packageName = packageName == null ? "" : packageName;
            this.domain = domain == null ? "" : domain;
        }
    }

    static VerifyFallback createVerifyFallback(String packageName,
                                               String domain) {
        return new VerifyFallback(packageName, domain);
    }

    /**
     * v2.6.7: when may the verify-fallback chip be offered?
     * Scoped so the v2.5.41 flicker does NOT return: never on
     * unknown apps with merely guessed fields. Offered only when
     * vault metadata is mirrored AND (known package with any
     * field-ish node, OR a login-like screen with at least two
     * field-ish nodes / a focused field). Properly-labelled
     * fields always offer via the normal path.
     */
    /** Messaging/chat apps: a message box is never a login form. */
    private static final java.util.Set<String> MESSAGING_PACKAGES =
            new java.util.HashSet<>(java.util.Arrays.asList(
                    "com.whatsapp", "com.whatsapp.w4b",
                    "org.telegram.messenger", "org.telegram.messenger.web",
                    "org.thoughtcrime.securesms",
                    "com.facebook.orca", "com.facebook.mlite",
                    "com.google.android.apps.messaging",
                    "com.samsung.android.messaging",
                    "com.discord", "jp.naver.line.android",
                    "com.viber.voip", "org.threema.app",
                    "com.slack", "com.microsoft.teams"));

    static boolean isMessagingPackage(String pkg) {
        return pkg != null
                && MESSAGING_PACKAGES.contains(pkg.toLowerCase(Locale.US));
    }

    /**
     * v2.9.1: payment / money-transfer text. A receiver account
     * number, IBAN or amount field is NOT a login field — the chip
     * was appearing on Easypaisa "Enter Receiver's Account Number"
     * (known package + any field) while missing on a real
     * Email+Password login. Specific phrases only: plain "account"
     * ("Log in to your account") must not match.
     */
    static boolean isPaymentText(String text) {
        if (text == null) return false;
        String t = text.toLowerCase(Locale.US);
        return containsAny(t,
                "account number", "account no", "receiver", "beneficiary",
                "iban", "purpose of payment", "wallet selected",
                "enter amount", "amount to send", "send money",
                "transfer to", "transfer amount", "payment amount",
                "account details", "mobile account", "jazzcash account",
                "easypaisa account", "bank account", "card number",
                "expiry date", "cvv", "cvc");
    }

    static boolean shouldOfferVerifyFallback(boolean metaPresent,
            boolean knownPkg, boolean loginLike, int properFields,
            int fieldishCount, boolean hasFocusedField) {
        if (!metaPresent) return false;
        if (properFields > 0) return true;
        if (knownPkg) return fieldishCount > 0 || hasFocusedField;
        return loginLike && (fieldishCount >= 2 || hasFocusedField);
    }

    /**
     * Classify one field from its autofill hints and visible text
     * (hint/id/name/label/html type, already lower-cased by caller or not).
     */
    static FieldKind classify(List<String> hints, String text, String inputTypeText) {
        StringBuilder hb = new StringBuilder();
        if (hints != null) for (String h : hints) hb.append(' ').append(h);
        // Normalize hints so every spelling matches: Android's
        // AUTOFILL_HINT_SMS_OTP_CODE is "smsOTPCode", HTML autocomplete
        // is "one-time-code", some apps use "oneTimeCode".
        String h = hb.toString().toLowerCase(Locale.US)
                .replaceAll("[^a-z0-9]", "");
        String t = (text == null ? "" : text).toLowerCase(Locale.US);
        String type = (inputTypeText == null ? "" : inputTypeText).toLowerCase(Locale.US);

        // Password MUST win over generic "code" checks so "passcode" is never misclassified as OTP.
        boolean passwordHint = h.contains("password") || h.contains("passcode")
                || type.contains("password");
        boolean passwordText = containsAny(t, "password", "passcode", "access code");

        boolean otpHint = h.contains("smsotpcode") || h.contains("onetimecode")
                || h.contains("otp") || h.contains("totp") || h.contains("2fa");
        boolean otpText = containsAny(t, "otp", "totp", "2fa", "one-time",
                        "one time", "verification code", "verification",
                        "authenticator", "security code", "enter code", "6-digit code",
                        // v3.3.16 Filen: "Two-factor authentication
                        // code" OTP classify hi nahi hota tha.
                        "two-factor", "two factor", "2-factor",
                        "authentication code")
                && !containsAny(t, "password", "passcode", "promo", "postal",
                        "zip code", "country code", "area code", "coupon",
                        "invite code", "referral code", "access code", "pin code");
        if ((otpHint || otpText) && !passwordHint && !passwordText) {
            return FieldKind.OTP;
        }
        if (passwordHint || passwordText) {
            return FieldKind.PASSWORD;
        }
        if (h.contains("username") || h.contains("emailaddress") || h.contains("email")
                || type.contains("email")
                || containsAny(t, "username", "user name", "email", "e-mail",
                        "mobile number", "phone number", "login id", "user id")) {
            return FieldKind.USERNAME;
        }
        return FieldKind.OTHER;
    }

    private static boolean containsAny(String haystack, String... needles) {
        for (String n : needles) if (haystack.contains(n)) return true;
        return false;
    }

    /** Extract package name from an androidapp://<pkg> URI, or "" if not one. */
    static String androidAppPackageOf(String url) {
        if (url == null) return "";
        String u = url.trim().toLowerCase(Locale.US);
        if (!u.startsWith("androidapp://")) return "";
        u = u.substring("androidapp://".length());
        int slash = u.indexOf('/');
        if (slash >= 0) u = u.substring(0, slash);
        return u.trim();
    }

    /** Host of a saved URL, lower-cased, www. stripped; "" if none or androidapp://. */
    static String hostOf(String url) {
        if (url == null) return "";
        String u = url.trim().toLowerCase(Locale.US);
        if (u.isEmpty() || u.startsWith("androidapp://")) return "";
        int scheme = u.indexOf("://");
        if (scheme >= 0) u = u.substring(scheme + 3);
        int slash = u.indexOf('/');
        if (slash >= 0) u = u.substring(0, slash);
        int at = u.lastIndexOf('@');
        if (at >= 0) u = u.substring(at + 1);
        int colon = u.indexOf(':');
        if (colon >= 0) u = u.substring(0, colon);
        if (u.startsWith("www.")) u = u.substring(4);
        while (u.endsWith(".")) u = u.substring(0, u.length() - 1);
        return u.contains(".") ? u : "";
    }

    /** Registrable-ish domain: last two labels, or three for multi-part ccTLDs. */
    static String baseDomain(String host) {
        if (host == null || host.isEmpty()) return "";
        String[] parts = host.toLowerCase(Locale.US).split("\\.");
        if (parts.length <= 2) return host.toLowerCase(Locale.US);
        String tail2 = parts[parts.length - 2] + "." + parts[parts.length - 1];
        if (parts.length >= 3 && SECOND_LEVEL_SUFFIXES.contains(tail2)) {
            return parts[parts.length - 3] + "." + tail2;
        }
        return tail2;
    }

    private static String normalizeName(String s) {
        return s == null ? "" : s.toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "");
    }

    /** Package/domain labels that carry no brand identity. */
    private static boolean isGenericToken(String token) {
        if (token == null || token.isEmpty()) return true;
        if (token.length() == 1) return true;
        if (token.length() == 2) return SHORT_NON_BRAND.contains(token);
        switch (token) {
            case "com": case "org": case "net": case "gov": case "edu":
            case "app": case "apps": case "android": case "www": case "web":
            case "mobile": case "client": case "beta": case "free":
            case "pro": case "lite": case "main": case "official":
            case "auth": case "login": case "signin": case "signup":
            case "account": case "accounts": case "portal": case "release":
            case "customer": case "user": case "users": case "dev": case "staging":
            case "api": case "sso": case "cdn": case "mail":
                return true;
            default:
                return false;
        }
    }

    /** Distinctive labels of a package or domain, normalized. */
    static List<String> distinctiveTokens(String dotted) {
        List<String> out = new ArrayList<>();
        if (dotted == null) return out;
        for (String part : dotted.toLowerCase(Locale.US).split("\\.")) {
            String token = normalizeName(part);
            if (!token.isEmpty() && !isGenericToken(token)
                    && !out.contains(token)) out.add(token);
        }
        return out;
    }

    /**
     * Score an item for this app/site. 0 = do not auto-suggest.
     * Higher is a stronger match (exact domain/androidapp > known package > token match).
     */
    static int score(Item item, String packageName, String webDomain) {
        String pkgLower = packageName == null ? "" : packageName.trim().toLowerCase(Locale.US);
        String savedAppPkg = androidAppPackageOf(item.url);
        if (!savedAppPkg.isEmpty() && !pkgLower.isEmpty() && savedAppPkg.equals(pkgLower)) {
            return 100;
        }

        String itemHost = hostOf(item.url);
        // v3.3.12 legacy: URL title mein pari hai, url field khali —
        // match phir bhi site se ho.
        if (itemHost.isEmpty()) itemHost = cleanDomain(item.title);
        String itemBase = baseDomain(itemHost);
        String itemBaseLabel = itemBase.isEmpty() ? ""
                : normalizeName(itemBase.split("\\.")[0]);
        List<String> itemHostTokens = distinctiveTokens(itemHost);
        String titleNorm = normalizeName(item.title);
        String urlNorm = normalizeName(item.url);
        int best = 0;

        if (webDomain != null && !webDomain.isEmpty()) {
            String cleanWeb = webDomain.toLowerCase(Locale.US).replaceFirst("^www\\.", "");
            String domain = baseDomain(cleanWeb);
            if (!itemBase.isEmpty() && itemBase.equals(domain)) return 100;
            // Domain label vs title/url/base label (e.g., app.filen.io <-> filen.io / "Filen").
            for (String token : distinctiveTokens(domain)) {
                if (token.length() >= 3) {
                    if (token.equals(itemBaseLabel)) best = Math.max(best, 75);
                    else if (itemHostTokens.contains(token)) best = Math.max(best, 70);
                } else if (token.equals(itemBaseLabel)) {
                    // Exact match only for 2-char brands like "x" or "vk".
                    best = Math.max(best, 75);
                }
            }
        }

        if (!pkgLower.isEmpty() && !isBrowserPackage(pkgLower)) {
            String[] known = KNOWN_PACKAGES.get(pkgLower);
            if (known != null) {
                for (String keyword : known) {
                    if (keyword.contains(".")) {
                        if (!itemBase.isEmpty() && itemBase.equals(baseDomain(keyword))) return 100;
                    } else if (titleNorm.contains(normalizeName(keyword))
                            || urlNorm.contains(normalizeName(keyword))) {
                        best = Math.max(best, 85);
                    }
                }
            }
            // Package-to-domain token matching: e.g. io.filen.app -> [filen]
            // matches https://app.filen.io (itemBaseLabel = filen) and all sibling subdomains.
            List<String> pkgTokens = distinctiveTokens(pkgLower);
            for (String token : pkgTokens) {
                if (token.equals(itemBaseLabel)) best = Math.max(best, 80);
                else if (itemHostTokens.contains(token)) best = Math.max(best, 70);
            }
            for (String token : itemHostTokens) {
                if (pkgTokens.contains(token)) {
                    best = Math.max(best, 75);
                }
            }
        }
        return best;
    }


    // v3.3.0 strict pre-auth matching: only non-secret identifiers
    // (domains / package / normalized title), stored SHA-256 hashed
    // in prefs. Chip offered only if a matching credential exists.
    static java.util.Set<String> identifiersForItem(String title, String url) {
        java.util.Set<String> out = new HashSet<>();
        String appPkg = androidAppPackageOf(url);
        if (!appPkg.isEmpty()) { out.add("pkg:" + appPkg); for (String t : distinctiveTokens(appPkg)) out.add("tok:" + t); }
        String host = hostOf(url);
        if (host.isEmpty()) host = cleanDomain(title);
        if (!host.isEmpty()) {
            out.add("dom:" + baseDomain(host));
            out.add("host:" + host);
            for (String t : distinctiveTokens(host)) out.add("tok:" + t);
        }
        String tn = normalizeName(title);
        if (tn.length() >= 3) out.add("tok:" + tn);
        // v3.3.15: "TutaMail"/"FilenDrive"/"MyFacebookAccount"
        // jaisay title brand keyword substring se match karein
        // (score() pehle hi aisa karta tha, metadata nahi).
        String un = normalizeName(url);
        for (String[] known : KNOWN_PACKAGES.values())
            for (String k : known) {
                if (k.contains(".")) continue;
                String kw = normalizeName(k);
                if (kw.length() >= 3
                        && (tn.contains(kw) || un.contains(kw)))
                    out.add("tok:" + kw);
            }
        if (title != null) for (String w : title.toLowerCase(Locale.US).split("[^a-z0-9]+")) {
            String t = normalizeName(w);
            if (t.length() >= 3 && !isGenericToken(t)) out.add("tok:" + t);
        }
        return out;
    }
    static java.util.Set<String> identifiersForRequest(String pkg, String webDomain) {
        java.util.Set<String> out = new HashSet<>();
        if (pkg != null && !pkg.isEmpty() && !isBrowserPackage(pkg)) {
            String pl = pkg.toLowerCase(Locale.US);
            out.add("pkg:" + pl);
            for (String t : distinctiveTokens(pl)) out.add("tok:" + t);
            String[] known = KNOWN_PACKAGES.get(pl);
            if (known != null) for (String k : known) {
                if (k.contains(".")) { out.add("dom:" + baseDomain(k)); out.add("host:" + k); }
                else out.add("tok:" + normalizeName(k));
            }
        }
        if (webDomain != null && !webDomain.isEmpty()) {
            String clean = cleanDomain(webDomain);
            if (clean.isEmpty()) return out; // pkg identifiers barqarar
            out.add("dom:" + baseDomain(clean));
            out.add("host:" + clean);
            for (String t : distinctiveTokens(clean)) out.add("tok:" + t);
        }
        return out;
    }
    static String hashIdentifier(String id) {
        try {
            byte[] d = java.security.MessageDigest.getInstance("SHA-256")
                .digest(id.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return sb.toString();
        } catch (Exception e) { return ""; }
    }
    static boolean hasMatchingCredential(java.util.Set<String> storedHashes,
            String pkg, String webDomain) {
        if (storedHashes == null || storedHashes.isEmpty()) return false;
        for (String id : identifiersForRequest(pkg, webDomain))
            if (storedHashes.contains(hashIdentifier(id))) return true;
        return false;
    }

    // v3.3.17 TOTP chip scoping: focused field hi tay karta hai
    // konsa option aaye. Authenticator code field par sirf code,
    // login username/password par sirf login. Focus maloom na ho
    // to dono datasets ban sakte hain lekin service un ke anchors
    // field-scoped rakhti hai, is liye har field par sirf usi ka
    // option dikhta hai. inlineMax==1 (ek hi strip slot) par
    // focused field wala option jeet-ta hai; focus maloom na ho
    // to login (purana behaviour).
    static final int OFFER_LOGIN = 1;
    static final int OFFER_CODE = 2;

    static int offerMask(FieldKind focusedKind, boolean hasLoginFields,
            boolean hasOtpFields, boolean hasTotpMatch,
            boolean signupLike, int inlineMax) {
        if (signupLike) return 0; // signup par sirf Generate
        boolean login = hasLoginFields;
        boolean code = hasOtpFields && hasTotpMatch;
        if (focusedKind == FieldKind.OTP) return code ? OFFER_CODE : 0;
        if (focusedKind == FieldKind.USERNAME
                || focusedKind == FieldKind.PASSWORD)
            return login ? OFFER_LOGIN : 0;
        if (login && code && inlineMax == 1) return OFFER_LOGIN;
        return (login ? OFFER_LOGIN : 0) | (code ? OFFER_CODE : 0);
    }

    /** Matching items, strongest first, capped. */
    static List<Item> match(List<Item> items, String packageName,
                            String webDomain, int cap) {
        List<Item> scored = new ArrayList<>();
        List<Integer> scores = new ArrayList<>();
        for (Item item : items) {
            int sc = score(item, packageName, webDomain);
            if (sc <= 0) continue;
            int pos = 0;
            while (pos < scores.size() && scores.get(pos) >= sc) pos++;
            scored.add(pos, item);
            scores.add(pos, sc);
        }
        return scored.size() > cap ? new ArrayList<>(scored.subList(0, cap)) : scored;
    }
}
