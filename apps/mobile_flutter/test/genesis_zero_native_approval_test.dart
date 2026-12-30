import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('space.kasvault/security');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final calls = <String>[];
  bool current = true;
  bool changeOnAuth = false;

  setUp(() {
    calls.clear();
    current = true;
    changeOnAuth = false;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      final args = call.arguments as Map;
      if (call.method == 'authorizeOperation') {
        expect(args['binding'], 'review-binding');
        expect(args['sessionMinutes'], 0);
        if (changeOnAuth) current = false;
        return 'test-authorization';
      }
      expect(call.method, 'signPskt');
      expect(args['reviewHash'], 'review-binding');
      expect(args['authorizationToken'], 'test-authorization');
      return '{"reviewHash":"review-binding","transactionId":"simulated"}';
    });
  });
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  Future<Map<String, Object?>> sign() => NativeSecurity().signPsktGuarded(
    {'sender': 'fixture'},
    'review-binding',
    stillCurrent: () => current,
  );
  test('fresh authorization then the exact prepared review', () async {
    expect((await sign())['transactionId'], 'simulated');
    expect(calls, ['authorizeOperation', 'signPskt']);
  });
  test('no prompt when the selection is already stale', () async {
    current = false;
    await expectLater(sign(), throwsStateError);
    expect(calls, isEmpty);
  });
  test('a change during authorization cannot reach the signer', () async {
    changeOnAuth = true;
    await expectLater(sign(), throwsStateError);
    expect(calls, ['authorizeOperation']);
  });
}
