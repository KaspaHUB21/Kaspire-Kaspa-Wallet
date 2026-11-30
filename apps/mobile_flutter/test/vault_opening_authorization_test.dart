import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('space.kasvault/security');
  final calls = <MethodCall>[];
  bool cancelled = false;
  setUp(() {
    cancelled = false;
    calls.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'unlockVaultOpening')
        return cancelled ? null : 'one-use-native-file-grant';
      if (call.method == 'authorizeOperation')
        return 'exact-native-signing-grant';
      if (call.method == 'discardVaultOpening') return null;
      if (call.method == 'signCovenantVault')
        return jsonEncode({'transactionId': 'aa' * 32});
      throw StateError('Unexpected ${call.method}');
    });
  });
  tearDown(() => TestDefaultBinaryMessengerBinding
      .instance.defaultBinaryMessenger
      .setMockMethodCallHandler(channel, null));
  test(
      'file password unlock precedes wallet authorization; only an opaque grant crosses Flutter',
      () async {
    final request = {
      'action': 'release',
      'terms': {'kind': 'timeLock', 'openingHash': 'bb' * 32}
    };
    await NativeSecurity().signCovenantVault(request, 'cc' * 32);
    expect(calls.map((c) => c.method),
        ['unlockVaultOpening', 'authorizeOperation', 'signCovenantVault', 'discardVaultOpening']);
    expect((calls.last.arguments as Map)['openingToken'],
        'one-use-native-file-grant');
    expect(jsonEncode(calls.map((c) => c.arguments).toList()),
        isNot(contains('openingSecret')));
    expect((calls[1].arguments as Map)['binding'], 'cc' * 32);
  });
  test('cancelled file password never authorizes or signs', () async {
    cancelled = true;
    await expectLater(
        NativeSecurity().signCovenantVault({
          'action': 'release',
          'terms': {'kind': 'timeLock', 'openingHash': 'bb' * 32}
        }, 'cc' * 32),
        throwsStateError);
    expect(calls.map((c) => c.method), ['unlockVaultOpening']);
  });
  test('dead-man claim and legacy time-lock never request an opening password',
      () async {
    for (final kind in ['deadManSwitch', 'timeLock']) {
      calls.clear();
      await NativeSecurity().signCovenantVault({
        'action': kind == 'deadManSwitch' ? 'claim' : 'release',
        'terms': {'kind': kind}
      }, 'cc' * 32);
      expect(calls.map((c) => c.method),
          ['authorizeOperation', 'signCovenantVault']);
      expect(
          (calls.last.arguments as Map).containsKey('openingToken'), isFalse);
    }
  });
}
