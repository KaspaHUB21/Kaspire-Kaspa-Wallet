import 'dart:convert';
import 'dart:io';

import '../lib/src/kaspa_address.dart';
import '../lib/src/services/dagdex_tn10_catalog.dart';
import '../lib/src/services/dagdex_tn10_plan.dart';

void main(List<String> args) {
  final fixtures = (jsonDecode(File(args[0]).readAsStringSync()) as List)
      .cast<Map>();
  final signed = File(args[1])
      .readAsLinesSync()
      .where((r) => r.startsWith('DAGDEX_SIGNED_FIXTURE '))
      .map((r) => jsonDecode(r.substring(22)) as Map)
      .toList();
  var checked = 0;
  for (final fixture in fixtures) {
    final token = fixture['reserve']['coin']['covid'] as String;
    final route = DagDexRoute.byToken[token]!;
    final plan = DagDexPlan(route);
    final address = fixture['address'] as String;
    final owner = kaspaOwnerIdFromAddress(address)!;
    for (final buy in [true, false]) {
      final row = signed[checked];
      final outputs = (row['safe']['outputs'] as List).cast<Map>();
      final inputs = (row['safe']['inputs'] as List).cast<Map>();
      final source = [
        fixture['pool']['coin'],
        fixture['reserve']['coin'],
        if (!buy) fixture['holder']['coin'],
        fixture['payer'],
      ];
      final tx = <String, Object?>{
        'version': 1,
        'is_accepted': true,
        'transaction_id': row['id'],
        'payload': row['safe']['payload'],
        'inputs': [
          for (final (i, input) in inputs.indexed)
            {
              'index': i,
              'covenant_id': source[i]['covid'],
              'signature_script': input['signatureScript'],
              'previous_outpoint_address': i == inputs.length - 1
                  ? address
                  : null,
              'previous_outpoint_amount': source[i]['amount'],
            },
        ],
        'outputs': [
          for (final (i, out) in outputs.indexed)
            {
              'index': i,
              'covenant_id': (out['covenant'] as Map?)?['covenantId'],
              'covenant_authorizing_input':
                  (out['covenant'] as Map?)?['authorizingInput'],
              'amount': out['value'],
              'script_public_key': (out['scriptPublicKey'] as String).substring(
                4,
              ),
            },
        ],
      };
      final receipt = plan.tradeFromHistory(tx, owner, address);
      if (receipt == null ||
          receipt.buy != buy ||
          (buy
              ? receipt.kas != fixture['buyAmount']
              : receipt.tokens.toString() != fixture['sellAmount'])) {
        throw StateError(
          'Trade receipt did not match ${route.token.ticker} $buy',
        );
      }
      if (plan.tradeFromHistory(
                {...tx, 'is_accepted': false},
                owner,
                address,
              ) !=
              null ||
          plan.tradeFromHistory(tx, owner, 'not-the-funding-wallet') != null) {
        throw StateError(
          'Unconfirmed or unrelated transaction entered Activity.',
        );
      }
      print(
        'DagDex activity ${route.token.ticker} ${buy ? 'buy' : 'sell'}: wallet amounts and acceptance filter verified.',
      );
      checked++;
    }
  }
}
