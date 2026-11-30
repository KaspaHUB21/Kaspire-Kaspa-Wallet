package space.kasvault.wallet
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.util.Base64
import java.util.zip.GZIPOutputStream

class PwaRecoveryCodecTest {
    private fun gzip(bytes: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(bytes) }
        return out.toByteArray()
    }
    @Test fun legacyRawAndCompressedRecoveryRemainExact() {
        val text = "{\"records\":{},\"signed\":{},\"publicFixture\":\"é㍍\"}"
        assertEquals(text, PwaRecoveryCodec.decode(null, null, text))
        assertEquals(text, PwaRecoveryCodec.decode("gzip-v1", Base64.getEncoder().encodeToString(gzip(text.toByteArray())), "unused"))
    }
    @Test fun failedUnknownAndOversizedEnvelopesAreNotIgnored() {
        assertThrows(IllegalArgumentException::class.java) { PwaRecoveryCodec.decode("future", "AAAA", "") }
        assertThrows(IllegalArgumentException::class.java) { PwaRecoveryCodec.decode("gzip-v1", "!!!!", "") }
        assertThrows(IllegalArgumentException::class.java) { PwaRecoveryCodec.gunzip(gzip(ByteArray(10000) { 65 }), 9999) }
    }
    @Test fun corruptGzipAndNonUtf8FailClosed() {
        assertThrows(Exception::class.java) { PwaRecoveryCodec.gunzip(byteArrayOf(1,2,3), 1000) }
        assertThrows(Exception::class.java) { PwaRecoveryCodec.gunzip(gzip(byteArrayOf(0xc3.toByte(), 0x28)), 1000) }
    }
}
