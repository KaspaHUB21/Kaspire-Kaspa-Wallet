import 'dart:convert';
import 'dart:io';

import '../lib/src/kaspa_address.dart';
import '../lib/src/services/genesis_zero_listed_approval.dart';
import '../lib/src/services/genesis_zero_market_approval.dart';
import '../lib/src/services/genesis_zero_review.dart';

void check(bool value) {
  if (!value) throw StateError('Genesis Zero market approval mismatch.');
}

void refused(void Function() run) {
  try { run(); } on FormatException { return; }
  throw StateError('Altered market packet was not refused.');
}

void main(List<String> args) {
  const prefix = 'SYNTHETIC_GZ_ACTION_PACKET ';
  var count = 0;
  final routes = <String>{};
  for (final line in File(args.single).readAsLinesSync().where((s) => s.startsWith(prefix))) {
    final packet = jsonDecode(line.substring(prefix.length)) as Map;
    final action = packet['action'] as String;
    final tx = packet['tx'] as Map;
    final inputs = (tx['inputs'] as List).cast<Map>();
    final outputs = (tx['outputs'] as List).cast<Map>();
    final original = inputs.where((i) => i['utxo']['covenantId'] == null).firstOrNull;
    final payerKey = original == null ? null : (original['utxo']['scriptPublicKey'] as String).substring(6,70);
    final actor = kaspaAddressFromOwnerId(payerKey ??
      '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', prefix:'kaspatest');
    final draft = GenesisZeroMarketApproval(action, actor, packet);
    final live = [
      for (final row in inputs)
        GenesisZeroObservedCoin(txid:row['transactionId'] as String, index:row['index'] as int,
          amount:BigInt.parse(row['utxo']['amount'] as String),
          bareScript:(row['utxo']['scriptPublicKey'] as String).substring(4),
          blockDaaScore:BigInt.parse(row['utxo']['blockDaaScore'] as String),
          isCoinbase:false, covenantId:row['utxo']['covenantId'] as String?),
    ];
    draft.matchInputs(live);
    refused(() => draft.matchInputs(live.skip(1).toList()));
    final chosen = draft.slots.map((s) => s['index'] as int).toList();
    String verified;
    if (draft.requiresSignature) {
      final review = {
        'reviewHash':'be' * 32, 'transactionId':draft.txid, 'sender':actor,
        'profile':'generic-pskt-v2', 'version':1, 'selectedInputCount':chosen.length, 'finalFeeKnown':true,
        'payloadHex':tx['payload'], 'feeSompi':draft.fee.toString(),
        'inputs':[
          for (final (i,input) in inputs.indexed) {
            'index':i, 'outpoint':"${input['transactionId']}:${input['index']}",
            'scriptPublicKey':input['utxo']['scriptPublicKey'], 'covenantId':input['utxo']['covenantId'],
            'amountSompi':input['utxo']['amount'], 'selected':chosen.contains(i),
            'scriptAware':chosen.contains(i) && input['utxo']['covenantId'] != null,
            'alreadySigned':!chosen.contains(i),'sighashType':chosen.contains(i) ? 1 : null,
          },
        ],
        'outputs':[
          for (final (i,out) in outputs.indexed) {
            'index':i,'signatureBound':true, 'scriptPublicKey':out['scriptPublicKey'],
            'covenantId':(out['covenant'] as Map?)?['covenantId'],'amountSompi':out['value'],
          },
        ],
      };
      final hash = draft.requireNativeReview(review);
      refused(() => draft.requireNativeReview({...review, 'feeSompi': (draft.fee+1).toString()}));
      for (final slot in draft.slots) {
        final at = (slot['at'] as int) * 2;
        inputs[slot['index']]['signatureScript'] = (slot['template'] as String).replaceRange(at, at+128, 'ab' * 64);
      }
      final signed = {
        'reviewHash':hash, 'transactionId':draft.txid, 'signedInputIndexes':chosen,'signedTxJson':jsonEncode(tx),
      };
      verified = draft.requireSigned(signed,hash);
      outputs.last['value'] = (int.parse(outputs.last['value'] as String)+1).toString();
      refused(() => draft.requireSigned({...signed,'signedTxJson':jsonEncode(tx)},hash));
    } else {
      check(action == 'settle' && chosen.isEmpty);
      verified = draft.permissionlessBody;
    }
    final rpc = jsonDecode(GenesisZeroListedApproval.rpcSubmission(verified)) as Map;
    check(rpc['allowOrphan'] == false && rpc['transaction']['version'] == 1 &&
      rpc['transaction']['inputs'].length == inputs.length);
    count++;
    routes.add(action);
  }
  check(count >= 21 && routes.length == 12);
  stdout.writeln('Verified $count Android review packets across ${routes.length} market actions; tampered fees, funding and outputs refused.');
}
