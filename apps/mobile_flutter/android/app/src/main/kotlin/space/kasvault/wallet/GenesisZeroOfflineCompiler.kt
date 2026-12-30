package space.kasvault.wallet

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import io.flutter.plugin.common.MethodChannel
import org.json.JSONTokener
import java.io.ByteArrayInputStream

/** One-use verifier for public transaction data; no dApp, wallet or JS interface. */
internal class GenesisZeroOfflineCompiler(private val context: Context) {
    private val ui = Handler(Looper.getMainLooper())
    private var running: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    fun verify(input: String, result: MethodChannel.Result) {
        val files = mapOf(
            "/genesis/index.html" to "text/html",
            "/genesis/host.mjs" to "text/javascript",
            "/genesis/programs.mjs" to "text/javascript",
            "/genesis/kaspa.mjs" to "text/javascript",
            "/genesis/kaspa_bg.wasm" to "application/wasm",
            "/genesis/market-port.mjs" to "text/javascript",
            "/genesis/reference.mjs" to "text/javascript",
            "/genesis/build.mjs" to "text/javascript",
            "/genesis/marketplace.mjs" to "text/javascript",
        )
        val csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; " +
            "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'"
        val origin = "appassets.androidplatform.net"
        val page = "https://$origin/genesis/index.html"
        val data = input.toByteArray(Charsets.UTF_8)
        if (running != null || data.isEmpty() || data.size > 520_000) {
            result.error("GENESIS_REQUEST", "Compiler unavailable for this request.", null)
            return
        }
        val encoded = Base64.encodeToString(data, Base64.NO_WRAP)
        val web = WebView(context)
        running = web
        var complete = false
        var invoked = false
        lateinit var timeout: Runnable
        fun finish(value: String? = null) {
            if (complete) return
            complete = true
            ui.removeCallbacks(timeout)
            running = null
            web.destroy()
            if (value != null) result.success(value)
            else result.error("GENESIS_COMPILER_UNAVAILABLE", "The local compiler could not verify this record.", null)
        }
        timeout = Runnable { finish() }
        fun poll() {
            if (complete) return
            web.evaluateJavascript("globalThis.kzCompilerReply?.() ?? null") { response ->
                if (complete) return@evaluateJavascript
                val parsed = try { JSONTokener(response ?: "null").nextValue() } catch (_: Exception) { null }
                if (parsed is String && parsed.length in 2..510_000) finish(parsed)
                else ui.postDelayed({ poll() }, 100)
            }
        }
        web.settings.apply {
            javaScriptEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            blockNetworkLoads = true
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val url = request.url
                val mime = if (request.method == "GET" && url.scheme == "https" &&
                    url.encodedAuthority == origin && url.encodedQuery == null &&
                    url.encodedFragment == null) files[url.encodedPath] else null
                if (mime != null) {
                    try {
                        val file = context.assets.open(url.encodedPath!!.removePrefix("/"))
                        return WebResourceResponse(mime, if (mime == "application/wasm") null else "UTF-8",
                            200, "OK", mapOf(
                                "Content-Security-Policy" to csp, "Cache-Control" to "no-store",
                                "X-Content-Type-Options" to "nosniff",
                            ), file)
                    } catch (_: Exception) { /* Refuse missing or unwired assets. */ }
                }
                return WebResourceResponse("text/plain", "UTF-8", 403, "Blocked",
                    mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(ByteArray(0)))
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (complete || invoked || url != page || view.url != page) return
                invoked = true
                // Only base64 text enters this call. No data becomes source code.
                view.evaluateJavascript("globalThis.kzCompilerVerify?.('$encoded') ?? false") { reply ->
                    if (reply == "true") poll() else finish()
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                finish()
                return true
            }
        }
        ui.postDelayed(timeout, 18_000)
        try { web.loadUrl(page) } catch (_: Exception) { finish() }
    }
}
