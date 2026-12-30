import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_payer_approval.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_review.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';

void main() {
  const tn10 = GenesisZeroReview.network;
  final owner = '12' * 32;
  final sender = kaspaAddressFromOwnerId(owner, prefix: 'kaspatest');
  final collection = '34' * 32;
  final counter = 'aa20${'a1' * 32}87';
  final coins = [
    GenesisZeroObservedCoin(
      txid: '22' * 32,
      index: 0,
      amount: BigInt.from(1000),
      bareScript: counter,
      blockDaaScore: BigInt.from(100),
      isCoinbase: false,
      covenantId: collection,
    ),
    GenesisZeroObservedCoin(
      txid: '33' * 32,
      index: 1,
      amount: BigInt.from(2000),
      bareScript: '20${owner}ac',
      blockDaaScore: BigInt.from(101),
      isCoinbase: false,
      covenantId: null,
    ),
  ];
  final plan = GenesisZeroReview.parse(
    {
      'protocol': GenesisZeroReview.protocol,
      'requestId': '12' * 16,
      'networkId': tn10,
      'signerXOnly': owner,
      'operation': 'mint',
      'inputIndices': [1],
      'covenantInputIndices': <int>[],
      'body': {
        'version': 1,
        'lockTime': '0',
        'gas': '0',
        'subnetworkId': '00' * 20,
        'payloadHex': '7b7d',
        'inputs': [
          for (final c in coins)
            {
              'txid': c.txid,
              'index': c.index,
              'sequence': '0',
              'sigOpCount': 0,
              'computeBudget': 20,
              'signatureScript': '',
              'coin': {
                'amount': c.amount.toString(),
                'script': c.bareScript,
                'blockDaaScore': c.blockDaaScore.toString(),
                'isCoinbase': false,
                'covenantId': c.covenantId,
              },
            },
        ],
        'outputs': [
          {
            'amount': '950',
            'script': counter,
            'covenant': {'authorizingInput': 0, 'covenantId': collection},
          },
          {
            'amount': '100',
            'script': 'aa20${'f2' * 32}87',
            'covenant': {'authorizingInput': 0, 'covenantId': collection},
          },
          {'amount': '1800', 'script': '20${owner}ac', 'covenant': null},
        ],
      },
    },
    activeNetwork: tn10,
    expectedSigner: owner,
  );
  final approval = GenesisZeroPayerApproval.prepare(
    localPlan: plan,
    observedNetwork: tn10,
    sender: sender,
    covenantWitnesses: const {0: '510151'},
    liveInputs: coins,
  );

  test('only the exact ordinary payer slot is selected', () {
    final request = approval.nativeRequest;
    expect(request['signInputs'], [
      {'index': 1, 'sighashType': 1},
    ]);
    final tx = jsonDecode(request['txJsonString'] as String) as Map;
    expect(tx['inputs'][0]['signatureScript'], '510151');
    expect(tx['inputs'][1]['signatureScript'], isEmpty);
    expect(
      () => GenesisZeroPayerApproval.prepare(
        localPlan: plan,
        observedNetwork: tn10,
        sender: sender,
        covenantWitnesses: const {1: '510151'},
        liveInputs: coins,
      ),
      throwsFormatException,
    );
  });

  test('decline or a stale wallet cannot reach the signer', () async {
    final core = _Signer();
    var network = tn10;
    Future<String?> run(Future<bool> Function(Map<String, Object?>) review) =>
        approval.approve(
          security: core,
          current: () => true,
          currentNetwork: () => network,
          currentSender: () => sender,
          readLive: () async => coins,
          confirmExplicitReview: review,
        );
    expect(await run((_) async => false), isNull);
    await expectLater(
      run((_) async {
        network = 'mainnet';
        return true;
      }),
      throwsFormatException,
    );
    expect(core.signCalls, 0);
  });

  test(
    'keeps the unsigned covenant witness byte for byte after wallet signing',
    () async {
      final core = _Signer();
      Future<String?> run() => approval.approve(
        security: core,
        current: () => true,
        currentNetwork: () => tn10,
        currentSender: () => sender,
        readLive: () async => coins,
        confirmExplicitReview: (_) async => true,
      );
      expect(await run(), isNotNull);
      core.changeWitness = true;
      await expectLater(run(), throwsFormatException);
    },
  );
}

class _Signer extends NativeSecurity {
  int signCalls = 0;
  bool changeWitness = false;
  static final _id = 'a4' * 32;
  static final _hash = 'a7' * 32;

  @override
  Future<Map<String, Object?>> preparePskt(
    Map<String, Object?> request, {
    bool kaspacomReview = false,
  }) async {
    final tx = (jsonDecode(request['txJsonString']! as String) as Map)
        .cast<String, Object?>();
    final inputs = (tx['inputs']! as List).cast<Map>();
    final outputs = (tx['outputs']! as List).cast<Map>();
    return {
      'transactionId': _id,
      'reviewHash': _hash,
      'sender': request['sender'],
      'profile': 'generic-pskt-v2',
      'version': 1,
      'selectedInputCount': 1,
      'finalFeeKnown': true,
      'feeSompi': 150,
      'payloadHex': tx['payload'],
      'inputs': [
        for (var i = 0; i < inputs.length; i++)
          {
            'index': i,
            'outpoint': '${inputs[i]['transactionId']}:${inputs[i]['index']}',
            'amountSompi': inputs[i]['utxo']['amount'],
            'scriptPublicKey': inputs[i]['utxo']['scriptPublicKey'],
            'covenantId': inputs[i]['utxo']['covenantId'],
            'selected': i == 1,
            'controlledByWallet': i == 1,
            'alreadySigned': i == 0,
            'sighashType': i == 1 ? 1 : null,
            'scriptAware': false,
          },
      ],
      'outputs': [
        for (var i = 0; i < outputs.length; i++)
          {
            'index': i,
            'amountSompi': outputs[i]['value'],
            'scriptPublicKey': outputs[i]['scriptPublicKey'],
            'covenantId': outputs[i]['covenant']?['covenantId'],
            'signatureBound': true,
          },
      ],
    };
  }

  @override
  Future<Map<String, Object?>> signPsktGuarded(
    Map<String, Object?> request,
    String reviewHash, {
    required bool Function() stillCurrent,
  }) async {
    expect(stillCurrent(), isTrue);
    signCalls++;
    final tx = jsonDecode(request['txJsonString']! as String) as Map;
    tx['inputs'][1]['signatureScript'] = '41${'a2' * 64}01';
    if (changeWitness) tx['inputs'][0]['signatureScript'] = '52';
    return {
      'transactionId': _id,
      'reviewHash': _hash,
      'signedInputIndexes': [1],
      'signedTxJson': jsonEncode(tx),
    };
  }
}
