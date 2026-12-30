import 'dart:convert';
import 'dart:io';

import '../lib/src/services/dagdex_tn10_catalog.dart';
import '../lib/src/services/dagdex_tn10_plan.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

/// Read-only check of the public pool + reserve set against a synced TN10 node.
Future<void> main(List<String> args) async {
  final fixtures = (jsonDecode(File(args.single).readAsStringSync()) as List)
      .cast<Map>();
  final node = await OtsTn10Rpc.connect();
  try {
    await node.requireSynced();
    final Map<(String, int), (DagDexCoin, String)> expected = {};
    for (final fixture in fixtures) {
      final tx = fixture['live'] as Map;
      final pool = fixture['pool']['coin'] as Map;
      final reserve = fixture['reserve']['coin'] as Map;
      final route = DagDexRoute.byToken[reserve['covid']]!;
      final plan = DagDexPlan(route);
      final tip = plan.readPool(tx, pool['index'] as int);
      final spks = [
        DagDexPlan.script(plan.poolProgram(tip)),
        DagDexPlan.script(
          DagDexPlan.tokenProgram(tip.reserve, route.pool, reserve: true),
        ),
      ];
      for (final (i, coin) in [pool, reserve].indexed) {
        final spk = spks[i], txid = coin['txid'] as String;
        if (coin['spk'] != '0000$spk' || tx['transaction_id'] != txid) {
          throw StateError('DagDex local program or outpoint mismatch');
        }
        final addr = DagDexPlan.addressFor(spk);
        final index = coin['index'] as int;
        expected[(txid, index)] = (
          DagDexCoin(
            txid,
            index,
            coin['amount'] as int,
            spk,
            coin['covid'] as String,
            coin['daa'] as int,
            addr,
          ),
          route.token.ticker,
        );
      }
    }
    final rows = (await node.loadCandidateUtxos({
      for (final (coin, _) in expected.values) coin.address,
    }) as List).cast<Map>();
    for (final (coin, ticker) in expected.values) {
      final matches = rows.where((row) {
        final op = row['outpoint'] as Map;
        final data = row['utxoEntry'] as Map;
        return op['transactionId'] == coin.txid &&
            op['index'] == coin.index &&
            data['covenantId'] == coin.covenant &&
            data['amount'].toString() == coin.value.toString() &&
            data['isCoinbase'] == false &&
            data['scriptPublicKey'] == '0000${coin.spk}';
      });
      if (matches.length != 1)
        throw StateError('$ticker live output not verified');
    }
    for (final ticker in expected.values.map((r) => r.$2).toSet()) {
      print(
        'DagDex TN10: $ticker pool and reserve match independent live UTXOs.',
      );
    }
  } finally {
    await node.close();
  }
}
