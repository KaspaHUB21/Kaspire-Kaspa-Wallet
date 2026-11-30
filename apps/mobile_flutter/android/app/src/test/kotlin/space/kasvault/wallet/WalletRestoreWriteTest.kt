package space.kasvault.wallet
import org.junit.Assert.*
import org.junit.Test

class WalletRestoreWriteTest {
    @Test fun lateEncryptionOrVerificationFailureNeverReachesWriter() {
        var commits = 0
        assertThrows(IllegalStateException::class.java) {
            WalletRestoreWrite.commit(mapOf("address" to "same-existing-address"), {
                val staged = linkedMapOf("hd" to "verified", "hidden" to "encrypted")
                check(staged.isEmpty()) { "synthetic late encryption failure" }
                staged
            }) { commits++; true }
        }
        assertEquals(0, commits)
    }
    @Test fun walletHdHiddenEvmVaultAndOpaquePwaAreOneCommit() {
        var commits = 0
        val recovery = mapOf("hidden" to "cipher1", "evm" to "cipher2", "vault" to "cipher3", "pwa" to "exact-opaque-envelope")
        WalletRestoreWrite.commit(mapOf("address" to "unchanged", "hd" to "merged", "active" to "existing-id"), { recovery }) {
            commits++; assertEquals(7, it.size); assertEquals("unchanged", it["address"])
            assertEquals("exact-opaque-envelope", it["pwa"]); true
        }
        assertEquals(1, commits)
    }
    @Test fun recoveryCannotOverwriteWalletIdentity() {
        var commits = 0
        assertThrows(IllegalArgumentException::class.java) {
            WalletRestoreWrite.commit(mapOf("address" to "original"), { mapOf("address" to "replacement") }) { commits++; true }
        }
        assertEquals(0, commits)
    }
    @Test fun failedCommitIsNeverReportedAsSuccess() {
        var commits = 0
        assertThrows(IllegalStateException::class.java) {
            WalletRestoreWrite.commit(mapOf("address" to "original"), { emptyMap() }) { commits++; false }
        }
        assertEquals(1, commits)
    }
}
