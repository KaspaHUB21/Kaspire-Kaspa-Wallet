import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/screens/ots_tn10_screen.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/services/ots_tn10_rpc.dart';
import 'package:kasvault_wallet/src/services/ots_tn10_service.dart';

void main() {
  const channel = MethodChannel('space.kasvault/security');
  const owner = 'kaspatest:fixture';
  TestWidgetsFlutterBinding.ensureInitialized();
  test('the RPC nonce is preserved as an exact decimal without changing quoted text', () {
    const raw =
        r'{"header":{"nonce":18446744073709551615},"text":"\"nonce\":20","version":1}';
    const expectRaw =
        r'{"header":{"nonce":"18446744073709551615"},"text":"\"nonce\":20","version":1}';
    expect(OtsTn10Rpc.preserveRpcNonce(raw), expectRaw);
    expect(
      OtsTn10Rpc.preserveRpcNonce('{"header":{"nonce":"5"}}'),
      '{"header":{"nonce":"5"}}',
    );
  });

  test(
    'wRPC requires a synced indexed node with the exact TN10 network ID',
    () {
      const healthy = {
        'networkId': 'testnet-10',
        'isSynced': true,
        'hasUtxoIndex': true,
        'serverVersion': '2.1.0',
      };
      expect(OtsTn10Rpc.acceptsServer(healthy), true);
      for (final invalid in [
        'testnet',
        'testnet-11',
        'testnet-12',
        'mainnet',
        null,
      ]) {
        expect(
          OtsTn10Rpc.acceptsServer({...healthy, 'networkId': invalid}),
          false,
        );
      }
      expect(OtsTn10Rpc.acceptsServer({...healthy, 'isSynced': false}), false);
      expect(
        OtsTn10Rpc.acceptsServer({...healthy, 'hasUtxoIndex': false}),
        false,
      );
    },
  );

  test(
    'indexed node UTXO keeps an explicit script version and covenant field',
    () {
      final cell = {
        'address': owner,
        'outpoint': {'index': 0, 'transactionId': '00' * 32},
        'utxoEntry': {
          'amount': 300000000,
          'scriptPublicKey': '0000aa20${'11' * 32}87',
          'blockDaaScore': 643385779,
          'isCoinbase': false,
          'covenantId': null,
        },
      };
      final entry =
          OtsTn10Rpc.decodeUtxos([cell], owner).single['utxoEntry'] as Map;
      expect(entry['scriptPublicKey'], {
        'version': 0,
        'scriptPublicKey': 'aa20${'11' * 32}87',
      });
      expect(entry.containsKey('covenantId'), true);
      expect(
        () => OtsTn10Rpc.decodeUtxos([cell], 'kaspatest:another'),
        throwsFormatException,
      );
      final bad = {
        ...cell,
        'utxoEntry': {'scriptPublicKey': 'aa2'},
      };
      expect(() => OtsTn10Rpc.decodeUtxos([bad], owner), throwsFormatException);
    },
  );
  tearDown(() {
    debugDefaultTargetPlatformOverride = null;
    NetworkSettings.network.value = KaspaNetwork.mainnet;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('only an opt-in Android build on TN10 can call native OTS', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    final service = OtsTn10Service(owner);
    final calls = <MethodCall>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          return null;
        });
    for (final n in KaspaNetwork.values.where((n) => n != KaspaNetwork.tn10)) {
      NetworkSettings.network.value = n;
      expect(otsEnabled(n), false);
      await expectLater(service.read(), throwsStateError);
    }
    expect(calls, isEmpty);
    NetworkSettings.network.value = KaspaNetwork.tn10;
    if (!otsTestBuild) {
      await expectLater(service.read(), throwsStateError);
      expect(calls, isEmpty);
      return;
    }
    await service.read();
    expect(calls.single.arguments['network'], otsTestnet);
    await expectLater(OtsTn10Service('kaspa:fixture').read(), throwsStateError);
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    expect(otsEnabled(KaspaNetwork.tn10), false);
    await expectLater(service.read(), throwsStateError);
    expect(calls, hasLength(1));
  });

  test('OTS authorization is fresh, bound to the exact native review, and skipped on cancel', () async {
    if (!otsTestBuild) return;
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    NetworkSettings.network.value = KaspaNetwork.tn10;
    final add = OtsTn10Service(owner);
    final calls = <MethodCall>[];
    var cancel = true;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          calls.add(call);
          if (call.method == 'authorizeOperation')
            return cancel ? null : 'fixture';
          return jsonEncode(<String, dynamic>{});
        });
    final review = <String, dynamic>{
      'review': {'reviewHash': 'bound'},
      'inputs': <String, Object?>{'utxos': '[]'},
    };
    await expectLater(add.sign(review, funding: false), throwsStateError);
    expect(calls.map((c) => c.method), ['authorizeOperation']);
    cancel = false;
    await add.sign(review, funding: false);
    expect(calls[1].arguments['binding'], 'bound');
    expect(calls[1].arguments['sessionMinutes'], 0);
    expect(calls[2].method, 'otsSignWithdrawal');
    expect(calls[2].arguments['reviewHash'], 'bound');
    expect(calls[2].arguments['network'], otsTestnet);
  });

  testWidgets('screen hides payment controls after switching away from TN10', (
    tester,
  ) async {
    if (!otsTestBuild) return;
    NetworkSettings.network.value = KaspaNetwork.tn10;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => null);
    tester.view.physicalSize = const Size(320, 680);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      const MaterialApp(home: OtsTn10Screen(address: owner)),
    );
    await tester.pumpAndSettle();
    expect(find.text('Create test vault'), findsOneWidget);
    expect(tester.takeException(), isNull);
    NetworkSettings.network.value = KaspaNetwork.mainnet;
    await tester.pumpAndSettle();
    expect(find.text('Switch to Kaspa Testnet 10.'), findsOneWidget);
    expect(find.text('Create test vault'), findsNothing);
  });
}
