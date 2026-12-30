import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_payload.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_tn10_source.dart';

void main() {
  const maker =
      '2053e555570ea507b9472b6632f7f7106286e7c4884979f801b5372d8a955f8b0eac';
  const listPayload =
      '7b2274223a2267656e65736973302f6e66742f6c6973742f6669786564227d000094357700000000';
  Map<String, Object?> row(
    String byte, {
    String beaconScript = maker,
    bool accepted = true,
  }) => {
    'transaction_id': byte * 32,
    'is_accepted': accepted,
    'payload': listPayload,
    'outputs': [
      {'index': 0, 'covenant_id': '23' * 32, 'covenant_authorizing_input': 0},
      {'index': 1, 'script_public_key': beaconScript, 'amount': 20000000},
    ],
  };

  test(
    'reads fixed TN10 history, filters fake beacons and duplicates',
    () async {
      final source = GenesisZeroTn10Source(
        read: (uri) async {
          expect(uri.host, 'api-tn10.kaspa.org');
          expect(uri.path, startsWith('/addresses/kaspatest:'));
          expect(uri.queryParameters['offset'], '0');
          return [
            row('12'),
            row('21', beaconScript: 'ff'),
            row('34', accepted: false),
            row('12'),
          ];
        },
      );
      final page = await source.readMarketPage();
      expect(page.candidates.single.terms.style, GenesisZeroMarketStyle.fixed);
      expect(page.candidates.single.txid, '12' * 32);
      expect(page.nextOffset, isNull);
    },
  );

  test(
    'does not conflate an empty candidate batch with a short page',
    () async {
      final source = GenesisZeroTn10Source(
        read: (_) async => List.filled(25, row('12', accepted: false)),
      );
      final page = await source.readMarketPage(offset: 25);
      expect(page.candidates, isEmpty);
      expect(page.nextOffset, 50);
      await expectLater(
        source.readMarketPage(offset: 26),
        throwsFormatException,
      );
    },
  );
}
