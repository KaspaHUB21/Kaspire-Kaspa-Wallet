import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/services/activity_store.dart';
import 'package:kasvault_wallet/src/services/kaspa_api.dart';
import 'package:kasvault_wallet/src/services/kaspacom_market_service.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';
import 'package:shared_preferences/shared_preferences.dart';

const buyer = 'kaspa:fixturebuyer';
const seller = 'kaspa:fixtureseller';
const escrow = 'kaspa:fixtureescrow';
const amount = 7993800000;
final id = 'a' * 24, txId = 'c' * 64;
final deliveryId = 'd' * 64;

class _Api extends KaspaApi {
  Future<String> Function()? send;
  @override
  Future<String> loadUtxos(String address) async => '[]';
  @override
  Future<double> loadFeeRate() async => 1;
  @override
  Future<String> broadcast(String submitJson, {String? expectedTransactionId}) {
    expect(submitJson, 'exact signed fixture bytes');
    expect(expectedTransactionId, txId);
    return send!();
  }
}

class _Security extends NativeSecurity {
  var signs = 0;
  @override
  Future<String> signPersonalMessage(String address, String message) async =>
      'fixture signature';
  @override
  Future<Map<String, Object?>> prepareTransaction(
    Map<String, Object?> request,
  ) async {
    expect(request['recipient'], escrow);
    expect(request['amountSompi'], amount);
    return {
      'amountSompi': amount,
      'reviewHash': 'fixture',
      'feeSompi': 5,
      'changeSompi': 1,
      'mass': 1,
      'inputCount': 1,
      'outputCount': 2,
    };
  }

  @override
  Future<Map<String, Object?>> signTransaction(
    Map<String, Object?> request,
    String reviewHash, {
    bool kaspacomReview = false,
  }) async {
    signs++;
    return {'transactionId': txId, 'submitJson': 'exact signed fixture bytes'};
  }
}

class _Market extends KaspaComMarketService {
  _Market({required super.client, required super.api, required super.security})
    : super(buyer, escrowPollDelay: Duration.zero);
  @override
  Future<void> guard() async {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Android checkout does not enable iOS checkout', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    try {
      expect(KaspaComMarketService.escrowCheckoutEnabled, false);
    } finally {
      debugDefaultTargetPlatformOverride = null;
    }
  });
  test('mixed browse, cancellation, quote binding, and no second broadcast after reopen', () async {
    SharedPreferences.setMockInitialValues({});
    final api = _Api(), security = _Security();
    final legacy = {
      'orderId': id,
      'ticker': 'KASPER',
      'tokenId': '92',
      'isDecentralized': false,
      'status': 'LISTED_FOR_SALE',
      'totalPrice': 75,
      'requiredKaspa': 79.938,
      'sellerWalletAddress': seller,
    };
    var settleStates = <String>[
          'awaiting-payment',
          'awaiting-delivery',
          'marketplace-complete',
        ],
        indexed = false,
        statusCalls = 0,
        settleCalls = 0,
        checkoutProgress = <String>[],
        alteredBuyer = false,
        broadcasts = 0,
        releases = 0;
    _Market newMarket() => _Market(
      api: api,
      security: security,
      client: MockClient((request) async {
        if (request.url.host == 'api.kaspa.com') {
          final body = jsonDecode(request.body) as Map;
          expect(body['onlyDecentralize'], false);
          expect(request.headers.containsKey('authorization'), false);
          return http.Response(
            jsonEncode({
              'totalCount': 2,
              'orders': [
                legacy,
                {...legacy, 'orderId': 'b' * 24, 'isDecentralized': true},
              ],
            }),
            201,
          );
        }
        final path = request.url.path.split('/').last;
        if (request.url.host == 'krc721-indexer.kaspa.com') {
          expect(request.url.path, endsWith('/history/kasper/92'));
          return http.Response(
            jsonEncode({
              'message': 'success',
              'result': [
                if (indexed)
                  {'owner': buyer, 'opScoreMod': '2', 'txIdRev': deliveryId},
                {'owner': escrow, 'opScoreMod': '1', 'txIdRev': 'e' * 64},
              ],
            }),
            200,
          );
        }
        if (request.url.path.contains('/transactions/')) {
          expect([txId, deliveryId], contains(path));
          expect(request.method, 'GET');
          return http.Response(
            jsonEncode({
              'transaction_id': path,
              'is_accepted': true,
              'accepting_block_time': path == txId
                  ? 1797090700000
                  : 1797090761493,
              'outputs': [
                {'script_public_key_address': escrow, 'amount': amount},
              ],
            }),
            200,
          );
        }
        expect(
          request.url.path,
          startsWith('/kaspacom-escrow-v1/'),
        );
        expect(request.headers.containsKey('x-kaspire-escrow-invite'), false);
        final Object data = switch (path) {
          'challenge' => {'nonce': 'fixture', 'message': 'fixture auth'},
          'authenticate' => {
            'token': 'fixture',
            'expiresAt': DateTime.now().millisecondsSinceEpoch + 60000,
          },
          'reserve' => {
            'orderId': id,
            'ticker': 'KASPER',
            'tokenId': '92',
            'buyer': alteredBuyer ? seller : buyer,
            'seller': seller,
            'escrow': escrow,
            'amountSompi': '$amount',
            'priceSompi': '7500000000',
            'until': 99999999,
            'proof': 'quote fixture',
          },
          'check' => {'ready': true},
          'release' => {'released': (++releases) > 0},
          'settle' => {'state': settleStates[settleCalls++].toString()},
          'status' => {
            'state': ++statusCalls > 0 && indexed
                ? 'delivered'
                : 'awaiting-delivery',
          },
          _ => throw StateError('Unexpected fixture request'),
        };
        return http.Response(jsonEncode(data), 200);
      }),
    );
    final market = newMarket();
    expect(
      kcRows((await market.browse('krc721', 'KASPER', 'low', 0))['orders'])
          .map((row) => row['isDecentralized']),
      [false, true],
    );
    await expectLater(
      market.buyLegacyEscrow(legacy, (_, __) async => false),
      throwsA(isA<KaspaComCancelled>()),
    );
    expect(releases, 1);
    expect(security.signs, 0);
    alteredBuyer = true;
    await expectLater(
      market.buyLegacyEscrow(legacy, (_, __) async => true),
      throwsStateError,
    );
    alteredBuyer = false;
    api.send = () async {
      broadcasts++;
      expect((await market.saved()).single['transactionId'], txId);
      throw StateError('Simulated response lost after sending');
    };
    await market.buyLegacyEscrow(legacy, (_, review) async {
      expect(review['Total wallet debit'], '79.93800005 KAS');
      return true;
    }, onProgress: checkoutProgress.add);
    expect(security.signs, 1);
    expect(broadcasts, 1);
    expect(settleCalls, 3);
    expect(
      checkoutProgress,
      contains('Payment confirmed. Waiting for KaspaCom to deliver the NFT.'),
    );
    expect(market.lastRecoveryMessage, startsWith('Purchase complete.'));
    expect(await ActivityStore().load(buyer), isEmpty);
    market.close();
    final reopened = newMarket();
    expect(await reopened.syncEscrowDeliveries(), false);
    expect((await reopened.saved()).single['stage'], 'escrow-status');
    indexed = true;
    await reopened.resume(
      (await reopened.saved()).single,
      (_, __) async => false,
    );
    final delivered = (await reopened.saved()).single;
    expect(delivered['stage'], 'done');
    expect(delivered['deliveryTransactionId'], deliveryId);
    expect(statusCalls, 1);
    final entries = await ActivityStore().load(buyer);
    expect(entries.single.incoming, isTrue);
    expect(entries.single.id, deliveryId);
    // Build 304: proof and status were persisted, but no incoming Activity.
    final old = {...delivered}
      ..remove('escrowAddress')
      ..remove('amountSompi')
      ..remove('deliveryTransactionId')
      ..remove('escrowState');
    old['proof'] =
        '${base64Url.encode(utf8.encode(jsonEncode({'buyer': buyer, 'ticker': 'KASPER', 'tokenId': '92', 'orderId': id, 'escrow': escrow, 'amountSompi': '$amount'})))}.${'a' * 64}';
    await reopened.save(old);
    expect(await reopened.syncEscrowDeliveries(), true);
    expect(await reopened.syncEscrowDeliveries(), false);
    expect((await ActivityStore().load(buyer)).single.id, deliveryId);
    expect(broadcasts, 1);
    expect(security.signs, 1);
    reopened.close();
  });
}
