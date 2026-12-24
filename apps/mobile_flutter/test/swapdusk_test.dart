import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/services/encrypted_store.dart';
import 'package:kasvault_wallet/src/services/swapdusk.dart';

import 'dapp_request_recovery_test.dart' as kaspa;
import 'zkas_ui_parity_test.dart' as zkas;

class _MemoryStore implements EncryptedStore {
  String? value;
  @override
  Future<String?> read(String key) async => value;
  @override
  Future<void> write(String key, String value) async => this.value = value;
  @override
  Future<void> delete(String key) async => value = null;
}

void main() {
  test('exact wire amounts do not become floating point', () {
    final wire = swapDecode(
      r'{"send_exact":500.00000001,"rate":7.8706504183999995,"note":"500.0","truth":false}',
    );
    expect(swapAtomic(wire['send_exact']), 50000000001);
    expect(wire['rate'], '7.8706504183999995');
    expect(wire['note'], '500.0');
    expect(wire['truth'], false);
    expect(swapDecimal(50000000001), '500.00000001');
    expect(swapAtomic('500.000000001'), isNull);
  });

  test('discovery enables only the actual native direction and never follows redirects', () async {
    final client = SwapDuskClient(
      MockClient((request) async {
        expect(request.url.host, SwapDuskClient.host);
        expect(request.followRedirects, false);
        final action = request.url.queryParameters['action'];
        if (action == 'health')
          return http.Response(
            '{"ok":true,"mode":"live","live_orders":true,"rate_type":"floating"}',
            200,
          );
        return http.Response(
          jsonEncode({
            'ok': true,
            'mode': 'live',
            'coins': [
              for (final c in SwapCoin.values)
                {
                  'id': c.id,
                  'network': c.network,
                  'ticker': c.id,
                  'deposit': true,
                  'can_receive': c == SwapCoin.zkas,
                  'payout': c == SwapCoin.zkas,
                  'dest_tag': false,
                },
            ],
          }),
          200,
        );
      }),
    );
    addTearDown(client.close);
    expect(await client.availability(), {SwapCoin.kas});
  });

  test(
    'order consent sends exact decimal and quote does not create an order',
    () async {
      final actions = <String>[];
      final client = SwapDuskClient(
        MockClient((request) async {
          actions.add(request.url.queryParameters['action']!);
          if (request.method == 'GET')
            return http.Response(
              '{"ok":true,"from":"KAS","to":"ZKAS","amount":500.00000001,"receive":4.00000001,"min_receive":3.99999999,"warnings":[],"rate_type":"floating","limits":{"min":394,"max":19000}}',
              200,
            );
          expect(request.body, contains('"amount":500.00000001'));
          expect(jsonDecode(request.body)['accept_terms'], true);
          expect(jsonDecode(request.body)['refund'], kaspa.wallet);
          expect(jsonDecode(request.body)['payout'], zkas.address);
          return http.Response(
            '{"ok":true,"order":{"id":"example12345"}}',
            201,
          );
        }),
      );
      addTearDown(client.close);
      expect((await client.quote(SwapCoin.kas, 50000000001)).available, true);
      expect(actions, ['quote']);
      await client.create(
        SwapCoin.kas,
        50000000001,
        zkas.address,
        kaspa.wallet,
      );
      expect(actions, ['quote', 'order']);
    },
  );

  test(
    'tracking uses real counts only, and the funding lock survives reopening',
    () async {
      final status = swapDecode(
        '{"status":"confirming","deposit_confirmations":2743,"confirms_needed":25000}',
      );
      expect(swapDepositProgress(status), (done: 2743, required: 25000));
      expect(swapTimelineStep(status), 2);
      expect(swapTimelineStep({...status, 'purged': true}), isNull);
      expect(
        swapTimelineStep({
          'status': 'finished',
          'settlement_stage': 'completion_review',
        }),
        4,
      );
      expect(swapTimelineStep({'status': 'refunded'}), isNull);
      expect(swapDepositProgress({...status, 'status': 'sending'}), (
        done: 2743,
        required: 25000,
      ));
      expect(
        swapDepositProgress({...status, 'status': 'finished', 'purged': true}),
        isNull,
      );
      expect(swapDepositProgress({...status, 'status': 'waiting'}), isNull);
      expect(swapDepositProgress({...status, 'confirms_needed': null}), isNull);
      final store = _MemoryStore();
      final journal = SwapJournal('fixture', store);
      await journal.save({'key': 'pending', 'local': 'creating'});
      await journal.save({
        'key': 'order',
        'local': 'created',
      }, replace: 'pending');
      await journal.save({
        'key': 'order',
        'local': 'funding',
        'sourceTx': 'a' * 64,
      });
      final reopened = SwapJournal('fixture', store);
      expect(await reopened.read(), [
        {'key': 'order', 'local': 'funding', 'sourceTx': 'a' * 64},
      ]);
    },
  );

  test('funding is bound to the reviewed order and exact payment', () {
    final deposit = kaspaAddressFromOwnerId('1' * 64);
    final row = <String, dynamic>{
      'id': 'example12345',
      'status': 'waiting',
      'mode': 'live',
      'rate_type': 'floating',
      'from': 'KAS',
      'to': 'ZKAS',
      'from_network': 'Kaspa',
      'to_network': 'ZKas',
      'payout': zkas.address,
      'refund': kaspa.wallet,
      'amount': '500',
      'send_exact': '500.00000001',
      'deposit_address': deposit,
      'deposit_deadline':
          '${DateTime.now().millisecondsSinceEpoch ~/ 1000 + 300}',
      'expected_receive': '4.00000001',
      'min_receive': '3.99999999',
    };
    final order = SwapOrder.checked(
      SwapCoin.kas,
      500 * swapUnit,
      zkas.address,
      kaspa.wallet,
      row,
    );
    expect(order.canFund(row), true);
    expect(order.canFund({...row, 'deposit_memo': 'x'}), false);
    expect(order.canFund({...row, 'send_exact': '500'}), false);
    expect(order.canFund({...row, 'min_receive': '3.99999998'}), false);
    expect(order.canFund({...row, 'status': 'confirming'}), false);
    expect(swapMateriallyWorse('100', '99'), false);
    expect(swapMateriallyWorse('100', '98.99999999'), true);
  });
}
