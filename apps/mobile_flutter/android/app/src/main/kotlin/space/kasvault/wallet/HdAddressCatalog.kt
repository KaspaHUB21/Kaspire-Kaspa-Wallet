package space.kasvault.wallet

/** Public address metadata only. Derivation is verified by SecureCore before
 * incoming rows reach this merger. Restore/discovery never remove addresses;
 * a deliberate user removal must explicitly opt in. */
internal data class HdCatalogRow(
    val address: String, val path: String, val coin: Int, val account: Int,
    val change: Int, val index: Int, val used: Boolean, val explicit: Boolean,
    val receiveRotation: Boolean, val encoded: String,
) {
    val coordinate: String get() = "$coin:$account:$change:$index"
}

internal object HdAddressCatalog {
    fun merge(existing: List<HdCatalogRow>, incoming: List<HdCatalogRow>, allowRemoval: Boolean = false): List<HdCatalogRow> {
        require(existing.size <= 2000 && incoming.size in 1..2000) { "Invalid HD address list" }
        val rows = linkedMapOf<String, HdCatalogRow>()
        val coordinates = mutableMapOf<String, String>()
        val incomingAddresses = incoming.map { it.address }.toSet()
        val retained = if (allowRemoval) existing.filter { it.address in incomingAddresses } else existing
        for (row in retained + incoming) {
            val sameCoordinate = coordinates[row.coordinate]
            require(sameCoordinate == null || sameCoordinate == row.address) { "Conflicting HD address coordinates; existing data was preserved" }
            val old = rows[row.address]
            require(old == null || old.coordinate == row.coordinate && old.path == row.path) { "Conflicting HD derivation metadata; existing data was preserved" }
            rows[row.address] = if (old == null) row else old.copy(
                used = old.used || row.used,
                explicit = old.explicit || row.explicit,
                receiveRotation = old.receiveRotation || row.receiveRotation,
            )
            coordinates[row.coordinate] = row.address
        }
        require(rows.size <= 2000) { "HD catalogue is full; no existing address was removed" }
        return rows.values.toList()
    }
}
