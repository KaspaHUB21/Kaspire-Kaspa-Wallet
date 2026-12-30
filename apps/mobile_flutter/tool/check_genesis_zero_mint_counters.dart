import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_mint_counters.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

/// Input must come from the offline bound-BIND test, not an indexer response.
Future<void> main(List<String> args) async {
  if (args.length != 1 || args.single.length > 20000)
    throw ArgumentError('Provide verified public mint-lane JSON.');
  final request = jsonDecode(args.single) as Map<String, dynamic>;
  final lanes = GenesisZeroMintLane.decode(
    request['lanes'],
    capacity: request['capacity'] as int,
  );
  final node = await OtsTn10Rpc.connect();
  try {
    final rows = await node.loadCandidateUtxos(
      lanes.map((lane) => lane.address).toSet(),
    );
    final report = GenesisZeroMintCounters.read(
      request['collectionId'] as String,
      lanes,
      rows,
    );
    stdout.writeln(
      'TN10 mint counters: ${lanes.length - report.unknown} of ${lanes.length} found. '
      '${report.left} places on those counters; no claim about absent lanes.',
    );
  } finally {
    await node.close();
  }
}
