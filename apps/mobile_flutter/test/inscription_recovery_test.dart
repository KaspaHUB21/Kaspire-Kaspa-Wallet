import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
// Direct platform fault injection in tests only; the app uses the public API.
// ignore: depend_on_referenced_packages
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/models/asset_send_intent.dart';
import 'package:kasvault_wallet/src/models/wallet_snapshot.dart';
import 'package:kasvault_wallet/src/screens/asset_send_screen.dart';
import 'package:kasvault_wallet/src/services/kaspa_api.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';

const owner = 'kaspa:public-fixture-owner',
    commitAddress = 'kaspa:public-fixture-commit';
final commitId = 'b' * 64, revealId = 'c' * 64;
const snapshot = WalletSnapshot(
    balanceSompi: 1000000000,
    kasUsd: null,
    transactions: [],
    krc20Tokens: [
      WalletAsset(
          symbol: 'TEST',
          balance: 12,
          rawBalance: '1200000000',
          decimals: 8,
          kind: 'KRC-20')
    ],
    krc721Collections: [],
    knsDomains: [],
    kcc20Tokens: []);

class SendApi extends KaspaApi {
  SendApi(http.Client client)
      : super(client: client, baseUrl: 'https://fixture.invalid/api');
  @override
  Future<WalletSnapshot> loadWallet(String address,
          {int transactionLimit = 20,
          bool includeNativeTransactions = true,
          bool includeAssetHistory = true,
          bool includeMarketData = true,
          void Function(WalletSnapshot)? onProgress}) async =>
      snapshot;
  @override
  Future<String> resolveWalletInput(String input) async => input;
  @override
  Future<double> loadFeeRate() async => 100;
  @override
  Future<String> loadUtxos(String address) async => address == commitAddress
      ? jsonEncode([
          {
            'outpoint': {'transactionId': commitId, 'index': 0},
            'utxoEntry': {'amount': 30000000}
          }
        ])
      : '[]';
}

class FailCheckpointStore extends InMemorySharedPreferencesStore {
  FailCheckpointStore(this.failAt) : super.empty();
  final int failAt;
  int writes = 0;
  @override
  Future<bool> setValue(String type, String key, Object value) async {
    if (key.contains('pending_inscription') && ++writes == failAt) return false;
    return super.setValue(type, key, value);
  }
}

void main() {
  testWidgets(
      'inscription lost acknowledgements and reopened exact reveals retain durable checkpoints',
      (tester) async {
    for (final lostReply in [1, 2]) {
      SharedPreferences.setMockInitialValues({});
      FlutterSecureStorage.setMockInitialValues({});
      AppSettings.recipientAllowlist.value = false;
      var posts = 0, signatures = 0;
      final accepted = <String>[];
      final client = MockClient((request) async {
            if (request.method == 'GET') {
              final id = request.url.path.split('/').last;
              return http.Response(
                  jsonEncode(accepted.contains(id)
                      ? {'transaction_id': id, 'is_accepted': true}
                      : {}),
                  accepted.contains(id) ? 200 : 404);
            }
            expect(request.method, 'POST');
            expect(request.url.path, '/api/transactions');
            posts++;
            accepted.add(posts == 1 ? commitId : revealId);
            final prefs = await SharedPreferences.getInstance(),
                checkpoint = jsonDecode(prefs.getString(
                    'kaspire_pending_inscription_v2_$owner')!) as Map;
            expect(checkpoint['commitSubmitJson'], isNotNull);
            if (posts == 2) {
              expect(checkpoint['revealSubmitJson'], request.body);
              expect(checkpoint['revealTransactionId'], revealId);
            }
            if (posts == lostReply) {
              return http.Response(
                  'synthetic reply lost AFTER local acceptance', 502);
            }
            return http.Response(
                jsonEncode({'transactionId': posts == 1 ? commitId : revealId}),
                200);
          }),
          api = SendApi(client);
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
              const MethodChannel('space.kasvault/security'), (call) async {
        if (call.method == 'hasNativeWallet') return true;
        if (call.method == 'prepareInscription') {
          return jsonEncode(
              {'commitAddress': commitAddress, 'commitAmountSompi': 30000000});
        }
        if (call.method == 'prepareTransaction') {
          return jsonEncode({
            'reviewHash': 'a' * 64,
            'amountSompi': 30000000,
            'feeSompi': 1000,
            'changeSompi': 969999000,
            'mass': 100,
            'inputCount': 1,
            'outputCount': 2
          });
        }
        if (call.method == 'authorizeOperation') {
          return 'Public fixture authorization';
        }
        if (call.method == 'signTransaction') {
          signatures++;
          return jsonEncode({
            'transactionId': commitId,
            'submitJson': '{"transaction":{"fixture":"commit"}}'
          });
        }
        if (call.method == 'prepareReveal') {
          return jsonEncode({'reviewHash': 'd' * 64, 'feeSompi': 1000});
        }
        if (call.method == 'signReveal') {
          signatures++;
          return jsonEncode({
            'transactionId': revealId,
            'submitJson': '{"transaction":{"fixture":"reveal"}}'
          });
        }
        throw StateError('Unexpected method ${call.method}');
      });
      try {
        await tester.pumpWidget(MaterialApp(
            home: Scaffold(
                body: AssetSendScreen(
                    address: owner,
                    onDone: () {},
                    api: api,
                    initialAsset: const AssetSendIntent.krc20('TEST',
                        wallet: snapshot)))));
        await tester.pumpAndSettle();
        await tester.enterText(
            find.byType(TextField).at(0), 'kaspa:public-fixture-recipient');
        await tester.enterText(find.byType(TextField).at(1), '1');
        await tester.scrollUntilVisible(
            find.text(buttonLabel('REVIEW ASSET TRANSFER')), 400,
            scrollable: find.byType(Scrollable).first);
        await tester.tap(find.text(buttonLabel('REVIEW ASSET TRANSFER')));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
            find.text(buttonLabel('AUTHORIZE COMMIT + REVEAL')), 400,
            scrollable: find.byType(Scrollable).first);
        await tester.tap(find.text(buttonLabel('AUTHORIZE COMMIT + REVEAL')));
        await tester.pumpAndSettle();
        for (var i = 0;
            i < 100 && find.text(displayLabel('ASSET SENT')).evaluate().isEmpty;
            i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
        expect(find.text(displayLabel('ASSET SENT')), findsOneWidget);
        expect(posts, 2);
        expect(signatures, 2);
        expect(accepted.length, 2);
        final prefs = await SharedPreferences.getInstance(),
            raw = prefs.getString('kaspire_pending_inscription_v2_$owner');
        expect(raw, isNull);
        expect(
            prefs.getKeys().where((k) => k.contains('inscription')), isEmpty);
        expect(tester.takeException(), isNull);
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        client.close();
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
                const MethodChannel('space.kasvault/security'), null);
      }
    }
    for (final alreadyAccepted in [false, true, null]) {
      final pending = {
        'operation': {
          'kind': 'krc20',
          'sender': owner,
          'recipient': 'kaspa:public-fixture-recipient',
          'ticker': 'TEST',
          'amount': '100000000',
          'tokenId': '',
          'assetId': ''
        },
        'plan': {'commitAddress': commitAddress, 'commitAmountSompi': 30000000},
        'commitTransactionId': commitId,
        'commitSubmitJson': '{"transaction":{"fixture":"commit"}}',
        'commitFeeSompi': 1000,
        'revealTransactionId': revealId,
        'revealSubmitJson': '{"transaction":{"fixture":"reveal"}}',
        'revealFeeSompi': 1000,
        'state': 'reveal-signed'
      };
      SharedPreferences.setMockInitialValues(
          {'kaspire_pending_inscription_v2_$owner': jsonEncode(pending)});
      AppSettings.recipientAllowlist.value = false;
      var accepted = alreadyAccepted, posts = 0;
      final client = MockClient((request) async {
        if (request.method == 'POST') {
          posts++;
          expect(request.body, pending['revealSubmitJson']);
          final checkpoint = (await SharedPreferences.getInstance())
              .getString('kaspire_pending_inscription_v2_$owner');
          expect(checkpoint, isNotNull);
          accepted = true;
          return http.Response(jsonEncode({'transactionId': revealId}), 200);
        }
        final id = request.url.path.split('/').last;
        expect(id, revealId);
        return http.Response(
            jsonEncode(accepted == true
                ? {'transaction_id': id, 'is_accepted': true}
                : {}),
            accepted == null
                ? 503
                : accepted == true
                    ? 200
                    : 404);
      });
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
              const MethodChannel('space.kasvault/security'), (call) async {
        throw StateError(
            'Recovery must not invoke a new native signature: ${call.method}');
      });
      try {
        await tester.pumpWidget(MaterialApp(
            home: Scaffold(
                body: AssetSendScreen(
                    address: owner, onDone: () {}, api: SendApi(client)))));
        await tester.pumpAndSettle();
        await tester.tap(find.text(buttonLabel('RESUME REVEAL')));
        await tester.pumpAndSettle();
        for (var i = 0;
            i < 100 && find.text(displayLabel('ASSET SENT')).evaluate().isEmpty;
            i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
        if (alreadyAccepted == null) {
          expect(find.text(displayLabel('ASSET SENT')), findsNothing);
          expect(posts, 0);
          final kept = jsonDecode((await SharedPreferences.getInstance())
              .getString('kaspire_pending_inscription_v2_$owner')!) as Map;
          expect(kept['revealSubmitJson'], pending['revealSubmitJson']);
        } else {
          expect(find.text(displayLabel('ASSET SENT')), findsOneWidget);
          expect(posts, alreadyAccepted ? 0 : 1);
          expect(
              (await SharedPreferences.getInstance())
                  .getString('kaspire_pending_inscription_v2_$owner'),
              isNull);
        }
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        client.close();
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
                const MethodChannel('space.kasvault/security'), null);
      }
    }
    for (final failAt in [1, 3]) {
      SharedPreferences.setMockInitialValues({});
      final store = FailCheckpointStore(failAt);
      SharedPreferencesStorePlatform.instance = store;
      FlutterSecureStorage.setMockInitialValues({});
      AppSettings.recipientAllowlist.value = false;
      var posts = 0, signatures = 0;
      final accepted = <String>[];
      final client = MockClient((request) async {
        if (request.method == 'GET') {
          final id = request.url.path.split('/').last;
          return http.Response(
              jsonEncode(accepted.contains(id)
                  ? {'transaction_id': id, 'is_accepted': true}
                  : {}),
              accepted.contains(id) ? 200 : 404);
        }
        posts++;
        final id = posts == 1 ? commitId : revealId;
        accepted.add(id);
        return http.Response(jsonEncode({'transactionId': id}), 200);
      });
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(
              const MethodChannel('space.kasvault/security'), (call) async {
        if (call.method == 'hasNativeWallet') return true;
        if (call.method == 'prepareInscription') {
          return jsonEncode(
              {'commitAddress': commitAddress, 'commitAmountSompi': 30000000});
        }
        if (call.method == 'prepareTransaction') {
          return jsonEncode({
            'reviewHash': 'a' * 64,
            'amountSompi': 30000000,
            'feeSompi': 1000,
            'changeSompi': 969999000,
            'mass': 100,
            'inputCount': 1,
            'outputCount': 2
          });
        }
        if (call.method == 'authorizeOperation') {
          return 'Public fixture authorization';
        }
        if (call.method == 'prepareReveal') {
          return jsonEncode({'reviewHash': 'd' * 64, 'feeSompi': 1000});
        }
        if (call.method == 'signTransaction' || call.method == 'signReveal') {
          signatures++;
          return jsonEncode({
            'transactionId':
                call.method == 'signTransaction' ? commitId : revealId,
            'submitJson': call.method == 'signTransaction'
                ? '{"fixture":"commit"}'
                : '{"fixture":"reveal"}'
          });
        }
        throw StateError('Unexpected ${call.method}');
      });
      try {
        await tester.pumpWidget(MaterialApp(
            home: Scaffold(
                body: AssetSendScreen(
                    address: owner,
                    onDone: () {},
                    api: SendApi(client),
                    initialAsset: const AssetSendIntent.krc20('TEST',
                        wallet: snapshot)))));
        await tester.pumpAndSettle();
        await tester.enterText(
            find.byType(TextField).at(0), 'kaspa:public-fixture-recipient');
        await tester.enterText(find.byType(TextField).at(1), '1');
        await tester.scrollUntilVisible(
            find.text(buttonLabel('REVIEW ASSET TRANSFER')), 400,
            scrollable: find.byType(Scrollable).first);
        await tester.tap(find.text(buttonLabel('REVIEW ASSET TRANSFER')));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
            find.text(buttonLabel('AUTHORIZE COMMIT + REVEAL')), 400,
            scrollable: find.byType(Scrollable).first);
        await tester.tap(find.text(buttonLabel('AUTHORIZE COMMIT + REVEAL')));
        await tester.pumpAndSettle();
        expect(posts, failAt == 1 ? 0 : 1);
        expect(signatures, failAt == 1 ? 1 : 2);
        expect(find.textContaining('could not be saved'), findsWidgets);
        if (failAt == 3) {
          await tester.tap(find.text(buttonLabel('RESUME REVEAL')));
          await tester.pumpAndSettle();
          for (var i = 0;
              i < 100 &&
                  find.text(displayLabel('ASSET SENT')).evaluate().isEmpty;
              i++) {
            await tester.pump(const Duration(milliseconds: 100));
          }
          expect(find.text(displayLabel('ASSET SENT')), findsOneWidget);
          expect(signatures, 2);
          expect(posts, 2);
        }
      } finally {
        await tester.pumpWidget(const SizedBox.shrink());
        client.close();
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
                const MethodChannel('space.kasvault/security'), null);
      }
    }
  });
}
