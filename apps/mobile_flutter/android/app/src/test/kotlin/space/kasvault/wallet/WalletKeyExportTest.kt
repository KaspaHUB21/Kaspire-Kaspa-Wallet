package space.kasvault.wallet

import org.junit.Assert.*
import org.junit.Test

class WalletKeyExportTest {
    @Test fun selectedHdKaspaNeverSelectsAnEvmChild() {
        val selected = "kaspa:public-hd-child"
        var requested = ""
        var rootReads = 0
        val value = WalletKeyExportPolicy.build(selected,
            { address -> requested = address; "11".repeat(32) },
            { rootReads++; Pair("22".repeat(32), "0x" + "33".repeat(20)) },
            { key -> assertEquals("22".repeat(32), key); "0x" + "33".repeat(20) })
        assertEquals(selected, requested); assertEquals(1, rootReads)
        assertEquals("11".repeat(32), value.kaspa); assertEquals("22".repeat(32), value.evm)
    }
    @Test fun mismatchAndMalformedKeysFailBeforeDisplay() {
        for (badKey in listOf("", "zz".repeat(32))) {
            try { WalletKeyExportPolicy.build("fixture", { badKey }, { Pair("22".repeat(32), "0x" + "33".repeat(20)) }, { "0x" + "33".repeat(20) }); fail("Invalid key accepted") }
            catch (_: IllegalStateException) { }
        }
        try { WalletKeyExportPolicy.build("fixture", { "11".repeat(32) }, { Pair("22".repeat(32), "0x" + "33".repeat(20)) }, { "0x" + "44".repeat(20) }); fail("Wrong EVM address accepted") }
        catch (_: IllegalStateException) { }
    }
}
