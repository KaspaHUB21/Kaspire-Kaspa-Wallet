package space.kasvault.wallet

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.system.Os
import android.system.OsConstants
import android.util.AtomicFile
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal object OtsTn10Core {
    val available: Boolean by lazy {
        try { System.loadLibrary("kaspire_ots_tn10"); true }
        catch (_: UnsatisfiedLinkError) { false }
    }

    @JvmStatic private external fun call(verb: String, request: String, key: ByteArray): String?

    fun invoke(verb: String, request: String, key: ByteArray = ByteArray(0)): JSONObject {
        check(available) { "OTS experiment is not included in this build" }
        val response = JSONObject(call(verb, request, key) ?: error("OTS core unavailable"))
        return response.optJSONObject("ok") ?: error(response.optString("error", "OTS core rejected the request"))
    }
}

/** Separate from every backup, wallet seed, and ordinary signer's journal. */
internal class OtsTn10Vault(context: Context, private val owner: String) {
    private val dir = File(context.noBackupFilesDir, "ots-tn10-lamport-v1")
    private val id = MessageDigest.getInstance("SHA-256").digest(owner.toByteArray()).joinToString("") { "%02x".format(it) }
    private val file = AtomicFile(File(dir, "$id.box"))
    private val aad = "Kaspire OTS TN10 v1:$id".toByteArray()
    private val txid = Regex("[0-9a-f]{64}")

    companion object {
        const val NETWORK = "testnet-10"
        private const val ALIAS = "space.kaspire.ots.tn10.lamport.v1"
        private const val MAX_FILE_SIZE = 256 * 1024
        private val journalLock = Any()
    }

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        check(create && !dir.listFiles().orEmpty().any { it.isFile }) { "OTS device key unavailable. Do not fund this vault." }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true).setKeySize(256)
        if (android.os.Build.VERSION.SDK_INT >= 35) spec.setUnlockedDeviceRequired(true)
        generator.init(spec.build())
        return generator.generateKey()
    }

    private fun load(): JSONObject? {
        val base = file.baseFile
        if (!base.exists() && !File("${base.path}.bak").exists() && !File("${base.path}.new").exists()) {
            return null
        }
        val box = file.readFully()
        check(box.size in 29..MAX_FILE_SIZE)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, box.copyOfRange(0, 12)))
        cipher.updateAAD(aad)
        val clear = cipher.doFinal(box, 12, box.size - 12)
        return try { JSONObject(clear.toString(Charsets.UTF_8)) } finally { clear.fill(0) }
    }

    private fun save(record: JSONObject) {
        check(dir.isDirectory || dir.mkdir()) { "Could not open OTS device storage" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        cipher.updateAAD(aad)
        val clear = record.toString().toByteArray()
        val sealed = try { cipher.iv + cipher.doFinal(clear) } finally { clear.fill(0) }
        check(cipher.iv.size == 12 && sealed.size <= MAX_FILE_SIZE)
        val stream = file.startWrite()
        try {
            stream.write(sealed)
            stream.fd.sync()
        } catch (e: Exception) {
            file.failWrite(stream)
            throw e
        }
        file.finishWrite(stream)
        val fd = Os.open(dir.absolutePath, OsConstants.O_RDONLY or OsConstants.O_CLOEXEC, 0)
        try { Os.fsync(fd) } finally { Os.close(fd) }
        check(file.readFully().contentEquals(sealed)) { "OTS journal verification failed" }
    }

    private fun public(record: JSONObject): JSONObject = JSONObject()
        .put("amountSompi", record.getLong("amountSompi"))
        .put("vaultAddress", record.getString("address"))
        .put("fundingId", record.optString("fundingId"))
        .put("payoutId", record.optString("payoutId"))
        .put("engine", record.getString("scriptEngine"))

    fun summary(): JSONObject? = synchronized(journalLock) { load()?.let(::public) }

    fun draft(value: Long): JSONObject = synchronized(journalLock) {
        check(value in 200_000_000L..10_000_000_000L) { "Deposit 2–100 tKAS" }
        // A funding review from another screen must never overwrite a signed plan.
        check(load() == null) { "An OTS vault already exists for this account on this device" }
        val seed = ByteArray(32).also { SecureRandom().nextBytes(it) }
        try {
            val r = OtsTn10Core.invoke("descriptor", NETWORK, seed)
                .put("amountSompi", value)
                .put("seed", Base64.encodeToString(seed, Base64.NO_WRAP))
            save(r)
            public(r)
        } finally { seed.fill(0) }
    }

    fun fundingRequest(utxos: String, feeRate: Double): String = synchronized(journalLock) {
        val r = load() ?: error("Create the test vault first")
        check(!r.has("fundingId")) { "Funding is already signed. Only retry the saved payment." }
        check(utxos.length <= MAX_FILE_SIZE && feeRate.isFinite())
        val address = r.getString("address")
        check(address.startsWith("kaspatest:"))
        JSONObject().put("sender", owner).put("recipient", address)
            .put("amountSompi", r.getLong("amountSompi")).put("feeRate", feeRate)
            .put("utxosJson", utxos).put("sendAll", false).toString()
    }

    fun recordFunding(signed: JSONObject): JSONObject = synchronized(journalLock) {
        val r = load() ?: error("Missing vault")
        check(!r.has("fundingId")) { "Funding is already signed" }
        val id = signed.getString("transactionId")
        check(txid.matches(id))
        val raw = signed.getString("submitJson")
        val outputs = JSONObject(raw).getJSONObject("transaction").getJSONArray("outputs")
        val matches = (0 until outputs.length()).filter { i ->
            val o = outputs.getJSONObject(i)
            val spk = o.getJSONObject("scriptPublicKey")
            o.getLong("amount") == r.getLong("amountSompi") && spk.getInt("version") == 0 &&
                spk.getString("scriptPublicKey") == r.getString("scriptPublicKey")
        }
        check(matches.size == 1) { "Funding does not contain exactly one vault output" }
        r.put("fundingId", id).put("fundingIndex", matches.single()).put("fundingRaw", raw)
        save(r)
        public(r)
    }

    private fun spendRequest(r: JSONObject, utxos: String): String {
        check(!r.has("payoutId")) { "This key is spent locally. Only retry the saved payout." }
        check(utxos.length <= MAX_FILE_SIZE)
        val id = r.getString("fundingId")
        val index = r.getInt("fundingIndex")
        val list = JSONArray(utxos)
        val candidates = (0 until list.length()).map { list.getJSONObject(it) }.filter { row ->
            val op = row.getJSONObject("outpoint")
            op.getString("transactionId") == id && op.getInt("index") == index
        }
        check(candidates.size == 1) { "The exact funding output is not available on TN10 yet" }
        val row = candidates.single()
        val entry = row.getJSONObject("utxoEntry")
        val spk = entry.getJSONObject("scriptPublicKey")
        val value = r.getLong("amountSompi")
        val daa = entry.getLong("blockDaaScore")
        check(row.getString("address") == r.getString("address") && entry.getLong("amount") == value &&
            entry.get("isCoinbase") == false && entry.isNull("covenantId") && entry.isNull("covenant_id") &&
            spk.getInt("version") == 0 && spk.getString("scriptPublicKey") == r.getString("scriptPublicKey") && daa > 0) {
            "The confirmed TN10 output does not match the saved vault"
        }
        return JSONObject().put("network", NETWORK).put("commitment", r.getString("commitment"))
            .put("fundingId", id).put("index", index).put("value", value).put("daa", daa)
            .put("destination", owner).toString()
    }

    fun review(utxos: String): JSONObject = synchronized(journalLock) {
        OtsTn10Core.invoke("review", spendRequest(load() ?: error("Missing vault"), utxos))
    }

    fun withdraw(utxos: String, approved: String): JSONObject = synchronized(journalLock) {
        val r = load() ?: error("Missing vault")
        val request = spendRequest(r, utxos)
        check(OtsTn10Core.invoke("review", request).getString("reviewHash") == approved) {
            "The transaction no longer matches the approved payout"
        }
        val seed = Base64.decode(r.getString("seed"), Base64.NO_WRAP)
        try {
            val s = OtsTn10Core.invoke("sign", request, seed)
            check(s.getString("reviewHash") == approved && txid.matches(s.getString("transactionId")))
            r.put("payoutId", s.getString("transactionId")).put("payoutRaw", s.getJSONObject("submit").toString())
            r.remove("seed")
            save(r) // Burn the signing slot before any transaction bytes can leave.
            public(r)
        } finally { seed.fill(0) }
    }

    fun saved(): JSONObject = synchronized(journalLock) {
        val r = load() ?: error("Missing vault")
        val prefix = if (r.has("payoutId")) "payout" else "funding"
        JSONObject().put("kind", prefix).put("transactionId", r.getString("${prefix}Id"))
            .put("submitJson", r.getString("${prefix}Raw"))
    }
}
