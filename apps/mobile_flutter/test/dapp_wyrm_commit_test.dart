import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/app.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';
import 'package:kasvault_wallet/src/services/dapp_session_service.dart';
import 'package:kasvault_wallet/src/services/kaspa_api.dart';
import 'package:reown_walletkit/reown_walletkit.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'dapp_request_recovery_test.dart' as fixture;

final commitId = 'c' * 64;
final covenantId = 'a' * 64;
final commitKey = 'kaspire_wyrm_commit_v1:$covenantId:warm';

Map<String, Object?> output({Object daa = '609095416', int index = 0}) => {
      'address': fixture.wallet,
      'outpoint': {'transactionId': commitId, 'index': index},
      'utxoEntry': {
        'amount': '100000000',
        'isCoinbase': false,
        'blockDaaScore': daa,
        'scriptPublicKey': {
          'version': 0,
          'scriptPublicKey': '20${'ab' * 32}ac'
        },
      },
    };

class _Api extends KaspaApi {
  _Api(http.Client client)
      : super(client: client, baseUrl: 'https://custom-rest.invalid');

  int commitBroadcasts = 0;
  int transitionBroadcasts = 0;

  @override
  Future<void> verifyWyrmCell(Map<String, Object?> cell) async {}

  @override
  Future<double> loadFeeRate() async => 1;

  @override
  Future<String> loadUtxos(String address) async => '[]';

  @override
  Future<String> broadcast(String submitJson,
      {String? expectedTransactionId}) async {
    commitBroadcasts++;
    expect(
        (await SharedPreferences.getInstance()).getString(commitKey), commitId);
    throw KaspaApiException('Fixture: node reply lost after commit submission');
  }

  @override
  Future<String> broadcastKcc20(String wrpcJson,
      {required String expectedTransactionId}) async {
    transitionBroadcasts++;
    return expectedTransactionId;
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('space.kasvault/security');

  test('uses the pinned node and selects output 0, never change', () async {
    final api = _Api(MockClient((request) async {
      expect(request.url.host, 'kaspire.kaslab.space');
      expect(request.url.pathSegments,
          ['api', 'local-node', 'addresses', fixture.wallet, 'utxos']);
      return http.Response(jsonEncode([output(index: 1), output()]), 200);
    }));
    final selected = jsonDecode(
        (await api.loadWyrmCommitOnOwnNode(fixture.wallet, commitId))!) as List;
    expect(selected.single['outpoint']['index'], 0);
    expect(selected.single['utxoEntry']['blockDaaScore'], 609095416);
  });

  test('rejects invalid confirmation scores and duplicate exact outputs',
      () async {
    for (final rows in [
      [output(daa: '0')],
      [output(daa: '18446744073709551615')],
      [output(daa: 609095416.5)],
      [output(), output()],
    ]) {
      final api =
          _Api(MockClient((_) async => http.Response(jsonEncode(rows), 200)));
      await expectLater(api.loadWyrmCommitOnOwnNode(fixture.wallet, commitId),
          throwsA(isA<KaspaApiException>()));
    }
  });

  for (final scenario in [
    'unchanged',
    'changed',
    'missing',
    'unavailable',
    'lost-broadcast-reply'
  ]) {
    testWidgets('Wyrm WalletConnect approval: $scenario', (tester) async {
      final newCommit = scenario == 'lost-broadcast-reply';
      SharedPreferences.setMockInitialValues({
        'watch_address_v1': fixture.wallet,
        if (!newCommit) commitKey: commitId,
      });
      FlutterSecureStorage.setMockInitialValues({});
      AppSettings.lockMinutes.value = 0;
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      addTearDown(() {
        AppSettings.lockMinutes.value = 15;
        messenger.setMockMethodCallHandler(channel, null);
      });
      final methods = <String>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        methods.add(call.method);
        switch (call.method) {
          case 'initializeVault':
          case 'setInternalNexusUnlocked':
          case 'getEncryptedData':
          case 'readEncrypted':
            return null;
          case 'setEncryptedData':
          case 'writeEncrypted':
          case 'hasNativeWallet':
            return true;
          case 'authorizeOperation':
            return 'fixture-authorization';
          case 'prepareTransaction':
            return jsonEncode({'reviewHash': 'e' * 64, 'feeSompi': 1000});
          case 'signTransaction':
            return jsonEncode(
                {'transactionId': commitId, 'submitJson': 'fixture'});
          case 'prepareWyrmTransition':
            final req =
                jsonDecode((call.arguments as Map)['request'] as String) as Map;
            final rows = jsonDecode(req['actionUtxosJson'] as String) as List;
            return jsonEncode({
              'reviewHash': 'e' * 64,
              'feeSompi': 1000,
              'serial': 6,
              'covenantId': covenantId,
              'actionDaaScore': rows.single['utxoEntry']['blockDaaScore'],
            });
          case 'signWyrmTransition':
            return jsonEncode({
              'transactionId': 'd' * 64,
              'wrpcJson': 'fixture',
              'covenantId': covenantId
            });
          default:
            throw StateError('Unexpected native call ${call.method}');
        }
      });
      for (final name in [
        'com.llfbandit.app_links/messages',
        'com.llfbandit.app_links/events'
      ]) {
        messenger.setMockMethodCallHandler(
            MethodChannel(name), (_) async => null);
      }

      var reads = 0;
      final api = _Api(MockClient((request) async {
        expect(request.url.host, 'kaspire.kaslab.space');
        expect(request.url.pathSegments[1], 'local-node');
        reads++;
        return switch (scenario) {
          'changed' when reads == 2 =>
            http.Response(jsonEncode([output(daa: '609095417')]), 200),
          'missing' when reads > 1 => http.Response('[]', 200),
          'lost-broadcast-reply' => http.Response('[]', 200),
          'unavailable' when reads > 1 => http.Response('{}', 503),
          _ => http.Response(jsonEncode([output()]), 200),
        };
      }));
      final kit = fixture.FakeKit();
      final service = DappSessionService.forTesting(() async => kit);
      await tester.pumpWidget(
          KasVaultApp(dappSessions: service, dappApiFactory: () => api));
      await tester.pumpAndSettle();

      Future<void> request(int id) async {
        final request = SessionRequest(
          id: id,
          topic: fixture.topic,
          chainId: 'kaspa:mainnet',
          method: 'kaspa_actCovenantWyrm',
          params: {
            'action': 'warm',
            'cell': {'covenantId': covenantId}
          },
          verifyContext: fixture.verification,
        );
        kit.requests['$id'] = request;
        kit.onSessionRequest
            .broadcast(SessionRequestEvent.fromSessionRequest(request));
        await tester.pumpAndSettle();
      }

      await request(901);
      expect(
          find.textContaining(newCommit
              ? 'Commit Covenant Wyrm action?'
              : 'Apply Covenant Wyrm action?'),
          findsOneWidget);
      await tester.tap(find.descendant(
          of: find.byType(AlertDialog), matching: find.byType(FilledButton)));
      await tester.pumpAndSettle();
      final prefs = await SharedPreferences.getInstance();
      if (scenario == 'unchanged') {
        expect(kit.responses.single.result,
            containsPair('commitTransactionId', commitId));
        expect(reads, 2);
        expect(methods, contains('signWyrmTransition'));
        expect(api.transitionBroadcasts, 1);
        expect(prefs.getString(commitKey), isNull);
      } else {
        expect(kit.responses.single.error, isNotNull);
        expect(methods, isNot(contains('signWyrmTransition')));
        expect(api.transitionBroadcasts, 0);
        expect(prefs.getString(commitKey), commitId);
        await request(902);
        expect(
            find.textContaining('Commit Covenant Wyrm action?'), findsNothing);
        if (scenario == 'changed') {
          expect(find.textContaining('Apply Covenant Wyrm action?'),
              findsOneWidget);
          await tester.tap(find.descendant(
              of: find.byType(AlertDialog), matching: find.byType(TextButton)));
          await tester.pumpAndSettle();
        }
        expect(prefs.getString(commitKey), commitId);
      }
      expect(methods.where((method) => method == 'signTransaction'),
          hasLength(newCommit ? 1 : 0));
      expect(api.commitBroadcasts, newCommit ? 1 : 0);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpAndSettle();
    });
  }
}
