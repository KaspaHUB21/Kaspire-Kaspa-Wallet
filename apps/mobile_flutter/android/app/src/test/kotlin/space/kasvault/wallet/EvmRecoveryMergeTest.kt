package space.kasvault.wallet
import org.junit.Assert.*
import org.junit.Test

class EvmRecoveryMergeTest {
    private fun row(id: String = "wallet:original-hash", complete: Boolean = false) =
        EvmRecoveryRecord(id, "exact-request", "exact-signed-bytes", complete, if (complete) "exact-receipt" else null, if (complete) "complete-json" else "pending-json")
    @Test fun rawGzipAndNewSharedCopiesDeduplicateWithoutChangingBytes() {
        val old = row()
        assertEquals(listOf(old), EvmRecoveryMerge.merge(listOf(listOf(old), listOf(old), listOf(old))))
        assertEquals("exact-signed-bytes", EvmRecoveryMerge.merge(listOf(listOf(old))).single().signed)
    }
    @Test fun confirmedAndRevertedReceiptsNeverDowngradeToPending() {
        assertEquals(listOf(row(complete = true)), EvmRecoveryMerge.merge(listOf(listOf(row()), listOf(row(complete = true)))))
        assertEquals(listOf(row(complete = true)), EvmRecoveryMerge.merge(listOf(listOf(row(complete = true)), listOf(row()))))
    }
    @Test fun conflictingRequestsBytesAndReceiptsFailBeforeAnyWriter() {
        val old = row(complete = true)
        for (bad in listOf(old.copy(request = "other"), old.copy(signed = "other"), old.copy(receipt = "other"))) {
            assertThrows(IllegalArgumentException::class.java) { EvmRecoveryMerge.merge(listOf(listOf(old), listOf(bad))) }
        }
    }
    @Test fun providerIdsStayDistinctAndCapacityCannotDropExistingRows() {
        assertEquals(2, EvmRecoveryMerge.merge(listOf(listOf(row(), row("provider:public-key")))).size)
        val full = (0 until 2000).map { row("wallet:$it") }
        assertThrows(IllegalArgumentException::class.java) { EvmRecoveryMerge.merge(listOf(full, listOf(row("wallet:overflow")))) }
        assertEquals(2000, full.size)
    }
}
