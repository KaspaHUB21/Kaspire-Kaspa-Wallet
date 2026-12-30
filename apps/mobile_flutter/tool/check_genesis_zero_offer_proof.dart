import 'dart:io';

import '../lib/src/services/ots_tn10_rpc.dart';

/// Verify that the node offers the documented read-only RPC. A response at
/// the sink is not an Offer ACCEPT clock and must never be treated as one.
Future<void> main(List<String> args) async {
  if (args.length != 1 || !RegExp(r'^[0-9a-f]{64}$').hasMatch(args.single)) {
    throw ArgumentError(
      'Provide the public Coinbase lane key from the pinned compiler.',
    );
  }
  final node = await OtsTn10Rpc.connect();
  try {
    final dag = await node.readDagInfo();
    final hash = dag['sink'];
    if (dag['network'] != otsTestnet || hash is! String)
      throw StateError('Expected the TN10 DAG sink.');
    final proof = await node.readLaneProof(hash, args.single);
    if (proof['smtProof'] is! List ||
        proof['parentSeqCommit'] is! String ||
        !proof.containsKey('lane')) {
      throw const FormatException('Wrong TN10 lane proof format.');
    }
    stdout.writeln(
      'The synced TN10 node serves the public Coinbase-lane proof RPC. No offer or transaction submitted.',
    );
  } finally {
    await node.close();
  }
}
