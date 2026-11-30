package space.kasvault.wallet

import org.junit.Assert.*
import org.junit.Test

class HdAddressCatalogTest {
    private fun row(i: Int, used: Boolean = false, explicit: Boolean = false, rotation: Boolean = false) =
        HdCatalogRow("public-address-$i", "m/44'/111111'/0'/0/$i", 111111, 0, 0, i,
            used, explicit, rotation, "public-original-metadata-$i")

    @Test fun olderBackupCannotRemoveNewerAddressesOrFlags() {
        val current = listOf(row(0, true, true, true), row(1, true), row(5, rotation = true))
        val merged = HdAddressCatalog.merge(current, listOf(row(0)))
        assertEquals(current, merged)
        assertEquals(3, merged.size)
    }
    @Test fun discoveryIsAdditiveAndRetainsExistingMetadata() {
        val old = row(0)
        val merged = HdAddressCatalog.merge(listOf(old), listOf(row(0, true), row(2)))
        assertEquals(2, merged.size)
        assertTrue(merged.first().used)
        assertEquals(old.encoded, merged.first().encoded)
        assertEquals(row(2), merged.last())
    }
    @Test fun rejectsCoordinateAndPathConflictsWithoutMutatingOldList() {
        val original = listOf(row(0))
        assertThrows(IllegalArgumentException::class.java) { HdAddressCatalog.merge(original, listOf(row(0).copy(address = "other"))) }
        assertThrows(IllegalArgumentException::class.java) { HdAddressCatalog.merge(original, listOf(row(0).copy(path = "other"))) }
        assertEquals(listOf(row(0)), original)
    }
    @Test fun capacityFailureNeverDropsAnExistingAddress() {
        val original = (0 until 2000).map { row(it) }
        assertThrows(IllegalArgumentException::class.java) { HdAddressCatalog.merge(original, listOf(row(2000))) }
        assertEquals(2000, original.size)
    }
    @Test fun explicitUserRemovalStillWorksButDoesNotResetKeptFlags() {
        val old = listOf(row(0, true), row(1))
        assertEquals(old, HdAddressCatalog.merge(old, listOf(row(0))))
        assertEquals(listOf(row(0, true)), HdAddressCatalog.merge(old, listOf(row(0)), allowRemoval = true))
    }
}
