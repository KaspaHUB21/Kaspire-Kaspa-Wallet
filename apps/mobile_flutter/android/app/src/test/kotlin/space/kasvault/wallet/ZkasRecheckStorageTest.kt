package space.kasvault.wallet

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ZkasRecheckStorageTest {
    @get:Rule val temp = TemporaryFolder()
    private val token = "11".repeat(16)
    private val generation = "22".repeat(16)

    private fun refuses(block: () -> Unit) {
        try {
            block()
        } catch (_: IllegalStateException) {
            return
        }
        fail("expected the recheck to be refused")
    }

    @Test fun recheckUsesEmptyPrivateDirectoryAndKeepsBothOldScans() {
        val original = ZkasRecheckStorage.directory(temp.root, token, null)
        assertTrue(original.mkdir())
        val scan = original.resolve("$token.scan").apply { writeText("old scan") }
        val journal = original.resolve("$token.deposits.jsonl").apply { writeText("old journal") }
        val other = original.resolve("${"33".repeat(16)}.scan").apply { writeText("other wallet") }
        val fresh = ZkasRecheckStorage.directory(temp.root, token, generation)
        ZkasRecheckStorage.start(temp.root, token, null, generation) {
            assertTrue(fresh.isDirectory)
            assertTrue(fresh.list()!!.isEmpty())
            true
        }
        assertEquals("old scan", scan.readText())
        assertEquals("old journal", journal.readText())
        assertEquals("other wallet", other.readText())
        val backup = fresh.resolveSibling("$generation-previous")
        assertEquals(listOf("$token.scan"), backup.list()!!.toList())
        val replacement = original.resolve("new.scan").apply { writeText("new scan") }
        java.nio.file.Files.move(replacement.toPath(), scan.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        assertEquals("old scan", backup.resolve("$token.scan").readText())
        val firstRecovery = fresh.resolve("$token.scan").apply { writeText("first recovery") }
        ZkasRecheckStorage.start(temp.root, token, generation, "44".repeat(16)) { true }
        assertEquals("first recovery", firstRecovery.readText())
        assertEquals("old scan", backup.resolve("$token.scan").readText())
    }

    @Test fun noCommitWhenStorageAlreadyExistsOrLocationIsInvalid() {
        val fresh = ZkasRecheckStorage.directory(temp.root, token, generation)
        assertTrue(fresh.mkdirs())
        refuses {
            ZkasRecheckStorage.start(temp.root, token, null, generation) { fail("unexpected commit"); true }
        }
        refuses {
            ZkasRecheckStorage.directory(temp.root, token, "../old")
        }
    }

    @Test fun failedCommitLeavesOldScanUntouched() {
        val original = ZkasRecheckStorage.directory(temp.root, token, null)
        assertTrue(original.mkdir())
        val scan = original.resolve("$token.scan").apply { writeText("retained") }
        refuses {
            ZkasRecheckStorage.start(temp.root, token, null, generation) { false }
        }
        assertEquals("retained", scan.readText())
    }

    @Test fun blockedHardLinksFallBackToACompletePrivateCopy() {
        val original = ZkasRecheckStorage.directory(temp.root, token, null)
        assertTrue(original.mkdir())
        val content = ByteArray(600_003) { (it % 253).toByte() }
        val scan = original.resolve("$token.scan").apply { writeBytes(content) }
        val staged = ZkasRecheckStorage.directory(temp.root, token, generation)
        val saved = staged.resolveSibling("$generation-previous").resolve(scan.name)
        ZkasRecheckStorage.start(temp.root, token, null, generation, link = { _, _ ->
            throw java.nio.file.AccessDeniedException("Android-style denied link")
        }) {
            assertArrayEquals(content, saved.readBytes())
            assertTrue(staged.list()!!.isEmpty())
            assertEquals(listOf(scan.name), saved.parentFile!!.list()!!.toList())
            true
        }
        assertArrayEquals(content, scan.readBytes())
        scan.writeText("working directory changed")
        assertArrayEquals(content, saved.readBytes())
    }

    @Test fun unreadableCheckpointCannotSwitchTheActiveGeneration() {
        val original = ZkasRecheckStorage.directory(temp.root, token, null)
        assertTrue(original.mkdir())
        val scan = original.resolve("$token.scan")
        assertTrue(scan.mkdir()) // Never treat a non-file as an empty checkpoint.
        refuses {
            ZkasRecheckStorage.start(temp.root, token, null, generation) {
                fail("unexpected commit"); true
            }
        }
        assertTrue(scan.isDirectory)
    }
}
