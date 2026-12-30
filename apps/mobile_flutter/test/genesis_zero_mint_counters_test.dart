import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_mint_counters.dart';

void main() {
  final collectionId = 'ab' * 32;
  Map<String, Object?> locator(int lane, String byte) => {
    'lane': lane,
    'capacity': 2,
    'script': 'aa20${byte * 32}87',
    'initial': '500',
    'floor': '100',
    'step': '200',
  };
  final raw = [locator(0, '12'), locator(1, '34')];
  final locators = GenesisZeroMintLane.decode(raw, capacity: 4);
  Map<String, Object?> row(int lane, Object amount, {String? covenant}) => {
    'address': locators[lane].address,
    'outpoint': {'transactionId': '12' * 32, 'index': lane},
    'utxoEntry': {
      'isCoinbase': false,
      'blockDaaScore': '1000',
      'amount': amount,
      'scriptPublicKey': '0000${locators[lane].script}',
      'covenantId': covenant ?? collectionId,
    },
  };

  test('unknown lanes never appear as sellout or a complete supply', () {
    final absent = GenesisZeroMintCounters.read(collectionId, locators, []);
    expect(absent.unknown, 2);
    final partial = GenesisZeroMintCounters.read(collectionId, locators, [
      row(1, '300'),
      row(0, '500', covenant: 'f0' * 32),
    ]);
    expect(partial.unknown, 1);
    expect(partial.left, 1);
    final all = GenesisZeroMintCounters.read(collectionId, locators, [
      row(0, '100'),
      row(1, 500),
    ]);
    expect(all.unknown, 0);
    expect(all.left, 2);
  });

  test(
    'rejects invalid tips, conflicting tips and incorrect compiler grid',
    () {
      expect(
        () => GenesisZeroMintCounters.read(collectionId, locators, [
          row(0, '301'),
        ]),
        throwsFormatException,
      );
      expect(
        () => GenesisZeroMintCounters.read(collectionId, locators, [
          row(0, '300'),
          row(0, '100'),
        ]),
        throwsFormatException,
      );
      expect(
        () => GenesisZeroMintLane.decode(raw, capacity: 8),
        throwsFormatException,
      );
      expect(
        () => GenesisZeroMintLane.decode([
          raw.first,
          {...raw[1], 'step': '1'},
        ], capacity: 4),
        throwsFormatException,
      );
    },
  );
}
