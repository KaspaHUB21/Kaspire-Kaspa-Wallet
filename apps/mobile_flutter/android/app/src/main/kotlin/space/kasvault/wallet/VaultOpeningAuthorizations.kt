package space.kasvault.wallet

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

/** Native-only, bounded, one-use file-key grants. Never persisted or returned to Dart. */
internal class VaultOpeningAuthorizations(private val now: () -> Long = { android.os.SystemClock.elapsedRealtime() }) {
    private data class Entry(val wallet: String, val binding: String, val key: ByteArray, val expires: Long)
    private val drafts = mutableMapOf<String, Entry>()
    private val grants = mutableMapOf<String, Entry>()
    private fun expire(wallet: String) {
        for (map in listOf(drafts, grants)) {
            val iterator = map.iterator()
            while (iterator.hasNext()) { val row = iterator.next(); if (row.value.expires <= now() || row.value.wallet != wallet) { row.value.key.fill(0); iterator.remove() } }
        }
    }
    @Synchronized fun create(wallet: String, instance: String): String {
        expire(wallet); check(drafts.size < 16) { "Finish or reopen pending vault creation first" }
        val key = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val hash = MessageDigest.getInstance("SHA-256").digest(key).joinToString("") { "%02x".format(it) }
        check(!drafts.containsKey(hash)); drafts[hash] = Entry(wallet, instance, key, now() + 600_000)
        return hash
    }
    @Synchronized fun draft(wallet: String, instance: String, hash: String): ByteArray {
        expire(wallet); val row = drafts[hash] ?: error("Opening-key draft expired. Prepare again; nothing was funded.")
        check(row.wallet == wallet && row.binding == instance) { "Vault opening draft changed" }
        return row.key.copyOf()
    }
    @Synchronized fun forgetDraft(hash: String) { drafts.remove(hash)?.key?.fill(0) }
    @Synchronized fun discard(token: String?) { grants.remove(token)?.key?.fill(0) }
    @Synchronized fun grant(wallet: String, binding: String, key: ByteArray): String {
        expire(wallet); check(grants.size < 16 && key.size == 32 && binding.matches(Regex("[0-9a-f]{64}"))) { "Invalid vault opening approval" }
        val token = UUID.randomUUID().toString(); grants[token] = Entry(wallet, binding, key.copyOf(), now() + 60_000)
        return token
    }
    @Synchronized fun take(token: String?, wallet: String, binding: String): ByteArray {
        expire(wallet); val row = grants.remove(token) ?: error("Enter this vault's file password again")
        if (row.wallet != wallet || row.binding != binding) { row.key.fill(0); error("Vault opening authorization changed") }
        return row.key
    }
    @Synchronized fun clear() {
        for (row in drafts.values + grants.values) row.key.fill(0)
        drafts.clear(); grants.clear()
    }
}
