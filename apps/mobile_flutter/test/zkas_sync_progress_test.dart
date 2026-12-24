import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/screens/zkas_session.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';
import 'package:kasvault_wallet/src/services/zkas_sync_progress.dart';

import 'zkas_ui_parity_test.dart' as fixture;

Map<String, dynamic> _status(int position, {bool synced = false}) => {
  'address': fixture.address,
  'has_wallet': true,
  'node_connected': true,
  'synced': synced,
  'missing_history': false,
  'loading': false,
  'warming': false,
  'sync_error': false,
  'fast_sync': true,
  'fast_sync_fallback': false,
  'scanned_blocks': position,
  'chain_len': 12000,
  'balance_sompi': '100000000',
  'spendable_sompi': '0',
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test(
    'balance recheck is local and never exposes a partially rebuilt balance',
    () async {
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      var status = {
        ..._status(12000, synced: true),
        'balance_sompi': '683800000000',
        'spendable_sompi': '683800000000',
        'spend_ready': true,
      };
      final recheck = Completer<void>();
      var rechecks = 0;
      messenger.setMockMethodCallHandler(fixture.security, (call) async {
        switch (call.method) {
          case 'zkasIdentity':
            return fixture.address;
          case 'zkasBackground':
            return 'never';
          case 'zkasOpen':
          case 'zkasStatus':
            return jsonEncode(status);
          case 'zkasRecheckHistory':
            rechecks++;
            expect(call.arguments, {'walletAddress': 'selected'});
            await recheck.future;
            return null;
          case 'zkasLeave':
            return null;
          default:
            throw MissingPluginException(call.method);
        }
      });
      final session = ZkasSession('selected', NativeSecurity());
      addTearDown(() {
        session.dispose();
        messenger.setMockMethodCallHandler(fixture.security, null);
      });
      await session.refresh();
      expect(session.balance, 683800000000);
      expect(session.canRecheckHistory, true);
      final pending = session.recheckHistory();
      await session.recheckHistory();
      expect(session.balance, isNull);
      expect(session.sendReady, false);
      status = {
        ..._status(3900),
        'balance_sompi': '389300000000',
        'spendable_sompi': '389300000000',
        'spend_ready': true,
      };
      recheck.complete();
      await pending;
      expect(rechecks, 1);
      expect(session.balance, isNull);
      expect(session.sendReady, false);
      expect(session.syncLabel, contains('Rechecking ZKAS history'));
      expect(session.canRecheckHistory, false);
      status = {
        ...status,
        'scanned_blocks': 12000,
        'synced': true,
        'missing_history': true,
      };
      await session.refresh();
      expect(session.balance, isNull);
      expect(session.sendReady, false);
      status = {
        ...status,
        'missing_history': false,
        'balance_sompi': '683800000000',
        'spendable_sompi': '683800000000',
      };
      await session.refresh();
      expect(session.balance, 683800000000);
      expect(session.sendReady, true);
      expect(session.canRecheckHistory, true);
    },
  );

  test('only live local scan positions count toward elapsed waiting', () {
    final scan = ZkasSyncProgress();
    scan.observe(_status(0), Duration.zero);
    expect(scan.label, 'Scan 0 / 12,000');
    scan.observe(_status(0), const Duration(seconds: 89));
    expect(scan.withoutNewPosition, false);
    scan.observe(_status(0), const Duration(seconds: 90));
    expect(scan.withoutNewPosition, true);
    scan.observe(_status(130), const Duration(seconds: 95));
    expect(scan.withoutNewPosition, false);
    expect(scan.label, 'Scan 130 / 12,000');
    scan.observe({
      ..._status(130),
      'loading': true,
    }, const Duration(seconds: 300));
    expect(scan.label, isNull);
    scan.observe(_status(130), const Duration(seconds: 310));
    expect(scan.withoutNewPosition, false);
    scan.observe(_status(12100), const Duration(seconds: 311));
    expect(scan.label, isNull);
    scan.observe(_status(12000, synced: true), const Duration(seconds: 312));
    expect(scan.label, isNull);
  });

  test('Fast Sync and node fallback show progress without exposing or unlocking partial balances', () async {
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    var status = _status(3420);
    messenger.setMockMethodCallHandler(fixture.security, (call) async {
      switch (call.method) {
        case 'zkasIdentity':
          return fixture.address;
        case 'zkasBackground':
          return 'never';
        case 'zkasOpen':
        case 'zkasStatus':
          return jsonEncode(status);
        case 'zkasLeave':
          return null;
        default:
          throw MissingPluginException(call.method);
      }
    });
    final session = ZkasSession('test', NativeSecurity());
    addTearDown(() {
      session.dispose();
      messenger.setMockMethodCallHandler(fixture.security, null);
    });
    await session.refresh();
    expect(
      session.syncLabel,
      'Fast Sync · Scanning history…\nScan 3,420 / 12,000',
    );
    expect(session.balance, isNull);
    expect(session.sendReady, false);
    status = {..._status(4200), 'fast_sync_fallback': true};
    await session.refresh();
    expect(
      session.syncLabel,
      'Direct sync (fallback) · Scanning history…\nScan 4,200 / 12,000',
    );
    expect(session.balance, isNull);
    status = {..._status(12000, synced: true), 'balance_sompi': '0'};
    await session.refresh();
    expect(session.balance, 0);
    expect(session.sendReady, false);

    final warming = {
      ..._status(12000, synced: true),
      'warming': true,
      'warming_pct': 48.5,
      'spend_ready': true,
      'spendable_sompi': '100000000',
    };
    status = warming;
    await session.refresh();
    expect(session.balance, 100000000);
    expect(session.sendReady, true);
    expect(
      session.syncLabel,
      'Fast Sync · Ready to send\nOptimizing first payment · 48%',
    );
    status = {...warming, 'warming_pct': -0.5};
    await session.refresh();
    expect(
      session.syncLabel,
      'Fast Sync · Ready to send\nOptimizing first payment',
    );
    status = {...warming, 'spend_ready': false};
    await session.refresh();
    expect(session.balance, 100000000);
    expect(session.sendReady, false);
    expect(session.syncLabel, 'Fast Sync · Waiting for local send readiness…');
    status = {
      ...warming,
      'spendable_sompi': '0',
      'maturing_sompi': '100000000',
    };
    await session.refresh();
    expect(session.sendReady, false);
    expect(session.syncLabel, 'Fast Sync · Waiting for funds to mature…');
    status = {...warming, 'broadcastUnknown': true};
    await session.refresh();
    expect(session.sendReady, false);
    expect(session.syncLabel, 'Fast Sync · Previous payment not yet verified');
  });
}
