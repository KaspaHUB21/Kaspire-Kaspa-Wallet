import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../kaspa_address.dart';
import '../services/native_security.dart';
import '../services/zkas_amount.dart';
import '../services/zkas_sync_progress.dart';
import '../theme.dart';

/// Kept alive across Wallet, Send, Receive and Settings in the mobile shell.
class ZkasSession extends ChangeNotifier {
  ZkasSession(this.walletAddress, this.native);
  final String walletAddress;
  final NativeSecurity native;
  Map<String, dynamic>? status;
  String? address, error, background, backgroundError;
  bool reading = false, started = false, paused = false, closed = false;
  bool changingBackground = false;
  bool waitingForNode = false;
  bool startingHistoryCheck = false;
  bool recheckingHistory = false;
  String? historyCheckError;
  bool? batteryOptimized;
  bool readingBattery = false, openingBatterySettings = false;
  String? batterySettingsError;
  final _scan = ZkasSyncProgress();
  final _clock = Stopwatch()..start();
  Duration? _openingSince;
  Duration? _lastReply, _requestSince, _recheckSince;
  Timer? _activityTick;
  Timer? _slowReplyTimer;
  int _visibilityGeneration = 0;
  bool _slowReply = false;

  bool get sendReady =>
      !startingHistoryCheck &&
      !recheckingHistory &&
      checkedBalance &&
      zkasSendReady(status);
  bool get checkedBalance =>
      !startingHistoryCheck &&
      error == null &&
      !_slowReply &&
      address != null &&
      status?['address'] == address &&
      status?['synced'] == true &&
      status?['node_connected'] == true &&
      status?['loading'] == false &&
      status?['missing_history'] == false &&
      status?['sync_error'] == false;
  int? get balance =>
      checkedBalance ? int.tryParse('${status?['balance_sompi']}') : null;
  int? get spendable =>
      checkedBalance ? int.tryParse('${status?['spendable_sompi']}') : null;
  BigInt? get pendingChange => _checkedAmount('pending_change_sompi');
  BigInt? get maturing => _checkedAmount('maturing_sompi');

  BigInt? _checkedAmount(String field) {
    if (!checkedBalance) return null;
    final value = BigInt.tryParse('${status?[field]}');
    return value == null || value.isNegative ? null : value;
  }

  bool get checkpointBlocked =>
      status?['has_wallet'] == true &&
      status?['loading'] == true &&
      const {
        'node_unverifiable',
        'node_history_short',
        'checkpoint_io',
      }.contains(status?['loading_reason']);

  bool get canRecheckHistory =>
      !closed &&
      !paused &&
      !startingHistoryCheck &&
      address != null &&
      status?['has_wallet'] == true &&
      status?['broadcastUnknown'] != true &&
      (checkpointBlocked ||
          ((!recheckingHistory || status?['missing_history'] == true) &&
              status?['node_connected'] == true &&
              status?['loading'] == false));

  Future<void> recheckHistory() async {
    if (!canRecheckHistory) return;
    startingHistoryCheck = true;
    _recheckSince = _clock.elapsed;
    // Drop a status request already in flight from the old scan directory.
    _visibilityGeneration++;
    _slowReply = false;
    _openingSince = null;
    historyCheckError = null;
    _changed();
    try {
      await native.zkasRecheckHistory(walletAddress);
      recheckingHistory = true;
      _scan.reset();
    } on PlatformException catch (error) {
      historyCheckError =
          error.message ?? 'The local ZKAS recheck could not start.';
    } catch (_) {
      historyCheckError = 'The local ZKAS recheck could not start.';
    } finally {
      startingHistoryCheck = false;
      _recheckSince = null;
      // Re-read even on errors: a delayed reply cannot prove that the local
      // engine did not accept the request.
      started = false;
      status = null;
      _changed();
      await refresh();
    }
  }

  bool get showSyncActivity => !paused && !checkedBalance;
  double? get syncFraction =>
      startingHistoryCheck || checkpointBlocked ? null : _scan.fraction;

  String get syncActivityTitle {
    if (startingHistoryCheck) return 'Saving previous scan';
    if (checkpointBlocked) return 'Scan blocked — not scanning blocks';
    if (_slowReply) return 'Waiting for the local engine';
    final movement = _scan.sinceMovement(_clock.elapsed);
    if (movement != null && movement >= const Duration(seconds: 90)) {
      return 'No block progress yet';
    }
    if (syncFraction != null) return 'Scanning blocks';
    if (status?['missing_history'] == true) return 'Incomplete node history';
    if (waitingForNode || status?['node_connected'] == false) {
      return 'Waiting for the ZKAS node';
    }
    if (error != null || status?['sync_error'] == true) {
      return 'Sync interrupted';
    }
    return 'Opening local ZKAS wallet';
  }

  String get syncActivityDetail {
    final now = _clock.elapsed;
    if (startingHistoryCheck) {
      return 'Preparing an empty scan and keeping the old one · '
          '${_age(now - (_recheckSince ?? now))} elapsed';
    }
    final checked = _lastReply == null
        ? 'No wallet status received yet'
        : 'Last status reply ${_age(now - _lastReply!)} ago';
    if (checkpointBlocked) return '$checked · No verified scan position';
    if (_slowReply && _requestSince != null) {
      return 'No reply to this check for ${_age(now - _requestSince!)}';
    }
    final movement = _scan.sinceMovement(now);
    if (movement != null) {
      final position = _scan.hasObservedAdvance
          ? 'Last block advance ${_age(movement)} ago'
          : 'At this block position for ${_age(movement)}';
      return '$checked · $position';
    }
    return checked;
  }

  String? get scanCounter => syncFraction == null ? null : _scan.label;
  String get dashboardSyncLabel =>
      scanCounter == null ? syncLabel : syncLabel.split('\n').first;

  static String _age(Duration duration) {
    final seconds = duration.inSeconds.clamp(0, 1 << 30);
    if (seconds < 60) return '${seconds}s';
    return '${seconds ~/ 60}m ${seconds % 60}s';
  }

  String get syncLabel {
    final snapshot = status;
    if (startingHistoryCheck) return 'Starting on-device balance recheck…';
    if (error != null) return error!;
    if (_slowReply) {
      return 'The local ZKAS engine is taking longer to respond. '
          'Kaspire will keep checking without resetting the wallet.';
    }
    if (waitingForNode) return 'Waiting for the ZKAS node to open the wallet…';
    if (address == null) return 'Deriving your ZKAS wallet on this device…';
    if (snapshot == null) {
      return recheckingHistory
          ? 'Rechecking ZKAS history…'
          : 'Starting the on-device ZKAS engine…';
    }
    if (snapshot['missing_history'] == true)
      return 'The node cannot provide the complete wallet history.';
    if (snapshot['loading'] == true)
      return switch (snapshot['loading_reason']) {
        'starting' => 'Starting the on-device ZKAS engine…',
        'registering' =>
          'Registering the viewing key locally and checking chain history…',
        'node_slow' =>
          'The ZKAS node is slow. Retrying without changing the saved scan…',
        'node_unverifiable' =>
          'The ZKAS node has not verified the saved scan position. '
              'You can start a new local scan and keep the old one.',
        'node_history_short' =>
          'The node cannot provide the complete wallet history.',
        'node_behind' => 'Waiting for the ZKAS node to catch up…',
        'checkpoint_io' =>
          'Could not open the saved ZKAS checkpoint. Pull down to retry.',
        _ =>
          snapshot['node_connected'] != true
              ? 'Waiting for the ZKAS node to verify the local wallet…'
              : recheckingHistory
              ? 'Rechecking ZKAS history…'
              : _openingSince != null &&
                    _clock.elapsed - _openingSince! >=
                        const Duration(seconds: 25)
              ? 'Still checking the saved ZKAS scan. Balance is not yet verified.'
              : 'Checking the saved ZKAS scan…',
      };
    if (snapshot['node_connected'] != true) return 'Waiting for the ZKAS node…';
    if (snapshot['sync_error'] == true)
      return 'ZKAS sync is interrupted. Retrying…';
    final mode = snapshot['fast_sync'] != true
        ? 'Direct sync'
        : snapshot['fast_sync_fallback'] == true
        ? 'Direct sync (fallback)'
        : 'Fast Sync';
    if (checkedBalance) {
      if (snapshot['broadcastUnknown'] == true) {
        return '$mode · Previous payment not yet verified';
      }
      if (sendReady && snapshot['warming'] == true) {
        final pct = snapshot['warming_pct'];
        final progress = pct is num && pct.isFinite && pct >= 0 && pct <= 100
            ? ' · ${pct.floor()}%'
            : '';
        return '$mode · Ready to send\nOptimizing first payment$progress';
      }
      if (spendable == 0 &&
          (maturing ?? BigInt.zero) > BigInt.zero) {
        return '$mode · Waiting for funds to mature…';
      }
      if (spendable == null || (!sendReady && spendable! > 0)) {
        return '$mode · Waiting for local send readiness…';
      }
      return '$mode · Up to date';
    }
    final progress = _scan.label;
    if (_scan.withoutNewPosition) {
      return '$mode · No new scan position yet\n$progress';
    }
    if (recheckingHistory) {
      return progress == null
          ? '$mode · Rechecking ZKAS history…'
          : '$mode · Rechecking ZKAS history…\n$progress';
    }
    return progress == null
        ? '$mode · Scanning wallet history…'
        : '$mode · Scanning history…\n$progress';
  }

  void _changed() {
    if (!closed) notifyListeners();
  }

  Future<void> refresh() async {
    if (paused || closed || reading || startingHistoryCheck) return;
    _activityTick ??= Timer.periodic(const Duration(seconds: 1), (_) {
      if (showSyncActivity) _changed();
    });
    reading = true;
    _requestSince = _clock.elapsed;
    final generation = _visibilityGeneration;
    bool current() => !paused && !closed && generation == _visibilityGeneration;
    _slowReplyTimer = Timer(const Duration(seconds: 8), () {
      if (!current()) return;
      _slowReply = true;
      _changed();
    });
    try {
      if (address == null) {
        final value = await native.zkasAddress(walletAddress);
        if (!current()) return;
        if (value == null || !isZkasMainnetAddress(value)) {
          throw StateError(
            'The selected wallet did not return a ZKAS address.',
          );
        }
        address = value;
        _changed();
      }
      if (!current()) return;
      final pendingStatus = native.zkasRead(walletAddress, open: !started);
      if (background == null && !changingBackground)
        unawaited(loadBackground());
      final next = await pendingStatus;
      if (!current() || startingHistoryCheck) return;
      final openingWithoutAddress =
          next['loading'] == true && next['address'] == null;
      if (next['address'] != address && !openingWithoutAddress) {
        throw StateError(
          'The ZKAS account no longer matches the selected wallet.',
        );
      }
      started = next['has_wallet'] != false;
      error = null;
      waitingForNode = false;
      _slowReply = false;
      status = next;
      _lastReply = _clock.elapsed;
      if (next['recheck_scan'] == true) recheckingHistory = !checkedBalance;
      if (next['loading'] == true) {
        _openingSince ??= _clock.elapsed;
      } else {
        _openingSince = null;
      }
      if (checkedBalance) recheckingHistory = false;
      _scan.observe(next, _clock.elapsed);
      _changed();
    } catch (e) {
      if (!current()) return;
      started = false;
      status = null;
      _slowReply = false;
      _scan.reset();
      waitingForNode = e is PlatformException && e.code == 'ZKAS_OPENING';
      error = waitingForNode
          ? null
          : e is PlatformException
          ? e.message ?? 'Direct ZKAS sync is unavailable.'
          : e is StateError
          ? '${e.message}'
          : 'Direct ZKAS sync is unavailable.';
      _changed();
    } finally {
      _slowReplyTimer?.cancel();
      _slowReplyTimer = null;
      reading = false;
      _requestSince = null;
      if (!current() && !paused && !closed) unawaited(refresh());
    }
  }

  Future<void> loadBackground([String? choice]) async {
    if (closed || changingBackground) return;
    changingBackground = true;
    backgroundError = null;
    _changed();
    try {
      background = await native.zkasBackground(walletAddress, choice);
    } catch (_) {
      backgroundError =
          'Android could not change or read ZKAS background sync.';
    } finally {
      changingBackground = false;
      _changed();
    }
  }

  Future<void> refreshBatteryOptimization() async {
    if (closed || readingBattery) return;
    readingBattery = true;
    _changed();
    try {
      batteryOptimized = await native.zkasBatteryOptimized();
    } catch (_) {
      batteryOptimized = null;
    } finally {
      readingBattery = false;
      _changed();
    }
  }

  Future<void> openBatterySettings() async {
    if (closed || openingBatterySettings) return;
    openingBatterySettings = true;
    batterySettingsError = null;
    _changed();
    try {
      if (!await native.zkasOpenBatterySettings()) {
        batterySettingsError = 'Could not open Android battery settings.';
      }
    } catch (_) {
      batterySettingsError = 'Could not open Android battery settings.';
    } finally {
      openingBatterySettings = false;
      _changed();
    }
  }

  void pause() {
    if (paused || closed) return;
    paused = true;
    _visibilityGeneration++;
    _slowReply = false;
    _slowReplyTimer?.cancel();
    _activityTick?.cancel();
    _activityTick = null;
    _lastReply = null;
    _openingSince = null;
    started = false;
    status = null;
    _scan.reset();
    unawaited(_leave(transientPause: true));
    _changed();
  }

  void resume() {
    paused = false;
    unawaited(refreshBatteryOptimization());
    unawaited(refresh());
  }

  Future<void> _leave({bool transientPause = false}) async {
    try {
      await native.zkasLeave(transientPause: transientPause);
    } catch (_) {}
  }

  @override
  void dispose() {
    closed = true;
    _slowReplyTimer?.cancel();
    _activityTick?.cancel();
    unawaited(_leave());
    super.dispose();
  }
}

/// Keep unsettled change and anchor-maturing funds out of the spendable amount.
/// All values come from the same verified local daemon snapshot.
class ZkasBalanceBreakdown extends StatelessWidget {
  const ZkasBalanceBreakdown({
    super.key,
    required this.session,
    required this.hideAmounts,
  });

  final ZkasSession session;
  final bool hideAmounts;

  @override
  Widget build(BuildContext context) {
    final spendable = session.spendable;
    if (spendable == null) return const SizedBox.shrink();
    final maturing = session.maturing ?? BigInt.zero;
    final change = session.pendingChange ?? BigInt.zero;
    final colors = Theme.of(context).colorScheme;
    Widget entry(String label, Object amount) => Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(child: Text(label)),
        const SizedBox(width: 12),
        Flexible(
          child: Text(
            hideAmounts ? '••••••' : zkasAmount(amount),
            textAlign: TextAlign.end,
            style: const TextStyle(fontWeight: FontWeight.w700),
          ),
        ),
      ],
    );
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: colors.surface,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: colors.outlineVariant),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              entry('Available to send', spendable),
              if (change > BigInt.zero) ...[
                const SizedBox(height: 8),
                entry('Pending change', change),
              ],
              if (maturing > BigInt.zero) ...[
                const SizedBox(height: 8),
                entry('Waiting to mature', maturing),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class ZkasSyncActivity extends StatelessWidget {
  const ZkasSyncActivity({super.key, required this.session});
  final ZkasSession session;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final fraction = session.syncFraction;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(session.syncActivityTitle, style: theme.textTheme.titleSmall),
        if (session.scanCounter case final position?) ...[
          const SizedBox(height: 4),
          Text(position, style: theme.textTheme.bodyMedium),
        ],
        if (fraction != null || session.startingHistoryCheck) ...[
          const SizedBox(height: 8),
          LinearProgressIndicator(
            value: fraction,
            semanticsLabel: fraction == null
                ? 'Saving previous ZKAS scan'
                : 'ZKAS block scan',
          ),
        ],
        const SizedBox(height: 6),
        Text(session.syncActivityDetail, style: theme.textTheme.bodySmall),
      ],
    );
  }
}

class ZkasSessionScope extends StatefulWidget {
  const ZkasSessionScope({
    super.key,
    required this.address,
    required this.builder,
  });
  final String address;
  final Widget Function(BuildContext, ZkasSession) builder;

  @override
  State<ZkasSessionScope> createState() => _ZkasSessionScopeState();
}

class _ZkasSessionScopeState extends State<ZkasSessionScope>
    with WidgetsBindingObserver {
  late final _session = ZkasSession(widget.address, NativeSecurity());
  late final Timer _poll;
  bool _offered = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _session.addListener(_offer);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _session.resume();
    });
    _poll = Timer.periodic(const Duration(seconds: 5), (_) {
      _offer();
      unawaited(_session.refresh());
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _session.resume();
    } else if (state == AppLifecycleState.paused) {
      _session.pause();
    }
  }

  void _offer() {
    if (!mounted ||
        _session.paused ||
        _offered ||
        _session.address == null ||
        _session.background != 'ask' ||
        ModalRoute.of(context)?.isCurrent != true)
      return;
    _offered = true;
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      if (!mounted || _session.paused) return;
      final choice = await showDialog<String>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Let the wallet sync in the background?'),
          content: const Text(
            'Kaspire can keep the local ZKAS wallet in sync while the app is closed. '
            'Android decides when it runs and may delay it in standby. '
            'This only scans the network; it never signs or sends. '
            'You can manage background sync and Android battery settings separately in Settings.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, 'never'),
              child: const Text('Don’t ask again'),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Not now'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, 'enabled'),
              child: const Text('Allow'),
            ),
          ],
        ),
      );
      if (choice == null || !mounted) return;
      await _session.loadBackground(choice);
      if (mounted && _session.backgroundError != null) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(_session.backgroundError!)));
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll.cancel();
    _session.removeListener(_offer);
    _session.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
    animation: _session,
    builder: (context, _) => Stack(
      fit: StackFit.expand,
      children: [
        widget.builder(context, _session),
        if (_session.address == null && _session.error == null) ...[
          const ModalBarrier(dismissible: false, color: Colors.black54),
          Center(
            child: AlertDialog(
              title: const Text('Deriving ZKAS wallet'),
              content: const Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Kaspire derives the ZKAS wallet from the selected Kaspa key on this device.',
                  ),
                  SizedBox(height: 16),
                  LinearProgressIndicator(),
                ],
              ),
            ),
          ),
        ],
      ],
    ),
  );
}

Future<void> confirmZkasHistoryRecheck(
  BuildContext context,
  ZkasSession session,
) async {
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Recheck ZKAS balance?'),
      content: const Text(
        'This phone will scan ZKAS history again from the beginning. '
        'The previous saved checkpoint stays on this phone. '
        'This can use substantial data and take a while. '
        'Your balance and Send will be unavailable until the scan finishes. '
        'No transaction is sent.',
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, true),
          child: const Text('Recheck balance'),
        ),
      ],
    ),
  );
  if (confirmed == true && context.mounted) await session.recheckHistory();
}

class ZkasBackgroundSetting extends StatelessWidget {
  const ZkasBackgroundSetting({super.key, required this.session});
  final ZkasSession session;

  @override
  Widget build(BuildContext context) {
    final enabled = session.background == 'enabled';
    final optimized = session.batteryOptimized;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SwitchListTile(
          title: const Text('ZKAS background sync'),
          subtitle: Text(
            session.backgroundError ??
                (session.background == null
                    ? 'Background sync status unavailable'
                    : enabled
                    ? 'On · Android controls the schedule'
                    : 'Off'),
          ),
          secondary: Icon(Icons.schedule_rounded, color: KasVaultTheme.mint),
          value: enabled,
          onChanged: session.address == null || session.changingBackground
              ? null
              : (value) => session.loadBackground(value ? 'enabled' : 'never'),
        ),
        const Divider(height: 1),
        ListTile(
          leading: Icon(
            Icons.battery_saver_outlined,
            color: KasVaultTheme.mint,
          ),
          title: Text(switch (optimized) {
            true => 'Battery optimization active',
            false => 'Battery optimization not applied',
            null =>
              session.readingBattery
                  ? 'Checking battery optimization…'
                  : 'Battery optimization status unavailable',
          }),
          subtitle: Text(switch (optimized) {
            true => 'Android can delay background sync in standby.',
            false => 'Android still decides when background sync runs.',
            null => 'This setting is managed by Android.',
          }),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              OutlinedButton.icon(
                onPressed: session.openingBatterySettings
                    ? null
                    : session.openBatterySettings,
                icon: const Icon(Icons.settings_outlined),
                label: const Text('Open Android battery settings'),
              ),
              if (session.batterySettingsError case final error?)
                Text(
                  error,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
            ],
          ),
        ),
        const Divider(height: 1),
        const ListTile(
          leading: Icon(Icons.phone_android_outlined),
          title: Text('Run on this phone'),
          subtitle: Text(
            'ZKAS history is decrypted on this device. Fast Sync uses signed '
            'chain files and can use substantial data. No viewing key is '
            'sent to a public wallet server.',
          ),
        ),
        ListTile(
          leading: const Icon(Icons.manage_search_outlined),
          title: const Text('Recheck ZKAS balance'),
          subtitle: Text(
            session.historyCheckError ??
                (session.startingHistoryCheck || session.recheckingHistory
                    ? session.syncLabel
                    : 'Scan the complete history again on this phone.'),
          ),
          onTap: session.canRecheckHistory
              ? () => confirmZkasHistoryRecheck(context, session)
              : null,
        ),
      ],
    );
  }
}
