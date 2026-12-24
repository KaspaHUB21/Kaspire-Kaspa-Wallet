import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/services/zkas_amount.dart';
import 'package:kasvault_wallet/src/services/zkas_explorer_api.dart';

void main() {
  test('ZKAS amounts stay integer-exact and do not accept floating point, zero, or other networks', () {
    expect(zkasParseAmount('1,00000001'), BigInt.from(100000001));
    expect(zkasParseAmount('0.00000001'), BigInt.one);
    for (final bad in [
      '0',
      '-1',
      '1e-8',
      '0.000000001',
      '1,000.1',
      '1000000000000',
    ]) {
      expect(zkasParseAmount(bad), isNull);
    }
    expect(zkasAmount('43930607880490834'), '439306078.80490834 ZKAS');
    expect(zkasAmount(null), 'Unavailable');
    expect(zkasMainnetAddress.hasMatch('kaspa:${'a' * 64}'), isFalse);
    expect(zkasMainnetAddress.hasMatch('zkastest:${'a' * 64}'), isFalse);
  });

  test(
    'partial or offline status and uncertain submits cannot enable send',
    () {
      final ready = <String, dynamic>{
        'synced': true,
        'node_connected': true,
        'missing_history': false,
        'loading': false,
        'sync_error': false,
        'spend_ready': true,
        'broadcastUnknown': false,
        'spendable_sompi': '1',
      };
      expect(zkasSendReady(ready), isTrue);
      expect(zkasSendReady({...ready, 'warming': true}), isTrue);
      for (final key in ready.keys) {
        expect(
          zkasSendReady({
            ...ready,
            'warming': true,
            key: key == 'spendable_sompi' ? '0' : !(ready[key] as bool),
          }),
          isFalse,
        );
      }
      expect(zkasSendReady(null), isFalse);
    },
  );

  test(
    'explorer has fixed public endpoints and validates exact lookup identity',
    () async {
      final hash = 'a' * 64;
      final api = ZkasExplorerApi(
        MockClient((request) async {
          expect(request.url.host, ZkasExplorerApi.host);
          expect(request.method, 'GET');
          expect(request.followRedirects, isFalse);
          expect(request.headers['authorization'], isNull);
          if (request.url.path.startsWith('/chain/blocks/')) {
            return http.Response(jsonEncode({'block_hash': hash}), 200);
          }
          if (request.url.path.startsWith('/chain/transactions/')) {
            return http.Response(jsonEncode({'transaction_id': 'b' * 64}), 200);
          }
          return http.Response('{}', 200);
        }),
      );
      addTearDown(api.close);
      expect(() => api.panel('api/wallet/watch'), throwsArgumentError);
      expect(await api.detail('blocks', hash), {'block_hash': hash});
      await expectLater(
        api.detail('transactions', hash),
        throwsFormatException,
      );
      await expectLater(
        api.detail('transactions', 'kaspa:abc'),
        throwsFormatException,
      );
    },
  );

  test(
    'an unavailable explorer is not a successful empty block feed',
    () async {
      final api = ZkasExplorerApi(
        MockClient((_) async => http.Response('{}', 200)),
      );
      addTearDown(api.close);
      await expectLater(api.panel('blocks/recent'), throwsFormatException);
    },
  );
}
