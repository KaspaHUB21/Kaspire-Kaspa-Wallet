import 'dart:convert';
import 'dart:io';

import '../lib/src/services/dagdex_tn10_plan.dart';
import '../lib/src/services/dagdex_tn10_catalog.dart';

void check(bool valid, String what) {
  if (!valid) throw StateError(what);
}

DagDexCoin coin(Map row) {
  final s = (row['spk'] as String).substring(4);
  return DagDexCoin(
    row['txid'] as String,
    row['index'] as int,
    row['amount'] as int,
    s,
    row['covid'] as String?,
    row['daa'] as int,
    s.startsWith('aa20') ? DagDexPlan.addressFor(s) : '',
  );
}

void main(List<String> args) {
  final j = jsonDecode(File(args[0]).readAsStringSync()) as Map;
  final tx = jsonDecode(File(args[1]).readAsStringSync()) as Map;
  final pool = coin(j['pool']['coin'] as Map);
  final route = DagDexRoute.routes.first;
  final plan = DagDexPlan(route);
  final state = plan.readPool(tx, pool.index);
  final reference = j['pool']['state'] as Map;
  check(
    jsonEncode(state.state(route)) == jsonEncode(reference),
    'On-chain pool replay differed',
  );
  final all = [];
  final signed = args.length == 3
      ? File(args[2]).readAsLinesSync()
          .where((r) => r.startsWith('DAGDEX_SIGNED_FIXTURE '))
          .map((r) => jsonDecode(r.substring(22)) as Map)
          .toList()
      : null;
  for (final side in ['buy', 'sell']) {
    final buy = side == 'buy';
    final ref = j[side] as Map;
    final body = jsonDecode(ref['safe_json'] as String) as Map;
    DagDexDraft make({bool reference = false}) => plan.build(
      state: state,
      pool: pool,
      reserve: coin(j['reserve']['coin'] as Map),
      payer: coin(j['payer'] as Map),
      sender: j['address'] as String,
      buy: buy,
      amount: buy ? 1000000000 : 30000000000,
      slipBps: 100,
      feeRate: 1,
      holder: coin(j['token']['coin'] as Map),
      holderAmount: 50000000000,
      referenceFee: reference ? ref['fee'] as int : null,
    );
    final test = make(reference: true);
    check(test.body['payload'] == body['payload'], '$side: hints differ');
    final expectedInputs = (body['inputs'] as List).cast<Map>();
    final actualInputs = (test.body['inputs'] as List).cast<Map>();
    for (var i = 0; i < actualInputs.length; i++) {
      final a = actualInputs[i], e = expectedInputs[i];
      check(
        a['transactionId'] == e['transactionId'] &&
            a['index'] == e['index'] &&
            a['computeBudget'] == e['computeBudget'],
        '$side input differs at $i',
      );
      if (buy || i != 2) {
        check(
          a['signatureScript'] == e['signatureScript'],
          '$side witness differs at $i',
        );
      }
    }
    check(
      jsonEncode(test.body['outputs']) == jsonEncode(body['outputs']),
      '$side: outputs differ',
    );
    final real = make();
    if (signed != null) {
      final row = signed.singleWhere((r) => r['action'] == side);
      final id = row['id'] as String;
      final reviewHash = 'ab' * 32;
      final response = <String,Object?>{
        'signedTxJson':jsonEncode(row['safe']),
        'transactionId':id,'reviewHash':reviewHash,
      };
      final verified = jsonDecode(real.verifySigned(response,id,reviewHash)) as Map;
      check(verified['id']==id,'Signed envelope lost txid');
      (row['safe']['outputs'][0] as Map)['value']='1';
      try {
        real.verifySigned({...response,'signedTxJson':jsonEncode(row['safe'])},id,reviewHash);
        throw StateError('Mutated DagDex body was accepted.');
      } on FormatException {
        stderr.writeln('DagDex signed envelope $side: native packet accepted, modified payout rejected.');
      }
    }
    all.add({
      'action': side,
      'tx': real.body,
      'request': real.request,
      'expectedFee': real.networkFee,
      'referenceCovenantInputs': ref['covenant_inputs'],
    });
    stderr.writeln(
      'DagDex $side: on-chain replay, exact reference outputs and covenant witnesses, wallet fee, and KIP-9 mass prepared.',
    );
  }
  stdout.writeln(jsonEncode(all));
}
