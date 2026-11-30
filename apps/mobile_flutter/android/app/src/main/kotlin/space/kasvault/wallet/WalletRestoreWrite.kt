package space.kasvault.wallet

/** No writer is reached until every record has been prepared successfully.
 * The Android adapter writes the resulting map in exactly ONE Editor.commit. */
internal object WalletRestoreWrite {
    fun commit(wallet: Map<String, String>, prepare: () -> Map<String, String>,
               write: (Map<String, String>) -> Boolean) {
        val recovery = prepare()
        require(wallet.keys.intersect(recovery.keys).isEmpty()) { "Recovery cannot replace wallet identity" }
        val staged = LinkedHashMap(wallet).apply { putAll(recovery) }
        check(write(staged)) { "Android rejected the encrypted wallet write" }
    }
}
