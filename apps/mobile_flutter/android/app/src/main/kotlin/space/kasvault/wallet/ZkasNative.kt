package space.kasvault.wallet

import android.app.ActivityManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.SocketTimeoutException
import java.net.URL
import java.nio.file.Files
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.Executors

internal object ZkasNative {
    init { System.loadLibrary("kaspire_zkas_native") }
    @JvmStatic external fun startEngine(directory: String, bearer: String, memoryMb: Int): Int
    @JvmStatic external fun resumeEngine()
    @JvmStatic external fun stopEngine()
    @JvmStatic external fun identity(secret: ByteArray): String
    @JvmStatic external fun signPayment(secret: ByteArray, request: String): String
}

internal object ZkasEngineResponses {
    fun command(raw: String, failure: String): JSONObject = JSONObject(raw).also {
        check(it.isNull("error")) { failure }
    }

    // /status is a snapshot, including while its node is temporarily unavailable.
    // An optional Rust error is serialized as null, not as a failed response.
    fun status(raw: String): JSONObject = JSONObject(raw).also {
        check(it.optString("network") == "mainnet" && it.opt("has_wallet") is Boolean &&
            it.opt("node_connected") is Boolean) { "Invalid local ZKAS status response." }
    }

    // Warm-up caches witnesses for faster proofs; only the engine's spend gate
    // determines whether an otherwise healthy, synced wallet can prepare one.
    fun usableForSend(value: JSONObject): Boolean = value.isNull("error") &&
        value.optBoolean("has_wallet") && value.optBoolean("node_connected") &&
        value.optBoolean("synced") && value.optBoolean("spend_ready") &&
        value.optString("keys_in_engine") == "viewing" &&
        !value.optBoolean("loading", true) && !value.optBoolean("missing_history", true)

    fun checkpointBlocked(value: JSONObject): Boolean =
        value.optBoolean("has_wallet") && value.optBoolean("loading") &&
            value.optString("loading_reason") in
                setOf("node_unverifiable", "node_history_short", "checkpoint_io")

    fun fullRebuildOrigin(value: JSONObject): Boolean = value.optLong("birthday", -1) == 0L
}

internal class ZkasOpeningPending : IllegalStateException("Waiting for the ZKAS node to open the wallet.")

// Recovery rotates only the daemon's private working directory. Keeping the old
// directory intact also keeps any quarantined scan files the engine still holds.
internal object ZkasRecheckStorage {
    private val component = Regex("^[a-f0-9]{32}$")

    fun directory(root: File, token: String, generation: String?): File {
        require(component.matches(token))
        if (generation == null) return root.resolve("zkas-direct-v1")
        check(component.matches(generation)) { "Invalid saved ZKAS scan location." }
        return root.resolve("zkas-recheck-v1/$token/$generation")
    }

    fun start(
        root: File,
        token: String,
        current: String?,
        generation: String,
        link: (File, File) -> Unit = { source, target -> Files.createLink(target.toPath(), source.toPath()) },
        commit: () -> Boolean,
    ) {
        val next = directory(root, token, generation)
        check(next.mkdirs()) { "Could not create separate ZKAS scan storage. Nothing was reset." }
        val source = directory(root, token, current)
        val scans = source.listFiles() ?: error("Could not read the previous ZKAS scan. Nothing was reset.")
        val scanName = Regex("^$token\\.scan(?:\\.(?:own|bak|(?:stale|divergent)-[0-9]+))?$")
        val backup = next.resolveSibling("$generation-previous")
        check(backup.mkdir()) { "Could not preserve the previous ZKAS scan. Nothing was reset." }
        for (file in scans.filter { scanName.matches(it.name) }) {
            check(Files.isRegularFile(file.toPath(), java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                "The old ZKAS checkpoint is not a readable file. Nothing was reset."
            }
            val saved = backup.resolve(file.name)
            // walletd replaces checkpoints by rename. Some Android devices
            // won't allow hard links; use a durable copy without touching the old file.
            try {
                link(file, saved)
            } catch (_: IOException) {
                copyCheckpoint(file, saved)
            } catch (_: UnsupportedOperationException) {
                copyCheckpoint(file, saved)
            } catch (_: SecurityException) {
                copyCheckpoint(file, saved)
            }
        }
        check(commit()) { "Could not switch ZKAS scan storage. Restart the app before continuing." }
    }

    private fun copyCheckpoint(source: File, target: File) {
        val bytes = source.length()
        val parent = checkNotNull(target.parentFile)
        fun lowSpace() = parent.usableSpace in 1 until bytes
        check(!lowSpace()) { "Not enough phone storage to copy the previous ZKAS scan. Nothing was reset." }
        var partial: File? = null
        try {
            val temp = File.createTempFile("checkpoint-", ".partial", parent).also { partial = it }
            val copied = source.inputStream().buffered().use { input ->
                FileOutputStream(temp).use { output ->
                    val count = input.copyTo(output, 256 * 1024)
                    output.fd.sync()
                    count
                }
            }
            if (copied != bytes || source.length() != bytes || temp.length() != bytes) throw IOException("Incomplete backup")
            if (!temp.renameTo(target)) throw IOException("Could not finalize backup")
        } catch (_: IOException) {
            if (lowSpace()) error("Not enough phone storage to copy the previous ZKAS scan. Nothing was reset.")
            error("Could not copy the previous ZKAS scan to phone storage. Nothing was reset.")
        } finally {
            // Only our staging file is eligible for cleanup.
            partial?.delete()
        }
    }
}

internal object ZkasAndroid {
    private const val JOB = 0x5a4b41
    private const val MAX_REPLY = 2_000_000
    // Same cap as the native validator. Covers the SDK's standard 39-action
    // bound; the exact fee must still be displayed and approved for every send.
    private const val MAX_FEE = 26_000_000L
    private val hashPattern = Regex("^[a-f0-9]{64}$")
    private val tokenPattern = Regex("^[a-f0-9]{32}$")
    private var port = 0
    private var bearer = ""
    private var engineDirectory: String? = null
    // SharedPreferences can change its in-memory map even if commit fails.
    // Block this token until restart rather than using an uncommitted pointer.
    private val failedRechecks = mutableSetOf<String>()
    private var foreground = false
    private var foregroundGeneration = 0L
    private val lifecycleExecutor = Executors.newSingleThreadScheduledExecutor { task ->
        Thread(task, "kaspire-zkas-idle").apply { isDaemon = true }
    }
    private var background = false
    private var submitting = false
    private var pending: Plan? = null

    private class EngineHttpFailure(val status: Int) : IllegalStateException(
        "The local ZKAS engine could not complete this request (HTTP $status).",
    )

    internal data class Identity(val address: String, val fvk: String)
    internal data class Plan(
        val token: String, val recipient: String, val amount: String, val fee: String,
        val session: String, val binding: String, val requestId: String,
        val signingRequest: String, val expiresAt: Long,
    )

    private fun prefs(context: Context) = context.getSharedPreferences("kaspire_zkas_local_v1", Context.MODE_PRIVATE)
    private fun randomHex(count: Int) = ByteArray(count).apply {
        SecureRandom().nextBytes(this)
    }.joinToString("") { "%02x".format(it.toInt() and 255) }

    fun identity(secret: ByteArray): Identity {
        val raw = ZkasEngineResponses.command(ZkasNative.identity(secret),
            "Could not derive the ZKAS address from this local wallet.")
        val address = raw.getString("address")
        val fvk = raw.getString("fvk")
        check(address.startsWith("zkas:") && fvk.matches(Regex("^[a-f0-9]{192}$"))) { "Invalid local ZKAS identity." }
        return Identity(address, fvk)
    }

    @Synchronized
    fun walletToken(context: Context, walletId: String): String {
        val key = "wallet_$walletId"
        val prefs = prefs(context)
        val existing = prefs.getString(key, null)
        if (existing != null && tokenPattern.matches(existing)) return existing
        val token = randomHex(16)
        check(prefs.edit().putString(key, token).commit()) { "Could not save local ZKAS wallet identity." }
        return token
    }

    @Synchronized
    private fun ensure(context: Context, token: String): Pair<Int, String> {
        check(token !in failedRechecks) { "Restart the app before continuing ZKAS sync." }
        val generation = prefs(context).getString("scan_generation_$token", null)
        val directory = ZkasRecheckStorage.directory(context.noBackupFilesDir, token, generation)
        check(directory.isDirectory || (generation == null && directory.mkdir())) {
            "Could not open private ZKAS storage."
        }
        if (engineDirectory != directory.absolutePath) {
            if (engineDirectory != null) {
                check(!submitting) { "Wait for the ZKAS payment to finish." }
                stopEngine()
                pending = null
            }
            engineDirectory = directory.absolutePath
        }
        if (bearer.isEmpty()) bearer = randomHex(32)
        val memoryMb = context.getSystemService(ActivityManager::class.java)?.memoryClass ?: 0
        port = ZkasNative.startEngine(directory.absolutePath, bearer, memoryMb)
        check(port in 1024..65535) { "Could not start the on-device ZKAS engine." }
        return port to bearer
    }

    @Synchronized
    private fun stopIfIdle() {
        if (port == 0 || foreground || background || submitting) return
        pending = null
        stopEngine()
    }

    private fun stopEngine() {
        ZkasNative.stopEngine()
        port = 0
        bearer = ""
        engineDirectory = null
    }

    @Synchronized
    fun setForeground(enabled: Boolean, transientPause: Boolean = false) {
        val reconnect = enabled && !foreground && port != 0
        foreground = enabled
        val generation = ++foregroundGeneration
        if (reconnect) ZkasNative.resumeEngine()
        if (enabled) return
        if (!transientPause) {
            stopIfIdle()
            return
        }
        // A brief Android task switch should not force a checkpoint reload.
        // True background sync still requires the separate opt-in.
        lifecycleExecutor.schedule({
            synchronized(this) {
                if (generation == foregroundGeneration) stopIfIdle()
            }
        }, 8L, TimeUnit.SECONDS)
    }

    @Synchronized
    private fun call(context: Context, token: String, path: String, body: JSONObject? = null): JSONObject {
        check(tokenPattern.matches(token))
        val (localPort, auth) = ensure(context, token)
        val connection = URL("http://127.0.0.1:$localPort$path").openConnection(Proxy.NO_PROXY) as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 2_500
            connection.readTimeout = when (path) {
                // Match the upstream proof preparation budget, including a cold index.
                "/api/wallet/prepare" -> 300_000
                "/api/wallet/submit" -> 45_000
                "/api/wallet/watch" -> 6_000
                else -> 5_000
            }
            connection.setRequestProperty("Authorization", "Bearer $auth")
            connection.setRequestProperty("X-Wallet-Token", token)
            connection.setRequestProperty("Accept", "application/json")
            if (body != null) {
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                try {
                    check(bytes.size <= MAX_REPLY)
                    connection.requestMethod = "POST"
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.setFixedLengthStreamingMode(bytes.size)
                    connection.outputStream.use { it.write(bytes) }
                } finally { bytes.fill(0) }
            }
            val status = connection.responseCode
            if (status !in 200..299) throw EngineHttpFailure(status)
            return connection.inputStream.use { input ->
                val data = java.io.ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    check(data.size() + read <= MAX_REPLY) { "ZKAS response exceeds its limit." }
                    data.write(buffer, 0, read)
                }
                val raw = data.toString(Charsets.UTF_8.name())
                if (path == "/api/status") ZkasEngineResponses.status(raw)
                else ZkasEngineResponses.command(raw, "The local ZKAS engine could not complete this operation.")
            }
        } finally { connection.disconnect() }
    }

    fun status(context: Context, token: String): JSONObject = call(context, token, "/api/status")

    @Synchronized
    fun recheckHistory(context: Context, token: String, expectedAddress: String) {
        check(tokenPattern.matches(token))
        check(!submitting && !prefs(context).contains("uncertain_$token")) {
            "The previous ZKAS payment must be verified before rechecking."
        }
        check(pending?.let { it.token == token && it.expiresAt > SystemClock.elapsedRealtime() } != true) {
            "Close the pending ZKAS payment review before rechecking."
        }
        val actual = status(context, token)
        val blocked = ZkasEngineResponses.checkpointBlocked(actual)
        check(actual.optBoolean("has_wallet") &&
            (actual.optString("address") == expectedAddress || (blocked && actual.isNull("address"))) &&
            (blocked || (actual.optBoolean("node_connected") && !actual.optBoolean("loading", true)))) {
            "The selected ZKAS wallet is not ready to start a local recheck."
        }
        if (!blocked) check(listOf("pending_out_sompi", "pending_change_sompi").all {
            actual.optString(it).toBigIntegerOrNull()?.signum() == 0
        }) {
            "Wait for pending outgoing ZKAS to settle before rechecking."
        }
        // A blocked engine cannot tell us its pending balance. The independent
        // broadcast journal and pending review checks above still apply, and no
        // new payment can be made until the fresh scan sees on-chain spends.
        val generation = randomHex(16)
        val current = prefs(context).getString("scan_generation_$token", null)
        pending = null
        stopEngine()
        ZkasRecheckStorage.start(context.noBackupFilesDir, token, current, generation) {
            val saved = try {
                prefs(context).edit().putString("scan_generation_$token", generation).commit()
            } catch (_: Exception) {
                false
            }
            if (!saved) failedRechecks.add(token)
            saved
        }
        // The next open re-registers the same viewing key, with birthday 0.
        // This generation contains no checkpoint that could skip older notes.
    }

    fun open(context: Context, token: String, keys: Identity): JSONObject {
        setForeground(true)
        prefs(context).edit().putString("lastForegroundToken", token).apply()
        val initial = status(context, token)
        if (initial.optString("loading_reason") == "starting") return initial
        if (!initial.optBoolean("has_wallet")) {
            if (!initial.optBoolean("node_connected")) return initial
            val reply = try {
                call(context, token, "/api/wallet/watch", JSONObject()
                    .put("fvk_hex", keys.fvk).put("birthday", 0).put("recoverable_history", true))
            } catch (failure: EngineHttpFailure) {
                // walletd can persist the viewing key before its node can anchor the scan.
                // Re-poll this token instead of treating a transient gateway error as a key error.
                if (failure.status in setOf(502, 503, 504)) {
                    return initial.put("loading", true).put("loading_reason", "registering")
                }
                throw failure
            } catch (_: SocketTimeoutException) {
                // The daemon may already have saved the viewing key. Read its
                // status next; never overwrite a registered wallet to retry.
                return initial.put("loading", true).put("loading_reason", "registering")
            }
            check(reply.optString("address") == keys.address) { "The local ZKAS wallet has a different identity." }
        } else {
            val known = if (initial.isNull("address")) "" else initial.optString("address", "")
            check(known == keys.address || (known.isEmpty() && initial.optBoolean("loading"))) {
                "The local ZKAS wallet has a different identity."
            }
        }
        return status(context, token)
    }

    fun publicStatus(context: Context, token: String, actual: JSONObject): String {
        check(actual.optString("network") == "mainnet") { "The local ZKAS engine is on another network." }
        return JSONObject().apply {
            for (key in listOf("address", "node_connected", "synced", "warming", "warming_pct", "missing_history", "loading", "loading_reason",
                "scanned_blocks", "chain_len", "balance_sompi", "spendable_sompi", "maturing_sompi",
                "pending_in_sompi", "pending_out_sompi", "pending_change_sompi", "daa_score")) {
                if (actual.has(key)) put(key, actual.get(key))
            }
            val registered = actual.optBoolean("has_wallet")
            val rechecking = prefs(context).contains("scan_generation_$token")
            val fullOrigin = !rechecking || ZkasEngineResponses.fullRebuildOrigin(actual)
            put("recheck_scan", rechecking)
            put("has_wallet", registered)
            if (!registered) put("loading", true)
            if (registered && !actual.optBoolean("loading", true) && !fullOrigin) {
                put("missing_history", true)
            }
            put("spend_ready", registered && fullOrigin && ZkasEngineResponses.usableForSend(actual))
            actual.optJSONObject("chain_files")?.let { files ->
                put("fast_sync", true)
                put("fast_sync_fallback", files.optBoolean("disabled", false))
            }
            put("sync_error", !actual.isNull("error"))
            put("broadcastUnknown", prefs(context).contains("uncertain_$token"))
            put("background", prefs(context).getString("background", "ask"))
        }.toString()
    }

    fun payoutAccepted(context: Context, token: String, txid: String, recipient: String, expected: Long): Boolean {
        if (!hashPattern.matches(txid) || expected <= 0) return false
        val snapshot = status(context, token)
        if (snapshot.optString("address") != recipient || !snapshot.optBoolean("synced") ||
            !snapshot.optBoolean("node_connected") || snapshot.optBoolean("missing_history", true)) return false
        for (page in 0 until 4) {
            val rows = call(context, token, "/api/wallet/history?limit=100&offset=${page * 100}").getJSONArray("rows")
            for (index in 0 until rows.length()) {
                val row = rows.getJSONObject(index)
                if (row.optString("txid") != txid || row.optString("kind") != "received") continue
                val credits = row.optJSONArray("credits")
                if (credits == null || credits.length() == 0) {
                    return row.optString("recipient") == recipient && row.optString("amountSompiExact").toLongOrNull() == expected
                }
                var sum = 0L
                for (i in 0 until credits.length()) {
                    val credit = credits.getJSONObject(i)
                    if (credit.optString("recipient") != recipient) continue
                    val amount = credit.optString("amountSompiExact").toLongOrNull() ?: return false
                    if (amount <= 0 || amount > expected - sum) return false
                    sum += amount
                }
                return sum == expected
            }
            if (rows.length() < 100) break
        }
        return false
    }

    fun prepare(context: Context, token: String, keys: Identity, recipient: String, amount: String, deadline: Long? = null): Plan {
        check(!prefs(context).contains("uncertain_$token")) { "The previous ZKAS broadcast is unresolved. Do not send it again." }
        check(recipient.matches(Regex("^zkas:[a-z0-9]{50,100}$"))) { "Enter a Mainnet ZKAS address." }
        val amountLong = amount.toLongOrNull() ?: error("Invalid ZKAS amount.")
        check(amountLong > 0) { "Enter a positive ZKAS amount." }
        val status = status(context, token)
        check(ZkasEngineResponses.usableForSend(status) &&
            (!prefs(context).contains("scan_generation_$token") || ZkasEngineResponses.fullRebuildOrigin(status)) &&
            status.optString("address") == keys.address) { "Wait for the local wallet to finish direct sync." }
        check((status.optString("spendable_sompi").toLongOrNull() ?: -1) >= amountLong) { "Insufficient spendable ZKAS." }
        val requestId = UUID.randomUUID().toString()
        val plan = call(context, token, "/api/wallet/prepare", JSONObject()
            .put("fvk_hex", keys.fvk).put("to", recipient).put("amount_sompi", amount)
            // This flow sends without a memo. Match the exact value the native
            // memo-aware signer passes to verify_and_sign_payment_with_memo.
            .put("memo", "").put("request_id", requestId).put("allow_partial", false))
        val fee = plan.getString("fee_sompi_exact")
        check(fee.toLongOrNull()?.let { it in 1..MAX_FEE } == true && plan.getString("amount_sompi_exact") == amount &&
            plan.getString("remaining_sompi_exact") == "0" && plan.optBoolean("fast_path")) { "The prepared ZKAS amount, fee or wallet changed." }
        val session = plan.getString("session")
        check(session.length in 16..128)
        val request = JSONObject().put("to", recipient).put("amount", amount).put("fee", fee)
            .put("bundle", plan.getString("bundle_hex")).put("disclosure", plan.getJSONArray("disclosure"))
            .put("spendAuth", plan.getJSONArray("spend_auth")).toString()
        val ttl = if (deadline == null) 120_000L else {
            val remaining = deadline - System.currentTimeMillis() / 1000 - 60
            check(remaining in 1..86_400L) { "Not enough time remains to fund the swap." }
            minOf(remaining * 1000, 120_000L)
        }
        val digest = MessageDigest.getInstance("SHA-256").digest("$requestId\n$token\n$deadline\n$request".toByteArray())
            .joinToString("") { "%02x".format(it.toInt() and 255) }
        return Plan(token, recipient, amount, fee, session, digest, requestId, request,
            SystemClock.elapsedRealtime() + ttl).also { synchronized(this) { pending = it } }
    }

    @Synchronized
    fun takePlan(token: String, binding: String): Plan {
        val plan = pending ?: error("The ZKAS review has expired.")
        check(!submitting && plan.binding == binding && plan.token == token &&
            plan.expiresAt >= SystemClock.elapsedRealtime()) { "The ZKAS review is no longer active." }
        pending = null
        submitting = true
        return plan
    }

    fun submit(context: Context, plan: Plan, sign: (String) -> String): String {
        try {
            val signatures = ZkasEngineResponses.command(sign(plan.signingRequest),
                "The ZKAS payment did not match the reviewed amount, fee or recipient.").getJSONArray("sigs")
            val key = "uncertain_${plan.token}"
            val prefs = prefs(context)
            check(prefs.edit().putString(key, plan.requestId).commit()) { "Could not save the pending ZKAS payment." }
            val result = try {
                call(context, plan.token, "/api/wallet/submit", JSONObject()
                    .put("session", plan.session).put("sigs", signatures))
            } catch (_: Exception) {
                error("ZKAS broadcast outcome is unknown. Do not repeat this payment.")
            }
            val txid = result.optString("txid")
            check(hashPattern.matches(txid)) { "ZKAS broadcast outcome is unknown. Do not repeat this payment." }
            check(prefs.edit().putString("last_${plan.token}", txid).remove(key).commit()) {
                "The local payment record could not be updated. Do not repeat this payment."
            }
            // Prompt a checkpoint of the parked inputs even if the scan did not
            // advance. A checkpoint failure does not invalidate this broadcast.
            runCatching { call(context, plan.token, "/api/checkpoint", JSONObject()) }
            return JSONObject().put("txid", txid).toString()
        } finally {
            synchronized(this) { submitting = false; stopIfIdle() }
        }
    }

    @Synchronized
    fun backgroundPreference(context: Context, value: String? = null): String {
        val prefs = prefs(context)
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (value == null) {
            val saved = prefs.getString("background", "ask") ?: "ask"
            if (saved == "enabled" && scheduler.getPendingJob(JOB) == null) schedule(scheduler, context)
            return saved
        }
        require(value in setOf("enabled", "ask", "never"))
        if (value == "enabled" && scheduler.getPendingJob(JOB) == null) schedule(scheduler, context)
        if (!prefs.edit().putString("background", value).commit()) {
            if (value == "enabled" && prefs.getString("background", null) != "enabled") scheduler.cancel(JOB)
            error("Could not save the ZKAS background sync setting.")
        }
        if (value != "enabled") scheduler.cancel(JOB)
        return value
    }

    private fun schedule(scheduler: JobScheduler, context: Context) {
        val job = JobInfo.Builder(JOB, ComponentName(context, ZkasSyncJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(TimeUnit.MINUTES.toMillis(15)).build()
        check(scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS) { "Android did not schedule ZKAS background sync." }
    }

    fun syncInBackground(context: Context, isStopped: () -> Boolean) {
        val prefs = prefs(context)
        if (prefs.getString("background", null) != "enabled") return
        val token = prefs.getString("lastForegroundToken", null) ?: return
        if (!tokenPattern.matches(token)) return
        synchronized(this) { if (background) return; background = true }
        try {
            repeat(24) {
                if (isStopped() || prefs.getString("background", null) != "enabled") return
                val state = synchronized(this) {
                    if (foreground || submitting) return
                    status(context, token)
                }
                if (!state.optBoolean("has_wallet") || (state.optBoolean("synced") && state.optBoolean("node_connected"))) return
                Thread.sleep(5_000)
            }
        } finally {
            synchronized(this) { background = false; stopIfIdle() }
        }
    }
}

class ZkasSyncJob : JobService() {
    @Volatile private var generation = 0
    override fun onStartJob(params: JobParameters): Boolean {
        val current = ++generation
        Thread({
            val retry = try {
                ZkasAndroid.syncInBackground(applicationContext) { generation != current }
                false
            } catch (_: Exception) { true } catch (_: LinkageError) { false }
            if (generation == current) jobFinished(params, retry)
        }, "kaspire-zkas-view-sync").start()
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { generation++; return false }
}
