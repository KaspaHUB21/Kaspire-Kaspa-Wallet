import 'package:flutter/material.dart';
import '../services/evm_api.dart';
import '../services/evm_request_recovery.dart';
import '../services/native_security.dart';
import '../services/network_settings.dart';

/// Recovery never rebuilds a transaction, changes its nonce, or signs again.
class EvmSavedPaymentsScreen extends StatefulWidget {
  const EvmSavedPaymentsScreen({super.key});
  @override
  State<EvmSavedPaymentsScreen> createState() => _EvmSavedPaymentsScreenState();
}

class _EvmSavedPaymentsScreenState extends State<EvmSavedPaymentsScreen> {
  final _security = NativeSecurity();
  final _api = EvmApi();
  final _network = NetworkSettings.network.value;
  List<Map<String, Object?>>? _rows;
  String? _message;
  bool _busy = false;
  String? _wallet;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _guard() async {
    if (!mounted ||
        !NetworkSettings.isEvm ||
        NetworkSettings.network.value != _network ||
        await _security.getNativeAddress() != _wallet) {
      throw StateError(
          'Wallet or network changed. Original signed bytes remain saved.');
    }
  }

  Future<void> _load() async {
    try {
      _wallet = await _security.getNativeAddress();
      await _guard();
      final address = await _security.getEvmAddress();
      final rows = await _security.loadEvmProviderJournal();
      await _guard();
      if (mounted) {
        setState(() => _rows = rows
            .where((r) {
              final request = r['request'] as Map;
              return request['chainId'] == EvmNetworkConfig.current.chainId &&
                  '${request['from']}'.toLowerCase() == address.toLowerCase();
            })
            .toList()
            .reversed
            .toList());
      }
    } catch (e) {
      if (mounted) setState(() => _message = '$e');
    }
  }

  Future<void> _check(Map<String, Object?> row, {bool resend = false}) async {
    setState(() {
      _busy = true;
      _message = null;
    });
    try {
      await _guard();
      final chain = '${await _api.rpc('eth_chainId', [])}';
      await _guard();
      if (BigInt.parse(chain.replaceFirst('0x', ''), radix: 16) !=
          BigInt.from(EvmNetworkConfig.current.chainId)) {
        throw StateError('RPC chain mismatch. Nothing sent.');
      }
      final signed = row['signed'] as Map;
      final hash = '${signed['transactionHash']}';
      final receipt = await _api.rpc('eth_getTransactionReceipt', [hash]);
      await _guard();
      if (exactEvmReceipt(receipt, hash)) {
        await _security.completeEvmProviderPayment(hash, receipt as Map);
        _message =
            BigInt.parse('${receipt['status']}'.substring(2), radix: 16) ==
                    BigInt.zero
                ? 'Mined; execution reverted.'
                : 'Mined receipt confirmed.';
        await _load();
      } else {
        final known = await _api.rpc('eth_getTransactionByHash', [hash]);
        await _guard();
        if (known != null) {
          if (known is! Map ||
              '${known['hash']}'.toLowerCase() != hash.toLowerCase())
            throw StateError('RPC returned another transaction.');
          _message =
              'Transaction is known to the node; awaiting a mined receipt. No resend needed.';
        } else if (!resend) {
          _message =
              'Not confirmed by the node. Original bytes remain saved. You may explicitly review and resend the same payment.';
        } else {
          if (!mounted) return;
          final yes = await showDialog<bool>(
              context: context,
              builder: (context) => AlertDialog(
                    title: const Text('Resend the same saved L2 payment?'),
                    content: SelectableText(
                        '$hash\nOnly the original signed bytes are sent. No new nonce, signature or replacement payment is created.'),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(context, false),
                          child: const Text('Cancel')),
                      FilledButton(
                          onPressed: () => Navigator.pop(context, true),
                          child: const Text('Review same bytes'))
                    ],
                  ));
          if (yes != true) return;
          await _guard();
          final original = await _security.authorizedEvmProviderPayment(
              hash, (row['request'] as Map).cast<String, Object?>());
          await _guard();
          if (original['transactionHash'] != signed['transactionHash'] ||
              original['rawTransaction'] != signed['rawTransaction']) {
            throw StateError('Saved payment mismatch. Nothing sent.');
          }
          final returned =
              await _api.broadcast('${original['rawTransaction']}');
          await _guard();
          if (returned.toLowerCase() != hash.toLowerCase())
            throw StateError(
                'RPC returned another hash. Original bytes remain saved.');
          _message =
              'Same transaction submitted. A submission acknowledgement is not confirmation.';
        }
      }
    } catch (e) {
      _message = '$e';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Saved L2 payments')),
        body: ListView(padding: const EdgeInsets.all(20), children: [
          const Text(
              'Signed L2 payments remain saved until their exact mined receipt is confirmed. A lost network reply must never create a second payment.'),
          if (_message != null)
            Padding(
                padding: const EdgeInsets.symmetric(vertical: 16),
                child: SelectableText(_message!)),
          if (_rows == null) const LinearProgressIndicator(),
          if (_rows?.isEmpty == true)
            const Padding(
                padding: EdgeInsets.all(20),
                child: Text('No saved L2 payments on this network.')),
          for (final row in _rows ?? <Map<String, Object?>>[])
            Card(
                child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                        row['completed'] == true
                            ? 'Mined receipt saved'
                            : 'Unresolved signed payment',
                        style: const TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    SelectableText(
                        '${(row['signed'] as Map)['transactionHash']}'),
                    const SizedBox(height: 8),
                    SelectableText(
                        'From: ${(row['request'] as Map)['from']}\nTo / contract: ${(row['request'] as Map)['to']}\nValue (wei): ${(row['request'] as Map)['valueWei']}\nData: ${(row['request'] as Map)['data']}'),
                    if (row['completed'] != true) ...[
                      TextButton(
                          onPressed: _busy ? null : () => _check(row),
                          child: const Text('Check exact transaction')),
                      OutlinedButton(
                          onPressed:
                              _busy ? null : () => _check(row, resend: true),
                          child: const Text('Review / resend same bytes')),
                    ],
                  ]),
            )),
        ]),
      );
}
