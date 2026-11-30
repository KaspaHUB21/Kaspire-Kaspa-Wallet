import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/screens/evm_send_screen.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('ordinary L2 lost acknowledgement blocks new signatures and survives screen reopening', (tester) async {
    NetworkSettings.network.value = KaspaNetwork.igra;
    tester.view.physicalSize = const Size(1000, 1500);
    tester.view.devicePixelRatio = 1;
    addTearDown(() { tester.view.resetPhysicalSize(); tester.view.resetDevicePixelRatio(); NetworkSettings.network.value = KaspaNetwork.mainnet; });
    final requests = <Map<String, dynamic>>[], calls = <String>[];
    var nonce = 0, broadcasts = 0;
    final journal = <Map<String, dynamic>>[];
    const channel = MethodChannel('space.kasvault/security');
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'getNativeAddress') return 'public-owned-kaspa-address';
      if (call.method == 'loadEvmProviderJournal') return jsonEncode(journal);
      if (call.method == 'deriveEvmAddress') return jsonEncode({'address': '0x${'1' * 40}'});
      if (call.method == 'prepareEvmTransaction') {
        final r = jsonDecode((call.arguments as Map)['request']) as Map;
        return jsonEncode({...r, 'reviewHash': 'a' * 64});
      }
      if (call.method == 'authorizeOperation') return 'fixture-capability';
      if (call.method == 'signEvmTransaction') {
        final r = (jsonDecode((call.arguments as Map)['request']) as Map).cast<String, dynamic>();
        requests.add(r);
        // Native crypto is deliberately mocked; this probe establishes the
        // real screen's retry/persistence behavior, not JNI or chain execution.
        final signed = {'rawTransaction': '0xaa', 'transactionHash': '0x${'a' * 64}'};
        journal.add({'request': r, 'signed': signed, 'completed': false});
        return jsonEncode(signed);
      }
      throw StateError('Unexpected native call ${call.method}');
    });
    final client = MockClient((request) async {
      if (request.method != 'POST') return http.Response('[]', 200);
      final q = jsonDecode(request.body) as Map;
      if (q['method'] == 'eth_sendRawTransaction') {
        broadcasts++; nonce++;
        return http.Response('synthetic lost acknowledgement', 503);
      }
      final values = {'eth_getBalance': '0x56bc75e2d63100000', 'eth_getTransactionCount': '0x${nonce.toRadixString(16)}', 'eth_gasPrice': '0x1', 'eth_estimateGas': '0x5208'};
      expect(values.containsKey(q['method']), true);
      return http.Response(jsonEncode({'jsonrpc': '2.0', 'id': q['id'], 'result': values[q['method']]}), 200);
    });
    try {
      await http.runWithClient(() async {
        await tester.pumpWidget(MaterialApp(home: Scaffold(body: EvmSendScreen(initialToken: null, onDone: () {}))));
        await tester.pumpAndSettle();
        final inputs = find.byType(TextField);
        expect(inputs, findsNWidgets(2));
        await tester.enterText(inputs.at(0), '0x${'2' * 40}');
        await tester.enterText(inputs.at(1), '1');
        for (var i = 0; i < 1; i++) {
          await tester.tap(find.text(buttonLabel('REVIEW TRANSFER')));
          for (var tick = 0; tick < 20 && find.byType(AlertDialog).evaluate().isEmpty; tick++) {
            await tester.pump(const Duration(milliseconds: 100));
          }
          await tester.pump(const Duration(milliseconds: 300));
          expect(find.byType(AlertDialog), findsOneWidget);
          await tester.tap(find.text(buttonLabel('SIGN & SEND'))); await tester.pumpAndSettle();
          expect(find.textContaining('RPC returned HTTP 503'), findsOneWidget);
        }
        expect(find.text('Saved L2 payments'), findsOneWidget);
        expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, buttonLabel('REVIEW TRANSFER'))).onPressed, isNull);
        await tester.pumpWidget(const SizedBox());
        await tester.pumpWidget(MaterialApp(home: Scaffold(body: EvmSendScreen(initialToken: null, onDone: () {}))));
        await tester.pumpAndSettle();
        expect(find.text('Saved L2 payments'), findsOneWidget);
        expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, buttonLabel('REVIEW TRANSFER'))).onPressed, isNull);
      }, () => client);
      expect(broadcasts, 1); expect(requests.length, 1);
      expect(requests.map((r) => r['nonce']).toList(), [0]);
      expect(requests.every((r) => !r.containsKey('providerBinding')), true);
      expect(calls.where((v) => v == 'loadEvmProviderJournal').length, greaterThanOrEqualTo(3));
      // The real screen refuses a replacement; native crypto is mocked here.
      // Native compile and the separate durable-before-release boundary test
      // cover the Kotlin adapter. No real transaction is sent.
    } finally {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null);
      await tester.pumpWidget(const SizedBox());
    }
  });
}
