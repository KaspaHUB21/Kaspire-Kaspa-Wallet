import 'package:flutter/material.dart';

import '../widgets/hub21_material.dart';
import '../widgets/transaction_fact_row.dart';

import 'package:flutter/services.dart';

import '../models/asset_send_intent.dart';
import '../decimal_input_formatter.dart';
import '../models/kaspa_payment_request.dart';
import '../models/wallet_snapshot.dart';
import '../number_format.dart';
import '../services/kaspa_api.dart';
import '../services/native_security.dart';
import "../services/hd_account_service.dart";
import '../services/signer_service.dart';
import '../services/activity_store.dart';
import '../theme.dart';
import '../services/app_settings.dart';
import '../services/preferences_service.dart';
import '../services/network_settings.dart';
import 'asset_send_screen.dart';
import 'qr_scanner_screen.dart';
import 'address_book_screen.dart';
import 'kron_dex_screen.dart';
import 'zkas_session.dart';
import 'zkas_explorer_screen.dart';
import '../kaspa_address.dart';
import '../services/zkas_amount.dart';

class SendScreen extends StatefulWidget {
  const SendScreen({
    super.key,
    required this.address,
    required this.onDone,
    this.initialAsset,
    this.zkas,
  });
  final String address;
  final VoidCallback onDone;
  final AssetSendIntent? initialAsset;
  final ZkasSession? zkas;

  @override
  State<SendScreen> createState() => _SendScreenState();
}

class _SendScreenState extends State<SendScreen> {
  @override
  Widget build(BuildContext context) => DefaultTabController(
    length: widget.zkas == null ? 2 : 1,
    initialIndex: widget.zkas != null || widget.initialAsset == null ? 0 : 1,
    child: Column(
      children: [
        SafeArea(
          bottom: false,
          child: Hub21Readable(
            padding: EdgeInsets.zero,
            child: TabBar(
              tabs: widget.zkas == null
                  ? const [Tab(text: 'KAS'), Tab(text: 'ASSETS')]
                  : const [Tab(text: 'ZKAS')],
            ),
          ),
        ),
        Expanded(
          child: TabBarView(
            children: [
              _KasSendPanel(
                address: widget.address,
                onDone: widget.onDone,
                zkas: widget.zkas,
              ),
              if (widget.zkas == null)
                NetworkSettings.isTestnet
                    ? _TestnetAssetsUnavailable(address: widget.address)
                    : AssetSendScreen(
                        address: widget.address,
                        onDone: widget.onDone,
                        initialAsset: widget.initialAsset,
                      ),
            ],
          ),
        ),
      ],
    ),
  );
}

class _KasSendPanel extends StatefulWidget {
  const _KasSendPanel({required this.address, required this.onDone, this.zkas});
  final String address;
  final VoidCallback onDone;
  final ZkasSession? zkas;
  @override
  State<_KasSendPanel> createState() => _KasSendPanelState();
}

class _KasSendPanelState extends State<_KasSendPanel> {
  final _recipient = TextEditingController();
  final _amount = TextEditingController();
  final _api = KaspaApi();
  final _signer = SignerService();
  final _security = NativeSecurity();
  final _preferences = PreferencesService();
  String? _error;
  _PaymentReceipt? _receipt;
  bool _working = false;
  bool _sendAll = false;
  String get _symbol => widget.zkas == null ? 'KAS' : 'ZKAS';
  late final Future<HdAccountScope> _account = HdAccountService().resolve(
    widget.address,
  );
  late final Future<WalletSnapshot> _wallet = _account.then((account) {
    final balance = _api.loadBalanceSompiForAddresses(account.networkAddresses);
    return _api.loadWalletBalance(
      account.primaryAddress,
      balanceSompi: balance,
    );
  });

  @override
  void dispose() {
    _recipient.dispose();
    _amount.dispose();
    super.dispose();
  }

  int? _sompi(String raw) {
    final normalized = raw.trim().replaceAll(',', '.');
    if (!RegExp(r'^\d+(\.\d{1,8})?$').hasMatch(normalized)) return null;
    final parts = normalized.split('.');
    final whole = int.tryParse(parts[0]);
    if (whole == null) return null;
    final fraction = parts.length == 2 ? parts[1].padRight(8, '0') : '00000000';
    return whole * 100000000 + int.parse(fraction);
  }

  Future<void> _scanPayment() async {
    final value = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => QrScannerScreen(zkas: widget.zkas != null),
      ),
    );
    if (value == null || !mounted) return;
    final request = KaspaPaymentRequest.tryParse(
      value,
      zkas: widget.zkas != null,
    );
    if (request == null) return;
    setState(() {
      _recipient.text = request.address;
      if (request.amount != null) {
        _amount.text = request.amount!;
        _sendAll = false;
      }
    });
  }

  Future<void> _chooseContact() async {
    final address = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => AddressBookScreen(
          selectAddress: true,
          zkas: widget.zkas != null,
          zkasOwnAddress: widget.zkas?.address,
        ),
      ),
    );
    if (address != null && mounted) _recipient.text = address;
  }

  Future<void> _review() async {
    if (widget.zkas case final session?) return _reviewZkas(session);
    final paymentRequest = KaspaPaymentRequest.tryParse(_recipient.text);
    if (paymentRequest?.amount != null && _amount.text.trim().isEmpty) {
      _amount.text = paymentRequest!.amount!;
    }
    final amountSompi = _sendAll ? 0 : _sompi(_amount.text);
    if (!_sendAll && (amountSompi == null || amountSompi <= 0)) {
      setState(
        () => _error = 'Enter an amount with no more than 8 decimal places.',
      );
      return;
    }
    setState(() {
      _working = true;
      _error = null;
      _receipt = null;
    });
    final String recipient;
    try {
      recipient = await _api.resolveWalletInput(
        paymentRequest?.address ?? _recipient.text,
      );
      if (AppSettings.recipientAllowlist.value &&
          !await _preferences.isAddressBookRecipient(recipient)) {
        throw StateError(
          'This recipient is not in your address book. Add it first or '
          'disable the recipient allowlist.',
        );
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _working = false;
          _error = error.toString();
        });
      }
      return;
    }
    final account = await _account;
    if (!await _security.hasNativeWalletFor(account.primaryAddress)) {
      setState(() {
        _working = false;
        _error = 'This is a watch-only address. Import or create the matching native wallet first.';
      });
      return;
    }
    String? trackedTransactionId;
    try {
      final results = await Future.wait([
        _api.loadUtxosForAddresses(account.networkAddresses),
        _api.loadFeeRate(),
      ]);
      final prepared = await _signer.prepare(
        sender: account.primaryAddress,
        recipient: recipient,
        amountSompi: amountSompi!,
        feeRate: results[1] as double,
        utxosJson: results[0] as String,
        walletAddress: account.primaryAddress,
        signers: account.transactionSigners,
        sendAll: _sendAll,
      );
      if (!mounted) return;
      final approved = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (context) =>
            _ConfirmPayment(recipient: recipient, payment: prepared),
      );
      if (approved != true) return;
      if (!mounted) return;
      final signed = await _signer.sign(prepared);
      trackedTransactionId = signed.transactionId;
      await ActivityStore().recordKasTransfer(
        wallet: account.primaryAddress,
        recipient: recipient,
        transactionId: signed.transactionId,
        amountSompi: prepared.amountSompi,
        timestamp: DateTime.now(),
        status: TransactionStatus.pending,
      );
      final broadcastId = await _api.broadcast(signed.submitJson);
      if (broadcastId.isNotEmpty && broadcastId != signed.transactionId) {
        throw StateError('Node returned a mismatching transaction ID.');
      }
      await ActivityStore().updateStatus(
        signed.transactionId,
        TransactionStatus.accepted,
      );
      if (mounted) {
        setState(
          () => _receipt = _PaymentReceipt(
            transactionId: signed.transactionId,
            sender: account.primaryAddress,
            recipient: recipient,
            amountSompi: prepared.amountSompi,
            feeSompi: prepared.feeSompi,
            changeSompi: prepared.changeSompi,
            mass: prepared.mass,
            inputCount: prepared.inputCount,
            outputCount: prepared.outputCount,
            sentAt: DateTime.now(),
          ),
        );
        _recipient.clear();
        _amount.clear();
      }
    } catch (error) {
      if (trackedTransactionId != null) {
        await ActivityStore().updateStatus(
          trackedTransactionId,
          TransactionStatus.failed,
        );
      }
      if (mounted) {
        setState(
          () => _error = error.toString().replaceFirst('Bad state: ', ''),
        );
      }
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _reviewZkas(ZkasSession session) async {
    if (_working) return;
    setState(() {
      _working = true;
      _error = null;
    });
    try {
      if (!session.sendReady || session.address == null)
        throw StateError(session.syncLabel);
      final request = KaspaPaymentRequest.tryParse(_recipient.text, zkas: true);
      final input = request?.address ?? _recipient.text.trim();
      if (!isZkasMainnetAddress(input))
        throw StateError('Enter a valid ZKAS Mainnet address.');
      final recipient = input.toLowerCase();
      if (request?.amount != null && _amount.text.trim().isEmpty)
        _amount.text = request!.amount!;
      final amount = zkasParseAmount(_amount.text)?.toInt();
      if (amount == null)
        throw StateError('Enter an amount with no more than 8 decimal places.');
      if (AppSettings.recipientAllowlist.value &&
          !await _preferences.isAddressBookRecipient(recipient)) {
        throw StateError(
          'This recipient is not in your address book. Add it first or disable the recipient allowlist.',
        );
      }
      final sender = session.address!;
      final prepared = await _security.zkasPrepare(
        session.walletAddress,
        recipient,
        '$amount',
      );
      final hash = prepared['reviewHash'];
      final fee = int.tryParse('${prepared['fee']}');
      if (hash is! String ||
          !zkasHash.hasMatch(hash) ||
          prepared['recipient'] != recipient ||
          prepared['amount'] != '$amount' ||
          fee == null ||
          fee <= 0 ||
          fee > zkasMaxFeeSompi) {
        throw StateError(
          'The prepared ZKAS payment does not match your request.',
        );
      }
      if (!mounted) return;
      final approved = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) => _ConfirmPayment(
          recipient: recipient,
          zkasReview: (amount: amount, fee: fee, hash: hash),
        ),
      );
      if (approved != true || !mounted) return;
      final result = await _security.zkasSubmit(session.walletAddress, hash);
      final id = result['txid'];
      if (id is! String || !zkasHash.hasMatch(id))
        throw StateError(
          'ZKAS broadcast outcome is unknown. Do not repeat this payment.',
        );
      if (!mounted) return;
      setState(
        () => _receipt = _PaymentReceipt(
          transactionId: id,
          sender: sender,
          recipient: recipient,
          amountSompi: amount,
          feeSompi: fee,
          sentAt: DateTime.now(),
          symbol: 'ZKAS',
        ),
      );
      _recipient.clear();
      _amount.clear();
      await session.refresh();
    } catch (e) {
      if (mounted)
        setState(
          () => _error = e is PlatformException
              ? e.message ?? 'ZKAS payment is unavailable.'
              : e.toString().replaceFirst('Bad state: ', ''),
        );
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = widget.zkas;
    final receipt = _receipt;
    if (receipt != null) {
      return _PaymentSuccess(
        receipt: receipt,
        onDone: () {
          setState(() => _receipt = null);
          widget.onDone();
        },
      );
    }
    return SafeArea(
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          const SizedBox(height: 8),
          Hub21Readable(
            child: Text(
              displayLabel('SEND $_symbol'),
              style: TextStyle(
                fontSize: 28,
                fontWeight: FontWeight.w900,
                letterSpacing: -.8,
              ),
            ),
          ),
          const SizedBox(height: 8),
          Hub21Readable(
            child: Text(
              session == null
                  ? 'The native Rust core independently verifies UTXOs, outputs, change, fee and the approved review hash.'
                  : 'The native Rust core independently verifies the shielded recipient, amount, fee and approved payment.',
              style: const TextStyle(color: KasVaultTheme.muted, height: 1.4),
            ),
          ),
          const SizedBox(height: 28),
          TextField(
            controller: _recipient,
            autocorrect: false,
            enableSuggestions: false,
            decoration: InputDecoration(
              labelText: session == null
                  ? 'Address / KNS / .k name'
                  : 'ZKAS address',
              hintText: 'Long press to paste',
              suffixIcon: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    onPressed: _chooseContact,
                    tooltip: 'Address book',
                    icon: const Icon(Icons.contacts_outlined),
                  ),
                  IconButton(
                    onPressed: _scanPayment,
                    tooltip: 'Scan payment QR',
                    icon: const Icon(Icons.qr_code_scanner_rounded),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _amount,
                  enabled: !_sendAll,
                  onChanged: (_) {
                    if (_sendAll) setState(() => _sendAll = false);
                  },
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  inputFormatters: [DecimalInputFormatter(decimalPlaces: 8)],
                  decoration: InputDecoration(
                    labelText: 'Amount',
                    hintText: _sendAll ? 'Entire spendable balance' : '0.00',
                    suffixText: _symbol,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              OutlinedButton(
                onPressed: session != null && !session.sendReady
                    ? null
                    : () async {
                        if (session != null) {
                          final max =
                              (session.spendable ?? 0) - zkasMaxFeeSompi;
                          if (max > 0) {
                            setState(() {
                              _amount.text = formatSompi(max)
                                  .replaceAll(',', '');
                              _error = null;
                            });
                          } else {
                            setState(
                              () => _error = 'The available balance is below the Max fee reserve. Enter a smaller manual amount to review its exact fee.',
                            );
                          }
                          return;
                        }
                        if (_sendAll) {
                          setState(() {
                            _sendAll = false;
                            _amount.clear();
                          });
                          return;
                        }
                        try {
                          final wallet = await _wallet;
                          if (!mounted) return;
                          setState(() {
                            _sendAll = true;
                            _amount.text = formatEnglishNumber(
                              wallet.balanceKas,
                              decimals: 8,
                              trimTrailingZeros: true,
                            );
                          });
                        } catch (error) {
                          if (mounted) setState(() => _error = '$error');
                        }
                      },
                child: Text(buttonLabel(_sendAll ? 'CANCEL' : 'MAX')),
              ),
            ],
          ),
          const SizedBox(height: 5),
          if (session != null)
            _available(
              session.spendable == null
                  ? '— ZKAS'
                  : '${formatSompi(session.spendable!)} ZKAS',
            )
          else
            FutureBuilder<WalletSnapshot>(
              future: _wallet,
              builder: (context, snapshot) => _available(
                snapshot.hasData
                    ? '${formatEnglishNumber(snapshot.data!.balanceKas, decimals: 8, trimTrailingZeros: true)} KAS'
                    : '— KAS',
              ),
            ),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(17),
            decoration: KasVaultTheme.isDecorative
                ? kaspireDecorativeDecoration(radius: 18, rim: 2.5)
                : BoxDecoration(
                    color: KasVaultTheme.panel,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: KasVaultTheme.line),
                  ),
            child: Column(
              children: [
                _SendFact(label: 'Network', value: NetworkSettings.displayName),
                const SizedBox(height: 12),
                const _SendFact(label: 'Fee', value: 'Live node estimate'),
                const SizedBox(height: 12),
                _SendFact(
                  label: 'Signer',
                  value: session == null
                      ? 'Rusty Kaspa v2.1.0'
                      : 'Local ZKAS signer',
                ),
              ],
            ),
          ),
          if (_error != null || (session != null && !session.sendReady))
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: Text(
                _error ??
                    (session!.status?['broadcastUnknown'] == true
                        ? 'The previous ZKAS broadcast is unresolved. Do not repeat that payment.'
                        : session.checkedBalance && session.spendable == 0
                        ? 'No spendable ZKAS available.'
                        : session.syncLabel),
                style: const TextStyle(color: Color(0xFFFF8A65), height: 1.35),
              ),
            ),
          const SizedBox(height: 20),
          FilledButton.icon(
            onPressed: _working || (session != null && !session.sendReady)
                ? null
                : _review,
            icon: _working
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.shield_outlined),
            label: Text(
              buttonLabel(_working ? 'PREPARING…' : 'REVIEW TRANSACTION'),
            ),
            style: FilledButton.styleFrom(
              minimumSize: const Size.fromHeight(58),
              backgroundColor: KasVaultTheme.mint,
              foregroundColor: KasVaultTheme.filledButtonText,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(18),
              ),
            ),
          ),
          if (session == null) ...[
            const SizedBox(height: 14),
            const Hub21Readable(
              child: Text(
                'For the first Mainnet test, send the smallest practical amount to an address you control.',
                textAlign: TextAlign.center,
                style: TextStyle(color: KasVaultTheme.muted, fontSize: 12),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _available(String balance) => Hub21Readable(
    child: Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        const Text(
          'Available',
          style: TextStyle(color: KasVaultTheme.muted, fontSize: 12),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            balance,
            style: const TextStyle(fontSize: 12),
            textAlign: TextAlign.right,
          ),
        ),
      ],
    ),
  );
}

class _TestnetAssetsUnavailable extends StatelessWidget {
  const _TestnetAssetsUnavailable({required this.address});
  final String address;

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(28),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            'New TN10 swaps are available in K-Agora. Existing Mainnet assets remain unchanged.',
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 14),
          FilledButton.icon(
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => DexSelectionScreen(
                  address: NetworkSettings.addressForNetwork(address),
                ),
              ),
            ),
            icon: const Icon(Icons.rocket_launch_rounded),
            label: const Text('Open K-Agora'),
          ),
        ],
      ),
    ),
  );
}

class _PaymentReceipt {
  const _PaymentReceipt({
    required this.transactionId,
    required this.sender,
    required this.recipient,
    required this.amountSompi,
    required this.feeSompi,
    this.changeSompi,
    this.mass,
    this.inputCount,
    this.outputCount,
    required this.sentAt,
    this.symbol = 'KAS',
  });

  final String transactionId;
  final String sender;
  final String recipient;
  final int amountSompi;
  final int feeSompi;
  final int? changeSompi, mass, inputCount, outputCount;
  final DateTime sentAt;
  final String symbol;

  String money(int sompi) =>
      symbol == 'ZKAS' ? zkasAmount(sompi) : '${formatSompi(sompi)} KAS';
}

class _PaymentSuccess extends StatelessWidget {
  const _PaymentSuccess({required this.receipt, required this.onDone});
  final _PaymentReceipt receipt;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context) => SafeArea(
    child: ListView(
      padding: const EdgeInsets.fromLTRB(20, 28, 20, 32),
      children: [
        Center(
          child: CircleAvatar(
            radius: 38,
            backgroundColor: KasVaultTheme.mint.withValues(alpha: .13),
            child: Icon(
              Icons.check_rounded,
              size: 48,
              color: KasVaultTheme.mint,
            ),
          ),
        ),
        const SizedBox(height: 18),
        Text(
          'Payment Sent',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 28, fontWeight: FontWeight.w900),
        ),
        const SizedBox(height: 7),
        Text(
          'Broadcast accepted by the ${NetworkSettings.displayName} node',
          textAlign: TextAlign.center,
          style: TextStyle(color: KasVaultTheme.mint),
        ),
        const SizedBox(height: 26),
        Container(
          padding: const EdgeInsets.all(18),
          decoration: KasVaultTheme.isDecorative
              ? kaspireDecorativeDecoration(radius: 18, rim: 2.5)
              : BoxDecoration(
                  color: KasVaultTheme.panel,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(
                    color: KasVaultTheme.mint.withValues(alpha: .4),
                  ),
                ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _ReceiptAddress('FROM WALLET', receipt.sender),
              const Divider(height: 28),
              _ReceiptAddress('RECIPIENT', receipt.recipient),
              const Divider(height: 28),
              _ReviewRow('Amount sent', receipt.money(receipt.amountSompi)),
              const SizedBox(height: 11),
              _ReviewRow('Network fee', receipt.money(receipt.feeSompi)),
              const SizedBox(height: 11),
              _ReviewRow(
                'Total debit',
                receipt.money(receipt.amountSompi + receipt.feeSompi),
              ),
              if (receipt.changeSompi case final change?) ...[
                const SizedBox(height: 11),
                _ReviewRow('Change', receipt.money(change)),
              ],
              const SizedBox(height: 11),
              _ReviewRow('Network', NetworkSettings.displayName),
              if (receipt.inputCount != null) ...[
                const SizedBox(height: 11),
                _ReviewRow(
                  'Inputs / outputs',
                  '${receipt.inputCount} / ${receipt.outputCount}',
                ),
              ],
              if (receipt.mass != null) ...[
                const SizedBox(height: 11),
                _ReviewRow('Mass', '${receipt.mass}'),
              ],
              const SizedBox(height: 11),
              _ReviewRow(
                'Time',
                receipt.sentAt.toLocal().toString().split('.').first,
              ),
              const Divider(height: 28),
              _ReceiptAddress('TRANSACTION ID', receipt.transactionId),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: receipt.transactionId));
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('Transaction ID copied')),
                  );
                },
                icon: const Icon(Icons.copy_rounded),
                label: Text(buttonLabel('COPY TX ID')),
              ),
              if (receipt.symbol == 'ZKAS')
                OutlinedButton.icon(
                  onPressed: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => ZkasExplorerScreen(
                        initialHash: receipt.transactionId,
                      ),
                    ),
                  ),
                  icon: const Icon(Icons.travel_explore_rounded),
                  label: Text(buttonLabel('EXPLORER')),
                ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        FilledButton.icon(
          onPressed: onDone,
          icon: const Icon(Icons.account_balance_wallet_rounded),
          label: Text(buttonLabel('BACK TO WALLET')),
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(58),
            backgroundColor: KasVaultTheme.mint,
            foregroundColor: KasVaultTheme.filledButtonText,
          ),
        ),
      ],
    ),
  );
}

class _ReceiptAddress extends StatelessWidget {
  const _ReceiptAddress(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Text(
        label,
        style: TextStyle(
          color: KasVaultTheme.muted,
          fontSize: 11,
          fontWeight: FontWeight.w900,
          letterSpacing: .8,
        ),
      ),
      const SizedBox(height: 6),
      SelectableText(
        value,
        style: TextStyle(
          color: KasVaultTheme.mint,
          fontFamily: 'monospace',
          fontSize: 12,
        ),
      ),
    ],
  );
}

class _ConfirmPayment extends StatelessWidget {
  const _ConfirmPayment({
    required this.recipient,
    this.payment,
    this.zkasReview,
  }) : assert((payment == null) != (zkasReview == null));
  final String recipient;
  final PreparedPayment? payment;
  final ({int amount, int fee, String hash})? zkasReview;

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Row(
      children: [
        Icon(Icons.shield_outlined, color: KasVaultTheme.mint),
        const SizedBox(width: 10),
        const Flexible(child: Text('Confirm payment')),
      ],
    ),
    content: SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text(
            'Recipient',
            style: TextStyle(
              color: KasVaultTheme.muted,
              fontSize: 11,
              fontWeight: FontWeight.w900,
            ),
          ),
          const SizedBox(height: 7),
          SelectableText(
            recipient,
            style: TextStyle(
              fontFamily: 'monospace',
              color: KasVaultTheme.mint,
              fontSize: 12,
            ),
          ),
          const SizedBox(height: 20),
          _ReviewRow(
            'Amount',
            payment != null
                ? '${formatEnglishNumber(payment!.amountKas)} KAS'
                : zkasAmount(zkasReview!.amount),
          ),
          const SizedBox(height: 10),
          _ReviewRow(
            'Network fee',
            payment != null
                ? '${formatEnglishNumber(payment!.feeKas)} KAS'
                : zkasAmount(zkasReview!.fee),
          ),
          if (payment case final kas?) ...[
            const SizedBox(height: 10),
            _ReviewRow('Change', '${formatEnglishNumber(kas.changeKas)} KAS'),
            const SizedBox(height: 10),
            _ReviewRow(
              'Inputs / outputs',
              '${kas.inputCount} / ${kas.outputCount}',
            ),
            const SizedBox(height: 10),
            _ReviewRow('Mass', '${kas.mass}'),
          ] else ...[
            const SizedBox(height: 10),
            _ReviewRow(
              'Total debit',
              zkasAmount(zkasReview!.amount + zkasReview!.fee),
            ),
          ],
          const SizedBox(height: 18),
          Text(
            'Review ID ${(payment?.reviewHash ?? zkasReview!.hash).substring(0, 12)}…',
            style: const TextStyle(color: KasVaultTheme.muted, fontSize: 11),
          ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context, false),
        child: Text(buttonLabel('CANCEL')),
      ),
      FilledButton(
        onPressed: () => Navigator.pop(context, true),
        child: Text(buttonLabel('AUTHORIZE')),
      ),
    ],
  );
}

class _ReviewRow extends StatelessWidget {
  const _ReviewRow(this.label, this.value);
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => TransactionFactRow(label, value);
}

class _SendFact extends StatelessWidget {
  const _SendFact({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      Expanded(
        child: Text(label, style: TextStyle(color: KasVaultTheme.detailText)),
      ),
      Expanded(
        child: Text(value, style: const TextStyle(fontWeight: FontWeight.w800)),
      ),
    ],
  );
}
