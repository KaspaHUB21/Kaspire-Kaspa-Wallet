import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_chain_readback.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_market_probe.dart';

void main() {
  final txid = '12' * 32;
  final head = GenesisZeroPublicCell(
    txid: txid,
    index: 0,
    covenant: '23' * 32,
    script: 'aa20${'ab' * 32}87',
    sompi: BigInt.from(110000000),
  );
  final carry = GenesisZeroPublicCell(
    txid: txid,
    index: 3,
    covenant: head.covenant,
    script: 'aa20${'bc' * 32}87',
    sompi: BigInt.from(113000000),
  );
  final expected = {0: head, 3: carry};
  Map<String, Object?> row(
    GenesisZeroPublicCell cell, {
    String? returnedTxid,
    Map<String, Object?> entry = const {},
  }) => {
    'address': cell.address,
    'outpoint': {'transactionId': returnedTxid ?? txid, 'index': cell.index},
    'utxoEntry': {
      'amount': cell.sompi.toString(),
      'scriptPublicKey': '0000${cell.script}',
      'covenantId': cell.covenant,
      'blockDaaScore': '9007199254740993',
      'isCoinbase': false,
      ...entry,
    },
  };

  test(
    'market evidence preserves exact node values and ignores other outpoints',
    () {
      final actual = GenesisZeroMarketProbe.decodeEvidence(txid, expected, [
        row(head, returnedTxid: '98' * 32),
        row(carry),
        row(head),
      ]);
      expect(actual.map((entry) => entry['index']), [3, 0]);
      expect(actual.first['blockDaaScore'], '9007199254740993');
      expect(actual.first['amount'], '113000000');
      expect(actual.first['scriptVersion'], 0);
    },
  );

  test('absent and partial node views return different evidence', () {
    expect(GenesisZeroMarketProbe.decodeEvidence(txid, expected, []), isEmpty);
    expect(
      GenesisZeroMarketProbe.decodeEvidence(txid, expected, [
        row(head),
      ]).single['index'],
      0,
    );
  });

  test('conflicting or duplicated market outputs do not become evidence', () {
    for (final rows in [
      [row(head), row(head)],
      [
        row(head, entry: {'covenantId': 'ff' * 32}),
      ],
      [
        row(carry, entry: {'amount': '1'}),
      ],
      [
        row(carry, entry: {'isCoinbase': true}),
      ],
      [
        row(carry, entry: {'blockDaaScore': '0'}),
      ],
      [
        row(head, entry: {'scriptPublicKey': '0001${head.script}'}),
      ],
    ]) {
      expect(
        () => GenesisZeroMarketProbe.decodeEvidence(txid, expected, rows),
        throwsFormatException,
      );
    }
  });
}
