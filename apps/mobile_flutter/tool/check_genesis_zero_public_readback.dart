import 'dart:io';

import '../lib/src/services/genesis_zero_chain_readback.dart';
import '../lib/src/services/genesis_zero_collection_source.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

/// Read-only product smoke test. Never loads a wallet or submits a transaction.
Future<void> main(List<String> args) async {
  final collectionMode = args.firstOrNull == '--collection';
  final cellsMode = args.firstOrNull == '--collection-cells';
  final marketMode = args.firstOrNull == '--market-outputs';
  final ids = collectionMode || cellsMode || marketMode
      ? args.skip(1).toList(growable: false)
      : args;
  if (ids.isEmpty ||
      ids.length > 4 ||
      ids.any((id) => !GenesisZeroTn10Source.validId(id))) {
    throw ArgumentError('Provide one to four public TN10 transaction IDs.');
  }
  final history = GenesisZeroTn10Source();
  final rpc = await OtsTn10Rpc.connect();
  try {
    final chain = GenesisZeroChainReadback(rpc);
    for (final id in ids) {
      if (marketMode) {
        final observation = await history.lookup(id);
        if (observation.payload.marketTerms == null || !observation.accepted) {
          throw StateError(
            'Expected accepted Genesis Zero marketplace transaction.',
          );
        }
        final tx = await history.readTransaction(id);
        final outputs = (tx['outputs'] as List).cast<Map>();
        final covenant = outputs.first['covenant_id'] as String;
        final candidates = [
          for (final row in outputs)
            if (row['covenant_id'] == covenant &&
                row['covenant_authorizing_input'] == 0 &&
                RegExp(r'^aa20[0-9a-f]{64}87$')
                    .hasMatch(row['script_public_key'].toString()))
              GenesisZeroPublicCell(
                txid: id,
                index: row['index'] as int,
                covenant: covenant,
                script: row['script_public_key'] as String,
                sompi: BigInt.parse(row['amount'].toString()),
              ),
        ];
        if (candidates.isEmpty || candidates.length > 32) {
          throw StateError('Expected bounded market output group.');
        }
        final rows = await rpc.loadCandidateUtxos(
          candidates.map((c) => c.address).toSet(),
        );
        if (rows is! List) throw StateError('No node UTXO view.');
        final present = candidates
            .where(
              (o) => GenesisZeroChainReadback.matchesLiveCellResponse(
                o,
                rows
                    .where((row) => row is Map && row['address'] == o.address)
                    .toList(growable: false),
              ),
            )
            .length;
        stdout.writeln(
          'TN10 ${observation.payload.tag}: $present/${candidates.length} original covenant outputs match. No inference about successor listings.',
        );
        continue;
      }
      if (cellsMode) {
        final c = await GenesisZeroCollectionSource(history).lookup(id);
        final tx = await history.readTransaction(id);
        final outputs = (tx['outputs'] as List).cast<Map>();
        final candidates = outputs
            .where((o) => o['covenant_id'] == c.collectionId)
            .take(4);
        for (final output in candidates) {
          final cell = GenesisZeroPublicCell(
            txid: id,
            index: int.parse(output['index'].toString()),
            covenant: c.collectionId,
            script: output['script_public_key'] as String,
            sompi: BigInt.parse(output['amount'].toString()),
          );
          final seen = await chain.matchesLiveCell(
            cell: cell,
            current: () => true,
          );
          stdout.writeln(
            'TN10 BIND output ${cell.index}: ${seen ? 'exact live UTXO confirmed' : 'not in this UTXO view'}',
          );
        }
        continue;
      }
      if (collectionMode) {
        final c = await GenesisZeroCollectionSource(history).lookup(id);
        final initBlock = c.initAcceptingBlockHint;
        final bindBlock = c.bindAcceptingBlockHint;
        if (initBlock == null || bindBlock == null) {
          throw StateError(
            'Public history has no launch acceptance references.',
          );
        }
        await chain.confirm(
          txid: c.initId,
          acceptingBlock: initBlock,
          current: () => true,
        );
        await chain.confirm(
          txid: c.bindId,
          acceptingBlock: bindBlock,
          current: () => true,
        );
        stdout.writeln(
          'TN10 node confirmed INIT and BIND IDs for ${c.collectionId}.',
        );
        continue;
      }
      final tx = await history.readTransaction(id);
      final accepting = tx['accepting_block_hash'];
      if (tx['is_accepted'] != true || accepting is! String) {
        throw StateError('Public history has no acceptance reference.');
      }
      final read = await chain.confirm(
        txid: id,
        acceptingBlock: accepting,
        current: () => true,
      );
      final observation = await history.lookup(id);
      stdout.writeln(
        'TN10 node confirmed ${observation.payload.tag}: '
        '${read.transactionId} at DAA ${read.daaScore}',
      );
    }
  } finally {
    await rpc.close();
  }
}
