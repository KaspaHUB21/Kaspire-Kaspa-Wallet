import 'dart:convert';
import 'dart:io';

import '../lib/src/services/dagdex_tn10_catalog.dart';
import '../lib/src/services/dagdex_tn10_plan.dart';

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
  final rows = (jsonDecode(File(args[0]).readAsStringSync()) as List)
      .cast<Map>();
  check(
    rows.length == DagDexRoute.routes.length,
    'Every packaged route needs a fixture',
  );
  final signed = args.length == 2
      ? File(args[1])
            .readAsLinesSync()
            .where((r) => r.startsWith('DAGDEX_SIGNED_FIXTURE '))
            .map((r) => jsonDecode(r.substring(22)) as Map)
            .toList()
      : null;
  final covered = <String>{};
  final all = [];
  for (final j in rows) {
    final token = j['reserve']['coin']['covid'] as String;
    final route = DagDexRoute.byToken[token]!;
    final label = route.token.ticker;
    check(covered.add(token), 'Duplicate pool');
    final plan = DagDexPlan(route);
    final pool = coin(j['pool']['coin'] as Map);
    final state = plan.readPool(j['live'] as Map, pool.index);
    final reference = j['pool']['state'] as Map;
    check(
      jsonEncode(state.state(route)) == jsonEncode(reference),
      '$label pool replay differed',
    );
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
        amount: buy
            ? j['buyAmount'] as int
            : int.parse(j['sellAmount'] as String),
        slipBps: 100,
        feeRate: 1,
        holder: coin(j['holder']['coin'] as Map),
        holderAmount: int.parse(j['holder']['state']['amount'] as String),
        referenceFee: reference ? ref['fee'] as int : null,
      );
      final test = make(reference: true);
      check(
        test.body['payload'] == body['payload'],
        '$label $side hints differ',
      );
      final expectedInputs = (body['inputs'] as List).cast<Map>();
      final actualInputs = (test.body['inputs'] as List).cast<Map>();
      for (var i = 0; i < actualInputs.length; i++) {
        final a = actualInputs[i], e = expectedInputs[i];
        check(
          a['transactionId'] == e['transactionId'] &&
              a['index'] == e['index'] &&
              a['computeBudget'] == e['computeBudget'],
          '$label $side input differs at $i',
        );
        if (buy || i != 2) {
          check(
            a['signatureScript'] == e['signatureScript'],
            '$label $side witness differs at $i',
          );
        }
      }
      check(
        jsonEncode(test.body['outputs']) == jsonEncode(body['outputs']),
        '$label $side outputs differ',
      );
      final real = make();
      if (signed != null) {
        final row = signed[all.length];
        final id = row['id'] as String;
        const dummy =
            'abababababababababababababababababababababababababababababababab';
        final response = <String, Object?>{
          'signedTxJson': jsonEncode(row['safe']),
          'transactionId': id,
          'reviewHash': dummy,
        };
        check(
          (jsonDecode(real.verifySigned(response, id, dummy)) as Map)['id'] ==
              id,
          'Signed envelope lost txid',
        );
        (row['safe']['outputs'][0] as Map)['value'] = '1';
        try {
          real.verifySigned(
            {...response, 'signedTxJson': jsonEncode(row['safe'])},
            id,
            dummy,
          );
          throw StateError('Mutated DagDex body was accepted.');
        } on FormatException {
          stderr.writeln(
            'DagDex signed envelope $label $side: native packet accepted, modified payout rejected.',
          );
        }
      }
      all.add({
        'action': side,
        'ticker': label,
        'tx': real.body,
        'request': real.request,
        'expectedFee': real.networkFee,
        'referenceCovenantInputs': ref['covenant_inputs'],
      });
      stderr.writeln(
        'DagDex $label $side: exact reference outputs and witnesses.',
      );
    }
  }
  stdout.writeln(jsonEncode(all));
}
