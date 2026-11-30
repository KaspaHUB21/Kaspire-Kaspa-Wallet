import 'package:flutter/material.dart';
import '../widgets/hub21_material.dart';

import '../decimal_input_formatter.dart';
import '../models/evm_address.dart';
import '../services/app_settings.dart';
import '../services/evm_api.dart';
import '../services/evm_quantities.dart';
import '../services/native_security.dart';
import '../services/evm_request_recovery.dart';
import '../services/network_settings.dart';
import '../theme.dart';
import '../number_format.dart';
import 'qr_scanner_screen.dart';
import 'evm_saved_payments_screen.dart';

class EvmSendScreen extends StatefulWidget {
  const EvmSendScreen(
      {super.key, required this.initialToken, required this.onDone});
  final EvmToken? initialToken;
  final VoidCallback onDone;
  @override
  State<EvmSendScreen> createState() => _EvmSendScreenState();
}

class _EvmSendScreenState extends State<EvmSendScreen> {
  final _security = NativeSecurity();
  final _api = EvmApi();
  late Future<String> _address;
  late Future<EvmSnapshot> _snapshot;

  @override
  void initState() {
    super.initState();
    _address = _security.getEvmAddress();
    _snapshot = _address.then(_api.loadWallet);
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<String>(
        future: _address,
        builder: (context, address) => FutureBuilder<EvmSnapshot>(
          future: _snapshot,
          builder: (context, snapshot) {
            if (!address.hasData || !snapshot.hasData) {
              if (address.hasError || snapshot.hasError) {
                return Center(
                    child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text('${address.error ?? snapshot.error}')));
              }
              return const Center(child: CircularProgressIndicator());
            }
            return DefaultTabController(
              length: 2,
              initialIndex: widget.initialToken == null ? 0 : 1,
              child: Column(children: [
                SafeArea(
                    bottom: false,
                    child: Hub21Readable(
                        padding: EdgeInsets.zero,
                        child: TabBar(tabs: [
                          Tab(text: EvmNetworkConfig.current.nativeSymbol),
                          const Tab(text: 'ASSETS')
                        ]))),
                Expanded(
                    child: TabBarView(children: [
                  _EvmSendPanel(
                      address: address.data!,
                      snapshot: snapshot.data!,
                      onDone: widget.onDone),
                  _EvmAssetPanel(
                      address: address.data!,
                      snapshot: snapshot.data!,
                      initialToken: widget.initialToken,
                      onDone: widget.onDone),
                ])),
              ]),
            );
          },
        ),
      );
}

class _EvmAssetPanel extends StatefulWidget {
  const _EvmAssetPanel(
      {required this.address,
      required this.snapshot,
      required this.initialToken,
      required this.onDone});
  final String address;
  final EvmSnapshot snapshot;
  final EvmToken? initialToken;
  final VoidCallback onDone;
  @override
  State<_EvmAssetPanel> createState() => _EvmAssetPanelState();
}

class _EvmAssetPanelState extends State<_EvmAssetPanel> {
  EvmToken? _selected;
  @override
  void initState() {
    super.initState();
    final available = widget.snapshot.tokens.where((t) => t.canTransfer);
    _selected = available
            .where((t) =>
                t.contract.toLowerCase() ==
                widget.initialToken?.contract.toLowerCase())
            .firstOrNull ??
        available.firstOrNull;
  }

  @override
  Widget build(BuildContext context) {
    final tokens =
        widget.snapshot.tokens.where((token) => token.canTransfer).toList();
    if (tokens.isEmpty) {
      return const Center(
          child:
              Text('No ERC-20 balance with available token decimals found.'));
    }
    return Column(children: [
      Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 0),
          child: DropdownButtonFormField<EvmToken>(
              initialValue: _selected,
              decoration: const InputDecoration(labelText: 'Asset'),
              items: tokens
                  .map((token) => DropdownMenuItem(
                      value: token,
                      child: Text(
                          '${token.symbol} · ${formatEnglishDecimal(formatUnits(token.rawBalance, token.decimals))}')))
                  .toList(),
              onChanged: (token) => setState(() => _selected = token))),
      Expanded(
          child: _EvmSendPanel(
              key: ValueKey(_selected?.contract),
              address: widget.address,
              snapshot: widget.snapshot,
              token: _selected,
              onDone: widget.onDone)),
    ]);
  }
}

class _EvmSendPanel extends StatefulWidget {
  const _EvmSendPanel(
      {super.key,
      required this.address,
      required this.snapshot,
      required this.onDone,
      this.token});
  final String address;
  final EvmSnapshot snapshot;
  final EvmToken? token;
  final VoidCallback onDone;
  @override
  State<_EvmSendPanel> createState() => _EvmSendPanelState();
}

class _EvmSendPanelState extends State<_EvmSendPanel> {
  final _recipient = TextEditingController();
  final _amount = TextEditingController();
  final _api = EvmApi();
  final _security = NativeSecurity();
  String? _error;
  bool _working = false;
  bool _sendAll = false;
  bool _journalReady = false;
  bool _pending = false;
  late final _network = NetworkSettings.network.value;
  String? _wallet;
  _EvmReceipt? _receipt;

  @override
  void initState() { super.initState(); _loadSaved().catchError((Object _) => false); }

  Future<void> _guard() async {
    if (!mounted || NetworkSettings.network.value != _network ||
        await _security.getNativeAddress() != _wallet) {
      throw StateError('Wallet or network changed. Original signed bytes remain saved.');
    }
  }

  Future<bool> _loadSaved() async {
    try {
      _wallet ??= await _security.getNativeAddress();
      await _guard();
      final rows = await _security.loadEvmProviderJournal();
      await _guard();
      final pending = rows.any((row) {
        final r = row['request'] as Map;
        return row['completed'] != true && r['chainId'] == EvmNetworkConfig.current.chainId &&
          '${r['from']}'.toLowerCase() == widget.address.toLowerCase();
      });
      if (mounted) setState(() { _pending = pending; _journalReady = true; });
      return pending;
    } catch (e) {
      if (mounted) setState(() { _error = '$e'; _journalReady = false; });
      rethrow;
    }
  }

  Future<void> _openSaved() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const EvmSavedPaymentsScreen()));
    if (mounted) { try { await _loadSaved(); } catch (_) {} }
  }

  String get _symbol =>
      widget.token?.symbol ?? EvmNetworkConfig.current.nativeSymbol;
  BigInt get _balance =>
      widget.token?.rawBalance ?? widget.snapshot.nativeBalance;
  int get _decimals => widget.token?.decimals ?? 18;

  @override
  void dispose() {
    _recipient.dispose();
    _amount.dispose();
    super.dispose();
  }

  Future<void> _scan() async {
    final network = EvmNetworkConfig.current;
    final value = await Navigator.of(context).push<String>(MaterialPageRoute(
        builder: (_) => QrScannerScreen.evm(networkName: network.name)));
    if (!mounted || value == null) return;
    if (!NetworkSettings.isEvm ||
        EvmNetworkConfig.current.chainId != network.chainId) return;
    final address = EvmAddress.tryParse(value);
    if (address != null) _recipient.text = address;
  }

  Future<void> _max() async {
    setState(() { _working = true; _error = null; _sendAll = false; });
    try {
      var maximum = _balance;
      if (widget.token == null) maximum = (await _maximum()).value;
      await _guard();
      _amount.text = formatUnits(maximum, _decimals, visible: _decimals);
      _sendAll = widget.token == null;
    } catch (e) { if (mounted) setState(() => _error = '$e'); }
    finally { if (mounted) setState(() => _working = false); }
  }

  Future<({BigInt value, BigInt gas, BigInt price, BigInt nonce, BigInt balance})> _maximum() async {
    await _guard();
    final to = _recipient.text.trim();
    if (EvmAddress.tryParse(to) == null) throw const FormatException('Enter a valid 0x address before MAX.');
    final fields = await Future.wait([_api.nonce(widget.address), _api.gasPrice(),
      _api.rpc('eth_getBalance', [widget.address, 'latest']).then(parseEvmHexQuantity)]);
    await _guard();
    final maximum = await maxEvmTransfer(fields[2], fields[1], (value, priced) async {
      await _guard();
      final gas = await _api.estimateGas(widget.address, to, value.toString(), '', gasPrice: priced ? fields[1] : BigInt.zero);
      await _guard(); return gas;
    });
    return (value: maximum.value, gas: maximum.gas, price: fields[1], nonce: fields[0], balance: fields[2]);
  }

  Future<void> _review() async {
    setState(() {
      _working = true;
      _error = null;
      _receipt = null;
    });
    try {
      if (await _loadSaved()) throw StateError('A signed L2 payment is unresolved. Open Saved L2 payments before creating another payment.');
      await _guard();
      final to = _recipient.text.trim();
      if (EvmAddress.tryParse(to) == null) {
        throw const FormatException('Enter a valid 0x address.');
      }
      final maximum = _sendAll && widget.token == null ? await _maximum() : null;
      final amount = maximum?.value ?? parseUnits(_amount.text, _decimals);
      evmUint256(amount);
      if (maximum != null) _amount.text = formatUnits(amount, _decimals, visible: _decimals);
      if (amount <= BigInt.zero || amount > (maximum?.balance ?? _balance)) {
        throw StateError('Insufficient balance.');
      }
      final data =
          widget.token == null ? '' : EvmApi.erc20TransferData(to, amount);
      final transactionTo = widget.token?.contract ?? to;
      final value = widget.token == null ? amount : BigInt.zero;
      final results = maximum != null ? [maximum.nonce, maximum.price, maximum.gas] : await Future.wait([
        _api.nonce(widget.address),
        _api.gasPrice(),
        _api.estimateGas(widget.address, transactionTo, value.toString(), data)
      ]);
      final fee = results[1] * results[2];
      if (fee + (widget.token == null ? amount : BigInt.zero) >
          (maximum?.balance ?? widget.snapshot.nativeBalance)) {
        throw StateError(
            'Insufficient ${EvmNetworkConfig.current.nativeSymbol} for amount and network fee.');
      }
      final request = <String, Object?>{
        'walletAddress': _wallet,
        'from': widget.address,
        'to': transactionTo,
        'recipient': to,
        'valueWei': value.toString(),
        'nonce': results[0].toInt(),
        'gasLimit': results[2].toInt(),
        'gasPriceWei': results[1].toString(),
        'chainId': EvmNetworkConfig.current.chainId,
        'data': data,
        'tokenSymbol': _symbol,
        'displayAmount': _amount.text.trim(),
      };
      final prepared = await _security.prepareEvmTransaction(request);
      await _guard();
      if (!mounted) return;
      final approved = await showDialog<bool>(
          context: context,
          barrierDismissible: false,
          builder: (context) => AlertDialog(
                  title: Text('Review $_symbol transfer'),
                  content: SelectableText(
                      'From\n${widget.address}\n\nTo\n$to\n\nAmount\n${_amount.text.trim()} $_symbol\n\nNetwork\n${EvmNetworkConfig.current.name}\n\nNetwork fee (maximum)\n${formatUnits(fee, 18, visible: 18)} ${EvmNetworkConfig.current.nativeSymbol}\n\nGas limit\n${prepared['gasLimit']}\n\nGas price\n${prepared['gasPriceWei']} wei\n\nNonce\n${prepared['nonce']}'),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context, false),
                        child: Text(buttonLabel('CANCEL'))),
                    FilledButton(
                        onPressed: () => Navigator.pop(context, true),
                        child: Text(buttonLabel('SIGN & SEND')))
                  ]));
      if (approved != true) return;
      await _guard();
      final signed = await _security.signEvmTransaction(
          request, '${prepared['reviewHash']}');
      await _guard();
      if (mounted) setState(() => _pending = true);
      final txid = await _api.broadcast('${signed['rawTransaction']}');
      final expectedTxid = '${signed['transactionHash']}';
      if (txid.toLowerCase() != expectedTxid.toLowerCase()) {
        throw StateError(
            'L2 broadcaster returned a mismatching transaction ID.');
      }
      final receipt = await _api.waitForReceipt(expectedTxid);
      await _guard();
      if (!exactEvmReceipt(receipt, expectedTxid)) throw StateError('Confirmation is pending. Original bytes remain saved.');
      await _security.completeEvmProviderPayment(expectedTxid, receipt);
      if (!mounted) return;
      setState(() { _pending = false; _receipt = _EvmReceipt(
          txid: expectedTxid,
          from: widget.address,
          to: to,
          amount: _amount.text.trim(),
          symbol: _symbol,
          fee: fee,
          block: '${receipt['blockNumber']}'); });
    } catch (error) {
      if (mounted) {
        setState(() => _error = error
            .toString()
            .replaceFirst('Bad state: ', '')
            .replaceFirst('FormatException: ', ''));
      }
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) =>
      ListView(padding: const EdgeInsets.fromLTRB(20, 22, 20, 40), children: [
        Hub21Readable(
            child: Text('SEND $_symbol',
                style: const TextStyle(
                    fontSize: 26, fontWeight: FontWeight.w900))),
        const SizedBox(height: 18),
        TextField(
            controller: _recipient,
            enabled: !_working,
            autocorrect: false,
            decoration: InputDecoration(
                labelText: 'Address',
                hintText: '0x…',
                suffixIcon: IconButton(
                    onPressed: _scan,
                    icon: const Icon(Icons.qr_code_scanner_rounded)))),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(
              child: TextField(
                  controller: _amount,
                  enabled: !_working,
                  onChanged: (_) => _sendAll = false,
                  inputFormatters: [
                    DecimalInputFormatter(decimalPlaces: _decimals)
                  ],
                  keyboardType:
                      const TextInputType.numberWithOptions(decimal: true),
                  decoration: const InputDecoration(
                      labelText: 'Amount', hintText: '0.00'))),
          const SizedBox(width: 12),
          OutlinedButton(onPressed: _working ? null : _max, child: const Text('Max'))
        ]),
        const SizedBox(height: 7),
        Hub21Readable(
            child: Text(
                'Available ${formatEnglishDecimal(formatUnits(_balance, _decimals, visible: _decimals))} $_symbol',
                textAlign: TextAlign.right,
                style:
                    const TextStyle(color: KasVaultTheme.muted, fontSize: 12))),
        const SizedBox(height: 20),
        Container(
            padding: const EdgeInsets.all(18),
            decoration: KasVaultTheme.isDecorative
                ? kaspireDecorativeDecoration(radius: 18, rim: 2.5)
                : BoxDecoration(
                    color: KasVaultTheme.panel,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: KasVaultTheme.line)),
            child: Column(children: [
              _InfoRow(label: 'Network', value: EvmNetworkConfig.current.name),
              const SizedBox(height: 10),
              const _InfoRow(label: 'Fee', value: 'Live RPC estimate'),
              const SizedBox(height: 10),
              const _InfoRow(label: 'Signer', value: 'Native Rust EIP-155'),
            ])),
        if (_error != null)
          Padding(
              padding: const EdgeInsets.only(top: 14),
              child: Text(_error!,
                  style: const TextStyle(color: Colors.orangeAccent))),
        const SizedBox(height: 18),
        if (_pending) ...[
          const Text('A signed L2 payment is saved. Check its exact transaction before creating another payment.'),
          OutlinedButton(onPressed: _working ? null : _openSaved, child: const Text('Saved L2 payments')),
        ],
        if (!_journalReady) OutlinedButton(onPressed: () async { try { await _loadSaved(); } catch (_) {} }, child: const Text('Refresh saved payments')),
        FilledButton.icon(
            onPressed: _working || !_journalReady || _pending ? null : _review,
            icon: _working
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.verified_user_outlined),
            label: Text(buttonLabel('REVIEW TRANSFER'))),
        if (_receipt != null) ...[
          const SizedBox(height: 20),
          _ReceiptCard(receipt: _receipt!, onDone: widget.onDone)
        ],
      ]);
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) => Row(children: [
        Text(label, style: TextStyle(color: KasVaultTheme.detailText)),
        const Spacer(),
        Flexible(
            child: Text(value,
                textAlign: TextAlign.right,
                style: const TextStyle(fontWeight: FontWeight.w800)))
      ]);
}

class _EvmReceipt {
  const _EvmReceipt(
      {required this.txid,
      required this.from,
      required this.to,
      required this.amount,
      required this.symbol,
      required this.fee,
      required this.block});
  final String txid, from, to, amount, symbol, block;
  final BigInt fee;
}

class _ReceiptCard extends StatelessWidget {
  const _ReceiptCard({required this.receipt, required this.onDone});
  final _EvmReceipt receipt;
  final VoidCallback onDone;
  @override
  Widget build(BuildContext context) => Container(
      padding: const EdgeInsets.all(18),
      decoration: KasVaultTheme.isDecorative
          ? kaspireDecorativeDecoration(radius: 18, rim: 2.5)
          : BoxDecoration(
              color: KasVaultTheme.panel,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: Theme.of(context).colorScheme.primary)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Transaction Confirmed',
            style: TextStyle(fontWeight: FontWeight.w900)),
        const SizedBox(height: 12),
        SelectableText(
            'Transaction ID\n${receipt.txid}\n\nFrom\n${receipt.from}\n\nTo\n${receipt.to}\n\nAmount\n${receipt.amount} ${receipt.symbol}\n\nMaximum fee\n${formatUnits(receipt.fee, 18, visible: 18)} ${EvmNetworkConfig.current.nativeSymbol}\n\nBlock\n${receipt.block}'),
        const SizedBox(height: 14),
        SizedBox(
            width: double.infinity,
            child: FilledButton(
                onPressed: onDone, child: Text(buttonLabel('DONE')))),
      ]));
}
