package space.kasvault.wallet

internal data class EvmRecoveryRecord(val identity: String, val request: String, val signed: String,
    val completed: Boolean, val receipt: String?, val encoded: String)

/** Additive only: exact request/bytes cannot change; receipt state can advance,
 * never regress. The JSON adapter validates every source before calling this. */
internal object EvmRecoveryMerge {
    fun merge(sources: List<List<EvmRecoveryRecord>>): List<EvmRecoveryRecord> {
        val rows = linkedMapOf<String, EvmRecoveryRecord>()
        for (source in sources) for (row in source) {
            val old = rows[row.identity]
            require(old == null || old.request == row.request && old.signed == row.signed) { "Conflicting L2 recovery. Keep both backups." }
            require(old == null || !old.completed || !row.completed || old.receipt == row.receipt) { "Conflicting L2 receipts. Keep both backups." }
            if (old == null || !old.completed && row.completed) rows[row.identity] = row
            require(rows.size <= 2000) { "L2 recovery journal exceeds its safe limit" }
        }
        return rows.values.toList()
    }
}
