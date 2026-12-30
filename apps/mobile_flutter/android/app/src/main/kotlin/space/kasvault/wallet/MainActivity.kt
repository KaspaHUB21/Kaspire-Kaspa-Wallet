package space.kasvault.wallet

import android.app.AlertDialog
import android.app.Dialog
import android.app.KeyguardManager
import android.content.Context
import android.content.ContentUris
import android.content.ContentValues
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Process
import android.os.PersistableBundle
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyProperties
import android.text.InputType
import android.text.InputFilter
import android.text.Editable
import android.text.TextWatcher
import android.util.Base64
import android.widget.EditText
import android.widget.AutoCompleteTextView
import android.widget.ArrayAdapter
import android.widget.ScrollView
import android.widget.TextView
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.GridLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.Toast
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.tangem.Message
import com.tangem.SessionViewDelegate
import com.tangem.TangemSdk
import com.tangem.ViewDelegateMessage
import com.tangem.WrongValueType
import com.tangem.common.CompletionResult
import com.tangem.common.UserCodeType
import com.tangem.common.card.EllipticCurve
import com.tangem.common.core.CompletionCallback
import com.tangem.common.core.Config
import com.tangem.common.core.ProductType
import com.tangem.common.core.TangemError
import com.tangem.common.core.TangemSdkError
import com.tangem.common.extensions.VoidCallback
import com.tangem.common.nfc.ReadingActiveListener
import com.tangem.common.services.secure.SecureStorage
import com.tangem.crypto.bip39.BIP39Wordlist
import com.tangem.crypto.hdWallet.DerivationPath
import com.tangem.operations.resetcode.ResetCodesViewDelegate
import com.tangem.sdk.AndroidResetCodesViewDelegate
import com.tangem.sdk.nfc.AndroidNfcAvailabilityProvider
import com.tangem.sdk.nfc.NfcReader
import com.tangem.sdk.storage.create
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import org.json.JSONArray
import java.security.KeyStore
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import java.time.LocalDate
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

class MainActivity : FlutterFragmentActivity() {
    companion object {
        private const val TANGEM_DIAGNOSTIC_PREFERENCES = "kaspire_tangem_diagnostic_v1"

        @Volatile
        private var crashHandlerInstalled = false
    }

    private data class TangemKaspaSession(
        val cardId: String,
        val rootPublicKey: ByteArray,
        val kaspaPublicKey: ByteArray,
        val address: String,
        val derivationPath: DerivationPath?,
    )
    private data class OperationAuthorization(
        val operation: String,
        val binding: String,
        val expiresAt: Long,
    )
    private data class NativeReviewSummary(
        val operation: String,
        val text: String,
        val expiresAt: Long,
        val kaspacomInApp: Boolean = false,
    )
    private data class SavedBackup(
        val uri: android.net.Uri,
        val fileName: String,
        val address: String,
    )

    private val authorizationLock = Any()
    private val tangemKaspaPath: DerivationPath by lazy {
        DerivationPath("m/44'/111111'/0'/0/0")
    }
    private val tangemViewDelegate: SessionViewDelegate by lazy {
        KaspireTangemSessionViewDelegate(this)
    }
    private var tangemNfcControllerInstance: KaspireTangemNfcController? = null
    private val tangemNfcController: KaspireTangemNfcController by lazy {
        tangemDiagnostic("creating-kaspire-nfc-controller")
        KaspireTangemNfcController(this) { stage ->
            tangemDiagnostic(stage)
        }.also { controller ->
            tangemNfcControllerInstance = controller
            tangemDiagnostic("kaspire-nfc-controller-ready")
        }
    }
    private val tangemSdk: TangemSdk by lazy {
        tangemDiagnostic("creating-tangem-sdk")
        TangemSdk(
            reader = tangemNfcController.reader,
            viewDelegate = tangemViewDelegate,
            nfcAvailabilityProvider = AndroidNfcAvailabilityProvider(this),
            secureStorage = SecureStorage.create(this),
            wordlist = BIP39Wordlist(assets.open("bip39_english.txt")),
            config = Config(
                howToIsEnabled = false,
                defaultDerivationPaths = mutableMapOf(
                    EllipticCurve.Secp256k1 to listOf(tangemKaspaPath),
                ),
            ),
        ).also { tangemDiagnostic("tangem-sdk-ready") }
    }
    private var tangemKaspaSession: TangemKaspaSession? = null
    private var tangemAttestationWarning: String? = null
    private var tangemPolicyFailure: String? = null
    private val operationAuthorizations = mutableMapOf<String, OperationAuthorization>()
    private val nativeReviewSummaries = mutableMapOf<String, NativeReviewSummary>()
    private val nativeReviewOperations = setOf(
        "otsSignFunding",
        "otsSignWithdrawal",
        "signZkasPayment",
        "signTrestly",
        "signHiddenKas",
        "signTransaction",
        "signEvmTransaction",
        "signWyrmGenesis",
        "signCovenantVault",
        "signWyrmTransition",
        "signKcc20Transfer",
        "signKcc20Plan",
        "signReveal",
        "signPolicyTransaction",
        "signPskt",
        "signDotkMarket",
    )
    private val authorizationLifetimeMs = 20_000L
    private val deviceCredentialRequestCode = 7109
    private var pendingDeviceCredentialAuthorization:
        Triple<String, String, MethodChannel.Result>? = null
    private var selectedRestoreBackupUri: android.net.Uri? = null
    private var pendingVaultImport: Pair<List<Int>?, MethodChannel.Result>? = null
    private val vaultOpenings = VaultOpeningAuthorizations()
    private var vaultOpeningEpoch = 0L
    private val vaultRecoveryPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        val pending = pendingVaultImport ?: return@registerForActivityResult
        pendingVaultImport = null
        if (uri == null) { pending.second.success(null); return@registerForActivityResult }
        try {
            val raw = readBackup(uri)
            check(raw.length <= 512 * 1024) { "Vault recovery file is too large" }
            val data = JSONObject(raw)
            if (data.optString("format") == "kaspire-vault-recovery-pq-v1") {
                vaultRecoveryDialog(raw, false, pending.first, pending.second)
            } else {
                check(data.optJSONObject("terms")?.optString("kind") == "deadManSwitch") { "Choose an encrypted Kaspire vault recovery file" }
                resultFromCore(SecureCore.validateVaultRecord(raw), pending.second)
            }
        } catch (e: Exception) { pending.second.error("VAULT_RECOVERY", e.message, null) }
    }
    private var restoreBackupSelector: AutoCompleteTextView? = null
    private var restoreBackupStatus: TextView? = null
    private val backupPicker = registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION,
            )
        } catch (_: Exception) {
            // The one-time read grant remains valid for the active restore dialog.
        }
        selectedRestoreBackupUri = uri
        val fileName = backupDisplayName(uri)
        restoreBackupSelector?.setText(fileName, false)
        restoreBackupStatus?.apply {
            setTextColor(Color.rgb(87, 220, 190))
            text = "Backup selected: $fileName\nEnter its password and tap RESTORE."
        }
    }
    private var lastSessionAuthenticationAtMs = 0L
    // Internal non-binding offer authentication only; never authorizes a TX,
    // arbitrary message, secret export or external provider request.
    private var internalNexusUnlocked = false
    private val channelName = "space.kasvault/security"
    private val vaultAlias = "kaspire_secret_wrap_v4"
    private val preferencesName = "kaspire_native_v4"
    private val seedCiphertextKey = "seed_ciphertext"
    private val seedIvKey = "seed_iv"
    private val addressKey = "wallet_address"
    private val walletIdsKey = "wallet_ids_v1"
    private val activeWalletIdKey = "active_wallet_id_v1"
    private val pinSaltKey = "pin_salt_v1"
    private val pinHashKey = "pin_hash_v1"
    private val pinFailuresKey = "pin_failures_v1"
    private val pinLockedUntilKey = "pin_locked_until_v1"
    private val backupRelativePath = "${Environment.DIRECTORY_DOWNLOADS}/Kaspire-Backup/"
    private val bip39Words: List<String> by lazy {
        assets.open("bip39_english.txt").bufferedReader().use { reader ->
            reader.readText().split(Regex("\\s+")).filter { it.isNotEmpty() }
        }.also { check(it.size == 2048) { "Invalid embedded BIP-39 word list" } }
    }
    private val bip39WordSet: Set<String> by lazy { bip39Words.toHashSet() }

    override fun onCreate(savedInstanceState: Bundle?) {
        setIntent(genesisLinkIntent(intent))
        installTangemCrashRecorder()
        super.onCreate(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(genesisLinkIntent(intent) ?: intent)
    }

    // app_links handles VIEW, not text shares. Accept only the specific
    // public collection route; never forward other text or an external URI.
    private fun genesisLinkIntent(incoming: Intent?): Intent? {
        if (incoming?.action != Intent.ACTION_SEND || incoming.type != "text/plain") return incoming
        val text = try {
            incoming.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.trim()
        } catch (_: RuntimeException) {
            null
        }
        if (text == null || !Regex("https://kasgenesiszero[.]com/?#col/[0-9a-fA-F]{64}").matches(text)) {
            return incoming
        }
        return Intent(Intent.ACTION_VIEW, android.net.Uri.parse(text)).setFlags(incoming.flags)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val genesisCompiler = GenesisZeroOfflineCompiler(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "space.kaspire/genesis_zero")
            .setMethodCallHandler { call, result ->
                if (call.method != "inspect" || call.argument<String>("network") != "testnet-10") {
                    result.notImplemented()
                } else {
                    val json = call.argument<String>("publicBodies")
                    if (json == null) result.error("GENESIS_REQUEST", "Public bodies required.", null)
                    else genesisCompiler.verify(json, result)
                }
            }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName).setMethodCallHandler { call, result ->
            try {
                when (call.method) {
                    // Power settings belong to Android and must not wait on a ZKAS node request.
                    "zkasBatteryOptimized" -> result.success(ZkasBatterySettings.isOptimized(this))
                    "zkasOpenBatterySettings" -> result.success(ZkasBatterySettings.open(this))
                    "zkasIdentity", "zkasOpen", "zkasStatus", "zkasPrepare", "zkasSubmit", "zkasBackground", "zkasLeave", "zkasPayoutAccepted",
                    "zkasSwapJournalRead", "zkasSwapJournalWrite", "zkasRecheckHistory" ->
                        zkasCall(call, result)
                    "initializeVault" -> { ensureVaultKey(); migrateLegacyWallet(); result.success(null) }
                    "getTangemDiagnostic" -> result.success(tangemDiagnosticJson().toString())
                    "clearTangemDiagnostic" -> {
                        getSharedPreferences(TANGEM_DIAGNOSTIC_PREFERENCES, Context.MODE_PRIVATE)
                            .edit()
                            .clear()
                            .apply()
                        result.success(null)
                    }
                    "cancelTangemSession" -> {
                        tangemKaspaSession = null
                        tangemNfcControllerInstance?.stop()
                        result.success(null)
                    }
                    "isHardwareBacked" -> result.success(isHardwareBacked())
                    "startAndroidUpdate" -> result.success(appUpdater.start(
                        call.argument<String>("payload") ?: error("Missing update payload"),
                        call.argument<String>("signature") ?: error("Missing update signature")))
                    "androidUpdateStatus" -> result.success(appUpdater.status(call.argument<String>("token") ?: error("Missing update token")))
                    "cancelAndroidUpdate" -> { appUpdater.cancel(call.argument<String>("token") ?: error("Missing update token")); result.success(null) }
                    "installAndroidUpdate" -> appUpdater.install(call.argument<String>("token") ?: error("Missing update token")) { stage, error ->
                        if (error == null) result.success(stage) else result.error("UPDATE_ERROR", "Update verification or installation could not continue. Please retry.", null)
                    }
                    "verifyUpdateManifest" -> result.success(verifyUpdateManifest(
                        call.argument<String>("payload") ?: error("Missing update payload"),
                        call.argument<String>("signature") ?: error("Missing update signature"),
                    ))
                    "hasNativeWallet" -> result.success(hasNativeWallet(call.argument<String>("address")))
                    "getNativeAddress" -> result.success(activeWalletAddress())
                    "listWallets" -> result.success(listWalletsJson().toString())
                    "deriveDotkDeed" -> resultFromCore(
                        SecureCore.deriveDotkDeed(call.argument<String>("request") ?: error("Missing dot.k request")), result,
                    )
                    "describeDotkMarket" -> resultFromCore(
                        SecureCore.describeDotkMarket(call.argument<String>("request") ?: error("Missing marketplace request")), result,
                    )
                    "prepareKaspacomMarket" -> resultFromCore(
                        SecureCore.prepareKaspacomMarket(call.argument<String>("request") ?: error("Missing KaspaCom request")), result,
                    )
                    "prepareNftMarket" -> resultFromCore(
                        SecureCore.prepareNftMarket(call.argument<String>("request") ?: error("Missing NFT marketplace request")), result,
                    )
                    "prepareDotkMarket", "signDotkMarket" -> {
                        val request = call.argument<String>("request") ?: error("Missing marketplace request")
                        check(request.length <= 512 * 1024) { "Marketplace request is too large" }
                        val signing = call.method == "signDotkMarket"
                        val approved = if (signing) call.argument<String>("reviewHash") ?: error("Missing review hash") else ""
                        val walletId = activeWalletId()
                        if (signing) requireAuthorization(call, "signDotkMarket", approved)
                        Thread {
                            try {
                                val raw = SecureCore.prepareDotkMarket(request)
                                val prepared = parseCore(raw)
                                if (signing) check(prepared.getString("reviewHash") == approved) { "Marketplace review changed" }
                                DotkMarketNode.verify(prepared)
                                runOnUiThread {
                                    try {
                                        check(activeWalletId() == walletId) { "Wallet changed; review again" }
                                        if (signing) {
                                            withDecryptedSecret(JSONObject(request).getString("sender")) { secret ->
                                                resultFromCore(SecureCore.signDotkMarket(secret, request, approved), result)
                                            }
                                        } else resultPreparedFromCore(raw, "signDotkMarket", result)
                                    } catch (error: Exception) {
                                        result.error("MARKETPLACE_ERROR", error.message, null)
                                    }
                                }
                            } catch (error: Exception) {
                                runOnUiThread { result.error("MARKETPLACE_ERROR", error.message, null) }
                            }
                        }.start()
                    }
                    "deriveAddresses" -> {
                        val raw = withDecryptedSecret { secret ->
                            SecureCore.deriveAddresses(
                                secret,
                                call.argument<Int>("coinType") ?: error("Missing coin type"),
                                call.argument<Int>("account") ?: 0,
                                call.argument<Int>("change") ?: error("Missing change branch"),
                                call.argument<Int>("start") ?: error("Missing start index"),
                                call.argument<Int>("count") ?: error("Missing address count")
                            )
                        }
                        resultFromCoreArray(raw, result)
                    }
                    "hiddenKasState" -> result.success(hiddenKasStore.load().toString())
                    "deriveHiddenKas" -> result.success(hiddenKasStore.derive(
                        call.argument<Int>("branch") ?: error("Missing branch"),
                        call.argument<Int>("start") ?: error("Missing index"),
                        call.argument<Int>("count") ?: error("Missing count")
                    ).toString())
                    "issueHiddenKas" -> result.success(hiddenKasStore.issue(call.argument<Int>("branch") ?: error("Missing branch")).toString())
                    "observeHiddenKas" -> result.success(hiddenKasStore.observe(JSONArray(call.argument<String>("used") ?: "[]")).toString())
                    "prepareHiddenKas" -> resultPreparedFromCore(hiddenKasStore.prepare(call.argument<String>("request") ?: error("Missing request")), "signHiddenKas", result)
                    "signHiddenKas" -> {
                        val hash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signHiddenKas", hash)
                        result.success(hiddenKasStore.sign(call.argument<String>("request") ?: error("Missing request"), hash))
                    }
                    "confirmHiddenKas" -> {
                        val id = call.argument<String>("transactionId") ?: error("Missing transaction id")
                        check(id.matches(Regex("[0-9a-f]{64}"))) { "Invalid transaction id" }
                        val owner = activeWalletId() ?: error("No wallet")
                        Thread {
                            try {
                                val connection = java.net.URL("https://kaspire.kaslab.space/api/local-node/transactions/$id").openConnection() as java.net.HttpURLConnection
                                val confirmed = try {
                                    connection.connectTimeout = 5000; connection.readTimeout = 5000
                                    connection.instanceFollowRedirects = false
                                    check(connection.responseCode == 200) { "Confirmation unavailable. Saved transaction retained." }
                                    val text = connection.inputStream.bufferedReader().use { it.readText() }
                                    check(text.length <= 1024 * 1024) { "Confirmation too large" }
                                    val tx = JSONObject(text)
                                    tx.optBoolean("is_accepted", false) && tx.optString("transaction_id") == id
                                } finally { connection.disconnect() }
                                check(confirmed) { "Awaiting node confirmation. Saved transaction retained." }
                                runOnUiThread {
                                    try { hiddenKasStore.confirm(id, owner); result.success(null) }
                                    catch (e: Exception) { result.error("SECURITY_ERROR", e.message, null) }
                                }
                            } catch (e: Exception) { runOnUiThread { result.error("CONFIRMATION_PENDING", e.message, null) } }
                        }.start()
                    }
                    "deriveEvmAddress" -> resultFromCore(
                        withDecryptedSecret { SecureCore.deriveEvmAddress(it) },
                        result,
                    )
                    "registerHdAddresses" -> {
                        registerHdAddresses(call.argument<String>("addresses") ?: error("Missing addresses"),
                            call.argument<Boolean>("allowRemoval") == true)
                        result.success(null)
                    }
                    "selectWallet" -> {
                        selectWallet(call.argument<String>("walletId") ?: error("Missing wallet id"))
                        result.success(null)
                    }
                    "renameWallet" -> {
                        renameWallet(
                            call.argument<String>("walletId") ?: error("Missing wallet id"),
                            call.argument<String>("name") ?: error("Missing wallet name")
                        )
                        result.success(null)
                    }
                    "hasPin" -> result.success(hasPin())
                    "setInternalNexusUnlocked" -> {
                        internalNexusUnlocked = call.argument<Boolean>("enabled") == true
                        if (!internalNexusUnlocked) { vaultOpeningEpoch++; vaultOpenings.clear() }
                        result.success(null)
                    }
                    "authorizeOperation", "authorizeKaspacomOperation" -> authorizeOperation(
                        call.argument<String>("operation") ?: error("Missing operation"),
                        call.argument<String>("binding") ?: error("Missing operation binding"),
                        call.argument<Int>("sessionMinutes") ?: 0,
                        result,
                        call.argument<List<Int>>("dialogColors"),
                        call.method == "authorizeKaspacomOperation",
                    )
                    "verifyPin" -> verifyPinDialog(call.argument<String>("reason") ?: "Authorize Kaspire", result)
                    "saveVaultRecovery" -> {
                        val fileName = call.argument<String>("fileName") ?: error("Missing recovery filename")
                        val json = call.argument<String>("json") ?: error("Missing recovery metadata")
                        check(fileName.matches(Regex("kascoven-(time_lock|dead_man_switch)-[a-z0-9-]{1,160}\\.json")) &&
                            json.toByteArray(Charsets.UTF_8).size <= 512 * 1024) { "Invalid recovery filename or size" }
                        val record = JSONObject(json)
                        check(record.optString("protocol") == "kascoven-vault-recovery-v1" &&
                            record.optString("network") == "kaspa-mainnet" &&
                            record.optString("type") in setOf("time_lock", "dead_man_switch") &&
                            fileName.startsWith("kascoven-${record.getString("type")}-") &&
                            record.optString("vaultAddress").matches(Regex("kaspa:[a-z0-9]{40,80}"))) {
                            "Unsupported Vault recovery metadata"
                        }
                        result.success(saveBackup(fileName, json,
                            "${Environment.DIRECTORY_DOWNLOADS}/Kaspire-Vault-Recovery/").toString())
                    }
                    "configurePin" -> configurePinDialog(result)
                    "removePin" -> { clearPin(); result.success(null) }
                    "createWallet" -> createWallet(result)
                    "importWallet" -> importWallet(result)
                    "importPrivateKey" -> importPrivateKey(result)
                    "exportPrivateKey" -> {
                        val address = call.argument<String>("address") ?: error("Missing export address")
                        val id = activeWalletId() ?: error("No active signing wallet")
                        check(controlsAddress(id, address)) {
                            "The active wallet does not control the requested export address"
                        }
                        requireAuthorization(call, "exportPrivateKey", address)
                        exportPrivateKey(address, result)
                    }
                    "publicKey" -> {
                        val address = call.argument<String>("address") ?: error("Missing address")
                        val id = activeWalletId() ?: error("No active signing wallet")
                        check(controlsAddress(id, address)) {
                            "The active wallet does not control the requested public key"
                        }
                        resultFromCore(
                            withDecryptedSecret(address) { SecureCore.publicKey(it) },
                            result,
                        )
                    }
                    "exportPrivateKeys" -> {
                        val address = call.argument<String>("address") ?: error("Missing export address")
                        val id = activeWalletId() ?: error("No active signing wallet")
                        check(controlsAddress(id, address)) { "The active wallet does not control the requested export address" }
                        requireAuthorization(call, "exportPrivateKey", address)
                        exportPrivateKeys(address, result)
                    }
                    "exportRecoveryPhrase" -> {
                        requireAuthorization(call, "exportRecoveryPhrase", activeWalletAddress() ?: "")
                        exportRecoveryPhrase(result)
                    }
                    "exportEncryptedBackup" -> {
                        requireAuthorization(call, "exportEncryptedBackup", activeWalletAddress() ?: "")
                        exportEncryptedBackup(result)
                    }
                    "restoreEncryptedBackup" -> restoreEncryptedBackup(result)
                    "deleteWallet" -> {
                        val walletId = call.argument<String>("walletId") ?: activeWalletId()
                        requireAuthorization(call, "deleteWallet", walletId ?: "")
                        deleteWallet(walletId)
                        result.success(null)
                    }
                    "prepareTransaction" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(
                            SecureCore.prepareTransaction(request),
                            "signTransaction",
                            result,
                        )
                    }
                    "otsSupported" -> result.success(OtsTn10Core.available)
                    "otsRead", "otsDraft", "otsPrepareFunding", "otsSignFunding",
                    "otsReviewWithdrawal", "otsSignWithdrawal", "otsSaved" -> {
                        check(call.argument<String>("network") == OtsTn10Vault.NETWORK) {
                            "OTS Vault is restricted to Kaspa Testnet 10"
                        }
                        check(OtsTn10Core.available && internalNexusUnlocked &&
                            lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                            "Open and unlock the TN10 test wallet first"
                        }
                        val address = call.argument<String>("owner") ?: error("Missing TN10 account")
                        val id = activeWalletId() ?: error("No active signing wallet")
                        check(address.startsWith("kaspatest:") && controlsAddress(id, address)) {
                            "A locally controlled TN10 account is required"
                        }
                        val vault = OtsTn10Vault(this, address)
                        when (call.method) {
                            "otsRead" -> result.success(vault.summary()?.toString())
                            "otsDraft" -> result.success(vault.draft((call.argument<Number>("amount") ?: error("Missing amount")).toLong()).toString())
                            "otsPrepareFunding", "otsSignFunding" -> {
                                val request = vault.fundingRequest(call.argument<String>("utxos") ?: error("Missing TN10 UTXOs"),
                                    call.argument<Double>("feeRate") ?: error("Missing fee rate"))
                                if (call.method == "otsPrepareFunding") {
                                    resultPreparedFromCore(SecureCore.prepareTransaction(request), "otsSignFunding", result)
                                } else {
                                    val hash = call.argument<String>("reviewHash") ?: error("Missing funding review")
                                    requireAuthorization(call, "otsSignFunding", hash)
                                    val signed = withDecryptedSecret(address) { SecureCore.signTransaction(it, request, hash) }
                                    result.success(vault.recordFunding(parseCore(signed)).toString())
                                }
                            }
                            "otsReviewWithdrawal" -> {
                                val review = vault.review(call.argument<String>("utxos") ?: error("Missing TN10 UTXO"))
                                synchronized(authorizationLock) {
                                    val now = System.currentTimeMillis()
                                    nativeReviewSummaries.entries.removeIf { it.value.expiresAt <= now }
                                    val message = "TN10 OTS Vault · Full withdrawal\n" +
                                        "To: ${review.getString("destination")}\n" +
                                        "Receive ${review.getLong("amountSompi")} sompi\n" +
                                        "Network fee ${review.getLong("feeSompi")} sompi\n" +
                                        "This consumes the device-only key. A retry can only resend this exact payment."
                                    nativeReviewSummaries[review.getString("reviewHash")] =
                                        NativeReviewSummary("otsSignWithdrawal", message, now + 5 * 60_000L, false)
                                }
                                result.success(review.toString())
                            }
                            "otsSignWithdrawal" -> {
                                val hash = call.argument<String>("reviewHash") ?: error("Missing payout review")
                                requireAuthorization(call, "otsSignWithdrawal", hash)
                                result.success(vault.withdraw(
                                    call.argument<String>("utxos") ?: error("Missing TN10 UTXO"), hash).toString())
                            }
                            "otsSaved" -> result.success(vault.saved().toString())
                        }
                    }
                    "prepareKaspacomCommit" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val operation = call.argument<String>("operation") ?: error("Missing listing operation")
                        val inscription = JSONObject(operation)
                        requireKaspacomListing(inscription)
                        val plan = parseCore(SecureCore.prepareInscription(operation))
                        val payment = JSONObject(request)
                        check(payment.getString("sender") == inscription.getString("sender") &&
                            payment.getString("recipient") == plan.getString("commitAddress") &&
                            payment.getLong("amountSompi") == plan.getLong("commitAmountSompi") &&
                            !payment.optBoolean("sendAll")) { "KaspaCom commit differs from rebuilt listing" }
                        resultPreparedFromCore(SecureCore.prepareTransaction(request), "signTransaction", result, true)
                    }
                    "prepareEvmTransaction" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(
                            SecureCore.prepareEvmTransaction(request),
                            "signEvmTransaction",
                            result,
                        )
                    }
                    "signEvmTransaction" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signEvmTransaction", reviewHash)
                        val data = JSONObject(request)
                        val journal = loadEvmProviderJournal()
                        val binding = data.optJSONObject("providerBinding")
                        if (binding != null) {
                            check(binding.getString("key").matches(Regex("[0-9a-f]{64}")) &&
                                binding.getString("digest").matches(Regex("[0-9a-f]{64}"))) { "Invalid dApp request binding" }
                        }
                        for (i in 0 until journal.length()) {
                            val old = journal.getJSONObject(i)
                            val prior = old.getJSONObject("request")
                            check(binding == null || prior.optJSONObject("providerBinding")?.optString("key") != binding.getString("key")) {
                                "This dApp request already has a saved signature. Recover the original transaction."
                            }
                            check(old.optBoolean("completed") || prior.getLong("chainId") != data.getLong("chainId") ||
                                !prior.getString("from").equals(data.getString("from"), true)) {
                                "A signed L2 payment is unresolved. Recover its original bytes before creating another payment."
                            }
                        }
                        val signedRaw = withDecryptedSecret {
                                SecureCore.signEvmTransaction(it, request, reviewHash)
                            }
                        val signed = parseCore(signedRaw)
                        check(journal.length() < 2000) { "Saved L2 payment journal is full. Existing transactions were preserved." }
                        if (binding == null) data.put("walletAddress", activeWalletAddress())
                        journal.put(JSONObject().put("request", data).put("signed", signed).put("completed", false))
                        saveEvmProviderJournal(journal) // EVERY payment is durable BEFORE bytes leave native code.
                        result.success(signed.toString())
                    }
                    "loadEvmProviderJournal" -> result.success(loadEvmProviderJournal().toString())
                    "authorizedEvmProviderPayment" -> {
                        val hash = call.argument<String>("hash") ?: error("Missing hash")
                        val saved = loadEvmProviderJournal()
                        val row = (0 until saved.length()).map {
                            saved.getJSONObject(it)
                        }.find { it.getJSONObject("signed").getString("transactionHash").equals(hash, true) }
                            ?: error("Saved L2 transaction not found")
                        check(!row.optBoolean("completed")) { "This L2 payment already has a mined receipt" }
                        val prepared = parseCore(SecureCore.prepareEvmTransaction(row.getJSONObject("request").toString()))
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        check(prepared.getString("reviewHash") == reviewHash) { "Saved payment differs from reviewed transaction" }
                        requireAuthorization(call, "signEvmTransaction", reviewHash)
                        // This path never signs: it releases only the immutable, previously saved bytes.
                        result.success(row.getJSONObject("signed").toString())
                    }
                    "completeEvmProviderPayment" -> {
                        val hash = call.argument<String>("hash") ?: error("Missing hash")
                        val receipt = JSONObject(call.argument<String>("receipt") ?: error("Missing receipt"))
                        check(receipt.getString("transactionHash").equals(hash, true) &&
                            receipt.getString("blockHash").matches(Regex("0x[0-9a-fA-F]{64}")) &&
                            receipt.getString("blockNumber").matches(Regex("0x[0-9a-fA-F]+")) &&
                            receipt.getString("status").matches(Regex("0x0*[01]"))) { "Invalid exact L2 receipt" }
                        val list = loadEvmProviderJournal()
                        val row = (0 until list.length()).map { list.getJSONObject(it) }.find {
                            it.getJSONObject("signed").getString("transactionHash").equals(hash, true)
                        } ?: error("Saved L2 transaction not found")
                        row.put("completed", true).put("receipt", receipt)
                        saveEvmProviderJournal(list); result.success(null)
                    }
                    "prepareWyrmGenesis" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(
                            SecureCore.prepareWyrmGenesis(request),
                            "signWyrmGenesis",
                            result,
                        )
                    }
                    "protectVaultTerms" -> {
                        val terms = JSONObject(call.argument<String>("terms") ?: error("Missing vault terms"))
                        check(terms.getString("kind") == "timeLock" && !terms.has("openingHash")) { "Invalid protected vault request" }
                        val id = activeWalletId() ?: error("No active wallet")
                        check(controlsAddress(id, terms.getString("owner"))) { "Wallet does not own this vault" }
                        val commitment = vaultOpenings.create(id, terms.getString("instance"))
                        android.os.Handler(mainLooper).postDelayed({ vaultOpenings.forgetDraft(commitment) }, 600_001)
                        terms.put("openingHash", commitment)
                        parseCore(SecureCore.describeCovenantVault(terms.toString()))
                        result.success(terms.toString())
                    }
                    "unlockVaultOpening" -> {
                        val request = call.argument<String>("request") ?: error("Missing vault request")
                        val review = parseCore(SecureCore.prepareCovenantVault(request))
                        check(review.getString("reviewHash") == call.argument<String>("reviewHash")) { "Vault review changed" }
                        check(review.getString("action") == "release") { "Only protected time locks need an opening key" }
                        val record = review.getJSONObject("record")
                        val file = loadVaultOpeningFiles().optString(record.getString("covenantId"))
                        check(file.isNotEmpty()) { "Import this vault's encrypted opening file first. The wallet seed alone cannot open it." }
                        vaultRecoveryDialog(file, false, call.argument<List<Int>>("dialogColors"), result, request, review.getString("reviewHash"))
                    }
                    "discardVaultOpening" -> { vaultOpenings.discard(call.argument<String>("openingToken")); result.success(null) }
                    "prepareCovenantVault" -> resultPreparedFromCore(
                        SecureCore.prepareCovenantVault(call.argument<String>("request") ?: error("Missing request")),
                        "signCovenantVault", result,
                    )
                    "describeCovenantVault" -> resultFromCore(
                        SecureCore.describeCovenantVault(call.argument<String>("terms") ?: error("Missing vault terms")), result,
                    )
                    "signCovenantVault" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val hash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signCovenantVault", hash)
                        val data = JSONObject(request)
                        val sender = data.getString("sender")
                        check(controlsAddress(activeWalletId() ?: error("No active wallet"), sender)) { "The active wallet does not control this vault action address" }
                        val isProtected = data.getJSONObject("terms").has("openingHash")
                        if (isProtected && data.getString("action") == "create") {
                            val record = parseCore(SecureCore.prepareCovenantVault(request)).getJSONObject("record")
                            check(loadVaultOpeningFiles().has(record.getString("covenantId"))) { "Save the mandatory encrypted opening file before funding this vault" }
                        }
                        if (isProtected && data.getString("action") == "release") {
                            val opening = vaultOpenings.take(call.argument<String>("openingToken"), activeWalletId()!!, hash)
                            try {
                                resultFromCore(withDecryptedSecret(sender) { SecureCore.signProtectedVault(it, request, hash, opening) }, result)
                            } finally { opening.fill(0) }
                        } else resultFromCore(withDecryptedSecret(sender) { SecureCore.signCovenantVault(it, request, hash) }, result)
                    }
                    "validateVaultRecord" -> resultFromCore(
                        SecureCore.validateVaultRecord(call.argument<String>("record") ?: error("Missing vault")), result,
                    )
                    "loadCovenantVaults" -> result.success(loadCovenantVaults().toString())
                    "saveCovenantVaults" -> {
                        saveCovenantVaults(call.argument<String>("catalog") ?: error("Missing catalog"))
                        result.success(null)
                    }
                    "exportVaultRecovery" -> {
                        val record = parseCore(SecureCore.validateVaultRecord(call.argument<String>("record") ?: error("Missing vault")))
                        val file = loadVaultOpeningFiles().optString(record.getString("covenantId"))
                        if (file.isNotEmpty()) result.success(saveVaultFile(record, file))
                        else if (record.getJSONObject("terms").getString("kind") == "deadManSwitch") result.success(saveVaultFile(record, record.toString()))
                        else vaultRecoveryDialog(record.toString(), true, call.argument<List<Int>>("dialogColors"), result)
                    }
                    "importVaultRecovery" -> {
                        check(pendingVaultImport == null) { "Recovery picker is already open" }
                        pendingVaultImport = Pair(call.argument<List<Int>>("dialogColors"), result)
                        vaultRecoveryPicker.launch(arrayOf("application/json", "text/plain", "application/octet-stream"))
                    }
                    "signWyrmGenesis" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signWyrmGenesis", reviewHash)
                        resultFromCore(withDecryptedSecret(JSONObject(request).getString("sender")) {
                            SecureCore.signWyrmGenesis(it, request, reviewHash)
                        }, result)
                    }
                    "prepareWyrmTransition" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(
                            SecureCore.prepareWyrmTransition(request),
                            "signWyrmTransition",
                            result,
                        )
                    }
                    "signWyrmTransition" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signWyrmTransition", reviewHash)
                        resultFromCore(withDecryptedSecret(JSONObject(request).getString("sender")) {
                            SecureCore.signWyrmTransition(it, request, reviewHash)
                        }, result)
                    }
                    "prepareKcc20Transfer" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(
                            SecureCore.prepareKcc20Transfer(request),
                            "signKcc20Transfer",
                            result,
                        )
                    }
                    "prepareKronTransfer" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultFromCore(SecureCore.prepareKronTransfer(request), result)
                    }
                    "prepareKcc20Plan" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(SecureCore.prepareKcc20Plan(request), "signKcc20Plan", result)
                    }
                    "signKcc20Plan" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signKcc20Plan", reviewHash)
                        resultFromCore(withDecryptedSecret(JSONObject(request).getString("sender")) {
                            SecureCore.signKcc20Plan(it, request, reviewHash)
                        }, result)
                    }
                    "prepareInscription" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultFromCore(SecureCore.prepareInscription(request), result)
                    }
                    "scanTangemKaspa" -> scanTangemKaspa(result)
                    "signTangemHashes" -> signTangemHashes(
                        call.argument<List<String>>("hashes") ?: error("Missing Tangem hashes"),
                        call.argument<String>("address") ?: error("Missing Tangem address"),
                        result,
                    )
                    "prepareTangemCommit" -> {
                        val request = call.argument<String>("request") ?: error("Missing Tangem commit request")
                        resultFromCore(SecureCore.prepareTangemCommit(request), result)
                    }
                    "finalizeTangemCommit" -> {
                        val request = call.argument<String>("request") ?: error("Missing Tangem commit request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing Tangem review hash")
                        val signatures = call.argument<String>("signatures") ?: error("Missing Tangem signatures")
                        resultFromCore(SecureCore.finalizeTangemCommit(request, reviewHash, signatures), result)
                    }
                    "prepareTangemReveal" -> {
                        val request = call.argument<String>("request") ?: error("Missing Tangem reveal request")
                        resultFromCore(SecureCore.prepareTangemReveal(request), result)
                    }
                    "finalizeTangemReveal" -> {
                        val request = call.argument<String>("request") ?: error("Missing Tangem reveal request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing Tangem review hash")
                        val signatures = call.argument<String>("signatures") ?: error("Missing Tangem signatures")
                        resultFromCore(SecureCore.finalizeTangemReveal(request, reviewHash, signatures), result)
                    }
                    "prepareReveal", "prepareKaspacomReveal" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val inApp = call.method == "prepareKaspacomReveal"
                        if (inApp) requireKaspacomListing(JSONObject(request).getJSONObject("operation"))
                        resultPreparedFromCore(
                            SecureCore.prepareReveal(request),
                            "signReveal",
                            result,
                            inApp,
                        )
                    }
                    "preparePolicyTransaction" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(
                            SecureCore.preparePolicyTransaction(request),
                            "signPolicyTransaction",
                            result,
                        )
                    }
                    "describeTrestly" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultFromCore(SecureCore.describeTrestly(request), result)
                    }
                    "prepareTrestly" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        resultPreparedFromCore(SecureCore.prepareTrestly(request), "signTrestly", result)
                    }
                    "signTrestly" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val hash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signTrestly", hash)
                        resultFromCore(withDecryptedSecret(JSONObject(request).getString("sender")) {
                            SecureCore.signTrestly(it, request, hash)
                        }, result)
                    }
                    "preparePskt", "prepareKaspacomPskt" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val raw = SecureCore.preparePskt(request)
                        val inApp = call.method == "prepareKaspacomPskt"
                        if (inApp) check(parseCore(raw).optString("profile") == "kaspacom-market-v1") {
                            "Only locally validated KaspaCom PSKTs support in-app marketplace review"
                        }
                        resultPreparedFromCore(
                            raw,
                            "signPskt",
                            result,
                            inApp,
                        )
                    }
                    "signPskt" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signPskt", reviewHash)
                        resultFromCore(
                            withDecryptedSecret(JSONObject(request).getString("sender")) {
                                SecureCore.signPskt(it, request, reviewHash)
                            },
                            result,
                        )
                    }
                    "signPolicyTransaction" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signPolicyTransaction", reviewHash)
                        resultFromCore(
                            withDecryptedSecret(JSONObject(request).getString("sender")) {
                                SecureCore.signPolicyTransaction(it, request, reviewHash)
                            },
                            result,
                        )
                    }
                    "signReveal" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signReveal", reviewHash)
                        val sender = JSONObject(request).getJSONObject("operation").getString("sender")
                        resultFromCore(withDecryptedSecret(sender) {
                            SecureCore.signReveal(it, request, reviewHash)
                        }, result)
                    }
                    "signTransaction" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signTransaction", reviewHash)
                        val requestObject = JSONObject(request)
                        val walletAddress = requestObject.optString(
                            "walletAddress",
                            requestObject.getString("sender"),
                        )
                        val signers = requestObject.optJSONArray("signers")
                        val secretAddress = if (signers != null && signers.length() > 0) {
                            val activeId = activeWalletId() ?: error("No active signing wallet")
                            check(controlsAddress(activeId, walletAddress)) {
                                "The active wallet does not control this HD account"
                            }
                            for (index in 0 until signers.length()) {
                                val signer = signers.getJSONObject(index)
                                val address = signer.getString("address")
                                val path = signer.getString("derivationPath")
                                check(controlsAddress(activeId, address) && hdPath(activeId, address) == path) {
                                    "HD account signer metadata does not match the encrypted wallet"
                                }
                            }
                            null
                        } else {
                            walletAddress
                        }
                        withDecryptedSecret(secretAddress) { secret ->
                            resultFromCore(
                                SecureCore.signTransaction(secret, request, reviewHash),
                                result,
                            )
                        }
                    }
                    "signKcc20Transfer" -> {
                        val request = call.argument<String>("request") ?: error("Missing request")
                        val reviewHash = call.argument<String>("reviewHash") ?: error("Missing review hash")
                        requireAuthorization(call, "signKcc20Transfer", reviewHash)
                        resultFromCore(withDecryptedSecret(JSONObject(request).getString("sender")) {
                            SecureCore.signKcc20Transfer(it, request, reviewHash)
                        }, result)
                    }
                    "signPersonalMessage", "signInternalNexusChallenge" -> {
                        val address = call.argument<String>("address") ?: error("Missing address")
                        val message = call.argument<String>("message") ?: error("Missing message")
                        if (call.method == "signInternalNexusChallenge") {
                            check(internalNexusUnlocked && lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) { "Open and unlock Kaspire first" }
                            check(validInternalNexusBinding("$address\u0000$message")) { "Invalid internal offer authentication" }
                        } else {
                            requireAuthorization(call, call.method, "$address\u0000$message")
                        }
                        resultFromCore(withDecryptedSecret(address) {
                            SecureCore.signPersonalMessage(it, address, message)
                        }, result)
                    }
                    else -> result.notImplemented()
                }
            } catch (error: Exception) {
                result.error("SECURITY_ERROR", "${error.javaClass.simpleName}: ${error.message ?: "Native vault operation failed"}", null)
            }
        }
    }

    private fun scanTangemKaspa(result: MethodChannel.Result) {
        tangemKaspaSession = null
        tangemAttestationWarning = null
        tangemPolicyFailure = null
        tangemDiagnostic("scan-requested", clearCrash = true)
        beginTangemNfcSession()
        tangemDiagnostic("calling-tangem-scan")
        tangemSdk.scanCard { scan ->
            when (scan) {
                is CompletionResult.Success -> {
                    tangemDiagnostic("card-scan-success")
                    val card = scan.data
                    val wallet = card.wallets.firstOrNull { it.curve == EllipticCurve.Secp256k1 }
                    if (wallet == null) {
                        endTangemNfcSession()
                        result.error(
                            "TANGEM_UNSUPPORTED",
                            "This Tangem card has no secp256k1 wallet.",
                            null,
                        )
                        return@scanCard
                    }
                    try {
                        val rootPublicKey = wallet.publicKey
                        val derivedPublicKey = wallet.derivedKeys[tangemKaspaPath]?.publicKey
                        val publicKey = derivedPublicKey ?: rootPublicKey
                        val path = tangemKaspaPath.takeIf { derivedPublicKey != null }
                        val address = parseCore(
                            SecureCore.tangemAddress(publicKey.toHex()),
                        ).getString("address")
                        tangemKaspaSession = TangemKaspaSession(
                            cardId = card.cardId,
                            rootPublicKey = rootPublicKey.copyOf(),
                            kaspaPublicKey = publicKey.copyOf(),
                            address = address,
                            derivationPath = path,
                        )
                        endTangemNfcSession()
                        tangemDiagnostic("scan-complete")
                        result.success(
                            JSONObject()
                                .put("address", address)
                                .put("publicKeyHex", publicKey.toHex())
                                .put("derivationPath", path?.rawPath ?: "Tangem root key")
                                .put("cardIdSuffix", card.cardId.takeLast(4))
                                .put("attestationWarning", tangemAttestationWarning ?: "")
                                .toString(),
                        )
                    } catch (error: Exception) {
                        tangemDiagnostic("address-derivation-failed: ${error.javaClass.simpleName}")
                        tangemKaspaSession = null
                        endTangemNfcSession()
                        result.error(
                            "TANGEM_ADDRESS",
                            error.message ?: "Could not derive the Tangem Kaspa address.",
                            null,
                        )
                    }
                }
                is CompletionResult.Failure -> {
                    tangemDiagnostic("scan-failed: ${scan.error.javaClass.simpleName}")
                    endTangemNfcSession()
                    result.error(
                        "TANGEM_SCAN",
                        tangemPolicyFailure ?: tangemError(scan.error),
                        null,
                    )
                }
            }
        }
    }

    private fun signTangemHashes(
        hashes: List<String>,
        expectedAddress: String,
        result: MethodChannel.Result,
    ) {
        val session = tangemKaspaSession
        if (session == null || session.address != expectedAddress) {
            result.error(
                "TANGEM_SESSION",
                "Scan the Tangem card that controls this address before signing.",
                null,
            )
            return
        }
        val decoded = try {
            require(hashes.isNotEmpty() && hashes.size <= 80) { "Invalid Tangem hash count" }
            hashes.map { hash ->
                require(hash.length == 64 && hash.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) {
                    "Tangem accepts only 32-byte Kaspa signing hashes"
                }
                hash.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            }.toTypedArray()
        } catch (error: Exception) {
            result.error("TANGEM_HASH", error.message ?: "Invalid Tangem signing hashes.", null)
            return
        }
        beginTangemNfcSession()
        // A Tangem SignCommand accepts at most ten hashes. Keep the transaction
        // input order intact while signing fragmented wallets in bounded NFC
        // sessions; the Rust core verifies every returned signature afterward.
        val chunks = decoded.toList().chunked(10).map { it.toTypedArray() }
        val signatures = mutableListOf<String>()
        fun signChunk(index: Int) {
            if (index == chunks.size) {
                endTangemNfcSession()
                result.success(JSONArray(signatures).toString())
                return
            }
            tangemSdk.sign(
                chunks[index],
                session.rootPublicKey,
                session.cardId,
                session.derivationPath,
            ) { signed ->
                when (signed) {
                    is CompletionResult.Success -> {
                        if (signed.data.signatures.size != chunks[index].size) {
                            endTangemNfcSession()
                            result.error(
                                "TANGEM_SIGN",
                                "Tangem returned the wrong number of signatures.",
                                null,
                            )
                            return@sign
                        }
                        signatures.addAll(signed.data.signatures.map { it.toHex() })
                        signChunk(index + 1)
                    }
                    is CompletionResult.Failure -> {
                        endTangemNfcSession()
                        result.error(
                            "TANGEM_SIGN",
                            tangemError(signed.error),
                            null,
                        )
                    }
                }
            }
        }
        signChunk(0)
    }

    private fun beginTangemNfcSession() {
        runOnUiThread {
            tangemNfcController.claimReaderMode()
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            tangemDiagnostic("nfc-session-bound")
        }
    }

    private fun endTangemNfcSession() {
        runOnUiThread {
            tangemNfcControllerInstance?.releaseReaderMode()
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onStop() {
        internalNexusUnlocked = false
        vaultOpeningEpoch++
        vaultOpenings.clear()
        // Some phones launch the installed Tangem application when its card is
        // presented, even while Kaspire has requested Reader Mode. Do not turn
        // that transient focus loss into UserCancelled: preserve the Tangem
        // coroutine and restore Reader Mode when Kaspire resumes.
        tangemNfcControllerInstance?.suspendForBackground()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        tangemNfcControllerInstance?.resumeInForeground()
    }

    private fun tangemDiagnostic(stage: String, clearCrash: Boolean = false) {
        val editor = getSharedPreferences(TANGEM_DIAGNOSTIC_PREFERENCES, Context.MODE_PRIVATE)
            .edit()
            .putString("stage", stage)
            .putLong("updatedAt", System.currentTimeMillis())
        if (clearCrash) editor.remove("crash")
        editor.commit()
    }

    private fun tangemDiagnosticJson(): JSONObject {
        val preferences =
            getSharedPreferences(TANGEM_DIAGNOSTIC_PREFERENCES, Context.MODE_PRIVATE)
        return JSONObject()
            .put("stage", preferences.getString("stage", "not-started"))
            .put("updatedAt", preferences.getLong("updatedAt", 0L))
            .put("crash", preferences.getString("crash", ""))
    }

    private fun installTangemCrashRecorder() {
        if (crashHandlerInstalled) return
        synchronized(MainActivity::class.java) {
            if (crashHandlerInstalled) return
            val context = applicationContext
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, error ->
                val trace = android.util.Log.getStackTraceString(error).take(12_000)
                context.getSharedPreferences(TANGEM_DIAGNOSTIC_PREFERENCES, Context.MODE_PRIVATE)
                    .edit()
                    .putString("crash", "${thread.name}: $trace")
                    .putLong("updatedAt", System.currentTimeMillis())
                    .commit()
                if (previous != null) {
                    previous.uncaughtException(thread, error)
                } else {
                    Process.killProcess(Process.myPid())
                }
            }
            crashHandlerInstalled = true
        }
    }

    private fun ByteArray.toHex(): String = joinToString(separator = "") { "%02x".format(it) }

    private fun tangemError(error: Throwable): String {
        if (error is TangemError) {
            val details = listOfNotNull(
                error.customMessage.takeIf { it.isNotBlank() && it != "empty" },
                error.cause?.message?.takeIf { it.isNotBlank() },
                error.message?.takeIf {
                    it.isNotBlank() && it != error.code.toString()
                },
            ).distinct()
            return buildString {
                append(error.javaClass.simpleName)
                append(" (Tangem code ")
                append(error.code)
                append(')')
                if (details.isNotEmpty()) append(": ${details.joinToString(" · ")}")
            }
        }
        return error.message?.takeIf { it.isNotBlank() }
            ?: "Tangem NFC operation failed (${error.javaClass.simpleName})."
    }

    /**
     * Minimal foreground-only Android transport for Tangem's low-level
     * NfcReader. Kaspire owns Reader Mode directly, so Android cannot dispatch
     * the card to another installed application and no Tangem Activity,
     * lifecycle observer or broadcast receiver is involved.
     */
    private class KaspireTangemNfcController(
        private val activity: MainActivity,
        private val diagnostic: (String) -> Unit,
    ) : NfcAdapter.ReaderCallback, ReadingActiveListener {
        val reader = NfcReader()
        private val adapter: NfcAdapter? = NfcAdapter.getDefaultAdapter(activity)

        @Volatile
        private var sessionClaimed = false

        @Volatile
        override var readingIsActive: Boolean = false
            set(value) {
                field = value
                diagnostic(if (value) "reader-mode-requested" else "reader-mode-stopped")
                activity.runOnUiThread {
                    if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                    try {
                        if (value) {
                            sessionClaimed = true
                            enableReaderMode()
                        } else {
                            // Tangem pauses CardReader while requesting an
                            // access code. Reader Mode must stay claimed during
                            // that pause; otherwise Android immediately routes
                            // the still-present card to the Tangem application.
                            diagnostic("reader-protocol-paused-mode-retained")
                        }
                    } catch (error: Throwable) {
                        diagnostic("reader-mode-error: ${error.javaClass.simpleName}: ${error.message}")
                        throw error
                    }
                }
            }

        init {
            bind()
        }

        fun bind() {
            reader.listener = this
            diagnostic("reader-bound")
        }

        fun claimReaderMode() {
            sessionClaimed = true
            bind()
            activity.runOnUiThread {
                if (!activity.isFinishing && !activity.isDestroyed) {
                    enableReaderMode()
                }
            }
        }

        fun releaseReaderMode() {
            sessionClaimed = false
            activity.runOnUiThread {
                runCatching { adapter?.disableReaderMode(activity) }
                diagnostic("reader-mode-released")
            }
        }

        private fun enableReaderMode() {
            adapter?.disableReaderMode(activity)
            adapter?.enableReaderMode(
                activity,
                this,
                NfcAdapter.FLAG_READER_NFC_A or
                    NfcAdapter.FLAG_READER_NFC_B or
                    NfcAdapter.FLAG_READER_NFC_F or
                    NfcAdapter.FLAG_READER_NFC_V or
                    NfcAdapter.FLAG_READER_NFC_BARCODE or
                    NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK or
                    NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS,
                Bundle(),
            )
            diagnostic("reader-mode-enabled")
        }

        override fun onTagDiscovered(tag: Tag) {
            diagnostic("tag-discovered")
            if (readingIsActive) {
                reader.onTagDiscovered(tag)
            }
        }

        fun stop() {
            diagnostic("activity-stopping")
            runCatching { reader.stopSession(true) }
            sessionClaimed = false
            runCatching { adapter?.disableReaderMode(activity) }
            reader.listener = null
            readingIsActive = false
        }

        fun suspendForBackground() {
            if (!sessionClaimed) return
            diagnostic("reader-session-preserved-in-background")
            runCatching { adapter?.disableReaderMode(activity) }
        }

        fun resumeInForeground() {
            bind()
            if (!sessionClaimed || activity.isFinishing || activity.isDestroyed) return
            activity.runOnUiThread {
                runCatching { enableReaderMode() }
                    .onFailure { error ->
                        diagnostic(
                            "reader-resume-error: ${error.javaClass.simpleName}: ${error.message}",
                        )
                    }
            }
        }
    }

    /**
     * Keeps Tangem NFC inside Kaspire's existing activity. Some Android builds
     * background Flutter when Tangem's optional bottom-sheet delegate creates a
     * second window, which also lets an installed Tangem app claim the NFC tag.
     */
    private class KaspireTangemSessionViewDelegate(
        private val activity: MainActivity,
    ) : SessionViewDelegate {
        override val resetCodesViewDelegate: ResetCodesViewDelegate =
            AndroidResetCodesViewDelegate(activity)

        override fun onSessionStarted(
            cardId: String?,
            message: ViewDelegateMessage?,
            enableHowTo: Boolean,
            iconScanRes: Int?,
            productType: ProductType,
        ) = Unit

        override fun onSecurityDelay(ms: Int, totalDurationSeconds: Int, productType: ProductType) = Unit

        override fun onDelay(total: Int, current: Int, step: Int, productType: ProductType) = Unit

        override fun onTagLost(productType: ProductType) {
            toast("Tangem card was removed too early. Hold it against the phone.")
        }

        override fun onTagConnected() {
            toast("Tangem card detected. Keep it in place.")
        }

        override fun onWrongCard(wrongValueType: WrongValueType) {
            toast("This is not the Tangem card requested by Kaspire.")
        }

        override fun onSessionStopped(message: Message?) = Unit

        override fun onError(error: TangemError) {
            activity.tangemDiagnostic(
                "delegate-error: ${error.javaClass.simpleName}: ${error.code}",
            )
        }

        override fun requestUserCode(
            type: UserCodeType,
            isFirstAttempt: Boolean,
            showForgotButton: Boolean,
            cardId: String?,
            callback: CompletionCallback<String>,
        ) {
            activity.runOnUiThread {
                val input = EditText(activity).apply {
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                    hint = if (type == UserCodeType.AccessCode) "Tangem access code" else "Tangem passcode"
                    setSingleLine(true)
                }
                val container = LinearLayout(activity).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(48, 12, 48, 0)
                    addView(input)
                }
                val dialog = AlertDialog.Builder(activity)
                    .setTitle(if (isFirstAttempt) "Authorize Tangem card" else "Incorrect code · try again")
                    .setMessage("Enter the code for the Tangem card. Kaspire does not store it.")
                    .setView(container)
                    .setNegativeButton("Cancel") { _, _ ->
                        callback(CompletionResult.Failure(TangemSdkError.UserCancelled()))
                    }
                    .setPositiveButton("Continue", null)
                    .setOnCancelListener {
                        callback(CompletionResult.Failure(TangemSdkError.UserCancelled()))
                    }
                    .create()
                dialog.setOnShowListener {
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                        val code = input.text.toString()
                        if (code.isBlank()) {
                            input.error = "Enter the Tangem card code"
                        } else {
                            dialog.setOnCancelListener(null)
                            dialog.dismiss()
                            callback(CompletionResult.Success(code))
                        }
                    }
                    input.requestFocus()
                    dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE)
                }
                dialog.show()
            }
        }

        override fun requestUserCodeChange(
            type: UserCodeType,
            cardId: String?,
            callback: CompletionCallback<String>,
        ) {
            callback(CompletionResult.Failure(TangemSdkError.UserCancelled()))
        }

        override fun setConfig(config: Config) = Unit

        override fun setMessage(message: ViewDelegateMessage?) = Unit

        override fun dismiss() = Unit

        override fun attestationDidFail(
            isDevCard: Boolean,
            positive: VoidCallback,
            negative: VoidCallback,
        ) {
            activity.tangemPolicyFailure =
                "Tangem card attestation failed. Kaspire did not authorize this card."
            activity.tangemDiagnostic("card-attestation-failed-blocked")
            negative()
        }

        override fun attestationCompletedOffline(
            positive: VoidCallback,
            negative: VoidCallback,
            retry: VoidCallback,
        ) {
            activity.tangemAttestationWarning =
                "Tangem's online authenticity service was unavailable. Kaspire continued with local public-key, address and signature verification."
            activity.tangemDiagnostic("card-attestation-offline-local-verification")
            positive()
        }

        override fun attestationCompletedWithWarnings(positive: VoidCallback) {
            activity.tangemAttestationWarning =
                "Tangem returned an authenticity warning. Kaspire will still verify the card address and every transaction signature locally."
            activity.tangemDiagnostic("card-attestation-warning-local-verification")
            positive()
        }

        private fun toast(message: String) {
            activity.runOnUiThread {
                Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun createWallet(result: MethodChannel.Result) {
        val generated = parseCore(SecureCore.generateWallet(""))
        val mnemonic = generated.getString("mnemonic")
        val view = recoveryView(
            "YOUR 24-WORD WALLET",
            "Write down every word in order. You may then enable an optional BIP-39 passphrase below the 24 words before creating the wallet.",
            mnemonic.split(" "),
            24,
            true
        )
        view.cancel.text = "CANCEL"
        view.confirm.text = "CREATE WALLET"
        view.cancel.setOnClickListener {
            clearRecoveryView(view)
            view.dialog.dismiss()
            result.error("CANCELLED", "Wallet creation cancelled", null)
        }
        view.confirm.setOnClickListener {
            try {
                val passphrase = selectedPassphrase(view)
                check(passphrase.all { it.code <= 127 }) {
                    "New wallets require an ASCII BIP-39 passphrase. Existing Unicode wallets can still be imported unchanged."
                }
                clearRecoveryView(view)
                view.dialog.dismiss()
                showCreationVerification(mnemonic, passphrase, result)
            } catch (error: Exception) {
                view.error.text = error.message ?: "Could not create wallet"
                view.error.visibility = TextView.VISIBLE
            }
        }
        showRecoveryView(view)
    }

    private fun showCreationVerification(
        mnemonic: String,
        passphrase: String,
        result: MethodChannel.Result
    ) {
        val words = mnemonic.split(" ")
        val indices = (words.indices).shuffled(kotlin.random.Random.Default).take(4).sorted()
        val view = recoveryView(
            "VERIFY YOUR BACKUP",
            "Enter the requested recovery words. Kaspire will create the wallet only after this offline backup check succeeds.",
            null,
            indices.size,
            false,
            fieldNumbers = indices.map { it + 1 }
        )
        view.cancel.text = "BACK"
        view.confirm.text = "VERIFY & CREATE"
        view.cancel.setOnClickListener {
            clearRecoveryView(view)
            view.dialog.dismiss()
            result.error("CANCELLED", "Wallet creation cancelled before backup verification", null)
        }
        view.confirm.setOnClickListener {
            try {
                val correct = indices.indices.all { fieldIndex ->
                    view.fields[fieldIndex].text.toString().trim().lowercase() == words[indices[fieldIndex]]
                }
                check(correct) { "One or more recovery words are incorrect" }
                val material = parseCore(SecureCore.importWallet(mnemonic, passphrase))
                val address = material.getString("address")
                storeWallet(encodeMnemonicSecret(mnemonic, passphrase), address)
                clearRecoveryView(view)
                view.dialog.dismiss()
                result.success(address)
            } catch (error: Exception) {
                view.error.text = error.message ?: "Recovery verification failed"
                view.error.visibility = TextView.VISIBLE
            }
        }
        showRecoveryView(view)
    }

    private fun importWallet(result: MethodChannel.Result) {
        showImportWallet(result)
    }

    private fun showImportWallet(result: MethodChannel.Result) {
        val view = recoveryView(
            "IMPORT WALLET",
            "Choose 12 or 24 words, then enter your English BIP-39 recovery phrase in order. You can also paste the complete phrase into the first field.",
            null,
            24,
            true,
            true
        )
        view.cancel.text = "CANCEL"
        view.confirm.text = "IMPORT WALLET"
        view.cancel.setOnClickListener {
            clearRecoveryView(view)
            view.dialog.dismiss()
            result.error("CANCELLED", "Import cancelled", null)
        }
        view.confirm.setOnClickListener {
            try {
                val selectedCount = view.selectedWordCount()
                check(selectedCount == 12 || selectedCount == 24) { "Choose 12 or 24 words first" }
                val phrase = view.fields.take(selectedCount)
                    .joinToString(" ") { it.text.toString().trim() }.trim()
                val invalid = view.fields.take(selectedCount).filter {
                    !bip39WordSet.contains(it.text.toString().trim().lowercase())
                }
                invalid.forEach { it.error = "Not an English BIP-39 word" }
                check(invalid.isEmpty()) {
                    "Correct the highlighted recovery words before importing"
                }
                val passphrase = selectedPassphrase(view)
                val material = parseCore(SecureCore.importWallet(phrase, passphrase))
                val normalized = material.getString("mnemonic")
                val address = material.getString("address")
                storeWallet(encodeMnemonicSecret(normalized, passphrase), address)
                clearRecoveryView(view)
                view.dialog.dismiss()
                result.success(address)
            } catch (error: Exception) {
                view.error.text = error.message ?: "Invalid recovery phrase"
                view.error.visibility = TextView.VISIBLE
            }
        }
        showRecoveryView(view)
    }

    private data class RecoveryView(
        val dialog: Dialog,
        val fields: List<EditText>,
        val passphraseEnabled: CheckBox?,
        val passphrase: EditText?,
        val passphraseConfirmation: EditText?,
        val passphraseAcknowledged: CheckBox?,
        val selectedWordCount: () -> Int,
        val error: TextView,
        val cancel: Button,
        val confirm: Button
    )

    private fun recoveryView(
        title: String,
        message: String,
        words: List<String>?,
        wordCount: Int,
        includePassphrase: Boolean,
        selectableWordCount: Boolean = false,
        fieldNumbers: List<Int>? = null
    ): RecoveryView {
        val mint = Color.rgb(73, 234, 203)
        val ink = Color.rgb(5, 10, 13)
        val panel = Color.rgb(11, 21, 26)
        val muted = Color.rgb(151, 166, 173)
        var activeWordCount = if (selectableWordCount) 0 else wordCount
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(18))
            setBackgroundColor(ink)
        }
        root.addView(TextView(this).apply {
            text = title
            textSize = 27f
            setTextColor(Color.WHITE)
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        root.addView(TextView(this).apply {
            text = message
            textSize = 14f
            setTextColor(muted)
            setPadding(0, dp(10), 0, dp(16))
        })
        val grid = GridLayout(this).apply {
            columnCount = 2
            setPadding(0, 0, 0, dp(12))
        }
        val fieldHolders = mutableListOf<LinearLayout>()
        val fields: List<EditText> = (0 until wordCount).map { index ->
            val field: EditText = if (words == null) {
                AutoCompleteTextView(this).apply {
                    threshold = 3
                    setAdapter(
                        ArrayAdapter(
                            this@MainActivity,
                            android.R.layout.simple_dropdown_item_1line,
                            bip39Words,
                        )
                    )
                    dropDownHeight = dp(220)
                }
            } else {
                EditText(this)
            }
            field.apply {
                setText(words?.getOrNull(index) ?: "")
                hint = "word"
                textSize = 15f
                setTextColor(Color.WHITE)
                setHintTextColor(muted)
                isSingleLine = true
                isEnabled = words == null
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                setPadding(dp(10), dp(11), dp(8), dp(11))
                background = GradientDrawable().apply {
                    setColor(panel)
                    setStroke(dp(1), mint)
                    cornerRadius = dp(12).toFloat()
                }
            }
            val holder = LinearLayout(this).apply {
                gravity = Gravity.CENTER_VERTICAL
                addView(TextView(this@MainActivity).apply {
                    text = "${fieldNumbers?.getOrNull(index) ?: index + 1}"
                    textSize = 11f
                    setTextColor(mint)
                    gravity = Gravity.CENTER
                }, LinearLayout.LayoutParams(dp(34), ViewGroup.LayoutParams.MATCH_PARENT))
                addView(field, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            }
            val params = GridLayout.LayoutParams().apply {
                width = 0
                height = ViewGroup.LayoutParams.WRAP_CONTENT
                columnSpec = GridLayout.spec(index % 2, 1f)
                rowSpec = GridLayout.spec(index / 2)
                setMargins(dp(4), dp(4), dp(4), dp(4))
            }
            fieldHolders.add(holder)
            grid.addView(holder, params)
            field
        }
        var passphraseEnabled: CheckBox? = null
        var passphrase: EditText? = null
        var passphraseConfirmation: EditText? = null
        var passphraseAcknowledged: CheckBox? = null
        val wordSection = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(grid)
            visibility = if (selectableWordCount) LinearLayout.GONE else LinearLayout.VISIBLE
        }
        val scrollContent = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
        }
        if (selectableWordCount) {
            scrollContent.addView(TextView(this).apply {
                text = "RECOVERY PHRASE LENGTH"
                textSize = 11f
                setTextColor(muted)
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setPadding(dp(4), 0, dp(4), dp(7))
            })
            val twelveId = View.generateViewId()
            val twentyFourId = View.generateViewId()
            val selector = RadioGroup(this).apply {
                orientation = RadioGroup.HORIZONTAL
                addView(RadioButton(this@MainActivity).apply {
                    id = twelveId
                    text = "12 WORDS"
                    setTextColor(Color.WHITE)
                    buttonTintList = android.content.res.ColorStateList.valueOf(mint)
                }, RadioGroup.LayoutParams(0, dp(52), 1f))
                addView(RadioButton(this@MainActivity).apply {
                    id = twentyFourId
                    text = "24 WORDS"
                    setTextColor(Color.WHITE)
                    buttonTintList = android.content.res.ColorStateList.valueOf(mint)
                }, RadioGroup.LayoutParams(0, dp(52), 1f))
                setOnCheckedChangeListener { _, checkedId ->
                    activeWordCount = if (checkedId == twelveId) 12 else 24
                    fieldHolders.forEachIndexed { index, holder ->
                        holder.visibility = if (index < activeWordCount) LinearLayout.VISIBLE else LinearLayout.GONE
                        if (index >= activeWordCount) fields[index].text.clear()
                    }
                    wordSection.visibility = LinearLayout.VISIBLE
                }
            }
            scrollContent.addView(selector)
            scrollContent.addView(wordSection)
        } else {
            scrollContent.addView(wordSection)
        }
        if (includePassphrase) {
            val passphrasePanel = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                visibility = LinearLayout.GONE
                setPadding(dp(4), dp(4), dp(4), dp(10))
            }
            fun passphraseField(label: String) = EditText(this).apply {
                hint = label
                textSize = 15f
                setTextColor(Color.WHITE)
                setHintTextColor(muted)
                isSingleLine = true
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = GradientDrawable().apply {
                    setColor(panel)
                    setStroke(dp(1), mint)
                    cornerRadius = dp(12).toFloat()
                }
            }
            val firstPassphraseField = passphraseField("BIP-39 passphrase")
            val confirmationField = passphraseField("Confirm passphrase exactly")
            passphrase = firstPassphraseField
            passphraseConfirmation = confirmationField
            passphrasePanel.addView(TextView(this).apply {
                text = "WARNING: A passphrase creates a completely different wallet. Losing it or changing capitalization or spaces permanently locks the funds. The recovery words alone are not enough, and Kaspire cannot restore it."
                textSize = 12.5f
                setTextColor(Color.rgb(255, 183, 77))
                setPadding(0, 0, 0, dp(8))
            })
            passphrasePanel.addView(firstPassphraseField, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply {
                bottomMargin = dp(5)
            })
            passphrasePanel.addView(confirmationField, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply {
                bottomMargin = dp(4)
            })
            passphrasePanel.addView(CheckBox(this).apply {
                text = "Show passphrase"
                setTextColor(muted)
                setOnCheckedChangeListener { _, checked ->
                    val type = InputType.TYPE_CLASS_TEXT or if (checked) InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD else InputType.TYPE_TEXT_VARIATION_PASSWORD
                    firstPassphraseField.inputType = type
                    confirmationField.inputType = type
                    firstPassphraseField.setSelection(firstPassphraseField.text.length)
                    confirmationField.setSelection(confirmationField.text.length)
                }
            })
            passphraseAcknowledged = CheckBox(this).apply {
                text = "I stored this passphrase separately from the recovery words"
                setTextColor(Color.rgb(255, 183, 77))
            }
            passphrasePanel.addView(passphraseAcknowledged)
            passphraseEnabled = CheckBox(this).apply {
                text = "Use an optional BIP-39 passphrase"
                setTextColor(mint)
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setOnCheckedChangeListener { _, checked ->
                    passphrasePanel.visibility = if (checked) LinearLayout.VISIBLE else LinearLayout.GONE
                    if (!checked) {
                        firstPassphraseField.text.clear()
                        confirmationField.text.clear()
                    }
                }
            }
            wordSection.addView(passphraseEnabled)
            wordSection.addView(passphrasePanel)
        }
        if (words == null) {
            var distributing = false
            fields.first().addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(value: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(value: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(value: Editable?) {
                    if (distributing || activeWordCount == 0) return
                    val pasted = value.toString().trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
                    if (pasted.size != activeWordCount) return
                    distributing = true
                    fields.take(activeWordCount).forEachIndexed { index, field ->
                        field.setText(pasted.getOrNull(index) ?: "")
                    }
                    distributing = false
                }
            })
            fields.forEach { field ->
                field.addTextChangedListener(object : TextWatcher {
                    override fun beforeTextChanged(value: CharSequence?, start: Int, count: Int, after: Int) = Unit
                    override fun onTextChanged(value: CharSequence?, start: Int, before: Int, count: Int) = Unit
                    override fun afterTextChanged(value: Editable?) {
                        if (distributing) return
                        val entered = value.toString().trim().lowercase()
                        field.error = when {
                            entered.isEmpty() -> null
                            bip39WordSet.contains(entered) -> null
                            bip39Words.none { word -> word.startsWith(entered) } ->
                                "Not an English BIP-39 word"
                            else -> null
                        }
                    }
                })
            }
        }
        root.addView(
            ScrollView(this).apply { addView(scrollContent) },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        )
        val error = TextView(this).apply {
            setTextColor(Color.rgb(255, 138, 101))
            textSize = 13f
            visibility = TextView.GONE
            setPadding(dp(4), dp(6), dp(4), dp(8))
        }
        root.addView(error)
        val cancel = Button(this).apply {
            setTextColor(mint)
            background = GradientDrawable().apply {
                setColor(Color.TRANSPARENT)
                setStroke(dp(1), mint)
                cornerRadius = dp(14).toFloat()
            }
        }
        val confirm = Button(this).apply {
            setTextColor(ink)
            background = GradientDrawable().apply {
                setColor(mint)
                cornerRadius = dp(14).toFloat()
            }
        }
        root.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(cancel, LinearLayout.LayoutParams(0, dp(54), 1f).apply { marginEnd = dp(5) })
            addView(confirm, LinearLayout.LayoutParams(0, dp(54), 1f).apply { marginStart = dp(5) })
        })
        return RecoveryView(
            Dialog(this).apply {
                setContentView(root)
                setCancelable(false)
            },
            fields,
            passphraseEnabled,
            passphrase,
            passphraseConfirmation,
            passphraseAcknowledged,
            { activeWordCount },
            error,
            cancel,
            confirm
        )
    }

    private fun showRecoveryView(view: RecoveryView) {
        view.dialog.show()
        view.dialog.window?.apply {
            addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.rgb(5, 10, 13)))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()

    private fun selectedPassphrase(view: RecoveryView): String {
        if (view.passphraseEnabled?.isChecked != true) return ""
        val passphrase = view.passphrase?.text?.toString() ?: ""
        val confirmation = view.passphraseConfirmation?.text?.toString() ?: ""
        check(passphrase.isNotEmpty()) { "Enter a passphrase or turn off the passphrase option" }
        check(passphrase == confirmation) { "Passphrases do not match exactly" }
        check(view.passphraseAcknowledged?.isChecked == true) {
            "Confirm that the passphrase is backed up separately"
        }
        return passphrase
    }

    private fun clearRecoveryView(view: RecoveryView) {
        view.fields.forEach { it.text.clear() }
        view.passphrase?.text?.clear()
        view.passphraseConfirmation?.text?.clear()
        view.passphraseAcknowledged?.isChecked = false
    }

    private fun importPrivateKey(result: MethodChannel.Result) {
        val input = EditText(this).apply {
            hint = "64-character hexadecimal private key"
            maxLines = 3
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            setPadding(48, 24, 48, 24)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Import private key")
            .setMessage("Enter a raw 32-byte Kaspa private key. An optional 0x prefix is accepted.")
            .setView(input)
            .setNegativeButton("Cancel") { _, _ -> result.error("CANCELLED", "Private-key import cancelled", null) }
            .setPositiveButton("Import", null)
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    val material = parseCore(SecureCore.importPrivateKey(input.text.toString()))
                    val privateKey = material.getString("privateKey")
                    val address = material.getString("address")
                    storeWallet("private:$privateKey", address)
                    input.text.clear()
                    dialog.dismiss()
                    result.success(address)
                } catch (error: Exception) {
                    input.error = error.message ?: "Invalid private key"
                }
            }
        }
        dialog.show()
    }

    private fun exportPrivateKey(address: String, result: MethodChannel.Result) {
        val json = parseCore(withDecryptedSecret(address) {
            SecureCore.exportPrivateKey(it)
        })
        showSecret("Private key", json.getString("privateKey"), result)
    }

    private fun exportPrivateKeys(address: String, result: MethodChannel.Result) {
        val owner = activeWalletId() ?: error("No active signing wallet")
        check(controlsAddress(owner, address)) { "The selected wallet does not control this address" }
        val keys = WalletKeyExportPolicy.build(address,
            selectedKaspaKey = { selected -> withDecryptedSecret(selected) { parseCore(SecureCore.exportPrivateKey(it)).getString("privateKey") } },
            rootEvmKeyAndAddress = { withDecryptedSecret { secret ->
                Pair(parseCore(SecureCore.exportEvmPrivateKey(secret.copyOf())).getString("privateKey"),
                    parseCore(SecureCore.deriveEvmAddress(secret)).getString("address"))
            } },
            evmAddressFromKey = { key ->
                val secret = "private:$key".toByteArray(Charsets.UTF_8)
                try { parseCore(SecureCore.deriveEvmAddress(secret)).getString("address") } finally { secret.fill(0) }
            },
        )
        check(activeWalletId() == owner) { "The selected wallet changed before export" }
        showPrivateKeys(keys.kaspa, keys.evm, keys.evmAddress, result)
    }

    private fun showPrivateKeys(
        kaspa: String,
        evm: String,
        evmAddress: String,
        result: MethodChannel.Result,
    ) {
        fun keyRow(label: String, value: String): View = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(12), 0, dp(8))
            addView(TextView(this@MainActivity).apply {
                text = label
                textSize = 13f
            })
            addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                addView(TextView(this@MainActivity).apply {
                    text = value
                    textSize = 15f
                    setTextIsSelectable(true)
                    setPadding(0, dp(8), dp(8), dp(8))
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                addView(ImageButton(this@MainActivity).apply {
                    setImageResource(android.R.drawable.ic_menu_set_as)
                    contentDescription = "Copy $label"
                    setBackgroundColor(Color.TRANSPARENT)
                    setOnClickListener {
                        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        val clip = ClipData.newPlainText(label, value)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            clip.description.extras = PersistableBundle().apply {
                                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
                            }
                        }
                        clipboard.setPrimaryClip(clip)
                        Toast.makeText(this@MainActivity, "$label copied", Toast.LENGTH_SHORT).show()
                    }
                }, LinearLayout.LayoutParams(dp(48), dp(48)))
            })
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), dp(8))
            addView(TextView(this@MainActivity).apply {
                text = "Keep both keys offline. Anyone with either key can spend assets controlled by that account."
                textSize = 14f
            })
            addView(keyRow("Kaspa private key", kaspa))
            addView(keyRow("EVM private key · Kasplex & Igra", evm))
            addView(TextView(this@MainActivity).apply {
                text = "Layer 2 address: $evmAddress\nKasplex and Igra use this wallet's existing root L2 account, even when a Kaspa HD subwallet is selected."
                textSize = 13f
            })
        }
        AlertDialog.Builder(this)
            .setTitle("Wallet private keys")
            .setView(ScrollView(this).apply { addView(content) })
            .setPositiveButton("Done") { _, _ -> result.success(null) }
            .setCancelable(false)
            .create()
            .apply {
                setOnShowListener { window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE) }
                show()
            }
    }

    private fun exportRecoveryPhrase(result: MethodChannel.Result) {
        val secret = decryptedSecretForExplicitUse()
        check(secret.startsWith("mnemonic:") || secret.startsWith("mnemonic-passphrase:")) {
            "This wallet was imported from a private key and has no recovery phrase"
        }
        val backup = decodeMnemonicSecret(secret)
        if (backup.passphrase == null) {
            showSecret("Recovery phrase", backup.mnemonic, result)
        } else {
            showSecret(
                "Recovery backup",
                "24-word recovery phrase:\n${backup.mnemonic}\n\nBIP-39 passphrase:\n${backup.passphrase}",
                result,
                "Keep both secrets offline and backed up separately. Both are required to recover this wallet. Any change to capitalization or spaces opens a different wallet."
            )
        }
    }

    private fun showSecret(
        title: String,
        secret: String,
        result: MethodChannel.Result,
        warning: String = "Keep this secret offline. Anyone who obtains it can spend the wallet funds."
    ) {
        val text = TextView(this).apply {
            setPadding(48, 24, 48, 24)
            this.text = secret
            textSize = 17f
            setTextIsSelectable(true)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage(warning)
            .setView(ScrollView(this).apply { addView(text) })
            .setPositiveButton("Done") { _, _ -> result.success(null) }
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
        dialog.show()
    }

    private fun passwordField(label: String): EditText = EditText(this).apply {
            hint = label
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setCompoundDrawablesWithIntrinsicBounds(0, 0, android.R.drawable.ic_menu_view, 0)
            compoundDrawablePadding = dp(10)
            var revealed = false
            setOnTouchListener { _, event ->
                val drawable = compoundDrawables[2]
                if (event.action == MotionEvent.ACTION_UP && drawable != null &&
                    event.x >= width - paddingRight - drawable.bounds.width()) {
                    revealed = !revealed
                    inputType = InputType.TYPE_CLASS_TEXT or if (revealed) {
                        InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                    } else {
                        InputType.TYPE_TEXT_VARIATION_PASSWORD
                    }
                    setSelection(text.length)
                    true
                } else false
            }
        }

    private fun backupPasswordFields(): Triple<EditText, EditText, LinearLayout> {
        val first = passwordField("Backup password (12+ characters)")
        val second = passwordField("Confirm backup password")
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
            addView(first)
            addView(second)
        }
        return Triple(first, second, content)
    }

    private fun backupKey(password: CharArray, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(password, salt, 600_000, 256)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
            password.fill('\u0000')
        }
    }

    private fun argon2BackupKey(password: CharArray, salt: ByteArray, version: Int = 2): ByteArray {
        val encoded = java.nio.ByteBuffer.allocate(password.size * 3)
        var passwordBytes: ByteArray? = null
        return try {
            val encoder = Charsets.UTF_8.newEncoder()
                .onMalformedInput(java.nio.charset.CodingErrorAction.REPLACE)
                .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPLACE)
            val result = encoder.encode(java.nio.CharBuffer.wrap(password), encoded, true)
            if (result.isError) result.throwException()
            check(!result.isOverflow) { "Backup password encoding failed" }
            val flushed = encoder.flush(encoded)
            if (flushed.isError) flushed.throwException()
            passwordBytes = encoded.array().copyOf(encoded.position())
            SecureCore.deriveBackupKeyBytes(passwordBytes!!, salt, version).also {
                check(it.size == 32) { "Argon2id key derivation failed" }
            }
        } finally {
            password.fill('\u0000')
            encoded.array().fill(0)
            passwordBytes?.fill(0)
        }
    }

    private fun backupPasswordChars(field: EditText): CharArray {
        val text = field.text
        return CharArray(text.length) { text[it] }
    }

    private fun readBackup(uri: android.net.Uri): String {
        // A wallet backup can now include its bounded encrypted vault journal.
        val limit = 8 * 1024 * 1024
        val output = java.io.ByteArrayOutputStream()
        contentResolver.openInputStream(uri).use { input ->
            check(input != null) { "Backup file is unavailable" }
            val buffer = ByteArray(8192)
            var total = 0
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                total += count
                check(total <= limit) { "Backup is too large" }
                output.write(buffer, 0, count)
            }
            buffer.fill(0)
        }
        val bytes = output.toByteArray()
        return try { bytes.toString(Charsets.UTF_8) } finally { bytes.fill(0) }
    }

    private fun savedBackups(): List<SavedBackup> {
        val projection = arrayOf(
            MediaStore.Downloads._ID,
            MediaStore.Downloads.DISPLAY_NAME,
        )
        val result = mutableListOf<SavedBackup>()
        contentResolver.query(
            MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            projection,
            "${MediaStore.Downloads.RELATIVE_PATH}=?",
            arrayOf(backupRelativePath),
            "${MediaStore.Downloads.DATE_MODIFIED} DESC",
        )?.use { cursor ->
            val idIndex = cursor.getColumnIndexOrThrow(MediaStore.Downloads._ID)
            val nameIndex = cursor.getColumnIndexOrThrow(MediaStore.Downloads.DISPLAY_NAME)
            while (cursor.moveToNext()) {
                val fileName = cursor.getString(nameIndex) ?: continue
                if (!fileName.endsWith(".json", true)) continue
                val uri = ContentUris.withAppendedId(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    cursor.getLong(idIndex),
                )
                val address = try {
                    JSONObject(readBackup(uri)).optString(
                        "address",
                        "Address stored inside encrypted backup",
                    )
                } catch (_: Exception) {
                    "Unreadable or unsupported backup"
                }
                result += SavedBackup(uri, fileName, address)
            }
        }
        return result
    }

    private fun backupDisplayName(uri: android.net.Uri): String = try {
        contentResolver.query(
            uri,
            arrayOf(OpenableColumns.DISPLAY_NAME),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME))
            } else null
        } ?: uri.lastPathSegment ?: "Selected backup"
    } catch (_: Exception) {
        uri.lastPathSegment ?: "Selected backup"
    }

    private fun saveBackup(fileName: String, backup: String, relativePath: String = backupRelativePath): android.net.Uri {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, fileName)
            put(MediaStore.Downloads.MIME_TYPE, "application/json")
            put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: error("Android could not create the backup file")
        try {
            contentResolver.openOutputStream(uri, "w").use { output ->
                check(output != null) { "Android could not open the backup file" }
                val bytes = backup.toByteArray(Charsets.UTF_8)
                try {
                    output.write(bytes)
                    output.flush()
                } finally {
                    bytes.fill(0)
                }
            }
            contentResolver.update(uri, ContentValues().apply {
                put(MediaStore.Downloads.IS_PENDING, 0)
            }, null, null)
            return uri
        } catch (error: Exception) {
            contentResolver.delete(uri, null, null)
            throw error
        }
    }

    private fun exportEncryptedBackup(result: MethodChannel.Result) {
        val (first, second, content) = backupPasswordFields()
        val dialog = AlertDialog.Builder(this)
            .setTitle("Encrypted portable backup")
            .setMessage(
                "This exports only the currently selected seed or private-key wallet, not every wallet connected to Kaspire. " +
                    "Choose a unique password. Kaspire cannot recover it or a lost BIP-39 passphrase. " +
                    "After seed-only recovery, automatic discovery finds only addresses with KAS or transaction history."
            )
            .setView(content)
            .setNegativeButton("Cancel") { _, _ -> result.error("CANCELLED", "Backup cancelled", null) }
            .setPositiveButton("ENCRYPT & SAVE", null)
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    val one = backupPasswordChars(first)
                    val two = backupPasswordChars(second)
                    val salt = ByteArray(32).also { SecureRandom().nextBytes(it) }
                    val key = try {
                        check(one.size >= 12) { "Use at least 12 characters" }
                        check(one.contentEquals(two)) { "Backup passwords do not match" }
                        argon2BackupKey(one, salt, 3)
                    } finally { one.fill('\u0000'); two.fill('\u0000') }
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"))
                    val secret = decryptedSecretForExplicitUse()
                    val walletId = activeWalletId() ?: error("No active signing wallet")
                    val plaintext = JSONObject().apply {
                        put("secret", secret)
                        put("address", activeWalletAddress())
                        put("addresses", hdAddresses(walletId))
                        put("covenantVaults", loadCovenantVaults())
                        put("vaultOpeningFiles", loadVaultOpeningFiles())
                        put("passphraseEncoding", "legacy-utf8-v1")
                        put("evmProvider", loadEvmProviderJournal())
                        put("hiddenKas", hiddenKasStore.load())
                        loadPwaRecovery()?.let { put("pwaRecovery", it) }
                        put("createdAt", System.currentTimeMillis())
                    }.toString().toByteArray(Charsets.UTF_8)
                    val encrypted = try { cipher.doFinal(plaintext) } finally { plaintext.fill(0) }
                    val backup = JSONObject().apply {
                        put("format", "kaspire-backup-v3")
                        put("kdf", "argon2id-v19")
                        put("memoryKiB", 65536)
                        put("iterations", 4)
                        put("parallelism", 1)
                        put("address", activeWalletAddress())
                        put("salt", Base64.encodeToString(salt, Base64.NO_WRAP))
                        put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                        put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
                    }.toString()
                    key.fill(0); salt.fill(0); encrypted.fill(0)
                    check(backup.toByteArray(Charsets.UTF_8).size <= 8 * 1024 * 1024) {
                        "Backup exceeds its safe restore limit. Existing wallet and recovery data were preserved."
                    }
                    val address = activeWalletAddress() ?: error("No active signing wallet")
                    val safeAddress = address.replace(Regex("[^A-Za-z0-9_-]"), "_")
                    val fileName = "Kaspire-Backup_${LocalDate.now()}_${safeAddress}.json"
                    saveBackup(fileName, backup)
                    first.text.clear(); second.text.clear(); dialog.dismiss()
                    result.success("Downloads/Kaspire-Backup/$fileName")
                } catch (error: Exception) {
                    first.error = error.message ?: "Backup encryption failed"
                }
            }
        }
        dialog.show()
    }

    private fun restoreEncryptedBackup(result: MethodChannel.Result) {
        val saved = savedBackups()
        selectedRestoreBackupUri = null
        val backupSelector = AutoCompleteTextView(this).apply {
            hint = "Tap here to pick backup"
            isSingleLine = true
            inputType = InputType.TYPE_NULL
            val labels = saved.map { "${it.fileName}\n${it.address}" }
            setAdapter(ArrayAdapter(this@MainActivity, android.R.layout.simple_dropdown_item_1line, labels))
            setOnClickListener { showDropDown() }
            setOnFocusChangeListener { _, focused -> if (focused) showDropDown() }
            setOnItemClickListener { _, _, position, _ ->
                selectedRestoreBackupUri = saved[position].uri
                restoreBackupStatus?.apply {
                    setTextColor(Color.rgb(87, 220, 190))
                    text = "Backup selected: ${saved[position].fileName}\n" +
                        "Enter its password and tap RESTORE."
                }
            }
        }
        val backupInput = EditText(this).apply {
            hint = "Paste the complete Kaspire backup v1, v2 or v3 JSON"
            minLines = 2
            maxLines = 4
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
            filters = arrayOf(InputFilter.LengthFilter(2 * 1024 * 1024))
            isLongClickable = true
        }
        val restoreError = TextView(this).apply {
            setTextColor(Color.rgb(255, 125, 125))
            setPadding(0, dp(8), 0, 0)
        }
        val chooseFile = Button(this).apply {
            text = "CHOOSE BACKUP FILE"
            setOnClickListener {
                try {
                    restoreError.text = ""
                    backupPicker.launch(
                        arrayOf(
                            "application/json",
                            "text/json",
                            "text/plain",
                            "application/octet-stream",
                        ),
                    )
                } catch (error: Exception) {
                    restoreError.text =
                        error.message ?: "Android could not open the file picker."
                }
            }
        }
        val pasteBackup = Button(this).apply {
            text = "PASTE FROM CLIPBOARD"
            setOnClickListener {
                try {
                    val clipboard =
                        getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    val clip = clipboard.primaryClip
                    check(clip != null && clip.itemCount > 0) {
                        "The clipboard does not contain backup text."
                    }
                    val pasted = clip.getItemAt(0).coerceToText(this@MainActivity)
                        ?.toString()?.trim().orEmpty()
                    check(pasted.isNotEmpty()) {
                        "The clipboard does not contain backup text."
                    }
                    check(pasted.toByteArray(Charsets.UTF_8).size <= 2 * 1024 * 1024) {
                        "Backup is too large."
                    }
                    backupInput.setText(pasted)
                    backupInput.setSelection(backupInput.text.length)
                    restoreError.setTextColor(Color.rgb(87, 220, 190))
                    restoreError.text =
                        "Backup text pasted. Enter its password and tap RESTORE."
                } catch (error: Exception) {
                    restoreError.setTextColor(Color.rgb(255, 125, 125))
                    restoreError.text = error.message ?: "Could not paste the backup."
                }
            }
        }
        val password = passwordField("Backup password")
        restoreBackupSelector = backupSelector
        restoreBackupStatus = restoreError
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            isFocusableInTouchMode = true
            setPadding(dp(24), dp(8), dp(24), 0)
            addView(TextView(this@MainActivity).apply {
                text = "Choose or paste a backup, enter its password, then tap RESTORE."
                setPadding(0, 0, 0, dp(10))
            })
            if (saved.isNotEmpty()) {
                addView(TextView(this@MainActivity).apply {
                    text = "Backups in Downloads/Kaspire-Backup"
                    setPadding(0, 0, 0, dp(6))
                })
                addView(backupSelector)
            } else {
                addView(TextView(this@MainActivity).apply {
                    text = "No backup was found in Downloads/Kaspire-Backup."
                    setPadding(0, 0, 0, dp(12))
                })
            }
            addView(chooseFile)
            addView(TextView(this@MainActivity).apply {
                text = "OR PASTE BACKUP JSON"
                gravity = Gravity.CENTER
                setPadding(0, dp(10), 0, dp(6))
            })
            addView(backupInput)
            addView(pasteBackup)
            addView(password)
            addView(restoreError)
        }
        val scrollContent = ScrollView(this).apply {
            isFillViewport = true
            addView(content)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Restore encrypted backup")
            .setView(scrollContent)
            .setNegativeButton("Cancel") { _, _ ->
                clearRestorePickerState()
                result.error("CANCELLED", "Restore cancelled", null)
            }
            .setPositiveButton("RESTORE", null)
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.window?.apply {
                setSoftInputMode(
                    WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN or
                        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
                )
                setLayout(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    (resources.displayMetrics.heightPixels * 0.82).toInt(),
                )
            }
            content.requestFocus()
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                try {
                    restoreError.text = ""
                    val pasted = backupInput.text.toString().trim()
                    val backupText = if (pasted.isNotEmpty()) {
                        pasted
                    } else {
                        readBackup(selectedRestoreBackupUri ?: error(
                            "Choose a backup file or paste a complete Kaspire backup JSON."
                        )).trim()
                    }
                    check(backupText.toByteArray(Charsets.UTF_8).size <= 8 * 1024 * 1024) {
                        "Backup is too large"
                    }
                    val backup = JSONObject(backupText)
                    val format = backup.getString("format")
                    check(format == "kaspire-backup-v1" || format == "kaspire-backup-v2" ||
                        format == "kaspire-backup-v3") {
                        "Unsupported backup format"
                    }
                    val saltText = backup.getString("salt")
                    val ivText = backup.getString("iv")
                    val ciphertextText = backup.getString("ciphertext")
                    check(saltText.length <= 128 && ivText.length <= 128 &&
                        ciphertextText.length <= 8 * 1024 * 1024) { "Backup is too large" }
                    val salt = Base64.decode(saltText, Base64.NO_WRAP)
                    check(salt.size == 32) { "Invalid backup salt" }
                    val iv = Base64.decode(ivText, Base64.NO_WRAP)
                    val encrypted = Base64.decode(ciphertextText, Base64.NO_WRAP)
                    val key = when (format) {
                        "kaspire-backup-v1" -> {
                            check(backup.optString("kdf") == "pbkdf2-sha256" &&
                                backup.getInt("iterations") == 600000) {
                                "Unsupported legacy backup KDF"
                            }
                            backupKey(backupPasswordChars(password), salt)
                        }
                        "kaspire-backup-v2" -> {
                            check(backup.optString("kdf") == "argon2id-v19" &&
                                backup.getInt("memoryKiB") == 32768 &&
                                backup.getInt("iterations") == 3 &&
                                backup.getInt("parallelism") == 1) {
                                "Unsupported Argon2id parameters"
                            }
                            argon2BackupKey(backupPasswordChars(password), salt)
                        }
                        else -> {
                            check(backup.optString("kdf") == "argon2id-v19" &&
                                backup.getInt("memoryKiB") == 65536 &&
                                backup.getInt("iterations") == 4 &&
                                backup.getInt("parallelism") == 1) {
                                "Unsupported Argon2id v3 parameters"
                            }
                            argon2BackupKey(backupPasswordChars(password), salt, 3)
                        }
                    }
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
                    val plaintext = try { cipher.doFinal(encrypted) } finally {
                        key.fill(0); salt.fill(0); iv.fill(0); encrypted.fill(0)
                    }
                    val decoded = try { JSONObject(plaintext.toString(Charsets.UTF_8)) } finally { plaintext.fill(0) }
                    check(!decoded.has("passphraseEncoding") || decoded.getString("passphraseEncoding") == "legacy-utf8-v1") {
                        "Unsupported passphrase derivation mode. Existing wallets were not changed."
                    }
                    val secret = decoded.getString("secret")
                    val material = if (secret.startsWith("private:")) {
                        parseCore(SecureCore.importPrivateKey(secret.removePrefix("private:")))
                    } else {
                        val mnemonic = decodeMnemonicSecret(secret)
                        parseCore(SecureCore.importWallet(mnemonic.mnemonic, mnemonic.passphrase ?: ""))
                    }
                    val address = material.getString("address")
                    check(address == decoded.getString("address")) { "Backup address verification failed" }
                    for (name in listOf("addresses", "covenantVaults", "evmProvider")) {
                        check(!decoded.has(name) || decoded.optJSONArray(name) != null) { "Invalid $name recovery catalogue" }
                    }
                    for (name in listOf("hiddenKas", "pwaRecovery", "vaultOpeningFiles")) {
                        check(!decoded.has(name) || decoded.optJSONObject(name) != null) { "Invalid $name recovery envelope" }
                    }
                    decoded.optJSONArray("covenantVaults")?.let { validateCovenantCatalog(it) }
                    decoded.optJSONArray("evmProvider")?.let { validateEvmProviderJournal(it) }
                    decoded.optJSONObject("hiddenKas")?.let { hiddenKasStore.validate(it) }
                    // Check recovery conflicts against the destination wallet BEFORE changing
                    // the active account or any stored wallet material.
                    val targetId = walletIds().firstOrNull {
                        preferences().getString(walletKey(it, "address"), null) == address
                    }
                    val restoredOpeningFiles = decoded.optJSONObject("vaultOpeningFiles")?.let { incoming ->
                        validateVaultOpeningFiles(incoming)
                        val existing = if (targetId == null) JSONObject() else JSONObject(preferences().getString(walletKey(targetId, "vault_opening_files"), "{}")!!)
                        for (cid in incoming.keys()) {
                            check(!existing.has(cid) || existing.getString(cid) == incoming.getString(cid)) { "Conflicting encrypted opening files. Keep both backups." }
                            existing.put(cid, incoming.getString(cid))
                        }
                        validateVaultOpeningFiles(existing); existing
                    }
                    // Older PWAs kept normal L2 signatures only in their raw or
                    // compressed recovery envelope. Import those into the SAME
                    // native guard/recovery journal, without signing/submitting.
                    val legacyPwaEvm = decoded.optJSONObject("pwaRecovery")?.let { envelope ->
                        val bytes = secret.toByteArray(Charsets.UTF_8)
                        val from = try { parseCore(SecureCore.deriveEvmAddress(bytes)).getString("address") }
                            finally { bytes.fill(0) }
                        extractPwaEvmRecovery(envelope, address, from)
                    }
                    val incomingEvm = decoded.optJSONArray("evmProvider") ?: JSONArray()
                    val hasEvm = decoded.has("evmProvider") || legacyPwaEvm != null
                    val restoredEvm = if (hasEvm) {
                        mergeEvmRecovery(listOf(if (targetId == null) JSONArray() else loadEvmProviderJournal(targetId),
                            incomingEvm, legacyPwaEvm ?: JSONArray()))
                    } else null
                    val restoredVaults = decoded.optJSONArray("covenantVaults")?.let { incoming ->
                        val merged = if (targetId == null) JSONArray() else loadCovenantVaults(targetId)
                        for (i in 0 until incoming.length()) {
                            val row = incoming.getJSONObject(i)
                            val identity = row.getJSONObject("record").getString("covenantId")
                            val old = (0 until merged.length()).map { merged.getJSONObject(it) }.find {
                                it.getJSONObject("record").getString("covenantId") == identity
                            }
                            check(old == null || old.toString() == row.toString()) { "Conflicting covenant vault recovery. Keep both backups." }
                            if (old == null) merged.put(row)
                        }
                        validateCovenantCatalog(merged)
                        check(merged.toString().length <= 4 * 1024 * 1024) { "Vault journal too large" }
                        merged
                    }
                    val restoredHd = decoded.optJSONArray("addresses")?.let { rows ->
                        val secretBytes = secret.toByteArray(Charsets.UTF_8)
                        try {
                            verifiedHdCatalogue(rows.toString(), secretBytes,
                                targetId?.let { preferences().getString(walletKey(it, "addresses"), null) })
                        } finally { secretBytes.fill(0) }
                    }
                    val restoredHidden = decoded.optJSONObject("hiddenKas")?.let { incoming ->
                        hiddenKasStore.prepareRestore(incoming, targetId) { pending ->
                            val bytes = secret.toByteArray(Charsets.UTF_8)
                            try { parseCore(SecureCore.verifySavedHiddenKas(bytes, pending.toString())) }
                            finally { bytes.fill(0) }
                        }
                    }
                    val restoredPwa = decoded.optJSONObject("pwaRecovery")?.let { incoming ->
                        val old = targetId?.let { loadPwaRecovery(it) }
                        check(old == null || canonicalJson(old) == canonicalJson(incoming)) {
                            "Conflicting PWA recovery journals. Keep both backups; existing data was preserved."
                        }
                        check(incoming.toString().toByteArray(Charsets.UTF_8).size <= 8 * 1024 * 1024) { "PWA recovery journal too large" }
                        incoming
                    }
                    check(!decoded.has("pwaRecovery") || restoredPwa != null) { "Invalid PWA recovery envelope" }
                    // Every validation, merge and encryption completes BEFORE a
                    // single preferences commit. No later recovery writes exist.
                    storeWallet(secret, address, restoredHd) { id ->
                        buildMap {
                            restoredHidden?.let { put("wallet.$id.kip22_kas", hiddenKasStore.encryptedForRestore(it, id)) }
                            restoredEvm?.let { put(walletKey(id, "evm_provider_v1"), encryptedRecovery(it.toString(), "kaspire-evm-provider", id, 4 * 1024 * 1024)) }
                            restoredVaults?.let { put(walletKey(id, "covenant_vaults"), encryptedRecovery(it.toString(), "kaspire-covenant-vaults", id, 4 * 1024 * 1024)) }
                            restoredOpeningFiles?.let { put(walletKey(id, "vault_opening_files"), it.toString()) }
                            restoredPwa?.let { put(walletKey(id, "pwa_recovery_v1"), encryptedRecovery(it.toString(), "kaspire-pwa-recovery", id, 8 * 1024 * 1024)) }
                        }
                    }
                    clearRestorePickerState()
                    backupInput.text.clear(); password.text.clear(); dialog.dismiss()
                    result.success(address)
                } catch (error: Exception) {
                    restoreError.setTextColor(Color.rgb(255, 125, 125))
                    restoreError.text = error.message ?: "Wrong password or damaged backup"
                }
            }
        }
        dialog.show()
    }

    private fun clearRestorePickerState() {
        selectedRestoreBackupUri = null
        restoreBackupSelector = null
        restoreBackupStatus = null
    }

    private fun resultFromCore(raw: String, result: MethodChannel.Result) {
        val json = parseCore(raw)
        result.success(json.toString())
    }

    private fun canonicalJson(value: Any?): String = when (value) {
        is JSONObject -> value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") { JSONObject.quote(it) + ":" + canonicalJson(value.get(it)) }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonicalJson(value.get(it)) }
        is String -> JSONObject.quote(value)
        null, JSONObject.NULL -> "null"
        else -> value.toString()
    }

    private fun extractPwaEvmRecovery(envelope: JSONObject, owner: String, from: String): JSONArray {
        val plain = PwaRecoveryCodec.decode(if (envelope.has("encoding")) envelope.getString("encoding") else null,
            if (envelope.has("data")) envelope.getString("data") else null, envelope.toString())
        val payload = JSONObject(plain)
        val signed = payload.getJSONObject("signed")
        val records = payload.getJSONObject("records")
        val payments = mutableMapOf<String, JSONObject>()
        for (name in records.keys().asSequence()) {
            if (!name.startsWith("payment.igra.") && !name.startsWith("payment.kasplex.")) continue
            val payment = JSONObject(records.getString(name))
            if (payment.optString("type") == "evm" && payment.optBoolean("completed") && payment.has("receipt")) {
                payments[payment.getJSONObject("signed").getString("transactionHash").lowercase()] = payment
            }
        }
        val result = JSONArray()
        for (name in signed.keys().asSequence()) {
            val entry = signed.getJSONObject(name)
            if (entry.optString("operation") != "signEvmTransaction" || entry.optString("walletAddress") != owner) continue
            val request = JSONObject(entry.getString("request"))
            check(request.getString("from").equals(from, true)) { "PWA L2 recovery sender differs from the restored wallet" }
            val transaction = entry.getJSONObject("result")
            val hash = transaction.getString("transactionHash")
            val cacheKey = "evm.provider." + hash.removePrefix("0x")
            val cached = if (records.has(cacheKey)) JSONObject(records.getString(cacheKey)) else null
            val state = if (cached?.has("receipt") == true) cached else payments[hash.lowercase()]
            val row = JSONObject().put("request", request).put("signed", transaction).put("completed", false)
            state?.optJSONObject("receipt")?.let { receipt ->
                val status = if (receipt.getString("status").matches(Regex("0x0*1"))) "confirmed" else "reverted"
                check(state.optString("status", state.optString("stage")) == status) { "PWA L2 receipt state differs" }
                row.put("completed", true).put("receipt", receipt)
            }
            check(result.length() < 2000) { "PWA L2 recovery journal too large" }
            result.put(row)
        }
        validateEvmProviderJournal(result)
        return result
    }

    private fun mergeEvmRecovery(sources: List<JSONArray>): JSONArray {
        val rows = sources.map { source ->
            validateEvmProviderJournal(source)
            (0 until source.length()).map { index ->
                val row = source.getJSONObject(index)
                EvmRecoveryRecord(evmRecoveryIdentity(row), canonicalJson(row.getJSONObject("request")),
                    canonicalJson(row.getJSONObject("signed")), row.getBoolean("completed"),
                    row.optJSONObject("receipt")?.let { canonicalJson(it) }, row.toString())
            }
        }
        return JSONArray().also { out ->
            for (row in EvmRecoveryMerge.merge(rows)) out.put(JSONObject(row.encoded))
            validateEvmProviderJournal(out)
        }
    }

    // Opaque cross-platform recovery is never executed by Android. Preserve it
    // encrypted and losslessly re-export it; conflicting snapshots fail closed.
    private fun loadPwaRecovery(walletId: String? = activeWalletId()): JSONObject? {
        val id = walletId ?: error("No active wallet")
        val raw = preferences().getString(walletKey(id, "pwa_recovery_v1"), null) ?: return null
        val box = JSONObject(raw)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, ensureVaultKey(), GCMParameterSpec(128, Base64.decode(box.getString("iv"), Base64.NO_WRAP)))
        cipher.updateAAD("kaspire-pwa-recovery:$id".toByteArray(Charsets.UTF_8))
        val plain = cipher.doFinal(Base64.decode(box.getString("ciphertext"), Base64.NO_WRAP))
        return try { JSONObject(plain.toString(Charsets.UTF_8)) } finally { plain.fill(0) }
    }

    private fun encryptedRecovery(raw: String, aad: String, id: String, limit: Int): String {
        val plain = raw.toByteArray(Charsets.UTF_8)
        try {
            check(plain.size <= limit) { "Recovery journal too large. Existing data was preserved." }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, ensureVaultKey())
            cipher.updateAAD("$aad:$id".toByteArray(Charsets.UTF_8))
            val encrypted = cipher.doFinal(plain)
            return try { JSONObject().put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
                .put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP)).toString() }
            finally { encrypted.fill(0) }
        } finally { plain.fill(0) }
    }

    // Additive encrypted metadata journal. A missing network response must never
    // erase a vault or a signed-but-not-yet-confirmed transaction.
    private fun loadEvmProviderJournal(walletId: String? = activeWalletId()): JSONArray {
        val id = walletId ?: error("No active wallet")
        val raw = preferences().getString(walletKey(id, "evm_provider_v1"), null) ?: return JSONArray()
        val box = JSONObject(raw)
        val iv = Base64.decode(box.getString("iv"), Base64.NO_WRAP)
        val encrypted = Base64.decode(box.getString("ciphertext"), Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, ensureVaultKey(), GCMParameterSpec(128, iv))
        cipher.updateAAD("kaspire-evm-provider:$id".toByteArray(Charsets.UTF_8))
        val plain = try { cipher.doFinal(encrypted) } finally { iv.fill(0); encrypted.fill(0) }
        return try { JSONArray(plain.toString(Charsets.UTF_8)) } finally { plain.fill(0) }
    }

    private fun saveEvmProviderJournal(list: JSONArray) {
        validateEvmProviderJournal(list)
        val id = activeWalletId() ?: error("No active wallet")
        val plain = list.toString().toByteArray(Charsets.UTF_8)
        check(plain.size <= 4 * 1024 * 1024 && list.length() <= 2000) { "L2 recovery journal is full. Existing data was preserved." }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, ensureVaultKey())
        cipher.updateAAD("kaspire-evm-provider:$id".toByteArray(Charsets.UTF_8))
        val encrypted = try { cipher.doFinal(plain) } finally { plain.fill(0) }
        val box = JSONObject().put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
        try { check(preferences().edit().putString(walletKey(id, "evm_provider_v1"), box.toString()).commit()) { "Could not save the exact signed L2 transaction. Nothing was submitted." } }
        finally { encrypted.fill(0) }
    }

    private fun evmRecoveryIdentity(row: JSONObject): String =
        row.getJSONObject("request").optJSONObject("providerBinding")?.let { "provider:" + it.getString("key") }
            ?: ("wallet:" + row.getJSONObject("signed").getString("transactionHash").lowercase())

    private fun validateEvmProviderJournal(list: JSONArray) {
        check(list.length() <= 2000 && list.toString().toByteArray(Charsets.UTF_8).size <= 4 * 1024 * 1024) { "L2 recovery journal exceeds its safe limit" }
        val ids = mutableSetOf<String>()
        for (i in 0 until list.length()) {
            val row = list.getJSONObject(i)
            val request = row.getJSONObject("request")
            val binding = request.optJSONObject("providerBinding")
            check(!request.has("providerBinding") || binding != null) { "Invalid dApp request binding" }
            check((binding == null || binding.getString("key").matches(Regex("[0-9a-f]{64}")) && binding.getString("digest").matches(Regex("[0-9a-f]{64}"))) &&
                ids.add(evmRecoveryIdentity(row)) && request.getLong("chainId") in setOf(38833L, 202555L) &&
                request.getString("from").matches(Regex("0x[0-9a-fA-F]{40}")) &&
                row.get("completed") is Boolean &&
                row.getJSONObject("signed").getString("transactionHash").matches(Regex("0x[0-9a-fA-F]{64}")) &&
                row.getJSONObject("signed").getString("rawTransaction").matches(Regex("0x[0-9a-fA-F]+"))) { "Invalid L2 recovery record" }
            if (row.getBoolean("completed")) {
                val receipt = row.getJSONObject("receipt")
                check(receipt.getString("transactionHash").equals(row.getJSONObject("signed").getString("transactionHash"), true) &&
                    receipt.getString("blockHash").matches(Regex("0x[0-9a-fA-F]{64}")) &&
                    receipt.getString("blockNumber").matches(Regex("0x[0-9a-fA-F]+")) &&
                    receipt.getString("status").matches(Regex("0x0*[01]"))) { "Invalid saved L2 receipt" }
            }
        }
    }

    private fun loadCovenantVaults(walletId: String? = activeWalletId()): JSONArray {
        val id = walletId ?: error("No active wallet")
        val raw = preferences().getString(walletKey(id, "covenant_vaults"), null) ?: return JSONArray()
        val box = JSONObject(raw)
        val encrypted = Base64.decode(box.getString("ciphertext"), Base64.NO_WRAP)
        val iv = Base64.decode(box.getString("iv"), Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, ensureVaultKey(), GCMParameterSpec(128, iv))
        cipher.updateAAD("kaspire-covenant-vaults:$id".toByteArray(Charsets.UTF_8))
        val plain = try { cipher.doFinal(encrypted) } finally { encrypted.fill(0); iv.fill(0) }
        return try { JSONArray(plain.toString(Charsets.UTF_8)) } finally { plain.fill(0) }
    }

    private fun validateCovenantCatalog(list: JSONArray) {
        check(list.length() <= 2000) { "Too many vault records" }
        val seen = mutableSetOf<String>()
        for (i in 0 until list.length()) {
            val item = list.getJSONObject(i)
            check(item.keys().asSequence().all { it == "record" || it == "pending" }) { "Unsupported vault journal field" }
            val record = parseCore(SecureCore.validateVaultRecord(item.getJSONObject("record").toString()))
            check(seen.add(record.getString("covenantId"))) { "Duplicate vault identity" }
            item.optJSONObject("pending")?.let {
                check(it.keys().asSequence().all { k -> k in setOf("transactionId", "wrpcJson", "submitJson", "action", "submitted") }) { "Unsupported pending vault field" }
                check(!it.has("submitted") || it.get("submitted") is Boolean) { "Invalid vault submission state" }
                check(it.getString("transactionId").matches(Regex("[0-9a-f]{64}"))) { "Invalid pending transaction" }
                check(it.getString("wrpcJson").length <= 512 * 1024) { "Pending transaction too large" }
            }
        }
    }

    private fun saveCovenantVaults(raw: String) {
        check(raw.length <= 4 * 1024 * 1024) { "Vault journal too large" }
        val id = activeWalletId() ?: error("No active wallet")
        val list = JSONArray(raw)
        validateCovenantCatalog(list)
        val ids = (0 until list.length()).map { list.getJSONObject(it).getJSONObject("record").getString("covenantId") }.toSet()
        val existing = loadCovenantVaults()
        check((0 until existing.length()).all { ids.contains(existing.getJSONObject(it).getJSONObject("record").getString("covenantId")) }) { "Vault records cannot be silently removed" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, ensureVaultKey())
        cipher.updateAAD("kaspire-covenant-vaults:$id".toByteArray(Charsets.UTF_8))
        val plain = raw.toByteArray(Charsets.UTF_8)
        val encrypted = try { cipher.doFinal(plain) } finally { plain.fill(0) }
        val box = JSONObject().put("iv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .put("ciphertext", Base64.encodeToString(encrypted, Base64.NO_WRAP))
        try { check(preferences().edit().putString(walletKey(id, "covenant_vaults"), box.toString()).commit()) { "Vault journal could not be updated. Keep the recovery file and any existing saved transaction; do not create a replacement vault." } }
        finally { encrypted.fill(0) }
    }

    private fun validateVaultOpeningFiles(files: JSONObject) {
        check(files.length() <= 2000 && files.toString().length <= 8 * 1024 * 1024) { "Encrypted opening files are too large" }
        for (cid in files.keys()) {
            check(cid.matches(Regex("[0-9a-f]{64}"))) { "Invalid opening file identity" }
            val raw = files.getString(cid)
            check(raw.length <= 512 * 1024) { "Encrypted opening file too large" }
            val box = JSONObject(raw)
            check(box.getString("format") == "kaspire-vault-recovery-pq-v1" &&
                box.keys().asSequence().toSet() == setOf("format", "salt", "nonce", "kemCiphertext", "ciphertext", "signature")) { "Invalid encrypted opening file" }
            for ((field, length) in listOf("salt" to 64, "nonce" to 48, "kemCiphertext" to 3136, "signature" to 9254)) {
                check(box.get(field) is String && box.getString(field).length == length && box.getString(field).matches(Regex("[0-9a-f]+"))) { "Invalid encrypted opening file field" }
            }
            val cipher = box.getString("ciphertext")
            check(cipher.length in 32..262176 && cipher.length % 2 == 0 && cipher.matches(Regex("[0-9a-f]+"))) { "Invalid encrypted opening ciphertext" }
        }
    }
    private fun loadVaultOpeningFiles(): JSONObject {
        val id = activeWalletId() ?: error("No active wallet")
        return JSONObject(preferences().getString(walletKey(id, "vault_opening_files"), "{}")!!).also { validateVaultOpeningFiles(it) }
    }
    private fun cacheVaultOpeningFile(record: JSONObject, file: String) {
        val id = activeWalletId() ?: error("No active wallet")
        val files = loadVaultOpeningFiles()
        val cid = record.getString("covenantId")
        // Only reached after native capsule validation or creating a sealed
        // capsule from our random draft. A verified external backup can repair
        // a corrupt cache (or replace an envelope for the SAME immutable key).
        val catalog = loadCovenantVaults()
        for (i in 0 until catalog.length()) {
            val known = catalog.getJSONObject(i).getJSONObject("record")
            if (known.getString("covenantId") == cid) {
                for (field in listOf("vaultAddress", "redeemScript", "scriptPublicKey", "templateHash", "protocol")) {
                    check(known.getString(field) == record.getString(field)) { "Opening file differs from the saved covenant. Existing file was preserved." }
                }
            }
        }
        files.put(cid, file); validateVaultOpeningFiles(files)
        check(preferences().edit().putString(walletKey(id, "vault_opening_files"), files.toString()).commit()) { "Could not save the encrypted opening file. Do not fund this vault." }
    }
    private fun saveVaultFile(record: JSONObject, file: String): String {
        val fileName = "Kaspire-Vault_${record.getString("covenantId").take(16)}_${System.currentTimeMillis()}.json"
        val uri = saveBackup(fileName, file, "Download/Kaspire-Vault-Recovery/")
        check(readBackup(uri) == file) { "Saved file verification failed. Do not fund the vault." }
        return "Downloads/Kaspire-Vault-Recovery/$fileName"
    }
    private fun vaultRecoveryDialog(data: String, seal: Boolean, colors: List<Int>?, result: MethodChannel.Result, openingRequest: String? = null, openingReviewHash: String? = null) {
        val walletId = activeWalletId() ?: error("No active wallet")
        val epoch = vaultOpeningEpoch
        val foreground = colors?.getOrNull(1) ?: Color.WHITE
        val first = passwordField("Recovery password (at least 12 characters)")
        val second = passwordField("Confirm recovery password")
        val errorText = TextView(this).apply { setTextColor(Color.rgb(240, 120, 120)) }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(36, 16, 36, 16)
            setBackgroundColor(colors?.getOrNull(0) ?: Color.rgb(16, 30, 29))
            addView(TextView(this@MainActivity).apply {
                text = if (seal && JSONObject(data).getJSONObject("terms").has("openingHash")) "This file contains the random opening key REQUIRED by the time-lock covenant. It is encrypted with Argon2id, XChaCha20-Poly1305, ML-KEM-1024 and ML-DSA-87. Keep an external backup and its strong password. Losing either permanently prevents opening; the wallet seed is NOT enough. Kaspire stores only the encrypted file. This protection is experimental, not independently audited."
                    else if (seal) "Encrypt public vault recovery metadata. No seed or wallet private key is included. Existing vault rules remain unchanged."
                    else if (openingRequest != null) "Enter this vault's opening-file password. The file is decrypted only inside native code for this exact reviewed opening. The covenant still requires the correct wallet signature and unlock time."
                    else "Enter the recovery file password. Importing an opening file stores only its encrypted bytes; opening funds still requires a separate review and password."
                setTextColor(foreground)
            })
            first.setTextColor(foreground); first.setHintTextColor(foreground); addView(first)
            if (seal) { second.setTextColor(foreground); second.setHintTextColor(foreground); addView(second) }
            addView(errorText)
        }
        val dialog = AlertDialog.Builder(this).setTitle(if (openingRequest != null) "Opening-file password" else if (seal) "Export vault recovery" else "Import vault recovery")
            .setView(ScrollView(this).apply { addView(content) })
            .setNegativeButton("Cancel") { _, _ -> first.text.clear(); second.text.clear(); result.success(null) }
            .setPositiveButton(if (openingRequest != null) "Unlock for this opening" else if (seal) "Encrypt & save" else "Import", null).setCancelable(false).create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            if (colors?.size == 3) {
                dialog.window?.setBackgroundDrawable(android.graphics.drawable.GradientDrawable().apply {
                    setColor(colors[0]); cornerRadius = dp(24).toFloat(); setStroke(dp(1), colors[2])
                })
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(colors[2])
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(colors[1])
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val chars = backupPasswordChars(first)
                val confirmation = backupPasswordChars(second)
                if (chars.size < 12 || (seal && !chars.contentEquals(confirmation))) {
                    chars.fill('\u0000'); confirmation.fill('\u0000')
                    errorText.text = "Use at least 12 characters and matching passwords."; return@setOnClickListener
                }
                confirmation.fill('\u0000')
                val encoded = java.nio.ByteBuffer.allocate(chars.size * 3)
                var passwordBytes: ByteArray? = null
                try {
                    check(chars.size <= 1024) { "Password too long" }
                    val encoder = Charsets.UTF_8.newEncoder()
                    check(!encoder.encode(java.nio.CharBuffer.wrap(chars), encoded, true).isError) { "Invalid password" }
                    encoder.flush(encoded)
                    passwordBytes = encoded.array().copyOf(encoded.position())
                } catch (e: Exception) {
                    errorText.text = e.message; return@setOnClickListener
                } finally { chars.fill('\u0000'); encoded.array().fill(0); first.text.clear(); second.text.clear() }
                val bytes = passwordBytes!!
                dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = false
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = false
                errorText.text = "Processing encrypted recovery file…"
                Thread {
                    try {
                        var source = data
                        var draft: ByteArray? = null
                        if (seal && JSONObject(data).getJSONObject("terms").has("openingHash")) {
                            val record = JSONObject(data); val terms = record.getJSONObject("terms")
                            draft = vaultOpenings.draft(walletId, terms.getString("instance"), terms.getString("openingHash"))
                            source = JSONObject().put("record", record).put("openingSecret", draft.joinToString("") { "%02x".format(it) }).toString()
                        }
                        val value = try { parseCore(SecureCore.vaultRecovery(bytes, source, seal)).getString("data") } finally { draft?.fill(0) }
                        val decoded = if (seal) null else JSONObject(value)
                        val record = if (seal) JSONObject(data) else decoded!!.optJSONObject("record") ?: decoded!!
                        parseCore(SecureCore.validateVaultRecord(record.toString()))
                        var opening: ByteArray? = null
                        if (openingRequest != null) {
                            val expected = parseCore(SecureCore.prepareCovenantVault(openingRequest)).getJSONObject("record")
                            check(record.getString("covenantId") == expected.getString("covenantId") && record.getString("scriptPublicKey") == expected.getString("scriptPublicKey") && record.getJSONObject("terms").getString("openingHash") == expected.getJSONObject("terms").getString("openingHash")) { "This is not the opening file for the reviewed vault" }
                            val raw = decoded!!.getString("openingSecret")
                            check(raw.matches(Regex("[0-9a-f]{64}"))) { "Invalid opening key" }
                            opening = ByteArray(32) { raw.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
                        }
                        runOnUiThread {
                            try {
                                check(activeWalletId() == walletId && epoch == vaultOpeningEpoch) { "Wallet/background state changed; try again" }
                                val answer = if (seal) {
                                    val path = saveVaultFile(record, value)
                                    if (record.getJSONObject("terms").has("openingHash")) {
                                        cacheVaultOpeningFile(record, value)
                                        vaultOpenings.forgetDraft(record.getJSONObject("terms").getString("openingHash"))
                                    }
                                    path
                                } else if (openingRequest != null) {
                                    val token = vaultOpenings.grant(walletId, openingReviewHash!!, opening!!)
                                    android.os.Handler(mainLooper).postDelayed({ vaultOpenings.discard(token) }, 60_001)
                                    token
                                } else {
                                    if (record.getJSONObject("terms").has("openingHash")) cacheVaultOpeningFile(record, data)
                                    record.toString()
                                }
                                dialog.dismiss(); result.success(answer)
                            } catch (e: Exception) { dialog.dismiss(); result.error("VAULT_RECOVERY", e.message, null) }
                            finally { opening?.fill(0) }
                        }
                    } catch (e: Exception) {
                        runOnUiThread { errorText.text = e.message ?: "Recovery failed"
                            dialog.getButton(AlertDialog.BUTTON_POSITIVE).isEnabled = true
                            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = true }
                    } finally { bytes.fill(0) }
                }.start()
            }
        }
        dialog.show()
    }

    private fun resultPreparedFromCore(
        raw: String,
        operation: String,
        result: MethodChannel.Result,
        kaspacomInApp: Boolean = false,
    ) {
        val json = parseCore(raw)
        val reviewHash = json.getString("reviewHash")
        val summary = when (operation) {
            "otsSignFunding" ->
                "TN10 OTS Vault · Fund device-only test vault\n" +
                    "From ${json.getString("sender")}\nTo ${json.getString("recipient")}\n" +
                    "Deposit ${json.getLong("amountSompi")} sompi\nNetwork fee ${json.getLong("feeSompi")} sompi\n" +
                    "No recovery from the regular wallet seed. Use only disposable test KAS."
            "signHiddenKas" ->
                "Public-key-hidden KAS · Kaspa Mainnet · experimental\n" +
                    "Recipient ${json.getString("recipient")}\nAmount ${json.getLong("amountSompi")} sompi\n" +
                    "Fee ${json.getLong("feeSompi")} sompi\nFresh change ${json.getString("changeAddress")}\n" +
                    "Signing reveals input public keys. Input addresses will be retired before signing.\nNot a post-quantum signature scheme."
            "signDotkMarket" ->
                "dot.k ${json.getString("action")} · ${json.getString("name")}\n" +
                    "Seller ${json.getString("seller")}\n" +
                    "Gross price ${json.getLong("priceSompi")} sompi\n" +
                    "Seller net ${json.getLong("sellerNetSompi")} sompi\n" +
                    "Marketplace fee ${json.getLong("marketplaceFeeSompi")} sompi (purchase only)\n" +
                    "Fee recipient ${json.getString("feeAddress")}\n" +
                    "Sale reserve ${json.getLong("saleReserveSompi")} sompi\n" +
                    "Network fee ${json.getLong("feeSompi")} sompi\n" +
                    "Account ${json.getString("sender")}\n" +
                    "Sale covenant ${json.getString("covenantId")}"
            "signCovenantVault" -> {
                val terms = json.getJSONObject("terms")
                "Covenant Vault · ${json.getString("action")}\n${terms.getString("name")}\n" +
                    "Owner ${terms.getString("owner")}\n" +
                    "Beneficiary ${terms.getString("beneficiary")}\n" +
                    "${if (terms.getString("kind") == "timeLock") "Unlock" else "Inactivity"} DAA ${terms.getLong("limitDaa")}\n" +
                    "Amount ${json.getLong("amountSompi")} sompi\nNetwork fee ${json.getLong("feeSompi")} sompi\n" +
                    "Beneficiary notice ${json.getLong("beneficiaryNoticeSompi")} sompi (not a fee)\n" +
                    "Recipient ${json.getString("recipient")}\nCovenant ${json.getString("covenantId")}"
            }
            "signTransaction" ->
                "Recipient ${json.getString("recipient")}\n" +
                    "Amount ${json.getLong("amountSompi")} sompi · " +
                    "Fee ${json.getLong("feeSompi")} sompi"
            "signTrestly" ->
                "KAS / kUSDT · ${json.getString("side").uppercase()}\n" +
                    "Pay ${java.math.BigDecimal(json.getString("amountIn")).movePointLeft(if(json.getString("side")=="buy") 8 else 6).stripTrailingZeros().toPlainString()} ${if(json.getString("side")=="buy") "KAS" else "kUSDT"}\n" +
                    "Receive ${java.math.BigDecimal(json.getString("amountOut")).movePointLeft(if(json.getString("side")=="buy") 6 else 8).stripTrailingZeros().toPlainString()} ${if(json.getString("side")=="buy") "kUSDT" else "KAS"}\n" +
                    "Maximum network fee ${java.math.BigDecimal(json.getString("maxFeeSompi")).movePointLeft(8).stripTrailingZeros().toPlainString()} KAS\n" +
                    "kUSDT storage: 1.5 KAS per state (not a fee)\n" +
                    "Pool ${json.getString("poolId")}"
            "signEvmTransaction" ->
                "${json.getString("network")} · Chain ${json.getLong("chainId")}\n" +
                    "Recipient ${json.getString("recipient")}\n" +
                    "${json.getString("displayAmount")} ${json.getString("tokenSymbol")} · " +
                    "Gas limit ${json.getLong("gasLimit")}\n" +
                    "Contract data ${json.getString("data")}\n" +
                    "Signing payload ${json.getString("unsignedTransactionHash")}"
            "signWyrmGenesis" ->
                "Covenant Wyrm genesis #${json.getInt("serial")}\n" +
                    "Element ${json.getInt("element")}\n" +
                    "Covenant ${json.getString("covenantId")}\n" +
                    "Permanent template ${json.getString("templateHash")}\n" +
                    "State reserve ${json.getLong("reserveSompi")} sompi · " +
                    "Fee ${json.getLong("feeSompi")} sompi"
            "signWyrmTransition" ->
                "Covenant Wyrm #${json.getInt("serial")} · ${json.getString("action")}\n" +
                    "Covenant ${json.getString("covenantId")}\n" +
                    "Action DAA ${json.getLong("actionDaaScore")}\n" +
                    "Permanent template ${json.getString("templateHash")}\n" +
                    "Fee ${json.getLong("feeSompi")} sompi"
            "signKcc20Transfer" ->
                "Recipient ${json.getString("recipient")}\n" +
                    "${json.getLong("amount")} raw ${json.getString("ticker")} · " +
                    "Fee ${json.getLong("feeSompi")} sompi"
            "signKcc20Plan" ->
                "Recipient ${json.getString("recipient")}\n" +
                    "${json.getLong("amount")} raw ${json.getString("ticker")}\n" +
                    "${json.getInt("transactionCount")} transactions · one approval for the complete payment\n" +
                    "Total network fee ${json.getLong("totalFeeSompi")} sompi\n" +
                    "Consolidation returns tokens to you; the final transaction pays the recipient.\n" +
                    "Only these exact transactions may be resumed."
            "signReveal" ->
                "Recipient ${json.getString("recipient")}\n" +
                    "${json.getString("kind").uppercase()} reveal · " +
                    "Fee ${json.getLong("feeSompi")} sompi"
            "signPolicyTransaction" ->
                "Vault ${json.getString("action")}\n" +
                    "${json.getLong("vaultAmountSompi")} sompi governed by covenant · " +
                    "Fee ${json.getLong("feeSompi")} sompi"
            "signPskt" ->
                if (json.optString("profile") in listOf("kasseal-tn10-swap-v1", "kasseal-tn10-prepare-v1", "kasseal-mainnet-swap-v1", "kasseal-mainnet-prepare-v1"))
                    "Kasseal · ${if (json.optString("profile").endsWith("-prepare-v1")) "PREPARE OWN TOKENS" else json.optString("side").uppercase()} ${json.optString("ticker")}\n" +
                        "Token covenant ${json.optString("tokenId")}\nMarket covenant ${json.optString("lpCovenantId")}\n" +
                        "Funding inputs and change are not trade proceeds.\n" +
                        "Wallet input ${json.optString("walletInputSompi")} sompi\nWallet output ${json.optString("walletOutputSompi")} sompi\n" +
                        "Network fee ${json.optString("feeSompi")} sompi\nTransaction ${json.optString("transactionId")}"
                else if (json.optString("profile") in listOf("kforge-tn10-swap-v1", "kforge-mainnet-swap-v1")) {
                    val trade = json.getJSONObject("tradeSummary").getJSONObject("verified")
                    "KForge · ${if (json.optString("profile") == "kforge-mainnet-swap-v1") "Mainnet" else "TN10"} · ${json.optString("side").uppercase()} ${json.optString("ticker")}\n" +
                        "Token amount ${trade.getString("tokens")} (whole tokens)\n" +
                        "Wallet ${if (json.optString("side") == "buy") "pays" else "receives"} ${trade.getString("walletNet")} sompi\n" +
                        "Market amount ${trade.getString("marketKas")} sompi\n" +
                        "Network fee ${trade.getString("networkFee")} sompi\n" +
                        "Token covenant ${json.optString("tokenId")}\n" +
                        "Market covenant ${json.optString("lpCovenantId")}\n" +
                        "Transaction ${json.getString("transactionId")}"
                }
                else if (json.optString("profile") in listOf("kasparocket-testnet-v1", "kasparocket-mainnet-v1"))
                    "KaspaRocket ${if (json.optString("profile") == "kasparocket-mainnet-v1") "Mainnet" else "TN10"} · ${json.optString("side").uppercase()}\n" +
                        "${json.optString("ticker")} · token ${json.optString("tokenId")}\n" +
                        "Pool covenant ${json.optString("lpCovenantId")}\n" +
                        "Transaction-derived wallet input ${json.optString("walletInputSompi")} sompi\n" +
                        "Transaction-derived wallet output ${json.optString("walletOutputSompi")} sompi\n" +
                        "Transaction-derived wallet net ${json.optString("walletNetSompi")} sompi\n" +
                        "Network fee ${json.optString("feeSompi")} sompi\n" +
                        "Transaction ${json.getString("transactionId")}\n" +
                        (0 until json.getJSONArray("outputs").length()).joinToString("\n") { index ->
                            val output = json.getJSONArray("outputs").getJSONObject(index)
                            "Output $index: ${output.getLong("amountSompi")} sompi · " +
                                (output.optString("address").ifEmpty { "covenant / non-standard script" })
                        }
                else if (json.optString("profile") == "kaspacom-market-v1") {
                    val terms = json.getJSONObject("tradeSummary")
                    "KaspaCom Mainnet · ${terms.getString("action")}\n" +
                        "${terms.getString("kind")} ${terms.optString("ticker")} ${terms.optString("tokenId")} ${terms.optString("assetId")}\n" +
                        "Account ${json.getString("sender")}\n" +
                        (if (json.optBoolean("finalFeeKnown")) "Network fee ${json.optString("feeSompi")} sompi\n"
                         else "Seller PSKT only · buyer adds funding\n") +
                        (0 until json.getJSONArray("outputs").length()).joinToString("\n") { index ->
                            val output = json.getJSONArray("outputs").getJSONObject(index)
                            "Output $index: ${output.getLong("amountSompi")} sompi · ${output.optString("address")}" }
                }
                else if (json.optString("profile") == "krc721-market-v1") {
                    val terms = json.getJSONObject("tradeSummary")
                    "NFT Market · ${terms.getString("action").uppercase()}\n" +
                        "${json.optString("ticker")} #${json.optString("tokenId")}\n" +
                        "Account ${json.getString("sender")}\n" +
                        (if (json.optBoolean("finalFeeKnown")) "Network fee ${json.optString("feeSompi")} sompi\n"
                         else "Seller authorization only · buyer supplies payment and network fee\n") +
                        (0 until json.getJSONArray("outputs").length()).joinToString("\n") { index ->
                            val output = json.getJSONArray("outputs").getJSONObject(index)
                            "Output $index: ${output.getLong("amountSompi")} sompi\n${output.optString("address")}" }
                }
                else "PSKT ${json.getString("transactionId").take(16)}…\n" +
                    "${json.getInt("selectedInputCount")} of ${json.getInt("inputCount")} inputs · " +
                    "${json.getInt("outputCount")} outputs · " +
                    (if (json.optBoolean("finalFeeKnown") && !json.isNull("feeSompi"))
                        "Fee ${json.getLong("feeSompi")} sompi"
                    else "Final fee unknown · buyer funding ${json.optLong("fundingDeficitSompi")} sompi plus fee") +
                    "\n" + (0 until json.getJSONArray("outputs").length()).joinToString("\n") { index ->
                        val output = json.getJSONArray("outputs").getJSONObject(index)
                        "Output $index: ${output.getLong("amountSompi")} sompi · " +
                            (if (output.optBoolean("signatureBound")) "BOUND" else "UNBOUND") +
                            "\n${output.optString("address", "Script: " + output.getString("scriptPublicKey"))}"
                    } + "\n${json.getJSONArray("warnings").length()} warning(s)"
            else -> error("Unsupported native review operation")
        }
        synchronized(authorizationLock) {
            val now = System.currentTimeMillis()
            nativeReviewSummaries.entries.removeIf { it.value.expiresAt <= now }
            nativeReviewSummaries[reviewHash] =
                NativeReviewSummary(operation, summary, now + 5 * 60_000L, kaspacomInApp)
        }
        result.success(json.toString())
    }

    private fun resultFromCoreArray(raw: String, result: MethodChannel.Result) {
        if (raw.trimStart().startsWith("{")) parseCore(raw)
        result.success(JSONArray(raw).toString())
    }

    private fun parseCore(raw: String): JSONObject {
        val json = JSONObject(raw)
        if (json.has("error")) error(json.getString("error"))
        return json
    }

    private val zkasExecutor = java.util.concurrent.Executors.newSingleThreadExecutor()
    // Accessed only from zkasExecutor. A failed disk commit cannot be retried
    // against potentially uncommitted in-memory SharedPreferences state.
    private val zkasSwapJournalFailed = mutableSetOf<String>()

    private fun zkasSwapJournal(id: String, address: String, value: String?): String? {
        val scope = "kaspire-zkas-swap:v1:$address"
        val key = walletKey(id, "zkas_swap_v1.$address")
        val prefs = preferences()
        check(key !in zkasSwapJournalFailed) { "Swap recovery storage is unavailable. Restart the app before continuing." }
        if (value != null) {
            check(value.length <= 1_000_000) { "Swap recovery history is too large. Existing data was preserved." }
            val rows = JSONArray(value)
            check(rows.length() <= 2000) { "Swap recovery history is too large. Existing data was preserved." }
            val sealed = encryptedRecovery(value, scope, id, 1_000_000)
            check(id == activeWalletId()) { "The selected wallet changed." }
            val saved = try { prefs.edit().putString(key, sealed).commit() }
            catch (_: Exception) { false }
            if (!saved) zkasSwapJournalFailed.add(key)
            check(saved) { "Swap recovery storage could not be committed. No new deposit was sent." }
            return null
        }
        val raw = prefs.getString(key, null) ?: return null
        val box = JSONObject(raw)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, ensureVaultKey(), GCMParameterSpec(128,
            Base64.decode(box.getString("iv"), Base64.NO_WRAP)))
        cipher.updateAAD("$scope:$id".toByteArray(Charsets.UTF_8))
        val plain = cipher.doFinal(Base64.decode(box.getString("ciphertext"), Base64.NO_WRAP))
        return try { plain.toString(Charsets.UTF_8) } finally { plain.fill(0) }
    }

    private fun zkasCall(call: io.flutter.plugin.common.MethodCall, result: MethodChannel.Result) {
        val context = applicationContext
        val method = call.method
        val address = call.argument<String>("walletAddress")
        val id = activeWalletId()
        if (method != "zkasLeave" && (id == null || address == null || !controlsAddress(id, address))) {
            result.error("ZKAS_WALLET", "ZKAS requires the selected local seed or private-key wallet.", null)
            return
        }
        val binding = if (method == "zkasSubmit") {
            (call.argument<String>("reviewHash") ?: error("Missing ZKAS review")).also {
                requireAuthorization(call, "signZkasPayment", it)
            }
        } else null
        zkasExecutor.execute {
            try {
                val value: String? = if (method == "zkasLeave") {
                    ZkasAndroid.setForeground(false, call.argument<Boolean>("transientPause") == true)
                    null
                } else {
                    check(id != null && id == activeWalletId() && address != null && controlsAddress(id, address)) {
                        "The selected wallet changed."
                    }
                    val token = ZkasAndroid.walletToken(context, id)
                    when (method) {
                        "zkasSwapJournalRead" -> zkasSwapJournal(id, address, null)
                        "zkasSwapJournalWrite" -> zkasSwapJournal(id, address,
                            call.argument<String>("value") ?: error("Missing swap recovery history."))
                        "zkasIdentity" -> withDecryptedSecret { ZkasAndroid.identity(it).address }
                        "zkasOpen" -> {
                            val account = withDecryptedSecret { ZkasAndroid.identity(it) }
                            ZkasAndroid.publicStatus(context, token, ZkasAndroid.open(context, token, account))
                        }
                        "zkasStatus" -> ZkasAndroid.publicStatus(context, token, ZkasAndroid.status(context, token))
                        "zkasRecheckHistory" -> {
                            val account = withDecryptedSecret { ZkasAndroid.identity(it) }
                            ZkasAndroid.recheckHistory(context, token, account.address)
                            null
                        }
                        "zkasPayoutAccepted" -> ZkasAndroid.payoutAccepted(context, token,
                            call.argument<String>("txid") ?: "", call.argument<String>("recipient") ?: "",
                            call.argument<String>("amount")?.toLongOrNull() ?: 0L).toString()
                        "zkasBackground" -> ZkasAndroid.backgroundPreference(context, call.argument<String>("choice"))
                        "zkasPrepare" -> {
                            val account = withDecryptedSecret { ZkasAndroid.identity(it) }
                            val plan = ZkasAndroid.prepare(context, token, account,
                                call.argument<String>("recipient") ?: "", call.argument<String>("amount") ?: "",
                                call.argument<Number>("depositDeadline")?.toLong())
                            synchronized(authorizationLock) {
                                nativeReviewSummaries[plan.binding] = NativeReviewSummary(
                                    "signZkasPayment",
                                    "ZKAS Mainnet shielded payment\nRecipient ${plan.recipient}\nAmount ${plan.amount} sompi · Maximum fee ${plan.fee} sompi",
                                    System.currentTimeMillis() + 120_000L,
                                )
                            }
                            JSONObject().put("reviewHash", plan.binding).put("recipient", plan.recipient)
                                .put("amount", plan.amount).put("fee", plan.fee).toString()
                        }
                        "zkasSubmit" -> {
                            val plan = ZkasAndroid.takePlan(token, binding ?: error("Missing ZKAS review"))
                            ZkasAndroid.submit(context, plan) { request ->
                                check(id == activeWalletId()) { "The selected wallet changed." }
                                withDecryptedSecret { ZkasNative.signPayment(it, request) }
                            }
                        }
                        else -> error("Invalid ZKAS operation")
                    }
                }
                runOnUiThread { result.success(value) }
            } catch (e: ZkasOpeningPending) {
                runOnUiThread { result.error("ZKAS_OPENING", e.message, null) }
            } catch (e: LinkageError) {
                runOnUiThread { result.error("ZKAS_ENGINE", "The local ZKAS engine is unavailable in this build.", null) }
            } catch (e: Exception) {
                val message = if (e is IllegalStateException) e.message
                    else "The local ZKAS node or engine is not ready yet."
                runOnUiThread { result.error("ZKAS", message, null) }
            }
        }
    }

    private fun preferences() = getSharedPreferences(preferencesName, MODE_PRIVATE)

    private data class MnemonicBackup(val mnemonic: String, val passphrase: String?)

    private fun encodeMnemonicSecret(mnemonic: String, passphrase: String): String {
        if (passphrase.isEmpty()) return "mnemonic:$mnemonic"
        val encoded = passphrase.toByteArray(Charsets.UTF_8)
            .joinToString("") { byte -> "%02x".format(byte.toInt() and 0xff) }
        return "mnemonic-passphrase:$encoded:$mnemonic"
    }

    private fun decodeMnemonicSecret(secret: String): MnemonicBackup {
        if (secret.startsWith("mnemonic:")) {
            return MnemonicBackup(secret.removePrefix("mnemonic:"), null)
        }
        val encoded = secret.removePrefix("mnemonic-passphrase:")
        val separator = encoded.indexOf(':')
        check(separator >= 0) { "Invalid passphrase wallet backup" }
        val passphraseHex = encoded.substring(0, separator)
        check(passphraseHex.length % 2 == 0) { "Invalid passphrase wallet backup" }
        val bytes = ByteArray(passphraseHex.length / 2) { index ->
            passphraseHex.substring(index * 2, index * 2 + 2).toInt(16).toByte()
        }
        val passphrase = try {
            bytes.toString(Charsets.UTF_8)
        } finally {
            bytes.fill(0)
        }
        return MnemonicBackup(encoded.substring(separator + 1), passphrase)
    }

    private fun walletKey(id: String, field: String) = "wallet_${id}_$field"

    private fun walletIds(): MutableList<String> {
        migrateLegacyWallet()
        val raw = preferences().getString(walletIdsKey, "[]") ?: "[]"
        val array = JSONArray(raw)
        return MutableList(array.length()) { index -> array.getString(index) }
    }

    private fun migrateLegacyWallet() {
        val prefs = preferences()
        if (prefs.contains(walletIdsKey)) return
        if (!prefs.contains(seedCiphertextKey) || !prefs.contains(seedIvKey) || !prefs.contains(addressKey)) {
            prefs.edit().putString(walletIdsKey, "[]").commit()
            return
        }
        val id = UUID.randomUUID().toString()
        prefs.edit()
            .putString(walletKey(id, "ciphertext"), prefs.getString(seedCiphertextKey, null))
            .putString(walletKey(id, "iv"), prefs.getString(seedIvKey, null))
            .putString(walletKey(id, "address"), prefs.getString(addressKey, null))
            .putString(walletKey(id, "name"), "Wallet 1")
            .putString(walletKey(id, "kind"), "native")
            .putString(walletIdsKey, JSONArray(listOf(id)).toString())
            .putString(activeWalletIdKey, id)
            .remove(seedCiphertextKey).remove(seedIvKey).remove(addressKey)
            .commit()
    }

    private fun hasNativeWallet(address: String? = null): Boolean {
        val prefs = preferences()
        return walletIds().any { id ->
            address == null || controlsAddress(id, address)
        }
    }

    private fun hdAddresses(id: String): JSONArray {
        val prefs = preferences()
        val stored = prefs.getString(walletKey(id, "addresses"), null)
        if (stored != null) try {
            return JSONArray(stored)
        } catch (_: Exception) {
            // Reconstruct the historical first-address record below.
        }
        val primary = prefs.getString(walletKey(id, "address"), null) ?: return JSONArray()
        return JSONArray().put(JSONObject().apply {
            put("address", primary)
            put("derivationPath", "m/44'/111111'/0'/0/0")
            put("coinType", 111111)
            put("account", 0)
            put("change", 0)
            put("index", 0)
            put("used", true)
        })
    }

    private fun controlsAddress(id: String, address: String): Boolean {
        if (!isKaspaAccountAddress(address)) return false
        if (sameKaspaAccount(preferences().getString(walletKey(id, "address"), null), address)) return true
        val addresses = hdAddresses(id)
        return (0 until addresses.length()).any {
            sameKaspaAccount(addresses.getJSONObject(it).optString("address"), address)
        }
    }

    private fun isKaspaAccountAddress(address: String): Boolean =
        Regex("^kaspa(test)?:[a-z0-9]{61,63}$").matches(address)

    private fun sameKaspaAccount(stored: String?, requested: String): Boolean {
        if (stored == null || !isKaspaAccountAddress(stored) || !isKaspaAccountAddress(requested)) {
            return false
        }
        val canonicalStored = SecureCore.addressWithPrefix(stored, false)
        val canonicalRequested = SecureCore.addressWithPrefix(requested, false)
        return isKaspaAccountAddress(canonicalStored) && canonicalStored == canonicalRequested
    }

    private fun hdPath(id: String, address: String): String? {
        val addresses = hdAddresses(id)
        return (0 until addresses.length())
            .map { addresses.getJSONObject(it) }
            .firstOrNull { sameKaspaAccount(it.optString("address"), address) }
            ?.optString("derivationPath")
            ?.takeIf { it.startsWith("m/") }
    }

    private fun activeWalletId(): String? {
        val ids = walletIds()
        val active = preferences().getString(activeWalletIdKey, null)
        return if (active != null && ids.contains(active)) active else ids.firstOrNull()
    }

    private fun activeWalletAddress(): String? = activeWalletId()?.let {
        preferences().getString(walletKey(it, "address"), null)
    }

    private fun listWalletsJson(): JSONArray {
        val prefs = preferences()
        val active = activeWalletId()
        return JSONArray().apply {
            walletIds().forEach { id ->
                put(JSONObject().apply {
                    put("id", id)
                    put("address", prefs.getString(walletKey(id, "address"), ""))
                    put("name", prefs.getString(walletKey(id, "name"), "Wallet"))
                    put("kind", prefs.getString(walletKey(id, "kind"), "native"))
                    put("active", id == active)
                    put("addresses", hdAddresses(id))
                })
            }
        }
    }

    private fun selectWallet(id: String) {
        check(walletIds().contains(id)) { "Unknown wallet" }
        preferences().edit().putString(activeWalletIdKey, id).commit()
    }

    private fun renameWallet(id: String, requestedName: String) {
        check(walletIds().contains(id)) { "Unknown wallet" }
        val name = requestedName.trim()
        check(name.isNotEmpty() && name.length <= 40 && !name.any { it.isISOControl() }) {
            "Wallet name must contain 1 to 40 visible characters"
        }
        preferences().edit().putString(walletKey(id, "name"), name).commit()
    }

    private fun storeWallet(secret: String, address: String, restoredHd: String? = null,
                            restoredRecords: (String) -> Map<String, String> = { emptyMap() }) {
        val prefs = preferences()
        val ids = walletIds()
        val existing = ids.firstOrNull { id -> prefs.getString(walletKey(id, "address"), null) == address }
        val id = existing ?: UUID.randomUUID().toString().also { ids.add(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, ensureVaultKey())
        val plaintext = secret.toByteArray(Charsets.UTF_8)
        val encrypted = try { cipher.doFinal(plaintext) } finally { plaintext.fill(0) }
        val wallet = linkedMapOf(
            walletKey(id, "ciphertext") to Base64.encodeToString(encrypted, Base64.NO_WRAP),
            walletKey(id, "iv") to Base64.encodeToString(cipher.iv, Base64.NO_WRAP),
            walletKey(id, "address") to address,
            walletKey(id, "name") to (prefs.getString(walletKey(id, "name"), "Wallet ${ids.indexOf(id) + 1}")!!),
            walletKey(id, "kind") to (if (secret.startsWith("private:")) "private-key" else "mnemonic"),
            walletKey(id, "addresses") to (restoredHd ?: prefs.getString(walletKey(id, "addresses"), null) ?: JSONArray().put(JSONObject().apply {
                put("address", address)
                put("derivationPath", if (secret.startsWith("private:")) "private-key" else "m/44'/111111'/0'/0/0")
                put("coinType", 111111)
                put("account", 0)
                put("change", 0)
                put("index", 0)
            }).toString()),
            activeWalletIdKey to id,
            walletIdsKey to JSONArray(ids).toString(),
        )
        try {
            WalletRestoreWrite.commit(wallet, { restoredRecords(id) }) { staged ->
                val editor = prefs.edit()
                for ((name, value) in staged) editor.putString(name, value)
                editor.commit()
            }
        } finally { encrypted.fill(0) }
        check(walletIds().contains(id)) { "Encrypted wallet registration was not persisted" }
        check(prefs.getString(walletKey(id, "address"), null) == address) {
            "Stored wallet address verification failed"
        }
        check(prefs.contains(walletKey(id, "ciphertext")) && prefs.contains(walletKey(id, "iv"))) {
            "Stored wallet encryption record verification failed"
        }
    }

    private fun decryptSecretBytes(address: String? = null): ByteArray {
        val prefs = preferences()
        val id = if (address == null) activeWalletId() else walletIds().firstOrNull {
            controlsAddress(it, address)
        }
        check(id != null) { "No signing wallet controls this address" }
        val encrypted = Base64.decode(prefs.getString(walletKey(id, "ciphertext"), null), Base64.NO_WRAP)
        val iv = Base64.decode(prefs.getString(walletKey(id, "iv"), null), Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, ensureVaultKey(), GCMParameterSpec(128, iv))
        val plaintext = try { cipher.doFinal(encrypted) } finally { encrypted.fill(0); iv.fill(0) }
        val path = address?.let { hdPath(id, it) }
        if (path == null || path == "m/44'/111111'/0'/0/0") return plaintext
        val prefix = "hd-path:$path:".toByteArray(Charsets.UTF_8)
        return try {
            ByteArray(prefix.size + plaintext.size).also { combined ->
                prefix.copyInto(combined)
                plaintext.copyInto(combined, prefix.size)
            }
        } finally {
            prefix.fill(0)
            plaintext.fill(0)
        }
    }

    private inline fun <T> withDecryptedSecret(
        address: String? = null,
        block: (ByteArray) -> T,
    ): T {
        val secret = decryptSecretBytes(address)
        return try { block(secret) } finally { secret.fill(0) }
    }

    private val hiddenKasStore by lazy { HiddenKasStore(
        { preferences() }, { activeWalletId() ?: error("No active wallet") },
        { ensureVaultKey() }, { block -> withDecryptedSecret { block(it) } }
    ) }

    /** Explicit reveal/import paths must render text; routine signing never calls this. */
    private fun decryptedSecretForExplicitUse(address: String? = null): String =
        withDecryptedSecret(address) { it.toString(Charsets.UTF_8) }

    private fun verifiedHdCatalogue(raw: String, secret: ByteArray, existingRaw: String?, allowRemoval: Boolean = false): String {
        val source = JSONArray(raw)
        check(source.length() in 1..2000) { "Invalid HD address list" }
        val verified = JSONArray()
        for (index in 0 until source.length()) {
                val candidate = source.getJSONObject(index)
                val coinType = candidate.getInt("coinType")
                val account = candidate.optInt("account", 0)
                val change = candidate.getInt("change")
                val addressIndex = candidate.getInt("index")
                val derived = JSONArray(SecureCore.deriveAddresses(
                    secret.copyOf(), coinType, account, change, addressIndex, 1,
                )).getJSONObject(0)
                check(derived.getString("address") == candidate.getString("address")) {
                    "HD address verification failed"
                }
                derived.put("used", candidate.optBoolean("used", false))
                derived.put("explicit", candidate.optBoolean("explicit", false))
                derived.put("receiveRotation", candidate.optBoolean("receiveRotation", false))
                verified.put(derived)
        }
        val primary = JSONArray(SecureCore.deriveAddresses(secret.copyOf(), 111111, 0, 0, 0, 1)).getJSONObject(0)
        val includesPrimary = (0 until verified.length()).any {
            verified.getJSONObject(it).getString("address") == primary.getString("address")
        }
        check(!allowRemoval || includesPrimary) { "The primary wallet address cannot be removed" }
        if (!includesPrimary) verified.put(primary)
        fun rows(array: JSONArray): List<HdCatalogRow> = (0 until array.length()).map {
            val row = array.getJSONObject(it)
            HdCatalogRow(row.getString("address"), row.getString("derivationPath"),
                row.getInt("coinType"), row.optInt("account", 0), row.getInt("change"), row.getInt("index"),
                row.optBoolean("used"), row.optBoolean("explicit"), row.optBoolean("receiveRotation"), row.toString())
        }
        val merged = HdAddressCatalog.merge(rows(JSONArray(existingRaw ?: "[]")), rows(verified), allowRemoval)
        return JSONArray().also { result -> merged.forEach { row ->
            result.put(JSONObject(row.encoded).put("used", row.used).put("explicit", row.explicit)
                .put("receiveRotation", row.receiveRotation))
        } }.toString()
    }

    private fun registerHdAddresses(raw: String, allowRemoval: Boolean = false) {
        val id = activeWalletId() ?: error("No active signing wallet")
        val merged = withDecryptedSecret { secret ->
            verifiedHdCatalogue(raw, secret, preferences().getString(walletKey(id, "addresses"), null), allowRemoval)
        }
        check(activeWalletId() == id) { "Wallet changed; existing addresses were preserved" }
        check(preferences().edit().putString(walletKey(id, "addresses"), merged).commit()) {
            "HD addresses could not be saved. Existing catalogue was preserved."
        }
    }

    private fun deleteWallet(requestedId: String? = null) {
        val prefs = preferences()
        val ids = walletIds()
        val id = requestedId ?: activeWalletId() ?: return
        val wasActive = id == activeWalletId()
        check(ids.remove(id)) { "Unknown wallet" }
        prefs.edit()
            .remove(walletKey(id, "ciphertext"))
            .remove(walletKey(id, "iv"))
            .remove(walletKey(id, "address"))
            .remove(walletKey(id, "name"))
            .remove(walletKey(id, "kind"))
            .remove(walletKey(id, "addresses"))
            .remove("wallet.$id.hidden_kas")
            .remove("wallet.$id.kip22_kas")
            .putString(walletIdsKey, JSONArray(ids).toString())
            .apply {
                if (ids.isEmpty()) remove(activeWalletIdKey)
                else if (wasActive) putString(activeWalletIdKey, ids.first())
            }
            .commit()
        if (ids.isEmpty()) {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            if (store.containsAlias(vaultAlias)) store.deleteEntry(vaultAlias)
        }
    }

    private val appUpdater by lazy { AndroidAppUpdater(applicationContext, ::verifyUpdateManifest) }
    private fun hasPin(): Boolean = preferences().contains(pinSaltKey) && preferences().contains(pinHashKey)

    private fun verifyUpdateManifest(payloadBase64: String, signatureBase64: String): Boolean {
        return try {
            val payload = Base64.decode(payloadBase64, Base64.NO_WRAP)
            val signatureBytes = Base64.decode(signatureBase64, Base64.NO_WRAP)
            val publicKeyBytes = Base64.decode(updateManifestPublicKey, Base64.NO_WRAP)
            val publicKey = KeyFactory.getInstance("RSA")
                .generatePublic(X509EncodedKeySpec(publicKeyBytes))
            Signature.getInstance("SHA256withRSA").run {
                initVerify(publicKey)
                update(payload)
                verify(signatureBytes)
            }.also {
                payload.fill(0)
                signatureBytes.fill(0)
                publicKeyBytes.fill(0)
            }
        } catch (_: Exception) {
            false
        }
    }

    private val updateManifestPublicKey =
        "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAmp4KFfshDFHNu8Cf2fZFdgocNGVDjGuXHD0LXcikROMVXumX18+wtL8n6tDA4EN2mKyIGMJFydCFXd8w1LoC2zs/SD10QF4yFmd9AxQ5y44nzQbyimLmLVYK3uHKzxRum8CU/KPwC/aBA1GnQWHsJqDQv55bmXsyEM3eWQ+a/PcPHdNqXpuRkHk8IP+mFxrBCTQ4Y7G299llcCQ5/IL5lOtJqpPb2vdiYrO5IaAE/6kw6bV3ur29Yy2gUWCzGlFhABaWjEzUOqrmCATTfsOhs0tiQY8P2Dvxc1/uHbjwPmOmBDUqZcGGWShbv6hmO2oorCZ5zHCR3LTPxndj0vL6EYuR3u5XYH4camhYieehnvYFJA5RClxlo/BlPzqZqT0K7sREfwfyVUE4GkX7Qq3JN75qHKi1jEVOdGTWg1AQnYRPoUIDmaZZ38Nf4ulZLDzki4/SU3mvstbHvprB8hK3mmsM48il+ihu+4JhO9FE9WT8eyTziD6ZYPqG5c1qr72460/YhMecjJq5GGI3NYl5l7UzR+giEx0hDfYMTW+PQRIYO5q3OBQlDIanX579TjrfrP2+9Jg8ebemZwlCTpxW8iJJBLQqag6GTdO+gtENHJSnaSll6JLzZWK+D+3gcvkLa+52H//YS2RUeVDzkbTkZi/tKh+67DzfCg0I/VcIYx0CAwEAAQ=="

    private fun pinDigest(pin: CharArray, salt: ByteArray): ByteArray {
        val spec = PBEKeySpec(pin, salt, 210_000, 256)
        return try {
            SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        } finally {
            spec.clearPassword()
            pin.fill('\u0000')
        }
    }

    private fun configurePinDialog(result: MethodChannel.Result) {
        val first = EditText(this).apply {
            hint = "4–8 digit PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            isSingleLine = true
        }
        val second = EditText(this).apply {
            hint = "Confirm PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            isSingleLine = true
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
            addView(first)
            addView(second)
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle(if (hasPin()) "Change Kaspire PIN" else "Create Kaspire PIN")
            .setMessage("Use 4–8 digits. After repeated failures Kaspire temporarily locks PIN approval.")
            .setView(content)
            .setNegativeButton("Cancel") { _, _ -> result.success(false) }
            .setPositiveButton("Save PIN", null)
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val one = first.text.toString()
                val two = second.text.toString()
                if (!one.matches(Regex("^[0-9]{4,8}$"))) {
                    first.error = "Enter 4–8 digits"
                    return@setOnClickListener
                }
                if (one != two) {
                    second.error = "PINs do not match"
                    return@setOnClickListener
                }
                val salt = ByteArray(32).also { SecureRandom().nextBytes(it) }
                val hash = pinDigest(one.toCharArray(), salt)
                preferences().edit()
                    .putString(pinSaltKey, Base64.encodeToString(salt, Base64.NO_WRAP))
                    .putString(pinHashKey, Base64.encodeToString(hash, Base64.NO_WRAP))
                    .remove(pinFailuresKey).remove(pinLockedUntilKey)
                    .commit()
                salt.fill(0); hash.fill(0); first.text.clear(); second.text.clear()
                dialog.dismiss()
                result.success(true)
            }
        }
        dialog.show()
    }

    private fun authorizeOperation(
        operation: String,
        binding: String,
        sessionMinutes: Int,
        result: MethodChannel.Result,
        dialogColors: List<Int>? = null,
        kaspacomInApp: Boolean = false,
    ) {
        check(sessionMinutes == 0 || sessionMinutes == 5 ||
            sessionMinutes == 10 || sessionMinutes == 15) {
            "Invalid authorization session duration"
        }
        val promptText = authorizationPrompt(operation, binding)
        if (promptText == null || binding.isEmpty() || binding.length > 16_384) {
            result.error("INVALID_AUTHORIZATION", "Invalid operation authorization request", null)
            return
        }
        if (kaspacomInApp) {
            check(synchronized(authorizationLock) {
                nativeReviewSummaries[binding]?.let {
                    it.kaspacomInApp && it.operation == operation &&
                        it.expiresAt >= System.currentTimeMillis()
                } == true
            }) { "No locally verified KaspaCom review for this operation" }
            // The theme-specific first-party screen is the explicit approval.
            // Reuse only a still-authenticated session; otherwise biometrics/PIN
            // are required below. Other signing profiles keep native approval.
            if (sessionMinutes > 0 &&
                System.currentTimeMillis() - lastSessionAuthenticationAtMs < sessionMinutes * 60_000L) {
                result.success(issueAuthorization(operation, binding))
                return
            }
        }
        if (operation == "signPersonalMessage") {
            showPersonalMessageReview(
                binding,
                promptText,
                operation,
                result,
                sessionMinutes,
            )
            return
        }
        authorizeAfterNativeReview(
            operation,
            binding,
            promptText,
            result,
            sessionMinutes,
            dialogColors,
        )
    }

    private fun requireKaspacomListing(operation: JSONObject) {
        check(operation.optString("kind") in setOf("krc20-list", "krc721-list", "kns-list") &&
            operation.getString("sender") == operation.getString("recipient")) {
            "Only KaspaCom listing inscriptions support this review"
        }
    }

    private fun showPersonalMessageReview(
        binding: String,
        promptText: String,
        operation: String,
        result: MethodChannel.Result,
        sessionMinutes: Int,
    ) {
        val separator = binding.indexOf('\u0000')
        if (separator <= 0 || separator == binding.lastIndex) {
            result.error("INVALID_AUTHORIZATION", "Invalid KIP-5 review binding", null)
            return
        }
        val address = binding.substring(0, separator)
        val message = binding.substring(separator + 1)
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), dp(8))
            addView(TextView(this@MainActivity).apply {
                text = "ADDRESS\n$address"
                setTextIsSelectable(true)
                setPadding(0, 0, 0, dp(16))
            })
            addView(TextView(this@MainActivity).apply {
                text = "MESSAGE\n$message"
                setTextIsSelectable(true)
            })
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Review KIP-5 message")
            .setView(ScrollView(this).apply { addView(content) })
            .setNegativeButton("Cancel") { _, _ -> result.success(null) }
            .setPositiveButton("Continue", null)
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                dialog.dismiss()
                authorizeAfterNativeReview(
                    operation,
                    binding,
                    promptText,
                    result,
                    sessionMinutes,
                )
            }
        }
        dialog.show()
    }

    private fun authorizeAfterNativeReview(
        operation: String,
        binding: String,
        promptText: String,
        result: MethodChannel.Result,
        sessionMinutes: Int,
        dialogColors: List<Int>? = null,
    ) {
        val sessionActive = sessionMinutes > 0 &&
            System.currentTimeMillis() - lastSessionAuthenticationAtMs <
                sessionMinutes * 60_000L
        if (sessionActive) {
            val colors = dialogColors?.takeIf { it.size == 3 }
            val title = TextView(this).apply {
                text = "Confirm authorization"
                textSize = 20f
                setPadding(dp(24), dp(24), dp(24), dp(12))
                if (colors != null) setTextColor(colors[1])
            }
            val content = TextView(this).apply {
                text = promptText
                textSize = 15f
                setTextIsSelectable(true)
                setPadding(dp(24), dp(8), dp(24), dp(16))
                if (colors != null) setTextColor(colors[1])
            }
            AlertDialog.Builder(this)
                .setCustomTitle(title)
                .setView(ScrollView(this).apply { addView(content) })
                .setNegativeButton("Cancel") { _, _ -> result.success(null) }
                .setPositiveButton("Approve") { _, _ ->
                    result.success(issueAuthorization(operation, binding))
                }
                .setCancelable(false)
                .create()
                .apply {
                    setOnShowListener {
                        window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        if (colors != null) {
                            window?.setBackgroundDrawable(android.graphics.drawable.GradientDrawable().apply {
                                setColor(colors[0]); cornerRadius = dp(24).toFloat()
                                setStroke(dp(1), colors[2])
                            })
                            getButton(AlertDialog.BUTTON_POSITIVE).setTextColor(colors[2])
                            getButton(AlertDialog.BUTTON_NEGATIVE).setTextColor(colors[1])
                        }
                    }
                    show()
                }
            return
        }
        val pinAvailable = hasPin()
        val authenticators = if (pinAvailable) {
            // A custom negative button cannot be combined with DEVICE_CREDENTIAL.
            // Prefer biometrics and expose the independently rate-limited Kaspire
            // PIN as the explicit fallback instead.
            BiometricManager.Authenticators.BIOMETRIC_STRONG
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_STRONG
        }
        if (BiometricManager.from(this).canAuthenticate(authenticators) !=
            BiometricManager.BIOMETRIC_SUCCESS
        ) {
            if (pinAvailable) {
                authorizeWithKaspirePin(operation, binding, promptText, result)
            } else {
                authorizeWithDeviceCredential(operation, binding, promptText, result)
            }
            return
        }
        val prompt = BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(
                    authenticationResult: BiometricPrompt.AuthenticationResult,
                ) {
                    lastSessionAuthenticationAtMs = System.currentTimeMillis()
                    result.success(issueAuthorization(operation, binding))
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    if (pinAvailable &&
                        errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                    ) {
                        authorizeWithKaspirePin(
                            operation,
                            binding,
                            promptText,
                            result,
                        )
                    } else {
                        result.success(null)
                    }
                }
            },
        )
        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Authorize Kaspire")
            .setSubtitle(promptText)
            .setAllowedAuthenticators(authenticators)
            .apply {
                if (pinAvailable) setNegativeButtonText("Use Kaspire PIN")
            }
            .build()
        prompt.authenticate(promptInfo)
    }

    private fun authorizeWithKaspirePin(
        operation: String,
        binding: String,
        promptText: String,
        result: MethodChannel.Result,
    ) {
        verifyPinDialog(promptText, object : MethodChannel.Result {
            override fun success(value: Any?) {
                if (value == true) {
                    lastSessionAuthenticationAtMs = System.currentTimeMillis()
                    result.success(issueAuthorization(operation, binding))
                } else {
                    result.success(null)
                }
            }

            override fun error(code: String, message: String?, details: Any?) =
                result.error(code, message, details)

            override fun notImplemented() = result.notImplemented()
        })
    }

    private fun authorizationPrompt(operation: String, binding: String): String? = when (operation) {
        in nativeReviewOperations ->
            synchronized(authorizationLock) {
                nativeReviewSummaries[binding]
                    ?.takeIf {
                        it.operation == operation &&
                            it.expiresAt >= System.currentTimeMillis()
                    }
                    ?.text
            }
        "signPersonalMessage" -> "Authorize the KIP-5 address and message shown by Kaspire"
        "signInternalNexusChallenge" -> if (validInternalNexusBinding(binding))
            "Unlock private NFT offers and notifications inside Kaspire. No funds are spent or locked." else null
        "exportPrivateKey" -> "Reveal the private key for\n$binding"
        "exportRecoveryPhrase" -> "Reveal this wallet's recovery phrase"
        "exportEncryptedBackup" -> "Export this wallet as an encrypted backup"
        "deleteWallet" -> "Permanently delete this wallet from the device"
        else -> null
    }

    private fun validInternalNexusBinding(binding: String): Boolean {
        val separator = binding.indexOf('\u0000')
        if (separator <= 0) return false
        val address = binding.substring(0, separator)
        if (!address.matches(Regex("kaspa:[a-z0-9]{40,80}"))) return false
        val lines = binding.substring(separator + 1).split('\n')
        if (lines.size != 11 || lines[0] != "Kaspire Internal NFT Offers" || lines[1] != "" ||
            lines[2] != "Domain: kaspire.kaslab.space" || lines[3] != "Purpose: internal-private-offers-v1" ||
            lines[4] != "Wallet: $address" || !lines[5].matches(Regex("Nonce: [A-Za-z0-9_-]{43}")) ||
            !lines[6].startsWith("Issued at: ") || !lines[7].startsWith("Expires at: ") || lines[8] != "" ||
            lines[9] != "Authenticate this wallet for private offers and notifications inside Kaspire only." ||
            lines[10] != "This signature does not create a transaction or spend funds.") return false
        return runCatching {
            val issued = java.time.Instant.parse(lines[6].removePrefix("Issued at: "))
            val expires = java.time.Instant.parse(lines[7].removePrefix("Expires at: "))
            val lifetime = java.time.Duration.between(issued, expires).toMillis()
            lifetime in 1L..360_000L
        }.getOrDefault(false)
    }

    private fun issueAuthorization(operation: String, binding: String): String {
        val token = UUID.randomUUID().toString()
        synchronized(authorizationLock) {
            val now = System.currentTimeMillis()
            operationAuthorizations.entries.removeIf { it.value.expiresAt <= now }
            operationAuthorizations[token] =
                OperationAuthorization(operation, binding, now + authorizationLifetimeMs)
        }
        return token
    }

    private fun authorizeWithDeviceCredential(
        operation: String,
        binding: String,
        promptText: String,
        result: MethodChannel.Result,
    ) {
        val keyguard = getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        if (!keyguard.isDeviceSecure || pendingDeviceCredentialAuthorization != null) {
            result.error(
                "AUTH_UNAVAILABLE",
                "Configure a Kaspire PIN or secure Android lock screen first",
                null,
            )
            return
        }
        val intent = keyguard.createConfirmDeviceCredentialIntent(
            "Authorize Kaspire",
            promptText,
        )
        if (intent == null) {
            result.error("AUTH_UNAVAILABLE", "Android device credential is unavailable", null)
            return
        }
        pendingDeviceCredentialAuthorization = Triple(operation, binding, result)
        startActivityForResult(intent, deviceCredentialRequestCode)
    }

    @Deprecated("Android activity-result compatibility path for API 26–29")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == deviceCredentialRequestCode) {
            val pending = pendingDeviceCredentialAuthorization
            pendingDeviceCredentialAuthorization = null
            if (pending != null) {
                if (resultCode == RESULT_OK) {
                    lastSessionAuthenticationAtMs = System.currentTimeMillis()
                    pending.third.success(issueAuthorization(pending.first, pending.second))
                } else {
                    pending.third.success(null)
                }
            }
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    private fun requireAuthorization(
        call: io.flutter.plugin.common.MethodCall,
        operation: String,
        binding: String,
    ) {
        val token = call.argument<String>("authorizationToken")
            ?: error("Missing operation authorization")
        val authorization = synchronized(authorizationLock) {
            operationAuthorizations.remove(token)
        } ?: error("Invalid or already consumed operation authorization")
        if (
            authorization.expiresAt < System.currentTimeMillis() ||
            authorization.operation != operation ||
            !MessageDigest.isEqual(
                authorization.binding.toByteArray(Charsets.UTF_8),
                binding.toByteArray(Charsets.UTF_8),
            )
        ) {
            error("Operation authorization does not match this request")
        }
        if (operation in nativeReviewOperations) {
            synchronized(authorizationLock) {
                nativeReviewSummaries.remove(binding)
            }
        }
    }

    private fun verifyPinDialog(reason: String, result: MethodChannel.Result) {
        if (!hasPin()) { result.success(false); return }
        val prefs = preferences()
        val now = System.currentTimeMillis()
        val lockedUntil = prefs.getLong(pinLockedUntilKey, 0L)
        if (lockedUntil > now) {
            result.error("PIN_LOCKED", "PIN locked for ${(lockedUntil - now + 999) / 1000} seconds", null)
            return
        }
        val input = EditText(this).apply {
            hint = "Kaspire PIN"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            isSingleLine = true
            setPadding(dp(24), dp(12), dp(24), dp(12))
        }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Authorize with PIN")
            .setMessage(reason)
            .setView(input)
            .setNegativeButton("Cancel") { _, _ -> result.success(false) }
            .setPositiveButton("Authorize", null)
            .setCancelable(false)
            .create()
        dialog.setOnShowListener {
            dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val entered = input.text.toString()
                if (!entered.matches(Regex("^[0-9]{4,8}$"))) {
                    input.error = "Enter your 4–8 digit PIN"
                    return@setOnClickListener
                }
                val salt = Base64.decode(prefs.getString(pinSaltKey, null), Base64.NO_WRAP)
                val expected = Base64.decode(prefs.getString(pinHashKey, null), Base64.NO_WRAP)
                val actual = pinDigest(entered.toCharArray(), salt)
                val valid = MessageDigest.isEqual(expected, actual)
                salt.fill(0); expected.fill(0); actual.fill(0); input.text.clear()
                if (valid) {
                    prefs.edit().remove(pinFailuresKey).remove(pinLockedUntilKey).commit()
                    dialog.dismiss()
                    result.success(true)
                } else {
                    val failures = prefs.getInt(pinFailuresKey, 0) + 1
                    val editor = prefs.edit().putInt(pinFailuresKey, failures)
                    if (failures >= 5) {
                        val exponent = (failures - 5).coerceAtMost(5)
                        val seconds = (30L shl exponent).coerceAtMost(900L)
                        editor.putLong(pinLockedUntilKey, System.currentTimeMillis() + seconds * 1000)
                        editor.commit()
                        dialog.dismiss()
                        result.error("PIN_LOCKED", "Too many attempts. PIN locked for $seconds seconds", null)
                    } else {
                        editor.commit()
                        input.error = "Incorrect PIN · ${5 - failures} attempts before lock"
                    }
                }
            }
        }
        dialog.show()
    }

    private fun clearPin() {
        preferences().edit()
            .remove(pinSaltKey).remove(pinHashKey)
            .remove(pinFailuresKey).remove(pinLockedUntilKey)
            .commit()
    }

    private fun ensureVaultKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(vaultAlias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        return try {
            generator.init(keySpec(strongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P))
            generator.generateKey()
        } catch (_: Exception) {
            if (store.containsAlias(vaultAlias)) store.deleteEntry(vaultAlias)
            generator.init(keySpec(strongBox = false))
            generator.generateKey()
        }
    }

    private fun keySpec(strongBox: Boolean): KeyGenParameterSpec {
        val builder = KeyGenParameterSpec.Builder(vaultAlias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
        // Operation authorization is enforced immediately before import, export and signing.
        // Android 15+ additionally prevents vault-key use while the device is locked.
        // Android documents unlock-required Keystore bugs on Android 12 through 14.
        if (Build.VERSION.SDK_INT >= 35) builder.setUnlockedDeviceRequired(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) builder.setIsStrongBoxBacked(strongBox)
        return builder.build()
    }

    private fun isHardwareBacked(): Boolean {
        val key = ensureVaultKey()
        val info = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore")
            .getKeySpec(key, KeyInfo::class.java) as KeyInfo
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            info.securityLevel == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT || info.securityLevel == KeyProperties.SECURITY_LEVEL_STRONGBOX
        } else @Suppress("DEPRECATION") info.isInsideSecureHardware
    }
}
