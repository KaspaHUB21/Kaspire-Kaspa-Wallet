import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/network_settings.dart';
import '../services/ots_tn10_service.dart';

class OtsTn10Screen extends StatefulWidget {
  const OtsTn10Screen({super.key, required this.address});
  final String address;

  @override
  State<OtsTn10Screen> createState() => _OtsTn10ScreenState();
}

class _OtsTn10ScreenState extends State<OtsTn10Screen> {
  late final _service = OtsTn10Service(widget.address);
  final _amount = TextEditingController();
  Map<String, dynamic>? _vault;
  bool _busy = false;
  bool _loaded = false;
  bool? _confirmed;
  String? _notice;

  @override
  void initState() {
    super.initState();
    _run(() async {});
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    final snapshot = await _service.read();
    if (!mounted) return;
    setState(() {
      _loaded = true;
      _vault = snapshot;
      _confirmed = null;
    });
    final payout = snapshot?['payoutId'] as String? ?? '';
    final funding = snapshot?['fundingId'] as String? ?? '';
    final id = payout.isNotEmpty ? payout : funding;
    if (id.isEmpty) return;
    final ok = await _service.confirmed(id);
    if (mounted) setState(() => _confirmed = ok);
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() { _busy = true; _notice = null; });
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _notice = e is PlatformException
          ? e.message ?? 'The native TN10 vault rejected the request.'
          : e.toString());
    }
    try {
      await _refresh();
    } catch (_) {
      if (mounted) setState(() {
        _confirmed = null;
        _notice ??= 'Could not verify the vault status. Check again before signing.';
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _draft() => _run(() async {
    final text = _amount.text.trim();
    if (!RegExp(r'^[0-9]{1,3}(?:\.[0-9]{1,8})?$').hasMatch(text)) {
      throw const FormatException('Enter an amount from 2 to 100 tKAS.');
    }
    final parts = text.split('.');
    final value = int.parse(parts.first) * 100000000 +
        (parts.length == 2 ? int.parse(parts[1].padRight(8, '0')) : 0);
    if (value < 200000000 || value > 10000000000) {
      throw const FormatException('Enter an amount from 2 to 100 tKAS.');
    }
    await _service.draft(value);
  });

  String _money(int amount) {
    final fraction = (amount % 100000000)
        .toString().padLeft(8, '0').replaceFirst(RegExp(r'0+$'), '');
    return '${amount ~/ 100000000}${fraction.isEmpty ? '' : '.$fraction'} tKAS';
  }

  Future<void> _approve(bool funding) => _run(() async {
    final plan = funding
        ? await _service.prepareFunding()
        : await _service.prepareWithdrawal(_vault!);
    if (!mounted) return;
    final review = plan['review'] as Map;
    final amount = review['amountSompi'] as int;
    final fee = review['feeSompi'] as int;
    final agree = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(funding ? 'Fund TN10 OTS Vault' : 'Withdraw from TN10 OTS Vault'),
        content: SingleChildScrollView(child: Text(funding
            ? 'Lock ${_money(amount)}. Network fee: ${_money(fee)}. The vault is bound to this installation; the regular wallet seed cannot restore it.'
            : 'Return ${_money(amount)} to this TN10 account. Network fee: ${_money(fee)}. No test KAS remains in the vault. Approval consumes the one-time key; only this exact transaction can be retried.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Authorize')),
        ],
      ),
    );
    if (agree != true || !mounted) return;
    await _service.sign(plan, funding: funding);
    await _service.broadcastSaved();
  });

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<KaspaNetwork>(
    valueListenable: NetworkSettings.network,
    builder: (context, network, _) {
      final funding = _vault?['fundingId'] as String? ?? '';
      final payout = _vault?['payoutId'] as String? ?? '';
      return Scaffold(
        appBar: AppBar(title: const Text('OTS Vault · TN10')),
        body: !otsEnabled(network)
            ? const Center(child: Text('Switch to Kaspa Testnet 10.'))
            : SafeArea(child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  const Text('Experimental · test KAS only'),
                  const SizedBox(height: 8),
                  const Text('One deposit, one full withdrawal. Uses an on-chain Lamport signature with Script Engine 2.2.0. No seed restore, backup, device transfer or reusable deposit address. Do not clear the app’s data while test funds are locked.'),
                  const SizedBox(height: 16),
                  if (_busy) const LinearProgressIndicator(),
                  if (_notice != null) Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text(_notice!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
                  ),
                  if (_loaded && _vault == null) ...[
                    TextField(controller: _amount, enabled: !_busy,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(labelText: 'Deposit amount (2–100 tKAS)')),
                    const SizedBox(height: 12),
                    FilledButton(onPressed: _busy ? null : _draft, child: const Text('Create test vault')),
                  ],
                  if (_vault != null) ...[
                    Text('Deposit: ${_money(_vault!['amountSompi'] as int)}'),
                    if (funding.isEmpty)
                      FilledButton(onPressed: _busy ? null : () => _approve(true), child: const Text('Review funding')),
                    if (funding.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      const Text('Saved funding transaction'),
                      SelectableText(funding),
                      if (payout.isEmpty && _confirmed == true)
                        FilledButton(onPressed: _busy ? null : () => _approve(false), child: const Text('Review full withdrawal')),
                      if (_confirmed != true) ...[
                        const Text('Confirmation not verified. The saved transaction will not be replaced.'),
                        OutlinedButton(onPressed: _busy ? null : () => _run(_service.broadcastSaved),
                          child: Text(payout.isEmpty ? 'Retry saved funding' : 'Retry exact saved payout')),
                      ],
                    ],
                    if (payout.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Text(_confirmed == true ? 'Payout confirmed on TN10' : 'One-time key consumed · payout saved'),
                      SelectableText(payout),
                    ],
                  ],
                  if (_vault != null || _notice != null)
                    TextButton(onPressed: _busy ? null : () => _run(() async {}), child: const Text('Refresh TN10 status')),
                ],
              )),
      );
    },
  );
}
