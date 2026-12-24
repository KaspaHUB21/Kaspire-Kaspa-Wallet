import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../decimal_input_formatter.dart';
import '../models/wallet_snapshot.dart';
import '../services/activity_store.dart';
import '../services/app_settings.dart';
import '../services/encrypted_store.dart';
import '../services/hd_account_service.dart';
import '../services/kaspa_api.dart';
import '../services/native_security.dart';
import '../services/network_settings.dart';
import '../services/preferences_service.dart';
import '../services/privacy_settings.dart';
import '../services/signer_service.dart';
import '../services/swap_kas_funding.dart';
import '../services/swapdusk.dart';
import '../services/zkas_amount.dart';
import '../widgets/transaction_fact_row.dart';
import '../widgets/zkas_swap_visuals.dart';
import 'zkas_session.dart';

class _NativeSwapStore implements EncryptedStore {
  const _NativeSwapStore(this.native, this.walletAddress);
  final NativeSecurity native;
  final String walletAddress;

  @override
  Future<String?> read(String key) => native.zkasSwapJournalRead(walletAddress);

  @override
  Future<void> write(String key, String value) =>
      native.zkasSwapJournalWrite(walletAddress, value);

  @override
  Future<void> delete(String key) =>
      throw UnsupportedError('An active swap journal cannot be deleted here.');
}

class ZkasSwapScreen extends StatefulWidget {
  const ZkasSwapScreen({super.key, required this.session, this.provider});
  final ZkasSession session;
  final SwapDuskClient? provider;
  @override
  State<ZkasSwapScreen> createState() => _ZkasSwapScreenState();
}

class _ZkasSwapScreenState extends State<ZkasSwapScreen>
    with WidgetsBindingObserver {
  late final _provider = widget.provider ?? SwapDuskClient();
  late final _journal = SwapJournal(
    widget.session.walletAddress,
    _NativeSwapStore(_native, widget.session.walletAddress),
  );
  final _api = KaspaApi();
  final _native = NativeSecurity();
  final _signer = SignerService();
  final _input = TextEditingController();
  final _limits = <SwapCoin, (int?, int?)>{};
  final _directions = <SwapCoin>{};
  SwapCoin _source = SwapCoin.zkas;
  HdAccountScope? _kas;
  int? _kasBalance;
  SwapQuote? _quote;
  SwapJson? _record;
  List<SwapJson> _records = [];
  Timer? _timer, _debounce;
  int _revision = 0;
  int _lastPoll = 0, _statusFailures = 0;
  bool _busy = false, _polling = false, _quoting = false, _checking = false;
  bool _foreground = true, _history = false, _storeReady = false;
  String? _error;

  bool get _inScope =>
      mounted && !widget.session.closed && NetworkSettings.isZkas;
  bool get _visible =>
      _inScope && _foreground && ModalRoute.of(context)?.isCurrent == true;
  int? get _amount => swapAtomic(_input.text.trim().replaceAll(',', '.'));
  String? _address(SwapCoin coin) =>
      coin == SwapCoin.kas ? _kas?.primaryAddress : widget.session.address;
  int? _balance(SwapCoin coin) =>
      coin == SwapCoin.kas ? _kasBalance : widget.session.spendable;
  bool get _unknownOrder => _records.any((r) => r['local'] == 'creating');

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.session.addListener(_sessionChanged);
    unawaited(_initialize());
    _timer = Timer.periodic(const Duration(seconds: 5), (_) => _tick());
  }

  void _sessionChanged() {
    if (mounted) setState(() {});
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (_foreground) {
      _lastPoll = 0;
      if (_record != null)
        unawaited(_refreshOrder());
      else if (!_history)
        _quoteLater();
    }
  }

  Future<void> _initialize() async {
    if (_checking) return;
    setState(() {
      _checking = true;
      _error = null;
    });
    try {
      final records = await _journal.read();
      if (!_inScope) return;
      setState(() {
        _records = records;
        _storeReady = true;
        if (_record == null && !_history) {
          for (final row in records) {
            if (_order(row) != null && _tracks(row)) {
              _record = row;
              break;
            }
          }
        }
      });
      final directions = await _provider.availability();
      if (!_inScope) return;
      setState(() {
        _directions
          ..clear()
          ..addAll(directions);
      });
      final kas = await HdAccountService(security: _native)
          .resolve(widget.session.walletAddress);
      if (!SwapCoin.kas.address(kas.primaryAddress) ||
          !await _native.hasNativeWalletFor(kas.primaryAddress)) {
        throw const SwapFailure(
          'Swaps require the active local Kaspa signing wallet.',
        );
      }
      if (!_inScope) return;
      setState(() => _kas = kas);
      try {
        await _refreshBalance();
      } catch (_) {
        /* Quotes remain usable without a balance. */
      }
    } catch (e) {
      if (_inScope) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  String _message(Object e) => e is SwapFailure
      ? e.message
      : 'The swap could not be verified. No new deposit was sent.';

  Future<void> _refreshBalance() async {
    final kas = _kas;
    if (kas == null || !_inScope) return;
    final balance = await _api.loadBalanceSompiForAddresses(
      kas.networkAddresses,
    );
    if (_inScope) setState(() => _kasBalance = balance);
  }

  bool _tracks(SwapJson row) =>
      row['verified'] != true &&
      !const {
        'expired',
        'closed',
        'refunded',
      }.contains((row['status'] as SwapJson?)?['status']) &&
      (row['status'] as SwapJson?)?['purged'] != true;

  void _tick() {
    if (!_visible || _busy) return;
    if (_record != null) {
      final since = DateTime.now().millisecondsSinceEpoch - _lastPoll;
      final delay = _statusFailures == 0
          ? 20000
          : (20000 << _statusFailures.clamp(1, 3));
      if (since >= delay && _tracks(_record!)) unawaited(_refreshOrder());
    } else if (!_history && _quote != null && !_quote!.fresh) {
      unawaited(_getQuote());
    }
  }

  void _quoteLater() {
    _revision++;
    _debounce?.cancel();
    if (mounted)
      setState(() {
        _quote = null;
        _error = null;
      });
    _debounce = Timer(
      const Duration(milliseconds: 520),
      () => unawaited(_getQuote()),
    );
  }

  Future<void> _getQuote() async {
    if (!_visible ||
        _busy ||
        _history ||
        _record != null ||
        _quoting ||
        !_directions.contains(_source))
      return;
    final amount = _amount;
    if (amount == null || amount <= 0) return;
    final source = _source, revision = _revision;
    setState(() => _quoting = true);
    try {
      final quote = await _provider.quote(source, amount);
      if (!_visible || revision != _revision || _busy) return;
      setState(() {
        if (quote.data['from'] == source.id &&
            quote.data['to'] == source.other.id)
          _limits[source] = (quote.low, quote.high);
        _quote = quote;
        _error = quote.available ? null : quote.unavailable;
      });
    } catch (e) {
      if (_visible && revision == _revision)
        setState(() {
          _quote = null;
          _error = _message(e);
        });
    } finally {
      if (mounted) setState(() => _quoting = false);
      if (_visible &&
          revision != _revision &&
          !_busy &&
          _record == null &&
          !_history) {
        _debounce?.cancel();
        _debounce = Timer(
          const Duration(milliseconds: 520),
          () => unawaited(_getQuote()),
        );
      }
    }
  }

  int _maxWithReserve(int balance, int fee, int? limit) {
    if (balance <= fee) return 0;
    final reserved =
        (BigInt.from(balance - fee) * BigInt.from(100) ~/ BigInt.from(101))
            .toInt();
    return limit != null && reserved > limit ? limit : reserved;
  }

  Future<PreparedPayment> _prepareKas(
    String recipient,
    int amount, {
    bool all = false,
  }) async {
    final account = _kas;
    if (!_inScope ||
        account == null ||
        !await _native.hasNativeWalletFor(account.primaryAddress)) {
      throw const SwapFailure('The selected Kaspa wallet is not available.');
    }
    final data = await Future.wait([
      _api.loadUtxosForAddresses(account.networkAddresses),
      _api.loadFeeRate(),
    ]);
    if (!_inScope) throw const SwapFailure('The active wallet changed.');
    return _signer.prepare(
      sender: account.primaryAddress,
      recipient: recipient,
      amountSompi: amount,
      feeRate: data[1] as double,
      utxosJson: data[0] as String,
      walletAddress: account.primaryAddress,
      signers: account.transactionSigners,
      sendAll: all,
    );
  }

  Future<void> _max() => _run(() async {
    final coin = _source;
    final balance = _balance(coin), own = _address(coin);
    if (balance == null || own == null || balance <= 0)
      throw const SwapFailure('Spendable balance is unavailable.');
    var limits = _limits[coin];
    if (limits == null) {
      final seed = await _provider.quote(coin, swapUnit);
      limits = (seed.low, seed.high);
    }
    final (low, high) = limits;
    if (high == null)
      throw const SwapFailure('SwapDusk’s maximum could not be verified.');
    final fee = coin == SwapCoin.zkas
        ? zkasMaxFeeSompi
        : (await _prepareKas(own, 0, all: true)).feeSompi;
    final max = _maxWithReserve(balance, fee, high);
    if (!_inScope || max <= 0 || (low != null && max < low))
      throw const SwapFailure(
        'Available funds are below the swap minimum after fees.',
      );
    _input.text = swapDecimal(max);
    _quoteLater();
  });

  Future<void> _run(Future<void> Function() work) async {
    if (!_inScope || _busy || _polling) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await work();
    } catch (e) {
      if (_inScope) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _review() => _run(() async {
    if (!_storeReady || _unknownOrder || !_directions.contains(_source))
      throw const SwapFailure(
        'Resolve the existing swap attempt before starting another.',
      );
    final source = _source,
        amount = _amount,
        payout = _address(_source.other),
        refund = _address(_source);
    if (amount == null ||
        amount <= 0 ||
        payout == null ||
        refund == null ||
        !source.other.address(payout) ||
        !source.address(refund))
      throw const SwapFailure(
        'Both addresses must belong to the selected local wallet.',
      );
    final balance = _balance(source);
    if (balance == null ||
        balance <= amount ||
        (source == SwapCoin.zkas && !widget.session.sendReady)) {
      throw const SwapFailure(
        'Not enough confirmed spendable balance for the swap and network fee.',
      );
    }
    final fresh = await _provider.quote(source, amount);
    if (!fresh.available || !_visible) throw SwapFailure(fresh.unavailable);
    setState(() => _quote = fresh);
    final accepted = await _confirm('Review swap', [
      ..._quoteFacts(fresh),
      TransactionFactRow('Payout address', payout),
      TransactionFactRow('Refund address', refund),
      const Text(
        'SwapDusk temporarily holds the deposit. This is a floating-rate swap, not an atomic swap. SwapDusk can associate both addresses and the deposit. Cross-chain anonymity is not guaranteed.',
      ),
      Wrap(
        children: [
          TextButton(
            onPressed: () => launchUrl(
              Uri.parse(SwapDuskClient.terms),
              mode: LaunchMode.externalApplication,
            ),
            child: const Text('SwapDusk terms'),
          ),
          TextButton(
            onPressed: () => launchUrl(
              Uri.parse(SwapDuskClient.privacy),
              mode: LaunchMode.externalApplication,
            ),
            child: const Text('Privacy policy'),
          ),
        ],
      ),
    ], 'Accept terms & create order');
    if (!accepted || !_visible) return;
    final routes = await _provider.availability();
    if (!routes.contains(source))
      throw const SwapFailure('This direction is no longer available.');
    await _provider.validate(source.other, payout);
    await _provider.validate(source, refund);
    final latest = await _provider.quote(source, amount);
    if (!latest.available ||
        !_visible ||
        _address(source.other) != payout ||
        _address(source) != refund) {
      throw const SwapFailure(
        'The route, quote or active wallet changed. Review it again.',
      );
    }
    if (swapMateriallyWorse(fresh.estimate, latest.estimate) ||
        swapMateriallyWorse(fresh.minimum, latest.minimum) ||
        latest.data['high_impact'] != fresh.data['high_impact']) {
      setState(() => _quote = latest);
      throw const SwapFailure(
        'The receive estimate changed. Review the updated quote before creating an order.',
      );
    }
    final key = 'creating-${DateTime.now().microsecondsSinceEpoch}';
    final creating = <String, dynamic>{
      'key': key,
      'source': source.id,
      'requested': '$amount',
      'local': 'creating',
    };
    await _journal.save(creating);
    _records = await _journal.read();
    if (!_visible) return;
    final SwapOrder order;
    try {
      order = SwapOrder.checked(
        source,
        amount,
        payout,
        refund,
        await _provider.create(source, amount, payout, refund),
      );
    } catch (_) {
      throw const SwapFailure(
        'Order creation could not be verified. Do not retry or send funds. Check local swap history.',
      );
    }
    final row = <String, dynamic>{
      ...creating,
      'key': order.id,
      'local': 'created',
      'data': order.data,
      'status': order.data,
    };
    await _journal.save(row, replace: key);
    _records = await _journal.read();
    if (mounted)
      setState(() {
        _record = row;
        _lastPoll = 0;
        _statusFailures = 0;
      });
  });

  SwapOrder? _order(SwapJson row) {
    final raw = swapObject(row['data']);
    try {
      return SwapOrder.checked(
        SwapCoin.values.singleWhere((c) => c.id == row['source']),
        int.parse('${row['requested']}'),
        raw['payout'] as String,
        raw['refund'] as String,
        raw,
      );
    } catch (_) {
      return null;
    }
  }

  Future<void> _fund() => _run(() async {
    final row = _record, order = _record == null ? null : _order(_record!);
    if (row == null ||
        order == null ||
        row['local'] != 'created' ||
        _address(order.source) != order.refund ||
        _address(order.source.other) != order.payout) {
      throw const SwapFailure(
        'This order cannot be funded by the active wallet.',
      );
    }
    if (!order.canFund(await _provider.status(order.id)))
      throw const SwapFailure(
        'This order is no longer ready for an exact deposit.',
      );
    await _provider.validate(order.source, order.deposit);
    if (AppSettings.recipientAllowlist.value &&
        !await PreferencesService().isAddressBookRecipient(order.deposit)) {
      throw const SwapFailure(
        'Your saved-recipient policy blocks this SwapDusk deposit.',
      );
    }
    if (!_visible) return;
    final balance = _balance(order.source);
    if (balance == null ||
        balance <= order.exact ||
        order.source == SwapCoin.zkas && !widget.session.sendReady) {
      throw const SwapFailure(
        'Not enough confirmed spendable balance for the exact deposit.',
      );
    }
    PreparedPayment? kas;
    String? shieldedReview;
    final int fee;
    if (order.source == SwapCoin.kas) {
      kas = await _prepareKas(order.deposit, order.exact);
      if (kas.amountSompi != order.exact ||
          kas.request['recipient'] != order.deposit ||
          !swapTxid.hasMatch(kas.reviewHash)) {
        throw const SwapFailure(
          'Kaspa did not prepare the exact order deposit.',
        );
      }
      fee = kas.feeSompi;
    } else {
      final prep = await _native.zkasPrepare(
        widget.session.walletAddress,
        order.deposit,
        '${order.exact}',
        depositDeadline: int.parse(order.data['deposit_deadline'] as String),
      );
      final hash = prep['reviewHash'];
      if (hash is! String ||
          !swapTxid.hasMatch(hash) ||
          prep['amount'] != '${order.exact}' ||
          prep['recipient'] != order.deposit) {
        throw const SwapFailure(
          'ZKAS did not prepare the exact order deposit.',
        );
      }
      shieldedReview = hash;
      fee = int.tryParse('${prep['fee']}') ?? -1;
      if (fee > zkasMaxFeeSompi)
        throw const SwapFailure('ZKAS fee exceeds the supported range.');
    }
    if (!_visible ||
        fee <= 0 ||
        fee > balance - order.exact ||
        order.secondsLeft <= 60)
      throw const SwapFailure(
        'Cannot safely fund this order before its deadline.',
      );
    final approved = await _confirm('Confirm exact swap deposit', [
      TransactionFactRow(
        'Requested',
        '${swapDecimal(order.amount)} ${order.source.id}',
      ),
      TransactionFactRow(
        'Exact deposit',
        '${swapDecimal(order.exact)} ${order.source.id}',
      ),
      TransactionFactRow(
        'Source network fee',
        '${swapDecimal(fee)} ${order.source.id}',
      ),
      TransactionFactRow(
        'Total wallet debit',
        '${swapDecimal(order.exact + fee)} ${order.source.id}',
      ),
      TransactionFactRow('Provider deposit address', order.deposit),
      TransactionFactRow(
        'Expected payout',
        '${order.data['expected_receive'] ?? order.data['estimate_receive']} ${order.source.other.id}',
      ),
      TransactionFactRow(
        'Provider minimum',
        '${order.data['min_receive']} ${order.source.other.id}',
      ),
      TransactionFactRow('Payout address', order.payout),
      TransactionFactRow('Refund address', order.refund),
      const Text(
        'You are sending funds to SwapDusk. The exact deposit and payout estimate can differ from the earlier quote. Do not pay this order a second time.',
      ),
    ], 'Authorize deposit');
    if (!approved || !_visible) return;
    if (!order.canFund(await _provider.status(order.id)) || !_visible)
      throw const SwapFailure(
        'The order changed or the deposit deadline is too close.',
      );
    if (kas != null) {
      await _fundKas(row, order, kas);
      return;
    }
    // Both native authorization and any broadcast happen after the encrypted lock.
    var pending = {...row, 'local': 'funding', 'fee': '$fee'};
    await _journal.save(pending);
    if (!_visible) return;
    setState(() => _record = pending);
    try {
      final submitted = await _native.zkasSubmit(
        widget.session.walletAddress,
        shieldedReview!,
      );
      final id = submitted['txid'] as String;
      if (!swapTxid.hasMatch(id))
        throw const SwapFailure('The deposit transaction ID was not verified.');
      pending = {...pending, 'local': 'broadcast', 'sourceTx': id};
      await _journal.save(pending);
      if (mounted) setState(() => _record = pending);
      unawaited(widget.session.refresh());
    } catch (_) {
      if (mounted) setState(() => _record = pending);
      throw const SwapFailure(
        'Deposit not confirmed. Check this order’s progress; do not send a second deposit.',
      );
    }
  });

  Future<void> _recordKasDeposit(SwapOrder order, String id) async {
    try {
      await ActivityStore().recordKasTransfer(
        wallet: order.refund,
        recipient: order.deposit,
        transactionId: id,
        amountSompi: order.exact,
        timestamp: DateTime.now(),
        status: TransactionStatus.accepted,
      );
    } catch (_) {
      // The order journal and on-chain transaction remain authoritative.
    }
  }

  Future<void> _fundKas(
    SwapJson row,
    SwapOrder order,
    PreparedPayment payment,
  ) async {
    final active = await _native.getNativeAddress();
    if (active == null || !_visible) {
      throw const SwapFailure(
        'The selected wallet changed. No deposit was sent.',
      );
    }
    var pending = {
      ...row,
      'local': 'authorizing_kas',
      'fee': '${payment.feeSompi}',
    }..remove('notSubmitted');
    await _journal.save(pending);
    if (mounted) setState(() => _record = pending);
    bool sameRoute() =>
        _inScope &&
        ModalRoute.of(context)?.isCurrent == true &&
        _address(SwapCoin.kas) == order.refund &&
        _address(SwapCoin.zkas) == order.payout &&
        order.secondsLeft > 60;
    Future<bool> ready() async {
      if (!await waitForSwapForeground(
        stillSameRouteAndBeforeDeadline: sameRoute,
        visible: () => _foreground,
      ))
        return false;
      final checked = await _native.getNativeAddress();
      return checked == active && sameRoute() && _foreground;
    }

    final String id;
    try {
      id = await finishSwapKasFunding(
        sign: () async {
          if (!await ready()) throw StateError('The selected wallet changed.');
          return _signer.sign(payment);
        },
        sameVisibleWallet: ready,
        stillReceivesDeposit: () async =>
            order.canFund(await _provider.status(order.id)),
        persistTransactionId: (id) async {
          final checkpoint = {...pending, 'local': 'funding', 'sourceTx': id};
          await _journal.save(checkpoint);
          pending = checkpoint;
          if (mounted) setState(() => _record = pending);
        },
        relay: (signed) => _api.broadcast(
          signed.submitJson,
          expectedTransactionId: signed.transactionId,
        ),
      );
    } on SwapKasFundingFailure catch (failure) {
      if (!failure.relayInvoked) {
        final stopped = {...row, 'local': 'created', 'notSubmitted': true};
        // A failed journal write also fails closed; never surface a retry
        // until the durable state reflects that the relay was not called.
        await _journal.save(stopped);
        if (mounted) setState(() => _record = stopped);
        throw const SwapFailure(
          'No KAS deposit was submitted. Refresh the order and authorize again when ready.',
        );
      }
      throw const SwapFailure(
        'The Kaspa relay could not confirm submission. Do not send a second deposit.',
      );
    }

    unawaited(_recordKasDeposit(order, id));
    pending = {...pending, 'local': 'broadcast', 'sourceTx': id};
    await _journal.save(pending);
    if (mounted) {
      setState(() {
        _record = pending;
        _lastPoll = 0;
      });
    }
  }

  Future<bool> _confirm(
    String title,
    List<Widget> children,
    String action,
  ) async =>
      await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (final child in children)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: child,
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(action),
            ),
          ],
        ),
      ) ==
      true;

  Future<void> _refreshOrder() async {
    if (!_visible || _busy || _polling || _record == null) return;
    final row = _record!, order = _order(row);
    if (order == null) return;
    setState(() {
      _polling = true;
      _lastPoll = DateTime.now().millisecondsSinceEpoch;
    });
    try {
      final status = await _provider.status(order.id);
      if (status['from'] != order.source.id ||
          status['to'] != order.source.other.id ||
          (status['purged'] != true && !order.matches(status)))
        throw const SwapFailure(
          'SwapDusk’s current order details could not be matched.',
        );
      var verified = row['verified'] == true;
      final id = status['payout_txid'],
          paid = swapAtomic(status['final_receive']);
      if (!verified &&
          status['status'] == 'finished' &&
          status['external_closure'] != true &&
          id is String &&
          swapTxid.hasMatch(id) &&
          paid != null &&
          paid > 0) {
        try {
          verified = order.source.other == SwapCoin.kas
              ? await _api.kaspaPayoutAccepted(id, order.payout, paid)
              : await _native.zkasPayoutAccepted(
                  widget.session.walletAddress,
                  id,
                  order.payout,
                  paid,
                );
        } catch (_) {
          /* Provider payout is still not local proof. */
        }
      }
      var local = row['local'];
      var notSubmitted = row['notSubmitted'] == true;
      final sourceId = row['sourceTx'];
      if (swapKasAttemptCanReopen(order, row, status)) {
        local = 'created';
        notSubmitted = true;
      } else if (local == 'funding' &&
          order.source == SwapCoin.kas &&
          sourceId is String) {
        try {
          if (await _api.kaspaTransactionAccepted(sourceId)) {
            local = 'broadcast';
            unawaited(_recordKasDeposit(order, sourceId));
          }
        } catch (_) {}
      }
      if (!_visible || !identical(_record, row)) return;
      final next = {
        ...row,
        'status': status['purged'] != true
            ? status
            : {...?row['status'] as SwapJson?, ...status},
        'verified': verified,
        'local': local,
        'notSubmitted': notSubmitted,
        'updated': DateTime.now().toUtc().toIso8601String(),
      };
      await _journal.save(next);
      if (!_visible || !identical(_record, row)) return;
      setState(() {
        _record = next;
        _statusFailures = 0;
        _error = null;
      });
      if (verified) {
        unawaited(widget.session.refresh());
        try {
          await _refreshBalance();
        } catch (_) {}
      }
    } catch (e) {
      if (_visible && identical(_record, row))
        setState(() {
          _statusFailures++;
          _error = 'Status not refreshed. ${_message(e)}';
        });
    } finally {
      if (mounted) setState(() => _polling = false);
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    widget.session.removeListener(_sessionChanged);
    _timer?.cancel();
    _debounce?.cancel();
    _input.dispose();
    if (widget.provider == null) _provider.close();
    super.dispose();
  }

  static const _stageLabels = <String, String>{
    'waiting': 'Awaiting deposit',
    'confirming': 'Confirming deposit',
    'exchanging': 'Exchanging assets',
    'sending': 'Preparing payout',
    'finished': 'Payout reported by SwapDusk',
    'expired': 'Deposit window expired',
    'refunding': 'Refund in progress',
    'refunded': 'Refund reported by SwapDusk',
    'review': 'Provider review needed',
    'closed': 'Order closed',
  };

  Widget _panel(List<Widget> content) {
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < content.length; i++)
          Padding(
            padding: EdgeInsets.only(bottom: i == content.length - 1 ? 0 : 10),
            child: content[i],
          ),
      ],
    );
    return SwapSurface(child: body);
  }

  Widget _funds(SwapCoin coin) => ValueListenableBuilder<bool>(
    valueListenable: PrivacySettings.hideAmounts,
    builder: (context, hidden, _) => Text(
      '${coin.network} spendable: ${hidden
          ? '••••••'
          : _balance(coin) == null
          ? '—'
          : '${swapDecimal(_balance(coin)!)} ${coin.id}'}',
      style: TextStyle(color: SwapLook.of(context).quiet, fontSize: 13),
    ),
  );
  String _number(Object? raw) => swapMetric(raw) ?? '—';

  List<Widget> _quoteFacts(SwapQuote q, {bool includeAmounts = true}) {
    final params = swapObject(q.data['params']),
        costs = swapObject(q.data['breakdown']);
    return [
      if (includeAmounts) ...[
        TransactionFactRow(
          'You send',
          '${swapDecimal(q.amount)} ${q.source.id}',
        ),
        TransactionFactRow(
          'Estimated receive',
          '${q.estimate ?? '—'} ${q.source.other.id}',
        ),
      ],
      TransactionFactRow(
        'Provider minimum',
        '${q.minimum ?? '—'} ${q.source.other.id}',
      ),
      TransactionFactRow(
        'Exchange rate',
        '${_number(q.data['rate'])} ${q.source.other.id} / ${q.source.id}',
      ),
      if (costs['network_fee'] != null)
        TransactionFactRow(
          'Payout fee included',
          '${_number(costs['network_fee'])} ${q.source.other.id}',
        ),
      if (costs['volatility_buffer'] != null)
        TransactionFactRow(
          'Volatility buffer included',
          '${_number(costs['volatility_buffer'])} ${q.source.other.id}',
        ),
      const TransactionFactRow(
        'Source network fee',
        'Calculated before deposit authorization',
      ),
      if (swapCount(params['deposit_eta_min']) case final minutes?)
        TransactionFactRow('Deposit confirmation estimate', '~$minutes min'),
      if (swapCount(q.data['eta_min']) case final minutes?)
        TransactionFactRow('Estimated total · SwapDusk', '~$minutes min'),
      if (swapObject(q.data['route'])['via'] == 'USDT')
        const TransactionFactRow(
          'Provider pricing route',
          'Via USDT · you only send and receive the selected coins',
        ),
      if (q.data['high_impact'] == true)
        const Text(
          'High price impact reported. A smaller amount may get a better rate.',
        ),
    ];
  }

  Widget _floatingNotice() => Builder(
    builder: (context) {
      final look = SwapLook.of(context);
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.info_outline_rounded, color: look.amber, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text.rich(
              const TextSpan(
                children: [
                  TextSpan(
                    text: 'Floating rate. ',
                    style: TextStyle(fontWeight: FontWeight.w800),
                  ),
                  TextSpan(
                    text: 'The final amount is set when the deposit confirms and may differ from the estimate.',
                  ),
                ],
              ),
              style: TextStyle(color: look.amber, fontSize: 13, height: 1.4),
            ),
          ),
        ],
      );
    },
  );

  Widget _swapButton(String title, VoidCallback? action) => Builder(
    builder: (context) {
      final look = SwapLook.of(context);
      return FilledButton(
        onPressed: action,
        style: FilledButton.styleFrom(
          backgroundColor: look.light ? look.purple : const Color(0xFF7836CE),
          foregroundColor: Colors.white,
          minimumSize: const Size.fromHeight(54),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
        ),
        child: Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
      );
    },
  );

  Widget _amountTile(SwapCoin coin, {required bool isInput}) => SwapSurface(
    deep: true,
    child: Builder(
      builder: (context) {
        final look = SwapLook.of(context);
        final amountStyle = TextStyle(
          color: look.ink,
          fontWeight: FontWeight.w900,
          fontSize: 32,
          letterSpacing: -1,
          height: 1.1,
        );
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    isInput ? 'You send' : 'You receive (estimated)',
                    style: TextStyle(
                      color: look.quiet,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                if (isInput)
                  TextButton(
                    style: TextButton.styleFrom(
                      foregroundColor: look.purple,
                      backgroundColor: look.panel,
                      minimumSize: const Size(54, 44),
                      padding: const EdgeInsets.symmetric(horizontal: 9),
                      shape: const StadiumBorder(),
                    ),
                    onPressed:
                        _busy ||
                            _checking ||
                            _balance(coin) == null ||
                            !_directions.contains(coin)
                        ? null
                        : _max,
                    child: const Text(
                      'MAX',
                      style: TextStyle(fontWeight: FontWeight.w900),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: isInput
                      ? Semantics(
                          label: 'You send ${coin.id}',
                          child: TextField(
                            controller: _input,
                            enabled: !_busy,
                            onChanged: (_) => _quoteLater(),
                            keyboardType: const TextInputType.numberWithOptions(
                              decimal: true,
                            ),
                            inputFormatters: [
                              DecimalInputFormatter(decimalPlaces: 8),
                            ],
                            style: amountStyle,
                            decoration: InputDecoration(
                              isDense: true,
                              filled: false,
                              border: InputBorder.none,
                              enabledBorder: InputBorder.none,
                              focusedBorder: InputBorder.none,
                              disabledBorder: InputBorder.none,
                              contentPadding: const EdgeInsets.symmetric(
                                vertical: 5,
                              ),
                              hintText: '0.00',
                              hintStyle: amountStyle.copyWith(
                                color: look.quiet,
                              ),
                            ),
                          ),
                        )
                      : Text(
                          _quote?.available == true ? _quote!.estimate! : '—',
                          style: amountStyle,
                          softWrap: true,
                        ),
                ),
                const SizedBox(width: 9),
                SwapCoinMark(coin),
                const SizedBox(width: 6),
                Text(
                  coin.id,
                  style: TextStyle(
                    color: look.ink,
                    fontWeight: FontWeight.w900,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 9),
            _funds(coin),
          ],
        );
      },
    ),
  );

  List<Widget> _form() => [
    const Text(
      'Powered by SwapDusk',
      style: TextStyle(fontWeight: FontWeight.w700),
    ),
    _amountTile(_source, isInput: true),
    Center(
      child: Builder(
        builder: (context) {
          final look = SwapLook.of(context);
          return IconButton.outlined(
            tooltip: 'Reverse swap direction',
            style: IconButton.styleFrom(
              foregroundColor: look.purple,
              backgroundColor: look.panel,
              side: BorderSide(color: look.edge),
            ),
            icon: const Icon(Icons.swap_vert_rounded),
            onPressed: _busy
                ? null
                : () {
                    setState(() => _source = _source.other);
                    _quoteLater();
                  },
          );
        },
      ),
    ),
    _amountTile(_source.other, isInput: false),
    if (_checking || _quoting || _busy)
      const LinearProgressIndicator(semanticsLabel: 'Updating quote'),
    if (!_checking && !_directions.contains(_source))
      const Text('SwapDusk has not enabled this direction.'),
    _floatingNotice(),
    SwapCoinRoute(_source),
    const SwapPrivacyCard(),
    if (_quote != null || _address(_source.other) != null)
      _panel([
        const Text(
          'Swap details',
          style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17),
        ),
        if (_quote case final quote?) ...[
          if (quote.available) ..._quoteFacts(quote, includeAmounts: false),
          if (quote.low case final n?)
            TransactionFactRow(
              'Minimum send',
              '${swapDecimal(n)} ${quote.source.id}',
            ),
          if (quote.high case final n?)
            TransactionFactRow(
              'Maximum send',
              '${swapDecimal(n)} ${quote.source.id}',
            ),
        ],
        if (_address(_source.other) case final address?)
          TransactionFactRow('Destination wallet', address),
        if (_address(_source) case final refund?)
          TransactionFactRow('Refund wallet', refund),
      ]),
    if (_unknownOrder)
      const Text(
        'An earlier order creation could not be verified. Do not retry. Check swap history.',
      ),
    _swapButton(
      'Review Swap',
      _busy ||
              _quoting ||
              _checking ||
              !_storeReady ||
              _unknownOrder ||
              _quote?.available != true
          ? null
          : _review,
    ),
    if (!_checking && (_directions.isEmpty || _kas == null))
      OutlinedButton(
        onPressed: _busy ? null : _initialize,
        child: const Text('Retry availability'),
      ),
  ];

  List<Widget> _details(SwapJson row) {
    final order = _order(row);
    if (order == null)
      return [
        _panel([
          const Text('Order creation outcome unknown'),
          const Text(
            'No verified order was returned. No deposit was started by Kaspire. Do not repeat this request automatically.',
          ),
        ]),
      ];
    final status = swapObject(row['status']);
    final key = status['status'];
    final progress = swapDepositProgress(status);
    final step = swapTimelineStep(status);
    final stage = status['settlement_stage'];
    String? txid(String field) {
      final value = status[field];
      return value is String && swapTxid.hasMatch(value) ? value : null;
    }

    final verified = row['verified'] == true;
    final title = verified
        ? 'Payout confirmed by your wallet'
        : status['purged'] == true
        ? 'SwapDusk removed the online order details'
        : status['external_closure'] == true
        ? 'Closed without a verified payout'
        : stage == 'completion_review'
        ? 'SwapDusk is reviewing completion'
        : stage == 'customer_payout' && key == 'sending'
        ? 'Submitting payout'
        : _stageLabels[key] ?? 'Provider status unavailable';
    final message = switch (key) {
      'waiting' => 'SwapDusk is waiting for the exact deposit.',
      'confirming' => 'Deposit detected. The swap continues after the required network confirmations.',
      'exchanging' =>
        'The deposit has cleared. SwapDusk is exchanging the assets.',
      'sending' =>
        stage == 'customer_payout'
            ? 'SwapDusk is submitting the payout.'
            : 'SwapDusk is preparing the destination funds.',
      'finished' when !verified && stage != 'completion_review' => 'The provider reports a payout. Kaspire still checks actual receipt in your destination wallet.',
      _ => null,
    };
    final activeStatus =
        status['purged'] != true && status['external_closure'] != true;
    return [
      _floatingNotice(),
      SwapCoinRoute(order.source),
      const SwapPrivacyCard(),
      if (step != null)
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          child: SwapStatusTimeline(
            step: step,
            depositId: txid('deposit_txid'),
            payoutId: txid('payout_txid'),
            receiptVerified: verified,
          ),
        ),
      SwapSurface(
        deep: true,
        child: Builder(
          builder: (context) {
            final look = SwapLook.of(context);
            final tint = verified ? look.mint : look.amber;
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      padding: const EdgeInsets.all(9),
                      decoration: BoxDecoration(
                        color: tint.withValues(alpha: .13),
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        verified
                            ? Icons.verified_outlined
                            : Icons.track_changes_rounded,
                        color: tint,
                        size: 20,
                      ),
                    ),
                    const SizedBox(width: 11),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            verified ? 'VERIFIED RECEIPT' : 'SWAPDUSK STATUS',
                            style: TextStyle(
                              color: tint,
                              fontWeight: FontWeight.w900,
                              fontSize: 10,
                              letterSpacing: 1.4,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            title,
                            style: TextStyle(
                              color: look.ink,
                              fontSize: 22,
                              height: 1.14,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                if (message != null && activeStatus) ...[
                  const SizedBox(height: 12),
                  Text(
                    message,
                    style: TextStyle(color: look.quiet, height: 1.45),
                  ),
                ],
                if (progress != null) ...[
                  const SizedBox(height: 20),
                  SwapConfirmationMeter(
                    coin: order.source,
                    done: progress.done,
                    requiredCount: progress.required,
                  ),
                ] else if (key == 'confirming' && activeStatus) ...[
                  const SizedBox(height: 14),
                  Text(
                    'Waiting for confirmation counts from SwapDusk.',
                    style: TextStyle(color: look.quiet),
                  ),
                ],
                if (activeStatus && !verified && step != null && step < 5) ...[
                  if (swapCount(status['deposit_eta_min']) case final minutes?)
                    if (progress == null || progress.done < progress.required)
                      Padding(
                        padding: const EdgeInsets.only(top: 14),
                        child: TransactionFactRow(
                          'Deposit confirmation estimate',
                          '~$minutes min',
                        ),
                      ),
                  if (swapCount(status['eta_min']) case final minutes?)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: Text.rich(
                        TextSpan(
                          children: [
                            TextSpan(
                              text: 'Estimated total: ',
                              style: TextStyle(
                                color: look.amber,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                            TextSpan(
                              text:
                                  '~$minutes min. Estimate, not remaining time.',
                            ),
                          ],
                        ),
                        style: TextStyle(color: look.quiet, height: 1.4),
                      ),
                    ),
                ],
                if (status['deposit_mismatch'] == true) ...[
                  const SizedBox(height: 12),
                  Text(
                    'SwapDusk reports a different deposit amount. Do not make another payment.',
                    style: TextStyle(
                      color: look.amber,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
                if (row['local'] == 'created' &&
                    row['notSubmitted'] == true) ...[
                  const SizedBox(height: 12),
                  Text(
                    'Kaspire did not submit the previous deposit. You can review this order again if it is still awaiting payment. Do not retry if you paid outside Kaspire.',
                    style: TextStyle(color: look.amber, height: 1.4),
                  ),
                ],
                if (row['local'] == 'funding' ||
                    row['local'] == 'authorizing_kas') ...[
                  const SizedBox(height: 12),
                  Text(
                    'Checking the previous deposit attempt. Do not send a second deposit.',
                    style: TextStyle(color: look.amber, height: 1.4),
                  ),
                ],
              ],
            );
          },
        ),
      ),
      if (_polling || _busy)
        const LinearProgressIndicator(semanticsLabel: 'Refreshing swap status'),
      if (row['local'] == 'created' && order.canFund(status))
        _swapButton('Review exact deposit', _busy || _polling ? null : _fund),
      _panel([
        const Text(
          'Order details',
          style: TextStyle(fontWeight: FontWeight.w900, fontSize: 17),
        ),
        TransactionFactRow(
          'Exact deposit',
          '${swapDecimal(order.exact)} ${order.source.id}',
        ),
        TransactionFactRow('Payout address', order.payout),
        TransactionFactRow('Refund address', order.refund),
        if (swapMetric(status['final_receive']) case final amount?)
          TransactionFactRow(
            'Payout reported',
            '$amount ${order.source.other.id}',
          ),
        if (row['sourceTx'] case final String id)
          TransactionFactRow('Local deposit transaction', id),
        for (final (id, label) in const [
          ('deposit_txid', 'Provider deposit transaction'),
          ('payout_txid', 'Payout transaction'),
          ('refund_txid', 'Refund transaction'),
        ])
          if (status[id] is String && swapTxid.hasMatch(status[id] as String))
            TransactionFactRow(label, status[id] as String),
        if (row['updated'] is String)
          TransactionFactRow('Last checked (UTC)', row['updated'] as String),
        if (key == 'waiting')
          TransactionFactRow(
            'Deposit deadline',
            DateTime.fromMillisecondsSinceEpoch(
              int.parse(order.data['deposit_deadline'] as String) * 1000,
              isUtc: true,
            ).toLocal().toString(),
          ),
        const Text('Private order reference'),
        Align(
          alignment: Alignment.centerLeft,
          child: SwapCopyChip(order.id, description: 'private order reference'),
        ),
      ]),
      OutlinedButton(
        onPressed: _polling || _busy ? null : _refreshOrder,
        child: const Text('Refresh status'),
      ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final look = SwapLook.of(context);
    return Theme(
      data: look.theme(Theme.of(context)),
      child: PopScope(
        canPop: !_busy,
        child: Scaffold(
          backgroundColor: look.page,
          appBar: AppBar(
            backgroundColor: look.page,
            foregroundColor: look.ink,
            surfaceTintColor: Colors.transparent,
            title: Text(
              _record != null
                  ? 'Swap progress'
                  : _history
                  ? 'Swap history'
                  : 'Swap',
              style: const TextStyle(fontWeight: FontWeight.w900),
            ),
            actions: [
              if (_record != null || _history)
                IconButton(
                  tooltip: 'New swap',
                  onPressed: _busy
                      ? null
                      : () {
                          setState(() {
                            _record = null;
                            _history = false;
                            _error = null;
                          });
                          _quoteLater();
                        },
                  icon: const Icon(Icons.swap_horiz),
                ),
              IconButton(
                tooltip: 'Swap history',
                onPressed: _busy
                    ? null
                    : () async {
                        try {
                          final records = await _journal.read();
                          if (mounted)
                            setState(() {
                              _record = null;
                              _history = true;
                              _records = records;
                              _error = null;
                            });
                        } catch (e) {
                          if (mounted) setState(() => _error = _message(e));
                        }
                      },
                icon: const Icon(Icons.history),
              ),
            ],
          ),
          body: SafeArea(
            top: false,
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 560),
                child: ListView(
                  key: ValueKey(
                    _record == null
                        ? (_history ? 'history' : 'form')
                        : 'progress',
                  ),
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.all(16),
                  children: [
                    for (final child
                        in _record != null
                            ? _details(_record!)
                            : _history
                            ? [
                                if (_records.isEmpty)
                                  const Text('No swaps saved for this wallet.'),
                                for (final row in _records)
                                  _panel([
                                    ListTile(
                                      title: Text(
                                        row['local'] == 'creating'
                                            ? 'Unverified order attempt'
                                            : '${row['source']} swap',
                                      ),
                                      subtitle: Text(
                                        _stageLabels[swapObject(
                                              row['status'],
                                            )['status']] ??
                                            (row['local'] == 'creating'
                                                ? 'No deposit started'
                                                : 'Open to check status'),
                                      ),
                                      trailing: const Icon(Icons.chevron_right),
                                      onTap: () {
                                        setState(() {
                                          _record = row;
                                          _error = null;
                                          _lastPoll = 0;
                                          _statusFailures = 0;
                                        });
                                        unawaited(_refreshOrder());
                                      },
                                    ),
                                  ]),
                              ]
                            : _form())
                      Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: child,
                      ),
                    if (_error case final message?)
                      SwapSurface(
                        child: Text(
                          message,
                          style: TextStyle(color: look.amber),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
