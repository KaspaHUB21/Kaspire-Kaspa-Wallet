import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../models/wallet_snapshot.dart';
import '../services/dagdex_tn10.dart';
import '../services/dagdex_tn10_catalog.dart';
import '../services/dagdex_tn10_plan.dart';
import '../services/network_settings.dart';
import '../services/preferences_service.dart';
import '../widgets/hub21_material.dart';
import '../widgets/sell_amount_buttons.dart';

class DagDexTn10Screen extends StatefulWidget {
  const DagDexTn10Screen({
    super.key,
    required this.sender,
    this.initialTokenId,
  });
  final String sender;
  final String? initialTokenId;
  @override
  State<DagDexTn10Screen> createState() => _DagDexTn10ScreenState();
}

class _DagDexTn10ScreenState extends State<DagDexTn10Screen> {
  final _amount = TextEditingController();
  final _preferences = PreferencesService();
  late final _service = DagDexTn10(widget.sender, () async {
    final active = await _preferences.getAddress();
    return mounted &&
        dagDexTn10Enabled &&
        active != null &&
        NetworkSettings.addressForNetwork(active) == widget.sender;
  });
  bool _buy = true, _busy = false, _ready = false;
  int _slippage = 100;
  late DagDexRoute _route =
      DagDexRoute.byToken[widget.initialTokenId] ?? DagDexRoute.routes.first;
  static const _kasToken = DagDexToken('', 'tKAS', 8);
  DagDexBalances? _balances;
  int? _kas;
  bool _balancesLoading = false, _historyLoading = false, _activityTab = false;
  String? _balanceError, _activityError;
  List<WalletTransaction> _activity = [];
  int _revision = 0;
  Timer? _confirmationTimer;
  bool _confirming = false;
  String? _pending, _message;
  DagDexDraft? _quote;

  @override
  void initState() {
    super.initState();
    NetworkSettings.network.addListener(_network);
    _readSaved();
    _refreshBalances();
    _confirmationTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (dagDexTn10Enabled && _pending != null) {
        unawaited(_confirm(background: true));
      }
    });
  }

  @override
  void dispose() {
    NetworkSettings.network.removeListener(_network);
    _confirmationTimer?.cancel();
    _amount.dispose();
    super.dispose();
  }

  void _network() {
    _revision++;
    if (mounted)
      setState(() {
        _quote = null;
        _ready = false;
        _balances = null;
        _kas = null;
        _pending = null;
        _activity = [];
        _balancesLoading = false;
        _historyLoading = false;
      });
    if (mounted && dagDexTn10Enabled && !_busy) {
      _readSaved();
      _refreshBalances();
      if (_activityTab) _reloadActivity();
    }
  }

  Future<void> _refreshBalances() async {
    if (_balancesLoading || !dagDexTn10Enabled) return;
    final revision = _revision;
    bool current() => mounted && dagDexTn10Enabled && revision == _revision;
    setState(() {
      _balancesLoading = true;
      _balanceError = null;
    });
    await Future.wait([
      _service.availableKas().then(
        (n) {
          if (current()) setState(() => _kas = n);
        },
        onError: (Object _) {
          if (current())
            setState(() => _balanceError = 'tKAS balance unavailable.');
        },
      ),
      _service
          .balances(includeKas: false)
          .then(
            (b) {
              if (current()) setState(() => _balances = b);
            },
            onError: (Object _) {
              if (current())
                setState(
                  () => _balanceError = 'One or more balances are unavailable. Tap Refresh to retry.',
                );
            },
          ),
    ]);
    if (current()) setState(() => _balancesLoading = false);
  }

  Future<void> _reloadActivity() async {
    if (_historyLoading || !dagDexTn10Enabled) return;
    final revision = _revision;
    bool current() => mounted && dagDexTn10Enabled && revision == _revision;
    setState(() {
      _historyLoading = true;
      _activityError = null;
    });
    try {
      final saved = await _service.savedActivity();
      if (current() && saved.isNotEmpty && _activity.isEmpty)
        setState(() => _activity = saved);
      final all = await _service.recentActivity();
      if (current()) setState(() => _activity = all);
    } catch (_) {
      if (current())
        setState(
          () => _activityError =
              'Recent TN10 activity is unavailable. Saved trades are kept.',
        );
    } finally {
      if (current()) setState(() => _historyLoading = false);
    }
  }

  Future<void> _readSaved() async {
    final revision = _revision;
    bool current() => mounted && dagDexTn10Enabled && revision == _revision;
    try {
      final pending = await _service.savedId();
      if (current())
        setState(() {
          _pending = pending;
          _ready = true;
        });
    } catch (e) {
      if (current()) setState(() => _message = _friendly(e));
    }
  }

  String _friendly(Object error) => error is FormatException
      ? error.message
      : error is PlatformException && error.message != null
      ? error.message!
      : 'DagDex or the TN10 node is unavailable. Check your connection and try again.';

  static String _units(int n) {
    final natural = '${n ~/ DagDexPlan.sompi}';
    final frac = '${n % DagDexPlan.sompi}'
        .padLeft(8, '0')
        .replaceFirst(RegExp(r'0+$'), '');
    return frac.isEmpty ? natural : '$natural.$frac';
  }

  int _parse() {
    final text = _amount.text.trim().replaceAll(',', '.');
    final token = _buy ? _kasToken : _route.token;
    final pattern = RegExp('^[0-9]{1,11}(?:\\.[0-9]{1,${token.decimals}})?\$');
    if (!pattern.hasMatch(text)) {
      throw const FormatException(
        'Enter an amount using the displayed token precision.',
      );
    }
    final pieces = text.split('.');
    final raw =
        BigInt.parse(pieces.first) * BigInt.from(token.unit) +
        (pieces.length == 1
            ? BigInt.zero
            : BigInt.parse(pieces[1].padRight(token.decimals, '0')));
    if (raw > BigInt.from(1000000000000000000))
      throw const FormatException('Amount outside DagDex range.');
    return raw.toInt();
  }

  Future<void> _load() async {
    if (!_ready || _busy || _pending != null) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _quote = null;
      _message = 'Checking the ${_route.token.ticker} pool on TN10…';
      _busy = true;
    });
    try {
      final quote = await _service.quote(_route, _buy, _parse(), _slippage);
      if (mounted && dagDexTn10Enabled)
        setState(() {
          _quote = quote;
          _message = null;
        });
    } catch (e) {
      if (mounted) setState(() => _message = _friendly(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _send(DagDexDraft quote) async {
    if (_busy || !identical(quote, _quote) || _pending != null) return;
    setState(() {
      _busy = true;
      _message = 'Checking the approved quote…';
    });
    try {
      final id = await _service.approveAndSubmit(quote);
      if (mounted)
        setState(() {
          _pending = id;
          _message = 'Submitted on TN10. Waiting for confirmation.';
        });
    } catch (e) {
      if (mounted) {
        await _readSaved();
        if (mounted)
          setState(
            () => _message = _pending == null ? _friendly(e) : 'Submission is not yet verified. Check the saved transaction before swapping again.',
          );
      }
    } finally {
      if (mounted)
        setState(() {
          _busy = false;
          _quote = null;
        });
    }
  }

  Future<void> _confirm({bool background = false}) async {
    if (_busy || _confirming || _pending == null || !dagDexTn10Enabled) return;
    final revision = _revision;
    bool current() => mounted && dagDexTn10Enabled && revision == _revision;
    if (background) {
      _confirming = true;
    } else {
      setState(() {
        _confirming = true;
        _message = 'Checking the saved transaction on TN10…';
      });
    }
    try {
      final id = await _service.checkConfirmation();
      if (current())
        setState(() {
          _pending = null;
          _message = id == null ? null : 'Swap confirmed on TN10.';
        });
      if (current() && id != null) {
        _refreshBalances();
        _reloadActivity();
      }
    } catch (_) {
      if (current() && !background)
        setState(
          () => _message =
              'Confirmation is not available yet. No replacement was sent.',
        );
    } finally {
      if (mounted) setState(() => _confirming = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final quote = _quote, pending = _pending;
    final token = _route.token;
    final output = _buy ? token : _kasToken;
    final owned = _balances?.amount(token.id);
    final largest = _balances?.largestCell(token.id) ?? 0;
    return Scaffold(
      appBar: AppBar(
        title: const Text('DagDex · Testnet 10'),
        actions: [
          IconButton(
            tooltip: 'Refresh',
            onPressed: !dagDexTn10Enabled
                ? null
                : () {
                    if (_activityTab) {
                      _reloadActivity();
                    } else {
                      _refreshBalances();
                    }
                  },
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(18),
          children: [
            if (!dagDexTn10Enabled)
              const Hub21Readable(
                child: Text('DagDex swaps require Testnet 10.'),
              )
            else ...[
              SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(value: false, label: Text('Swap')),
                  ButtonSegment(value: true, label: Text('Activity')),
                ],
                selected: {_activityTab},
                onSelectionChanged: (v) {
                  setState(() => _activityTab = v.single);
                  if (_activityTab) _reloadActivity();
                },
              ),
              const SizedBox(height: 16),
              if (_activityTab) ...[
                const Text('Confirmed DagDex swaps'),
                if (_historyLoading) const LinearProgressIndicator(),
                if (_activityError case final error?) Text(error),
                if (!_historyLoading &&
                    _activityError == null &&
                    _activity.isEmpty)
                  const Text('No confirmed DagDex swaps found.'),
                for (final row in _activity.take(100))
                  Card(
                    child: ListTile(
                      leading: Icon(
                        row.incoming ? Icons.south_west : Icons.north_east,
                      ),
                      title: Text(row.operationLabel ?? 'DagDex swap'),
                      subtitle: Text(
                        '${row.displayAmount ?? '–'} ${row.assetSymbol ?? ''} · ${MaterialLocalizations.of(context).formatShortDate(row.timestamp.toLocal())}',
                      ),
                      trailing: IconButton(
                        tooltip: 'Copy transaction ID',
                        icon: const Icon(Icons.copy),
                        onPressed: () =>
                            Clipboard.setData(ClipboardData(text: row.id)),
                      ),
                    ),
                  ),
              ],
              if (!_activityTab && pending != null) ...[
                const Text('Saved swap · do not pay twice'),
                SelectableText(pending),
                OutlinedButton(
                  onPressed: _busy || _confirming ? null : _confirm,
                  child: const Text('Check confirmation'),
                ),
              ] else if (!_activityTab) ...[
                DropdownButtonFormField<DagDexRoute>(
                  initialValue: _route,
                  decoration: const InputDecoration(
                    labelText: 'Verified TN10 pair',
                  ),
                  items: [
                    for (final route in DagDexRoute.routes)
                      DropdownMenuItem(
                        value: route,
                        child: Text('tKAS ↔ ${route.token.ticker}'),
                      ),
                  ],
                  onChanged: _busy
                      ? null
                      : (r) {
                          if (r == null) return;
                          setState(() {
                            _route = r;
                            _quote = null;
                            _message = null;
                            _amount.clear();
                          });
                        },
                ),
                const SizedBox(height: 12),
                Hub21Readable(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Available tKAS: ${_kas == null ? (_balancesLoading ? 'Checking…' : 'Unavailable') : _kasToken.display(_kas!)}',
                        ),
                        Text(
                          'Your ${token.ticker}: ${owned == null ? (_balancesLoading ? 'Checking…' : 'Unavailable') : token.display(owned)}',
                        ),
                        if (owned != null &&
                            _balances?.complete.contains(token.id) != true)
                          const Text(
                            'Only verified holdings shown; discovery is partial.',
                          ),
                        if (_balanceError case final error?) Text(error),
                      ],
                    ),
                  ),
                ),
                SegmentedButton<bool>(
                  segments: [
                    ButtonSegment(
                      value: true,
                      label: Text('Buy ${token.ticker}'),
                    ),
                    ButtonSegment(
                      value: false,
                      label: Text('Sell ${token.ticker}'),
                    ),
                  ],
                  selected: {_buy},
                  onSelectionChanged: _busy
                      ? null
                      : (s) => setState(() {
                          _buy = s.single;
                          _quote = null;
                          _message = null;
                          _amount.clear();
                        }),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _amount,
                  enabled: !_busy,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  decoration: InputDecoration(
                    labelText: _buy
                        ? 'You pay · tKAS'
                        : 'You sell · ${token.ticker}',
                  ),
                  onChanged: (_) => setState(() {
                    _quote = null;
                    _message = null;
                  }),
                ),
                if (!_buy) ...[
                  const SizedBox(height: 8),
                  SellAmountButtons(
                    balance: largest > 1 ? BigInt.from(largest - 1) : null,
                    decimals: token.decimals,
                    enabled: !_busy,
                    onSelected: (text) => setState(() {
                      _amount.text = text;
                      _message = null;
                      _quote = null;
                    }),
                  ),
                ],
                const SizedBox(height: 12),
                DropdownButtonFormField<int>(
                  initialValue: _slippage,
                  decoration: const InputDecoration(
                    labelText: 'Slippage tolerance',
                  ),
                  items: const [
                    DropdownMenuItem(value: 50, child: Text('0.5%')),
                    DropdownMenuItem(value: 100, child: Text('1%')),
                    DropdownMenuItem(value: 200, child: Text('2%')),
                    DropdownMenuItem(value: 500, child: Text('5%')),
                  ],
                  onChanged: _busy
                      ? null
                      : (n) => setState(() {
                          _slippage = n!;
                          _quote = null;
                          _message = null;
                        }),
                ),
                if (!_buy)
                  const Padding(
                    padding: EdgeInsets.only(top: 10),
                    child: Text(
                      'Sell presets use one confirmed token cell and leave change. No automatic merge.',
                    ),
                  ),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: _busy ? null : (_ready ? _load : _readSaved),
                  child: Text(_ready ? 'Get fresh quote' : 'Open DagDex'),
                ),
              ],
              if (!_activityTab && (_busy || _confirming))
                const LinearProgressIndicator(),
              if (!_activityTab && quote != null)
                Hub21Readable(
                  child: Card(
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            'You receive: ${output.display(quote.receive)} ${output.ticker}',
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          Text(
                            'Minimum received: ${output.display(quote.minimum)} ${output.ticker}',
                          ),
                          Text('Pool fee: ${_units(quote.poolFee)} tKAS'),
                          Text('DagDex fee: ${_units(quote.appFee)} tKAS'),
                          Text('Network fee: ${_units(quote.networkFee)} tKAS'),
                          if (_buy)
                            const Text(
                              'The token output also locks 1 tKAS as its refundable cell value.',
                            ),
                          const SizedBox(height: 12),
                          FilledButton(
                            onPressed: _busy ? null : () => _send(quote),
                            child: const Text('Approve DagDex swap'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              if (!_activityTab && _message != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(_message!),
                ),
            ],
          ],
        ),
      ),
    );
  }
}
