import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_live_coins.dart';

void main() {
  final addr = 'kaspatest:${'q' * 61}';
  final locator = GenesisZeroCoinLocator(
    address: addr,
    txid: '12' * 32,
    index: 1,
    bareScript: 'aa20${'ab' * 32}87',
    covenantId: '23' * 32,
  );
  Map<String, Object?> entry(Map<String, Object?> overrides) => {
    'address': addr,
    'outpoint': {'transactionId': locator.txid, 'index': locator.index},
    'utxoEntry': {
      'amount': 110000000,
      'scriptPublicKey': '0000${locator.bareScript}',
      'covenantId': locator.covenantId,
      'blockDaaScore': '9007199254740993',
      'isCoinbase': false,
      ...overrides,
    },
  };
  test('preserves exact node observations for the requested outpoint', () {
    final actual = GenesisZeroLiveCoins.decode([entry({})], [locator]).single;
    expect(actual.amount, BigInt.from(110000000));
    expect(actual.blockDaaScore, BigInt.parse('9007199254740993'));
    expect(actual.covenantId, locator.covenantId);
    expect(actual.bareScript, locator.bareScript);
    expect(actual.txid, locator.txid);
  });
  test('missing, conflicting, duplicated or lossy rows are unavailable', () {
    for (final rows in [
      [],
      [entry({}), entry({})],
      [
        entry({'covenantId': 'ff' * 32}),
      ],
      [
        entry({'scriptPublicKey': '0001${locator.bareScript}'}),
      ],
      [
        entry({'amount': 110000000.0}),
      ],
      [
        entry({'blockDaaScore': '18446744073709551616'}),
      ],
      [
        {...entry({}), 'address': 'kaspatest:${'p' * 61}'},
      ],
    ]) {
      expect(
        () => GenesisZeroLiveCoins.decode(rows, [locator]),
        throwsFormatException,
      );
    }
  });
  test('a Mainnet locator is rejected', () {
    final wrongNetwork = GenesisZeroCoinLocator(
      address: addr.replaceFirst('kaspatest:', 'kaspa:'),
      txid: locator.txid,
      index: locator.index,
      bareScript: locator.bareScript,
      covenantId: locator.covenantId,
    );
    expect(
      () => GenesisZeroLiveCoins.decode([entry({})], [wrongNetwork]),
      throwsFormatException,
    );
  });
}
