import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/screens/zkas_session.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';

import 'zkas_ui_parity_test.dart' as fixture;

Map<String, dynamic> _ready([String? address]) => {
  'address': address ?? fixture.address,
  'has_wallet': true,
  'loading': false,
  'node_connected': true,
  'synced': true,
  'missing_history': false,
  'sync_error': false,
  'spend_ready': true,
  'balance_sompi': '683800000000',
  'spendable_sompi': '683800000000',
};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  testWidgets('restored change is shown separately and respects amount privacy', (
    tester,
  ) async {
    final session = ZkasSession('selected', NativeSecurity());
    addTearDown(session.dispose);
    session
      ..address = fixture.address
      ..status = {
        ..._ready(),
        'balance_sompi': '125000000',
        'spendable_sompi': '125000000',
        'pending_change_sompi': '4999999999999',
        'pending_in_sompi': '500000000000',
        'fast_sync': true,
      };
    Future<void> render({bool hidden = false}) => tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 280,
              child: ZkasBalanceBreakdown(
                session: session,
                hideAmounts: hidden,
              ),
            ),
          ),
        ),
      ),
    );
    await render();
    expect(session.balance, 125000000);
    expect(session.spendable, 125000000);
    expect(find.text('Available to send'), findsOneWidget);
    expect(find.text('1.25 ZKAS'), findsOneWidget);
    expect(find.text('Pending change'), findsOneWidget);
    expect(find.text('49999.99999999 ZKAS'), findsOneWidget);
    expect(find.text('5000 ZKAS'), findsNothing);
    await render(hidden: true);
    expect(find.text('49999.99999999 ZKAS'), findsNothing);
    expect(find.text('••••••'), findsNWidgets(2));
    session.status = {
      ...session.status!,
      'pending_change_sompi': '0',
      'maturing_sompi': '4999999999999',
      'balance_sompi': '5000124999999',
    };
    await render();
    expect(find.text('Pending change'), findsNothing);
    expect(find.text('Waiting to mature'), findsOneWidget);
    expect(find.text('1.25 ZKAS'), findsOneWidget);
    session.status!['synced'] = false;
    await render();
    expect(find.text('Available to send'), findsNothing);
    expect(find.text('49999.99999999 ZKAS'), findsNothing);
  });

  test('startup, waiting for node, and checkpoint load are not balance or key errors', () async {
    var status = <String, dynamic>{
      'has_wallet': false,
      'loading': true,
      'loading_reason': 'starting',
      'node_connected': false,
    };
    var opens = 0, polls = 0;
    messenger.setMockMethodCallHandler(fixture.security, (call) async {
      switch (call.method) {
        case 'zkasIdentity':
          return fixture.address;
        case 'zkasBackground':
          return 'never';
        case 'zkasOpen':
          opens++;
          return jsonEncode(status);
        case 'zkasStatus':
          polls++;
          return jsonEncode(status);
      }
      return null;
    });
    final session = ZkasSession('selected', NativeSecurity());
    addTearDown(() {
      session.dispose();
      messenger.setMockMethodCallHandler(fixture.security, null);
    });
    await session.refresh();
    expect(session.syncLabel, contains('Starting the on-device'));
    expect(session.balance, isNull);
    expect(session.sendReady, false);
    status = {...status}..remove('loading_reason');
    await session.refresh();
    expect(session.syncLabel, contains('Waiting for the ZKAS node'));
    expect(opens, 2);
    status = {
      ...status,
      'has_wallet': true,
      'node_connected': true,
      'loading_reason': 'node_unverifiable',
    };
    await session.refresh();
    expect(
      session.syncLabel,
      contains('has not verified the saved scan position'),
    );
    expect(session.error, isNull);
    expect(session.balance, isNull);
    expect(session.canRecheckHistory, isTrue);
    status = _ready();
    await session.refresh();
    expect(polls, 1);
    expect(session.balance, 683800000000);
    expect(session.sendReady, isTrue);
    status = _ready('zkas:not-this-wallet');
    await session.refresh();
    expect(session.error, contains('no longer matches'));
    expect(session.balance, isNull);
    expect(session.sendReady, false);
  });

  test(
    'a blocked checkpoint can restart locally and ignores an old poll',
    () async {
      final oldPoll = Completer<String>();
      var status = <String, dynamic>{
        'has_wallet': true,
        'node_connected': true,
        'loading': true,
        'loading_reason': 'node_unverifiable',
      };
      var hold = false, opens = 0, rechecks = 0;
      messenger.setMockMethodCallHandler(fixture.security, (call) async {
        switch (call.method) {
          case 'zkasIdentity':
            return fixture.address;
          case 'zkasBackground':
            return 'never';
          case 'zkasOpen':
            opens++;
            return jsonEncode(status);
          case 'zkasStatus':
            return hold ? oldPoll.future : jsonEncode(status);
          case 'zkasRecheckHistory':
            rechecks++;
            status = {..._ready(), 'synced': false, 'recheck_scan': true};
            return null;
        }
        return null;
      });
      final session = ZkasSession('selected', NativeSecurity());
      addTearDown(() {
        session.dispose();
        messenger.setMockMethodCallHandler(fixture.security, null);
      });
      await session.refresh();
      expect(session.canRecheckHistory, isTrue);
      expect(session.syncFraction, isNull);
      expect(session.syncActivityTitle, contains('not scanning blocks'));
      status['broadcastUnknown'] = true;
      await session.refresh();
      expect(session.canRecheckHistory, isFalse);
      status.remove('broadcastUnknown');
      await session.refresh();
      hold = true;
      final stale = session.refresh();
      await session.recheckHistory();
      expect(rechecks, 1);
      oldPoll.complete(jsonEncode(_ready()));
      await stale;
      await Future<void>.delayed(Duration.zero);
      expect(opens, 2);
      expect(session.balance, isNull);
      expect(session.sendReady, isFalse);
      expect(session.syncLabel, contains('Rechecking ZKAS history'));
      hold = false;
      status = {...status, 'scanned_blocks': 2000, 'chain_len': 10000};
      await session.refresh();
      expect(session.syncFraction, 0.2);
      expect(session.scanCounter, 'Scan 2,000 / 10,000');
      expect(session.syncActivityTitle, 'Scanning blocks');
      status = {..._ready(), 'recheck_scan': true, 'missing_history': true};
      await session.refresh();
      expect(session.balance, isNull);
      expect(session.sendReady, isFalse);
      status = {..._ready(), 'recheck_scan': true};
      await session.refresh();
      expect(session.balance, 683800000000);
      expect(session.sendReady, isTrue);
    },
  );

  test(
    'a backgrounded status cannot overwrite the fresh reopen result',
    () async {
      final old = Completer<String>();
      final called = Completer<void>();
      final fresh = Completer<void>();
      var opens = 0;
      final leaves = <Object?>[];
      messenger.setMockMethodCallHandler(fixture.security, (call) async {
        switch (call.method) {
          case 'zkasIdentity':
            return fixture.address;
          case 'zkasBackground':
            return 'never';
          case 'zkasOpen':
            if (++opens == 1) {
              called.complete();
              return await old.future;
            }
            fresh.complete();
            return jsonEncode(_ready());
          case 'zkasLeave':
            leaves.add((call.arguments as Map)['transientPause']);
            return null;
        }
        return null;
      });
      final session = ZkasSession('selected', NativeSecurity());
      addTearDown(() {
        session.dispose();
        messenger.setMockMethodCallHandler(fixture.security, null);
      });
      final outstanding = session.refresh();
      await called.future;
      session.pause();
      session.resume();
      old.complete(jsonEncode(_ready('zkas:stale')));
      await outstanding;
      await fresh.future;
      await Future<void>.delayed(Duration.zero);
      expect(leaves, [true]);
      expect(opens, 2);
      expect(session.error, isNull);
      expect(session.balance, 683800000000);
    },
  );
}
