import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/evm_request_recovery.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('ordinary journal rows never require a provider binding, including completed rows', () {
    final binding=evmProviderBinding('public-topic',1,'eip155:38833',{});
    for(final completed in [false,true]) {
      expect(sameEvmProviderRequest({'completed':completed},binding),false);
    }
    expect(sameEvmProviderRequest({'providerBinding':binding},binding),true);
    expect(()=>sameEvmProviderRequest({'providerBinding':{'key':binding['key'],'digest':'f'*64}},binding),throwsFormatException);
    expect(()=>sameEvmProviderRequest({'providerBinding':'malformed'},binding),throwsFormatException);
  });
  test(
      'request ID binding is stable across map order, changed calls remain distinguishable',
      () {
    final a = evmProviderBinding(
        'public-topic', 1, 'eip155:38833', {'to': 'a', 'data': '0x'});
    expect(
        a,
        evmProviderBinding(
            'public-topic', 1, 'eip155:38833', {'data': '0x', 'to': 'a'}));
    final changed = evmProviderBinding(
        'public-topic', 1, 'eip155:38833', {'data': '0x095ea7b3', 'to': 'a'});
    expect(a['key'], changed['key']);
    expect(a['digest'], isNot(changed['digest']));
    expect(
        a['key'],
        isNot(
            evmProviderBinding('public-topic', 2, 'eip155:38833', {})['key']));
  });
  test(
      'confirmation needs the exact mined transaction; unknown does not complete a journal',
      () {
    final hash = '0x${'a' * 64}';
    expect(exactEvmReceipt(null, hash), false);
    expect(
        exactEvmReceipt({
          'transactionHash': hash,
          'blockHash': '0x${'b' * 64}',
          'blockNumber': '0x1',
          'status': '0x0'
        }, hash),
        true);
    expect(
        () => exactEvmReceipt({'transactionHash': hash, 'status': '0x1'}, hash),
        throwsFormatException);
  });
  test(
      'manual recovery requires fresh native authorization and retrieves bytes without signing',
      () async {
    const channel = MethodChannel('space.kasvault/security');
    final calls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      final args = call.arguments as Map;
      switch (call.method) {
        case 'prepareEvmTransaction':
          return jsonEncode({'reviewHash': 'public-review'});
        case 'authorizeOperation':
          expect(args['operation'], 'signEvmTransaction');
          expect(args['binding'], 'public-review');
          expect(args['sessionMinutes'], 0);
          return 'one-use-capability';
        case 'authorizedEvmProviderPayment':
          expect(args['authorizationToken'], 'one-use-capability');
          expect(args['reviewHash'], 'public-review');
          expect(args['hash'], 'public-hash');
          return jsonEncode({
            'transactionHash': 'public-hash',
            'rawTransaction': 'original-signed-bytes'
          });
        default:
          throw StateError('Unexpected native call: ${call.method}');
      }
    });
    try {
      final result = await NativeSecurity()
          .authorizedEvmProviderPayment('public-hash', {'data': '0x'});
      expect(result['rawTransaction'], 'original-signed-bytes');
      expect(calls, [
        'prepareEvmTransaction',
        'authorizeOperation',
        'authorizedEvmProviderPayment'
      ]);
    } finally {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    }
  });
}
