import 'dart:convert';
import 'dart:io';

import '../lib/src/kaspa_address.dart';
import '../lib/src/services/genesis_zero_listed_approval.dart';
import '../lib/src/services/genesis_zero_review.dart';

void check(bool condition) {
  if (!condition) throw StateError('Genesis Zero listed approval differs.');
}

void refused(void Function() run) {
  try { run(); } on FormatException { return; }
  throw StateError('An altered listed acceptance was not refused.');
}

void main(List<String> args) {
  final prefix = 'SYNTHETIC_GZ_ENGINE_VECTOR ';
  var count = 0;
  for (final line in File(args.single).readAsLinesSync()) {
    if (!line.startsWith(prefix)) continue;
    final row = jsonDecode(line.substring(prefix.length)) as Map;
    final packet = row['prepared'];
    if (packet is! Map) continue;
    final actor = kaspaAddressFromOwnerId(
      '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', prefix: 'kaspatest',
    );
    final approval = GenesisZeroListedApproval(actor, packet);
    final tx = approval.transaction;
    final inputs = (tx['inputs'] as List).cast<Map>();
    final outputs = (tx['outputs'] as List).cast<Map>();
    final live = [
      for (final input in inputs)
        GenesisZeroObservedCoin(txid: input['transactionId'] as String, index: input['index'] as int,
          amount: BigInt.parse(input['utxo']['amount'] as String),
          bareScript: (input['utxo']['scriptPublicKey'] as String).substring(4),
          blockDaaScore: BigInt.parse(input['utxo']['blockDaaScore'] as String),
          isCoinbase: false, covenantId: input['utxo']['covenantId'] as String),
    ];
    approval.matchInputs(live);
    refused(() => approval.matchInputs(live.sublist(1)));
    final review = <String, Object?>{
      'reviewHash': '33' * 32, 'transactionId': approval.txid, 'sender': actor,
      'profile': 'generic-pskt-v2', 'version': 1, 'selectedInputCount': 1, 'finalFeeKnown': true,
      'payloadHex': tx['payload'], 'feeSompi': approval.fee.toString(),
      'inputs': [
        for (final (i, input) in inputs.indexed) {
          'index': i, 'outpoint': "${input['transactionId']}:${input['index']}",
          'scriptPublicKey': input['utxo']['scriptPublicKey'], 'covenantId': input['utxo']['covenantId'],
          'amountSompi': input['utxo']['amount'], 'selected': i == 0, 'scriptAware': i == 0,
          'alreadySigned': i != 0, 'sighashType': i == 0 ? 1 : null,
        },
      ],
      'outputs': [
        for (final (i, output) in outputs.indexed) {
          'index': i, 'signatureBound': true, 'scriptPublicKey': output['scriptPublicKey'],
          'covenantId': (output['covenant'] as Map?)?['covenantId'], 'amountSompi': output['value'],
        },
      ],
    };
    final hash = approval.requireNativeReview(review);
    refused(() => approval.requireNativeReview({...review, 'feeSompi': '1'}));
    final template = packet['itemWitness'] as String, offset = (packet['signatureOffset'] as int) * 2;
    // Test only the Dart boundary here. The exact packet separately runs
    // through the real native Script Engine with a fixture Schnorr signature.
    final witness = template.replaceRange(offset, offset + 128, 'aa' * 64);
    inputs.first['signatureScript'] = witness;
    final result = {
      'reviewHash': hash, 'transactionId': approval.txid,
      'signedInputIndexes': [0], 'signedTxJson': jsonEncode(tx),
    };
    final exact = approval.requireExactSignature(result, hash);
    final wire = jsonDecode(GenesisZeroListedApproval.rpcSubmission(exact));
    check(wire['allowOrphan'] == false);
    check(wire['transaction']['storageMass'] == int.parse(tx['storageMass'] as String));
    check(wire['transaction']['inputs'][0]['signatureScript'] == witness);
    check(wire['transaction']['outputs'][0]['covenant'] != null);
    inputs.first['signatureScript'] = '00' + witness.substring(2);
    refused(() => approval.requireExactSignature({...result, 'signedTxJson': jsonEncode(tx)}, hash));
    inputs.first['signatureScript'] = witness;
    inputs.last['computeBudget'] = (inputs.last['computeBudget'] as int) + 1;
    refused(() => approval.requireExactSignature({...result, 'signedTxJson': jsonEncode(tx)}, hash));
    count++;
  }
  check(count == 3);
  stdout.writeln('Three listed acceptance packets: exact review and RPC projection accepted; stale inputs, modified fee, witness and budget refused.');
}
