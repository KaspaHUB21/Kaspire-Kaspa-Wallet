package space.kasvault.wallet
import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest

class VaultOpeningAuthorizationsTest {
    @Test fun draftsAreRandomWalletAndInstanceBoundAndExpire() {
        var now = 1L; val store = VaultOpeningAuthorizations { now }
        val hash = store.create("wallet", "instance")
        val key = store.draft("wallet", "instance", hash)
        assertEquals(hash, MessageDigest.getInstance("SHA-256").digest(key).joinToString("") { "%02x".format(it) })
        assertNotEquals(hash, store.create("wallet", "instance"))
        key.fill(0); assertTrue(store.draft("wallet", "instance", hash).any { it != 0.toByte() })
        assertThrows(IllegalStateException::class.java) { store.draft("wallet", "different-instance", hash) }
        now += 600_001
        assertThrows(IllegalStateException::class.java) { store.draft("wallet", "instance", hash) }
    }
    @Test fun approvalsAreOneUseExactReviewBoundAndIndependentOfCallerBuffers() {
        var now = 1L; val store = VaultOpeningAuthorizations { now }; val key = ByteArray(32) { 7 }
        val binding = "ab".repeat(32); val token = store.grant("wallet", binding, key); key.fill(0)
        assertArrayEquals(ByteArray(32) { 7 }, store.take(token, "wallet", binding))
        assertThrows(IllegalStateException::class.java) { store.take(token, "wallet", binding) }
        val wrong = store.grant("wallet", binding, key)
        assertThrows(IllegalStateException::class.java) { store.take(wrong, "wallet", "cd".repeat(32)) }
        assertThrows(IllegalStateException::class.java) { store.take(wrong, "wallet", binding) }
        val expired = store.grant("wallet", binding, key); now += 60_001
        assertThrows(IllegalStateException::class.java) { store.take(expired, "wallet", binding) }
    }
    @Test fun walletSwitchAndLockRemoveAllGrantsAndDrafts() {
        val store = VaultOpeningAuthorizations { 1L }; val binding = "ab".repeat(32)
        val draft = store.create("wallet", "instance"); val token = store.grant("wallet", binding, ByteArray(32))
        assertThrows(IllegalStateException::class.java) { store.take(token, "other-wallet", binding) }
        assertThrows(IllegalStateException::class.java) { store.draft("wallet", "instance", draft) }
        val second = store.grant("wallet", binding, ByteArray(32)); store.clear()
        assertThrows(IllegalStateException::class.java) { store.take(second, "wallet", binding) }
        val cancelled = store.grant("wallet", binding, ByteArray(32)); store.discard(cancelled)
        assertThrows(IllegalStateException::class.java) { store.take(cancelled, "wallet", binding) }
    }
}
