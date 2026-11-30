package space.kasvault.wallet

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.util.Base64
import java.util.zip.GZIPInputStream

/** Same recovery-only bounds as the PWA. Never decompress seed material,
 * execute journal commands, or fall back to ignoring a malformed envelope. */
internal object PwaRecoveryCodec {
    const val plainLimit = 64 * 1024 * 1024
    private const val sealedLimit = 4_000_000
    fun decode(encoding: String?, data: String?, raw: String): String {
        if (encoding == null) {
            require(raw.toByteArray(Charsets.UTF_8).size <= plainLimit) { "PWA recovery journal too large" }
            return raw
        }
        require(encoding == "gzip-v1" && data != null && data.length <= sealedLimit * 4 / 3 + 4 &&
            data.length % 4 == 0 && data.matches(Regex("[A-Za-z0-9+/]*={0,2}"))) { "Invalid PWA recovery encoding" }
        val packed = Base64.getDecoder().decode(data)
        try {
            require(packed.size <= sealedLimit) { "PWA recovery journal too large" }
            return gunzip(packed, plainLimit)
        } finally { packed.fill(0) }
    }
    fun gunzip(packed: ByteArray, limit: Int): String {
        val buffer = ByteArray(8192)
        val out = ByteArrayOutputStream()
        try {
            GZIPInputStream(ByteArrayInputStream(packed)).use { stream ->
                while (true) {
                    val n = stream.read(buffer)
                    if (n < 0) break
                    require(out.size().toLong() + n <= limit) { "PWA recovery exceeds its decompression limit" }
                    out.write(buffer, 0, n)
                }
            }
            val bytes = out.toByteArray()
            return try { Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString() }
            finally { bytes.fill(0) }
        } finally { buffer.fill(0); out.reset() }
    }
}
