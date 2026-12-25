package com.muhammadrizwan.prosecurity

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PersistableBundle
import android.provider.Settings
import android.view.autofill.AutofillManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import java.security.SecureRandom
import java.util.concurrent.Executors

class MainActivity : FlutterActivity() {
    @Volatile private var vaultKey: ByteArray? = null
    private val cryptoExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var clipboardClearRunnable: Runnable? = null
    private var pendingDriveResult: MethodChannel.Result? = null
    private var pendingQrResult: MethodChannel.Result? = null
    private var pendingImportResult: MethodChannel.Result? = null
    private var pendingImportMaster: String? = null
    private var pendingImportBackupPw: String? = null
    private var pendingImportText: String? = null
    private var driveAuthInFlight = false

    companion object {
        private const val AUTH_PREFS = "prosecurity_native"
        private const val KEY_FAIL_COUNT = "authFailCount"
        private const val KEY_LOCK_UNTIL = "authLockUntil"
        private const val MAX_FREE_FAILS = 5
        private const val CLIPBOARD_CLEAR_MS = 45_000L
        private const val DRIVE_AUTH_REQUEST = 4713
        private const val QR_SCAN_REQUEST = 4714
        private const val QR_UPLOAD_REQUEST = 4715
        private const val IMPORT_FILE_REQUEST = 4716
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ScreenshotPolicy.apply(this)
    }

    override fun onResume() {
        super.onResume()
        ScreenshotPolicy.apply(this)
    }

    override fun onDestroy() {
        clipboardClearRunnable?.let { mainHandler.removeCallbacks(it) }
        vaultKey?.fill(0)
        vaultKey = null
        cryptoExecutor.shutdownNow()
        super.onDestroy()
    }

    private fun checkLockout() {
        val prefs = getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE)
        val lockUntil = prefs.getLong(KEY_LOCK_UNTIL, 0L)
        val now = System.currentTimeMillis()
        if (lockUntil > now) {
            val secs = ((lockUntil - now + 999L) / 1000L).coerceAtLeast(1L)
            throw Exception("Too many failed attempts. Try again in ${secs}s.")
        }
    }

    private fun recordAuthFailure() {
        val prefs = getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE)
        val fails = prefs.getInt(KEY_FAIL_COUNT, 0) + 1
        val editor = prefs.edit().putInt(KEY_FAIL_COUNT, fails)
        if (fails >= MAX_FREE_FAILS) {
            val exponent = (fails - MAX_FREE_FAILS).coerceAtMost(4)
            val delayMs = (30_000L shl exponent).coerceAtMost(300_000L)
            editor.putLong(KEY_LOCK_UNTIL, System.currentTimeMillis() + delayMs)
        }
        editor.commit()
    }

    private fun resetAuthFailures() {
        getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_FAIL_COUNT)
            .remove(KEY_LOCK_UNTIL)
            .commit()
    }

    private fun copySensitiveText(text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        val clip = ClipData.newPlainText("PRO SECURITY", text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            clip.description.extras = PersistableBundle().apply {
                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
            }
        }
        cm.setPrimaryClip(clip)
        clipboardClearRunnable?.let { mainHandler.removeCallbacks(it) }
        val clearTask = Runnable {
            try {
                val current = cm.primaryClip
                if (current != null && current.itemCount > 0 &&
                    current.getItemAt(0).text?.toString() == text
                ) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        cm.clearPrimaryClip()
                    } else {
                        cm.setPrimaryClip(ClipData.newPlainText("", ""))
                    }
                }
            } catch (_: Throwable) {}
        }
        clipboardClearRunnable = clearTask
        mainHandler.postDelayed(clearTask, CLIPBOARD_CLEAR_MS)
    }

    private fun runBg(result: MethodChannel.Result, block: () -> Any?) {
        cryptoExecutor.execute {
            try {
                val value = block()
                mainHandler.post { result.success(value) }
            } catch (t: Throwable) {
                mainHandler.post { result.error("PS", t.message ?: "Operation failed", null) }
            }
        }
    }


    private fun mergePendingNotes(vault: JSONObject, key: ByteArray): JSONObject {
        try {
            val prefs = getSharedPreferences("prosecurity_native", Context.MODE_PRIVATE)
            val enc = prefs.getString("pendingDriveNotes", null) ?: return vault
            val plain = VaultCrypto.decryptPayload(enc, key)
            val arr = org.json.JSONArray(String(plain, Charsets.UTF_8))
            plain.fill(0)
            val remote = JSONObject().put("notes", arr)
            val merged = DriveSync.mergeVaults(vault, remote)
            vault.put("notes", merged.optJSONArray("notes"))
            prefs.edit().remove("pendingDriveNotes").commit()
            val meta = VaultStore.loadMeta(this)
            if (meta != null) {
                meta.put("encryptedVault", VaultCrypto.encryptVault(vault, key))
                VaultStore.saveMeta(this, meta.toString())
            }
        } catch (_: Throwable) {}
        return vault
    }

    // Google project: PRO SECURITY (seventh-circle-518821-q5), consent
    // External/Testing. AuthorizationClient resolves the Android OAuth
    // client from package name + signing SHA-1 registered in that project,
    // so no client ID is embedded here. The Web client is only needed for
    // server auth code / offline access, which this app does not use
    // (access token only, Drive appDataFolder) — do not add
    // requestOfflineAccess without a server to exchange the code.
    private fun authorizeDrive(result: MethodChannel.Result) {
        if (driveAuthInFlight) { result.error("PS", "Google sign-in already open", null); return }
        driveAuthInFlight = true
        pendingDriveResult = result
        try {
            val request = AuthorizationRequest.builder()
                .setRequestedScopes(listOf(
                    Scope("https://www.googleapis.com/auth/drive.appdata"),
                    Scope("https://www.googleapis.com/auth/userinfo.email"),
                    Scope("https://www.googleapis.com/auth/userinfo.profile")))
                .build()
            Identity.getAuthorizationClient(this).authorize(request)
                .addOnSuccessListener { onDriveAuthResult(it) }
                .addOnFailureListener { e -> finishDrive(null, googleAuthError(e)) }
        } catch (t: Throwable) {
            finishDrive(null, "Google sign-in could not start — please reopen the app.")
        }
    }
    private fun googleAuthError(e: Exception): String {
        val code = if (e is ApiException) e.statusCode else -1
        return when (code) {
            CommonStatusCodes.CANCELED -> "Google sign-in was cancelled."
            CommonStatusCodes.NETWORK_ERROR -> "No internet connection. Connect and try Continue with Google again."
            CommonStatusCodes.API_NOT_CONNECTED, CommonStatusCodes.SERVICE_DISABLED ->
                "Google Play services is disabled or unavailable on this phone."
            CommonStatusCodes.DEVELOPER_ERROR -> "Google connection isn't available right now. Please try again in a little while."
            else -> "Google sign-in was not completed. Please try again."
        }
    }
    private fun onDriveAuthResult(res: AuthorizationResult) {
        if (res.hasResolution()) {
            try {
                startIntentSenderForResult(res.pendingIntent!!.intentSender,
                    DRIVE_AUTH_REQUEST, null, 0, 0, 0)
            } catch (t: Throwable) { finishDrive(null, "Google sign-in window did not open — please try again.") }
            return
        }
        val token = res.accessToken
        if (!token.isNullOrEmpty()) finishDrive(token, null)
        else finishDrive(null, "Google sign-in was not completed — please try again.")
    }
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == QR_SCAN_REQUEST || requestCode == QR_UPLOAD_REQUEST) {
            val result = pendingQrResult; pendingQrResult = null
            if (result == null) return
            if (resultCode != RESULT_OK || data == null) { result.success(null); return }
            if (requestCode == QR_SCAN_REQUEST) {
                result.success(data.getStringExtra(QrScanActivity.EXTRA_QR_TEXT))
            } else {
                val uri = data.data
                if (uri == null) { result.success(null); return }
                cryptoExecutor.execute {
                    val text = try { decodeQrImage(uri) } catch (t: Throwable) { null }
                    mainHandler.post { result.success(text) }
                }
            }
            return
        }
        if (requestCode == IMPORT_FILE_REQUEST) {
            val result = pendingImportResult; pendingImportResult = null
            val master = pendingImportMaster; pendingImportMaster = null
            val backupPw = pendingImportBackupPw; pendingImportBackupPw = null
            if (result == null) return
            if (resultCode != RESULT_OK || data?.data == null) { result.error("PS", "Import cancelled — koi file select nahi hui.", null); return }
            val uri = data.data!!
            cryptoExecutor.execute {
                try {
                    val text = contentResolver.openInputStream(uri)?.use { input ->
                        val bytes = input.readBytes()
                        if (bytes.size > 25_000_000) throw Exception("Backup file bohat bari hai (25 MB se zyada).")
                        String(bytes, Charsets.UTF_8)
                    } ?: throw Exception("File parhi nahi gayi — file dobara select karo.")
                    pendingImportText = text
                    val protected = try { JSONObject(text.trim().trimStart('\uFEFF')).optBoolean("encrypted") } catch (t: Throwable) { false }
                    mainHandler.post { result.success(if (protected) "protected" else "ready") }
                } catch (t: Throwable) {
                    mainHandler.post { result.error("PS", t.message ?: "Import failed", null) }
                }
            }
            return
        }
        if (requestCode != DRIVE_AUTH_REQUEST) return
        try {
            val res = Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data)
            val token = res.accessToken
            if (!token.isNullOrEmpty()) finishDrive(token, null)
            else finishDrive(null, "Google sign-in was not completed — please try again.")
        } catch (e: ApiException) { finishDrive(null, googleAuthError(e)) }
          catch (t: Throwable) { finishDrive(null, "Google sign-in failed — please try again.") }
    }

    /** v3.3.20: backup file import. Accepts extension export
     *  {appName,formatVersion,vault:{salt,vaultKeyEncByMP,encryptedVault}},
     *  Drive backup (same nested shape), flat Android meta, and
     *  password-protected extension export {encrypted:true,salt,payload}.
     *  Master password is verified by decrypting before anything saves. */
    private fun importBackupText(rawText: String, master: String, backupPw: String): String {
        if (master.isEmpty()) throw Exception("Master password likho — usi se backup khulega.")
        var root = try { JSONObject(rawText.trim().trimStart('\uFEFF')) }
            catch (t: Throwable) { throw Exception("Ye PRO SECURITY backup file nahi lagti — sahi .json file select karo.") }
        if (root.optBoolean("encrypted")) {
            val effectiveBackupPw = if (backupPw.isEmpty()) master else backupPw
            val salt = VaultCrypto.saltFromJson(root.optJSONArray("salt"))
            if (salt.size < 8) throw Exception("Protected backup ka data kharab hai.")
            val iterations = root.optInt("iterations", 100000)
            if (iterations < 100000 || iterations > 10000000) throw Exception("Protected backup ki settings ghalat hain.")
            val plain = try {
                val key = VaultCrypto.pbkdf2(effectiveBackupPw, salt, iterations)
                try { VaultCrypto.decryptPayload(root.optString("payload"), key) } finally { key.fill(0) }
            } catch (t: Throwable) { throw Exception("Password ghalat hai — encrypted file nahi khuli. Kuch import nahi hua, vault add nahi hua.") }
            root = try { JSONObject(String(plain, Charsets.UTF_8)) }
                catch (t: Throwable) { throw Exception("Protected backup khula lekin andar ka data sahi nahi.") }
                finally { plain.fill(0) }
        }
        if (root.has("appName") && root.optString("appName") != "PRO SECURITY")
            throw Exception("Ye PRO SECURITY ki backup file nahi hai.")
        val v = root.optJSONObject("vault") ?: root
        val saltArr = v.optJSONArray("salt")
        val wrapped = v.optString("vaultKeyEncByMP")
        val encryptedVault = v.optString("encryptedVault")
        if (saltArr == null || saltArr.length() < 8 || saltArr.length() > 128 || wrapped.isEmpty() || encryptedVault.isEmpty())
            throw Exception("Backup file mein vault nahi mila — extension se Export ki hui .json file select karo.")
        val iterations = v.optInt("pbkdf2Iterations", 100000)
        if (iterations < 100000 || iterations > 10000000) throw Exception("Backup ki security settings ghalat hain.")
        // Verify master password BEFORE replacing anything.
        val vaultKeyRaw = try {
            VaultCrypto.unwrapVaultKey(wrapped, master, VaultCrypto.saltFromJson(saltArr), iterations)
        } catch (t: Throwable) { throw Exception("Master password ghalat hai — kuch import nahi hua.") }
        val plainVault = try { VaultCrypto.decryptVault(encryptedVault, vaultKeyRaw) }
            catch (t: Throwable) { throw Exception("Backup file kharab hai — vault nahi khula. Kuch import nahi hua.") }
            finally { vaultKeyRaw.fill(0) }
        // Keep previous vault recoverable, then restore.
        val oldMeta = VaultStore.loadMeta(this)
        if (oldMeta != null) getSharedPreferences("prosecurity_native", Context.MODE_PRIVATE)
            .edit().putString("vaultBackupSlot", oldMeta.toString()).commit()
        val meta = JSONObject()
        meta.put("salt", saltArr); meta.put("vaultKeyEncByMP", wrapped)
        meta.put("encryptedVault", encryptedVault); meta.put("pbkdf2Iterations", iterations)
        VaultStore.saveMeta(this, meta.toString())
        VaultStore.clearMatchMetadata(this)
        VaultStore.clearFingerprintWrap(this)
        vaultKey?.fill(0); vaultKey = null
        val notes = root.opt("notes")
        if (notes is String && notes.isNotEmpty())
            getSharedPreferences("prosecurity_native", Context.MODE_PRIVATE)
                .edit().putString("pendingDriveNotes", notes).commit()
        VaultStore.setDrivePending(this, true)
        val count = (plainVault.optJSONArray("logins")?.length() ?: 0)
        return "Backup import ho gaya ($count logins). Ab master password se unlock karo, phir Settings se Sync now karke Google Drive par backup bhej do."
    }
    private fun finishDrive(token: String?, error: String?) {
        driveAuthInFlight = false
        val result = pendingDriveResult; pendingDriveResult = null
        if (result == null) return
        if (token == null) { result.error("PS", error ?: "Google sign-in failed", null); return }
        val keyCopy = vaultKey?.copyOf()
        cryptoExecutor.execute {
            try {
                val msg = syncWithDrive(token, keyCopy)
                mainHandler.post { result.success(msg) }
            } catch (t: Throwable) {
                mainHandler.post { result.error("PS", t.message ?: "Drive sync failed", null) }
            } finally { keyCopy?.fill(0) }
        }
    }
    /** Returns status message. Ciphertext only leaves device. */
    private fun syncWithDrive(token: String, key: ByteArray?): String {
        val email = DriveSync.email(token)
        val fileId = DriveSync.findFileId(token)
        val localMeta = VaultStore.loadMeta(this)
        if (fileId == null) {
            if (localMeta == null) {
                VaultStore.saveDriveState(this, true, email, 0, true)
                return "Google connected, lekin is account ke app folder mein backup nahi mila. Backup pehle wali Google connection se bana tha to extension mein Sync now karo, ya yahan vault unlock/create karo — backup khud ban jayega. Kuch overwrite nahi hua."
            }
            DriveSync.upload(token, null, DriveSync.buildBackup(localMeta, null))
            VaultStore.saveDriveState(this, true, email, System.currentTimeMillis(), false)
            return "Synced with Google Drive (encrypted backup uploaded)."
        }
        val remote = DriveSync.download(token, fileId)
        val remoteVault = remote.optJSONObject("vault")
            ?: throw Exception("Drive backup is not readable. Nothing was overwritten.")
        if (localMeta == null) {
            // Restore: meta only; user unlocks with its master password.
            val meta = JSONObject()
            meta.put("salt", remoteVault.optJSONArray("salt"))
            meta.put("vaultKeyEncByMP", remoteVault.optString("vaultKeyEncByMP"))
            meta.put("encryptedVault", remoteVault.optString("encryptedVault"))
            meta.put("pbkdf2Iterations", remoteVault.optInt("pbkdf2Iterations", 100000))
            VaultStore.saveMeta(this, meta.toString())
            VaultStore.clearMatchMetadata(this)
            val notes = remote.opt("notes")
            if (notes is String && notes.isNotEmpty())
                getSharedPreferences("prosecurity_native", Context.MODE_PRIVATE)
                    .edit().putString("pendingDriveNotes", notes).commit()
            VaultStore.saveDriveState(this, true, email, System.currentTimeMillis(), false)
            return "Backup restored from Google Drive. Unlock with your master password."
        }
        if (!DriveSync.sameIdentity(localMeta, remoteVault)) {
            VaultStore.saveDriveState(this, true, email, VaultStore.driveLastSyncAt(this), true)
            throw Exception("Backup found in Google Drive, lekin woh doosra vault hai. Nothing was overwritten — local vault kept.")
        }
        if (key == null) {
            VaultStore.saveDriveState(this, true, email, VaultStore.driveLastSyncAt(this),
                VaultStore.drivePending(this))
            return "Backup found in Google Drive. Unlock your vault, then tap Sync now."
        }
        // Same vault, unlocked: merge remote into local, save, upload.
        val localPlain = VaultCrypto.decryptVault(localMeta.getString("encryptedVault"), key)
        val remotePlain = VaultCrypto.decryptVault(remoteVault.getString("encryptedVault"), key)
        var merged = DriveSync.mergeVaults(localPlain, remotePlain)
        val notes = remote.opt("notes")
        if (notes is String && notes.isNotEmpty()) {
            try {
                val plain = VaultCrypto.decryptPayload(notes, key)
                val arr = org.json.JSONArray(String(plain, Charsets.UTF_8)); plain.fill(0)
                merged = DriveSync.mergeVaults(merged, JSONObject().put("notes", arr))
            } catch (_: Throwable) {}
        }
        localMeta.put("encryptedVault", VaultCrypto.encryptVault(merged, key))
        VaultStore.saveMeta(this, localMeta.toString())
        VaultStore.saveMatchMetadata(this, merged)
        DriveSync.upload(token, fileId, DriveSync.buildBackup(localMeta, merged))
        VaultStore.saveDriveState(this, true, email, System.currentTimeMillis(), false)
        return "Synced with Google Drive."
    }

    /** v3.3.7: decode QR from a gallery photo, fully offline (ZXing core). */
    private fun decodeQrImage(uri: android.net.Uri): String? {
        val opts = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri)?.use {
            android.graphics.BitmapFactory.decodeStream(it, null, opts)
        }
        var sample = 1
        while (opts.outWidth / sample > 1600 || opts.outHeight / sample > 1600) sample *= 2
        val bmp = contentResolver.openInputStream(uri)?.use {
            android.graphics.BitmapFactory.decodeStream(
                it, null, android.graphics.BitmapFactory.Options().apply {
                    inSampleSize = sample
                })
        } ?: return null
        val w = bmp.width; val h = bmp.height
        val pixels = IntArray(w * h)
        bmp.getPixels(pixels, 0, w, 0, 0, w, h)
        val hints = java.util.EnumMap<com.google.zxing.DecodeHintType, Any>(
            com.google.zxing.DecodeHintType::class.java)
        hints[com.google.zxing.DecodeHintType.TRY_HARDER] = true
        hints[com.google.zxing.DecodeHintType.POSSIBLE_FORMATS] =
            listOf(com.google.zxing.BarcodeFormat.QR_CODE)
        val reader = com.google.zxing.qrcode.QRCodeReader()
        for (invert in booleanArrayOf(false, true)) {
            try {
                val src = com.google.zxing.RGBLuminanceSource(w, h, pixels)
                val bitmap = com.google.zxing.BinaryBitmap(
                    com.google.zxing.common.HybridBinarizer(
                        if (invert) src.invert() else src))
                return reader.decode(bitmap, hints).text
            } catch (t: Throwable) {}
        }
        return null
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "pro_security/native")
            .setMethodCallHandler { call, result ->
                try {
                    when (call.method) {
                        "hasVault" -> result.success(VaultStore.loadMeta(this) != null)
                        "unlock" -> {
                            val secret = call.argument<String>("secret") ?: ""
                            runBg(result) {
                                checkLockout()
                                val meta = VaultStore.loadMeta(this)
                                    ?: throw Exception("No vault on this device yet")
                                val isPin = secret.length <= 8 && secret.all { it.isDigit() }
                                    && meta.optBoolean("pinEnabled")
                                    && meta.optString("vaultKeyEncByPin").isNotEmpty()
                                val derivedKey = try {
                                    if (isPin) VaultCrypto.unwrapVaultKey(
                                        meta.getString("vaultKeyEncByPin"), secret,
                                        VaultCrypto.saltFromJson(meta.optJSONArray("pinSalt")),
                                        meta.optInt("pinIterations", 100000)
                                    ) else VaultCrypto.unwrapVaultKey(
                                        meta.getString("vaultKeyEncByMP"), secret,
                                        VaultCrypto.saltFromJson(meta.optJSONArray("salt")),
                                        meta.optInt("pbkdf2Iterations", 100000)
                                    )
                                } catch (e: Throwable) {
                                    recordAuthFailure()
                                    throw Exception(if (isPin) "Wrong PIN" else "Wrong master password")
                                }
                                val vault = VaultCrypto.decryptVault(
                                    meta.getString("encryptedVault"), derivedKey
                                )
                                vaultKey?.fill(0)
                                vaultKey = derivedKey
                                resetAuthFailures()
                                VaultStore.saveMatchMetadata(this, mergePendingNotes(vault, derivedKey))
                                vault.toString()
                            }
                        }
                        "saveVault" -> {
                            val payload = call.argument<String>("vault") ?: "{}"
                            val key = vaultKey?.copyOf() ?: throw Exception("Locked")
                            runBg(result) {
                                try {
                                    val meta = VaultStore.loadMeta(this)
                                        ?: throw Exception("No vault")
                                    meta.put(
                                        "encryptedVault",
                                        VaultCrypto.encryptVault(JSONObject(payload), key)
                                    )
                                    VaultStore.saveMeta(this, meta.toString())
                                    VaultStore.saveMatchMetadata(this, JSONObject(payload))
                                    VaultStore.setDrivePending(this, true)
                                    true
                                } finally {
                                    key.fill(0)
                                }
                            }
                        }
                        "createVault" -> {
                            val password = call.argument<String>("password") ?: ""
                            if (password.length < 8) {
                                throw Exception("Master password must be at least 8 characters")
                            }
                            runBg(result) {
                                val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
                                val newKey = ByteArray(32).also { SecureRandom().nextBytes(it) }
                                val mpKey = VaultCrypto.pbkdf2(password, salt, 600000)
                                val meta = JSONObject()
                                try {
                                    meta.put("salt", org.json.JSONArray(salt.map { it.toInt() and 0xff }))
                                    meta.put("vaultKeyEncByMP", VaultCrypto.encryptPayload(newKey, mpKey))
                                    meta.put("pbkdf2Iterations", 600000)
                                    val vault = JSONObject("""{"logins":[],"cards":[],"notes":[],"trash":[],"history":[]}""")
                                    meta.put("encryptedVault", VaultCrypto.encryptVault(vault, newKey))
                                    VaultStore.saveMeta(this, meta.toString())
                                    vaultKey?.fill(0)
                                    vaultKey = newKey
                                    resetAuthFailures()
                                    VaultStore.saveMatchMetadata(this, vault)
                                    vault.toString()
                                } finally {
                                    mpKey.fill(0)
                                }
                            }
                        }
                        "lock" -> {
                            vaultKey?.fill(0)
                            vaultKey = null
                            result.success(true)
                        }
                        "setAutoLock" -> {
                            val enabled = call.argument<Boolean>("enabled") ?: true
                            getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE)
                                .edit().putBoolean("autoLockEnabled", enabled).commit()
                            result.success(true)
                        }
                        "biometricStatus" -> {
                            val meta = VaultStore.loadMeta(this)
                            result.success(
                                mapOf(
                                    "available" to (BiometricHelper.unavailableReason(this) == null),
                                    "enabled" to VaultStore.fingerprintEnabled(this),
                                    "needsReenable" to VaultStore.fingerprintNeedsReenable(this),
                                    "pinEnabled" to (meta?.optBoolean("pinEnabled") == true),
                                    "autoLockEnabled" to getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).getBoolean("autoLockEnabled", true)
                                )
                            )
                        }
                        "unlockBiometric" -> BiometricHelper.unlock(this, object : BiometricHelper.Callback {
                            override fun onSuccess(raw: ByteArray?) {
                                val unwrapped = raw ?: run {
                                    result.error("PS", "Fingerprint failed", null)
                                    return
                                }
                                runBg(result) {
                                    val meta = VaultStore.loadMeta(this@MainActivity)
                                        ?: throw Exception("No vault")
                                    val vault = VaultCrypto.decryptVault(
                                        meta.getString("encryptedVault"), unwrapped
                                    )
                                    vaultKey?.fill(0)
                                    vaultKey = unwrapped
                                    resetAuthFailures()
                                    VaultStore.saveMatchMetadata(this@MainActivity, mergePendingNotes(vault, unwrapped))
                                    vault.toString()
                                }
                            }

                            override fun onError(m: String) = result.error("BIO", m, null)
                        })
                        "enableBiometric" -> {
                            val key = vaultKey ?: throw Exception("Unlock first, then enable fingerprint")
                            BiometricHelper.enable(this, key, object : BiometricHelper.Callback {
                                override fun onSuccess(raw: ByteArray?) = result.success(true)
                                override fun onError(m: String) = result.error("BIO", m, null)
                            })
                        }
                        "disableBiometric" -> {
                            BiometricHelper.disable(this)
                            result.success(true)
                        }
                        "verifyBiometric" -> BiometricHelper.verify(
                            this,
                            call.argument<String>("action") ?: "continue",
                            object : BiometricHelper.Callback {
                                override fun onSuccess(raw: ByteArray?) = result.success(true)
                                override fun onError(m: String) = result.error("BIO", m, null)
                            }
                        )
                        "verifySecret" -> {
                            val secret = call.argument<String>("secret") ?: ""
                            runBg(result) {
                                checkLockout()
                                val meta = VaultStore.loadMeta(this) ?: throw Exception("No vault")
                                val isPin = secret.length <= 8 && secret.all { it.isDigit() }
                                    && meta.optBoolean("pinEnabled")
                                    && meta.optString("vaultKeyEncByPin").isNotEmpty()
                                val unwrapped = try {
                                    if (isPin) VaultCrypto.unwrapVaultKey(
                                        meta.getString("vaultKeyEncByPin"), secret,
                                        VaultCrypto.saltFromJson(meta.optJSONArray("pinSalt")),
                                        meta.optInt("pinIterations", 100000)
                                    ) else VaultCrypto.unwrapVaultKey(
                                        meta.getString("vaultKeyEncByMP"), secret,
                                        VaultCrypto.saltFromJson(meta.optJSONArray("salt")),
                                        meta.optInt("pbkdf2Iterations", 100000)
                                    )
                                } catch (e: Throwable) {
                                    recordAuthFailure()
                                    throw Exception(if (isPin) "Wrong PIN" else "Wrong master password")
                                }
                                unwrapped.fill(0)
                                resetAuthFailures()
                                true
                            }
                        }
                        "setPin" -> {
                            val key = vaultKey?.copyOf() ?: throw Exception("Unlock first")
                            val pin = call.argument<String>("pin") ?: ""
                            if (pin.length < 4 || pin.length > 8 || !pin.all { it.isDigit() }) {
                                key.fill(0)
                                throw Exception("PIN 4-8 digits ka rakho")
                            }
                            runBg(result) {
                                val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
                                val pinKey = VaultCrypto.pbkdf2(pin, salt, 600000)
                                try {
                                    val meta = VaultStore.loadMeta(this) ?: throw Exception("No vault")
                                    meta.put("pinSalt", org.json.JSONArray(salt.map { it.toInt() and 0xff }))
                                    meta.put("pinIterations", 600000)
                                    meta.put("vaultKeyEncByPin", VaultCrypto.encryptPayload(key, pinKey))
                                    meta.put("pinEnabled", true)
                                    VaultStore.saveMeta(this, meta.toString())
                                    true
                                } finally {
                                    key.fill(0)
                                    pinKey.fill(0)
                                }
                            }
                        }
                        "copySensitive" -> {
                            val text = call.argument<String>("text") ?: ""
                            copySensitiveText(text)
                            result.success(true)
                        }
                        "scanQr" -> {
                            pendingQrResult = result
                            startActivityForResult(
                                Intent(this, QrScanActivity::class.java), QR_SCAN_REQUEST)
                        }
                        "uploadQr" -> {
                            pendingQrResult = result
                            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                                .setType("image/*")
                                .addCategory(Intent.CATEGORY_OPENABLE)
                            startActivityForResult(intent, QR_UPLOAD_REQUEST)
                        }
                        "totp" -> result.success(
                            VaultCrypto.totpCode(
                                call.argument<String>("secret") ?: "",
                                System.currentTimeMillis() / 1000
                            )
                        )
                        "autofillStatus" -> {
                            // v3.3.14: hasEnabledAutofillServices sirf
                            // ye batata hai ke KOI service on hai
                            // (Google wali bhi) — asal check ye hai
                            // ke default service HAMARI hai ya nahi.
                            val enabled = try {
                                val flat = android.provider.Settings.Secure.getString(
                                    contentResolver, "autofill_service")
                                flat != null && android.content.ComponentName
                                    .unflattenFromString(flat)?.packageName == packageName
                            } catch (_: Throwable) { false }
                            result.success(
                                mapOf(
                                    "enabled" to enabled,
                                    "diag" to ProSecurityAutofillService.diagnosticsJson(this)
                                )
                            )
                        }
                        "openAutofillSettings" -> {
                            startActivity(
                                Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE)
                                    .setData(android.net.Uri.parse("package:$packageName"))
                            )
                            result.success(true)
                        }
                        "exportMeta" -> result.success(VaultStore.loadMeta(this)?.toString())
                        "importBackupFile" -> {
                            pendingImportResult = result
                            pendingImportMaster = call.argument<String>("masterPassword") ?: ""
                            pendingImportBackupPw = call.argument<String>("backupPassword") ?: ""
                            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                                .setType("*/*")
                                .putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("application/json", "text/plain", "*/*"))
                                .addCategory(Intent.CATEGORY_OPENABLE)
                            startActivityForResult(intent, IMPORT_FILE_REQUEST)
                        }
                        "importBackupConfirm" -> {
                            val text = pendingImportText ?: throw Exception("Pehle backup file select karo.")
                            val master = call.argument<String>("masterPassword") ?: ""
                            val backupPw = call.argument<String>("backupPassword") ?: ""
                            runBg(result) {
                                val msg = importBackupText(text, master, backupPw)
                                pendingImportText = null
                                msg
                            }
                        }
                        "importMeta" -> {
                            val json = call.argument<String>("meta") ?: ""
                            val master = call.argument<String>("masterPassword") ?: ""
                            val backupPw = call.argument<String>("backupPassword") ?: ""
                            runBg(result) { importBackupText(json, master, backupPw) }
                        }
                        "driveStatus" -> result.success(mapOf(
                            "connected" to VaultStore.driveConnected(this),
                            "email" to VaultStore.driveEmail(this),
                            "lastSyncAt" to VaultStore.driveLastSyncAt(this),
                            "pending" to VaultStore.drivePending(this)))
                        "continueWithGoogle" -> authorizeDrive(result)
                        "reloadVault" -> {
                            val key = vaultKey?.copyOf() ?: throw Exception("Locked")
                            runBg(result) {
                                try {
                                    val meta = VaultStore.loadMeta(this) ?: throw Exception("No vault")
                                    val vault = VaultCrypto.decryptVault(meta.getString("encryptedVault"), key)
                                    VaultStore.saveMatchMetadata(this, vault)
                                    vault.toString()
                                } finally { key.fill(0) }
                            }
                        }
                        "driveDisconnect" -> {
                            VaultStore.saveDriveState(this, false, "", 0, VaultStore.drivePending(this))
                            result.success(true)
                        }
                        else -> result.notImplemented()
                    }
                } catch (t: Throwable) {
                    result.error("PS", t.message ?: "Failed", null)
                }
            }
    }
}
