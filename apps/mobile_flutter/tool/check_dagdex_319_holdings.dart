import 'dart:convert';
import 'dart:io';

import '../lib/src/services/dagdex_tn10_catalog.dart';
import '../lib/src/services/dagdex_tn10_plan.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

Future<Map> read(HttpClient client, String path, [Map<String, String>? query]) async {
  final request = await client.getUrl(Uri.https('live.testnet.dagdex.org', path, query))
      .timeout(const Duration(seconds: 8));
  request.followRedirects = false;
  final response = await request.close().timeout(const Duration(seconds: 8));
  if (response.statusCode != 200) throw StateError('DagDex HTTP ${response.statusCode}');
  return jsonDecode(await response.transform(utf8.decoder).join()
      .timeout(const Duration(seconds: 8))) as Map;
}

Future<void> main(List<String> args) async {
  final fixtures = (jsonDecode(File(args.single).readAsStringSync()) as List).cast<Map>();
  final holders = <String>{};
  for (final fixture in fixtures) {
    for (final o in (fixture['live']['outputs'] as List).cast<Map>()) {
      final spk = o['script_public_key'] as String?;
      if (spk != null && RegExp(r'^20[0-9a-f]{64}ac$').hasMatch(spk)) {
        holders.add(spk.substring(2, 66));
      }
    }
  }
  final http = HttpClient()..connectionTimeout = const Duration(seconds: 5);
  final node = await OtsTn10Rpc.connect();
  try {
    final visible = <String>{};
    var count = 0;
    await node.requireSynced();
    final status = await read(http, '/v1/cells/status');
    final now = DateTime.now().millisecondsSinceEpoch;
    if (now - (status['updated_ms'] as int) > 120000 ||
        now - (status['complete_ms'] as int) > 900000 ||
        status['complete'] is! List) {
      throw StateError('DagDex cannot currently claim complete holdings.');
    }
    for (final owner in holders.take(8)) {
      final index = await read(http, '/v1/cells/owner', {'owner':'00$owner'});
      final candidates = <String,(String,String)>{};
      for (final c in (index['cells'] as List).whereType<Map>()) {
        final fam = c['fam'];
        if (!DagDexRoute.knownTokens.containsKey(fam) ||
            c['owner'] != '00$owner' || c['owner_scheme'] != '00' ||
            c['borrow_scheme'] != '00' || c['borrow_guard'] != '00'*32 ||
            c['extension_commitment'] != '00'*32) continue;
        final spk = DagDexPlan.script(DagDexPlan.tokenProgram(
          DagDexPlan.integer(c['amount_str']), owner, reserve: false));
        if (spk == c['script_hex']) {
          candidates[c['outpoint'] as String] = (fam as String, spk);
        }
        if (candidates.length == 32) break;
      }
      if (candidates.isEmpty) continue;
      final chain = (await node.loadCandidateUtxos(
        {for (final (_,spk) in candidates.values) DagDexPlan.addressFor(spk)},
      ) as List).cast<Map>();
      for (final r in chain) {
        final op = r['outpoint'] as Map, entry = r['utxoEntry'] as Map;
        final hint = candidates['${op['transactionId']}:${op['index']}'];
        if (hint != null && entry['covenantId'] == hint.$1 &&
            entry['scriptPublicKey'] == '0000${hint.$2}' && entry['isCoinbase'] == false) {
          visible.add(DagDexRoute.knownTokens[hint.$1]!.ticker);
          count++;
        }
      }
    }
    if (visible.isEmpty || count == 0) throw StateError('No confirmed nonzero sample');
    print('DagDex holdings: $count independently verified nonzero cells for ${visible.join(', ')}.');
  } finally {
    http.close(force: true);
    await node.close();
  }
}
