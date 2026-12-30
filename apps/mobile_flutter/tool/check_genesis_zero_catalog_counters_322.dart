import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_mint_counters.dart';

void main(List<String> args) {
  final fixture = jsonDecode(File(args.single).readAsStringSync()) as Map;
  final collectionId = fixture['collectionId'] as String;
  final lanes = GenesisZeroMintLane.decode(fixture['lanes'], capacity: 7000);
  Map<String,Object> row(GenesisZeroMintLane lane, BigInt amount) => {
    'address': lane.address,
    'outpoint': {'transactionId': 'a' * 64, 'index': lane.index},
    'utxoEntry': {
      'covenantId': collectionId,
      'scriptPublicKey': '0000${lane.script}',
      'amount': amount.toString(),
      'blockDaaScore': '99',
      'isCoinbase': false,
    },
  };
  final floor = [for (final lane in lanes) row(lane, lane.floor)];
  final complete = GenesisZeroMintCounters.read(collectionId, lanes, floor);
  final partial = GenesisZeroMintCounters.read(collectionId, lanes, floor.skip(1).toList());
  final open = GenesisZeroMintCounters.read(collectionId, lanes, [
    row(lanes.first, lanes.first.floor + lanes.first.step), ...floor.skip(1),
  ]);
  if (complete.left != 0 || complete.unknown != 0 ||
      partial.left != 0 || partial.unknown != 1 ||
      open.left != 1 || open.unknown != 0) {
    throw StateError('Counter outcomes must keep missing data distinct from exhaustion.');
  }
  print('64-counter fixture: fully minted, one counter missing, and one slot remains are distinct.');
}
