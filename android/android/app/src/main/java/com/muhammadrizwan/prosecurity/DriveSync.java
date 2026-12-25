package com.muhammadrizwan.prosecurity;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/** Google Drive appDataFolder sync, ciphertext only.
 *  File/format identical to old app/extension:
 *  pro-security-vault-backup.json, formatVersion 2. */
final class DriveSync {
    static final String FILENAME = "pro-security-vault-backup.json";
    private DriveSync() {}

    private static String request(String token, String method, String url,
                                  String body, String contentType) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method);
        c.setConnectTimeout(20000); c.setReadTimeout(30000);
        c.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", contentType);
            byte[] b = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(b.length);
            try (OutputStream o = c.getOutputStream()) { o.write(b); }
        }
        int code = c.getResponseCode();
        InputStream in = code >= 200 && code < 300 ? c.getInputStream() : c.getErrorStream();
        StringBuilder sb = new StringBuilder();
        if (in != null) try (BufferedReader r = new BufferedReader(
                new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line; while ((line = r.readLine()) != null) sb.append(line);
        }
        if (code < 200 || code >= 300)
            throw new Exception(code == 401 || code == 403
                ? "Google session expired — tap Continue with Google again."
                : "Google Drive error (" + code + "). Local vault unchanged.");
        return sb.toString();
    }

    static String email(String token) {
        try {
            JSONObject o = new JSONObject(request(token, "GET",
                "https://www.googleapis.com/oauth2/v2/userinfo", null, null));
            return o.optString("email", "");
        } catch (Exception e) { return ""; }
    }

    static String findFileId(String token) throws Exception {
        // List the whole app folder (newest first), not only exact name:
        // backup made by extension/older build may carry a name variant.
        // NOTE: appDataFolder is scoped to the Google project/app, so a
        // backup created under a previous project is not visible here.
        JSONObject o = new JSONObject(request(token, "GET",
            "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder"
                + "&fields=files(id,name,modifiedTime)&pageSize=50"
                + "&orderBy=modifiedTime%20desc", null, null));
        JSONArray files = o.optJSONArray("files");
        if (files == null) return null;
        String fallback = null;
        for (int i = 0; i < files.length(); i++) {
            JSONObject f = files.optJSONObject(i);
            if (f == null) continue;
            String name = f.optString("name", "");
            if (FILENAME.equals(name)) return f.optString("id", null);
            if (fallback == null && name.toLowerCase().contains("pro-security")
                    && name.toLowerCase().endsWith(".json"))
                fallback = f.optString("id", null);
        }
        return fallback;
    }

    static JSONObject download(String token, String fileId) throws Exception {
        return new JSONObject(request(token, "GET",
            "https://www.googleapis.com/drive/v3/files/"
                + URLEncoder.encode(fileId, "UTF-8") + "?alt=media", null, null));
    }

    static void upload(String token, String fileId, JSONObject payload) throws Exception {
        if (fileId != null && !fileId.isEmpty()) {
            request(token, "PATCH",
                "https://www.googleapis.com/upload/drive/v3/files/"
                    + URLEncoder.encode(fileId, "UTF-8") + "?uploadType=media",
                payload.toString(), "application/json");
            return;
        }
        String boundary = "prosecurity" + System.currentTimeMillis();
        JSONObject meta = new JSONObject();
        meta.put("name", FILENAME);
        meta.put("parents", new JSONArray().put("appDataFolder"));
        String body = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
            + meta + "\r\n--" + boundary + "\r\nContent-Type: application/json\r\n\r\n"
            + payload + "\r\n--" + boundary + "--";
        request(token, "POST",
            "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
            body, "multipart/related; boundary=" + boundary);
    }

    static JSONObject buildBackup(JSONObject meta, JSONObject vaultPlain) throws Exception {
        JSONObject vault = new JSONObject();
        vault.put("salt", meta.optJSONArray("salt"));
        vault.put("vaultKeyEncByMP", meta.optString("vaultKeyEncByMP"));
        vault.put("encryptedVault", meta.optString("encryptedVault"));
        vault.put("pbkdf2Iterations", meta.optInt("pbkdf2Iterations", 100000));
        JSONObject out = new JSONObject();
        out.put("appName", "PRO SECURITY");
        out.put("formatVersion", 2);
        out.put("exportedAt", System.currentTimeMillis());
        out.put("vault", vault);
        out.put("browserLock", new JSONObject());
        out.put("notes", JSONObject.NULL);
        out.put("noteFolders", JSONObject.NULL);
        return out;
    }

    static boolean sameIdentity(JSONObject localMeta, JSONObject remoteVault) {
        if (localMeta == null || remoteVault == null) return false;
        return localMeta.optString("vaultKeyEncByMP")
                .equals(remoteVault.optString("vaultKeyEncByMP"))
            && String.valueOf(localMeta.optJSONArray("salt"))
                .equals(String.valueOf(remoteVault.optJSONArray("salt")));
    }

    /** Union merge by id, newer updatedAt wins. Trash tombstones by id kept. */
    static JSONObject mergeVaults(JSONObject local, JSONObject remote) throws Exception {
        JSONObject out = new JSONObject(local.toString());
        for (String key : new String[]{"logins", "cards", "notes", "trash", "history"}) {
            Map<String, JSONObject> byId = new HashMap<>();
            JSONArray order = new JSONArray();
            for (JSONObject src : new JSONObject[]{remote, local}) {
                JSONArray arr = src.optJSONArray(key);
                if (arr == null) continue;
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject e = arr.optJSONObject(i);
                    if (e == null) continue;
                    String id = e.optString("id", "");
                    if (id.isEmpty()) id = "noid-" + key + "-" + i + "-" + e.hashCode();
                    JSONObject prev = byId.get(id);
                    if (prev == null) { byId.put(id, e); order.put(id); }
                    else if (e.optLong("updatedAt", 0) >= prev.optLong("updatedAt", 0))
                        byId.put(id, e);
                }
            }
            // Items in trash must not resurrect in logins/notes.
            JSONArray merged = new JSONArray();
            for (int i = 0; i < order.length(); i++)
                merged.put(byId.get(order.getString(i)));
            out.put(key, merged);
        }
        // Remove trashed ids from logins/notes.
        java.util.Set<String> trashed = new java.util.HashSet<>();
        JSONArray trash = out.optJSONArray("trash");
        if (trash != null) for (int i = 0; i < trash.length(); i++) {
            JSONObject e = trash.optJSONObject(i);
            if (e != null) trashed.add(e.optString("id", ""));
        }
        for (String key : new String[]{"logins", "notes"}) {
            JSONArray arr = out.optJSONArray(key), kept = new JSONArray();
            if (arr != null) for (int i = 0; i < arr.length(); i++) {
                JSONObject e = arr.optJSONObject(i);
                if (e != null && !trashed.contains(e.optString("id", ""))) kept.put(e);
            }
            out.put(key, kept);
        }
        if (remote.has("deletedIds") && !out.has("deletedIds"))
            out.put("deletedIds", remote.opt("deletedIds"));
        return out;
    }
}
