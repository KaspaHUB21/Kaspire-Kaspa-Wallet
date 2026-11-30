package space.kasvault.wallet

/** Kaspa may select an HD child; the existing L2 account remains the root. */
data class WalletKeyExport(val kaspa: String, val evm: String, val evmAddress: String)

object WalletKeyExportPolicy {
    fun build(
        kaspaAddress: String,
        selectedKaspaKey: (String) -> String,
        rootEvmKeyAndAddress: () -> Pair<String, String>,
        evmAddressFromKey: (String) -> String,
    ): WalletKeyExport {
        val kaspa = selectedKaspaKey(kaspaAddress)
        val (evm, address) = rootEvmKeyAndAddress()
        check(kaspa.matches(Regex("[0-9a-fA-F]{64}")) && evm.matches(Regex("[0-9a-fA-F]{64}"))) { "Invalid exported private key" }
        check(address.matches(Regex("0x[0-9a-fA-F]{40}")) && evmAddressFromKey(evm).equals(address, true)) {
            "The exported EVM key does not reproduce the active Layer 2 address"
        }
        return WalletKeyExport(kaspa, evm, address)
    }
}
