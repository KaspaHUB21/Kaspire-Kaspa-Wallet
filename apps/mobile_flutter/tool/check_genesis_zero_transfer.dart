import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_identity.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_payload.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_review.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_transfer_approval.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_transfer_draft.dart';
import 'package:pointycastle/digests/sha256.dart';

void check(bool pass, String label) {
  if (!pass) throw StateError(label);
}

void main(List<String> args) {
  final vectors = jsonDecode(File(args.single).readAsStringSync()) as Map;
  final groups = vectors['groups'] as Map;
  for (final launch in (vectors['chainIdentity'] as List).cast<Map>()) {
    final id = GenesisZeroIdentity.collectionId(
      outpointTxid: launch['o']['txid'] as String,
      outpointIndex: launch['o']['index'] as int,
      initialSompi: BigInt.parse(launch['v0'].toString()),
      rootHash: launch['root_hash'] as String,
    );
    check(id == launch['D'], 'collection ID vector');
  }
  final group = groups['tokenAndMint'] as Map;
  final maker = groups['protocol']['maker script hash'] as Map;
  final key = kaspaOwnerIdFromAddress(maker['address'] as String);
  final makerScript = '20' + key + 'ac';
  check(
    GenesisZeroIdentity.scriptHash(makerScript) == maker['hash'],
    'maker script vector',
  );
  final example = group['slot 7'] as Map;
  final src = example['state'] as String;
  const owner =
      '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
  const newOwner =
      'c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5';
  final state = '20' + owner + src.substring(66);
  final width = state.length ~/ 2;
  final itemState = GenesisZeroPayload.tokenState(state, width)!;
  final collectionId = (vectors['chainIdentity'] as List).first['D'] as String;
  final item = GenesisZeroObservedCoin(
    txid: '12' * 32,
    index: 1,
    amount: BigInt.from(110000000),
    bareScript: GenesisZeroIdentity.itemScript(state),
    blockDaaScore: BigInt.from(5),
    isCoinbase: false,
    covenantId: collectionId,
  );
  final payer = GenesisZeroObservedCoin(
    txid: '23' * 32,
    index: 2,
    amount: BigInt.from(100000000),
    bareScript: '20' + owner + 'ac',
    blockDaaScore: BigInt.from(6),
    isCoinbase: false,
    covenantId: null,
  );
  final certificate = GenesisZeroIdentity.slotCertificate(collectionId, 7);
  final mintPayload =
      GenesisZeroIdentity.hex(ascii.encode('{"t":"genesis0/nft/mint"}')) +
      'ab' * 32 +
      certificate +
      state;
  final mint = GenesisZeroPayload.mintClaim(mintPayload, width)!;
  check(
    GenesisZeroIdentity.matchesMintClaim(
      claim: mint,
      stateHex: state,
      authenticatedWidth: width,
      collectionId: collectionId,
      expectedTemplate: itemState.templateHash,
      actualItemScript: item.bareScript,
    ),
    'mint certificate and item locking script',
  );
  check(
    !GenesisZeroIdentity.matchesMintClaim(
      claim: mint,
      stateHex: state,
      authenticatedWidth: width,
      collectionId: '44' * 32,
      expectedTemplate: itemState.templateHash,
      actualItemScript: item.bareScript,
    ),
    'the same certificate cannot be used for a different collection ID',
  );
  GenesisZeroTransferDraft build({
    String receiver = newOwner,
    String network = 'testnet-10',
    BigInt? ceiling,
    String? makerOutput,
    bool ticket = false,
    bool pointChecked = true,
  }) => GenesisZeroTransferDraft.build(
    observedNetwork: network,
    requestId: 'aa' * 16,
    ownerKey: owner,
    recipientKey: receiver,
    collectionId: collectionId,
    flavor: ticket
        ? GenesisZeroTransferFlavor.ticket
        : GenesisZeroTransferFlavor.standard,
    itemState: state,
    authenticatedWidth: width,
    expectedTemplate: itemState.templateHash,
    pointChecked: pointChecked,
    measuredBudget: 26,
    item: item,
    payer: payer,
    makerScript: makerOutput ?? makerScript,
    networkFeeSompi: BigInt.from(12345),
    approvedFeeCeiling: ceiling ?? BigInt.from(20000),
  );
  final draft = build();
  for (final (ticket, fingerprint) in [
    (false, '7be495dcce31db76fa9382b7f60f5461fc132c6059e5ea0108271f408fe7d02b'),
    (true, '6408d367393a9a1804a15a5fd34d9e3fcf1d524e3b222deaf1995a427d104915'),
  ]) {
    final value = build(ticket: ticket);
    final body = value.review.transactionBody;
    final normalized = <String, Object?>{
      for (final field in [
        'version',
        'lockTime',
        'gas',
        'subnetworkId',
        'payloadHex',
      ])
        field: body[field],
      'inputs': [
        for (final row in (body['inputs']! as List).cast<Map>())
          {
            for (final field in ['txid', 'index', 'sequence', 'computeBudget'])
              field: row[field],
          },
      ],
      'outputs': body['outputs'],
      'itemWitnessTemplate': value.itemWitnessTemplate,
    };
    final encoded = Uint8List.fromList(utf8.encode(jsonEncode(normalized)));
    check(
      GenesisZeroIdentity.hex(SHA256Digest().process(encoded)) == fingerprint,
      'exact upstream unsigned ${ticket ? 'ticket' : 'NFT'} transfer',
    );
  }
  final outputs = (draft.review.transactionBody['outputs'] as List).cast<Map>();
  const newAmount = '79987655';
  check(
    draft.successorState == '20' + newOwner + state.substring(66) &&
        draft.review.feeSompi == BigInt.from(12345) &&
        outputs.length == 3 &&
        outputs[0]['covenant']['covenantId'] == collectionId &&
        outputs[0]['amount'] == item.amount.toString() &&
        outputs[0]['script'] ==
            GenesisZeroIdentity.itemScript(draft.successorState) &&
        outputs[1]['script'] == makerScript &&
        outputs[1]['amount'] == '20000000' &&
        outputs[2]['script'] == payer.bareScript &&
        outputs[2]['amount'] == newAmount,
    'unsigned transfer keeps covenant, item reserve and payer change',
  );
  check(
    draft.itemWitnessTemplate.startsWith(
          '41' + '00' * 65 + '04de5ac30f4d8021',
        ) &&
        draft.itemWitnessTemplate.endsWith(state),
    'exact transfer witness template',
  );
  void rejects(String name, void Function() action) {
    try {
      action();
    } on FormatException {
      return;
    }
    throw StateError('Accepted: $name');
  }

  rejects('wrong network', () => build(network: 'mainnet'));
  rejects('invalid receiver point', () => build(receiver: 'ff' * 32));
  rejects('wrong maker', () => build(makerOutput: payer.bareScript));
  rejects('over budget', () => build(ceiling: BigInt.from(12344)));
  rejects(
    'unsupported wide unchecked program',
    () => build(pointChecked: false),
  );
  final sender = kaspaAddressFromOwnerId(owner, prefix: 'kaspatest');
  final approval = GenesisZeroTransferApproval.prepare(
    draft: draft,
    observedNetwork: 'testnet-10',
    sender: sender,
    itemDigest: 'a1' * 32,
    payerDigest: 'b2' * 32,
    liveInputs: [item, payer],
  );
  final request = approval.nativeRequest;
  final nativeTx = jsonDecode(request['txJsonString']! as String) as Map;
  final ins = (nativeTx['inputs'] as List).cast<Map>();
  Map<String, Object?> mockSigned({
    int itemBudgetDelta = 0,
    String itemSighash = '01',
    String? itemTail,
  }) => {
    ...nativeTx,
    'inputs': [
      {
        ...ins[0],
        'computeBudget': (ins[0]['computeBudget'] as int) + itemBudgetDelta,
        'signatureScript':
            '41${'a3' * 64}$itemSighash${itemTail ?? draft.itemWitnessTemplate.substring(132)}',
      },
      {...ins[1], 'signatureScript': '41${'b4' * 64}01'},
    ],
  };
  approval.requireMatchingSignedBody(jsonEncode(mockSigned()));
  rejects(
    'budget altered in signed response',
    () => approval.requireMatchingSignedBody(
      jsonEncode(mockSigned(itemBudgetDelta: 1)),
    ),
  );
  rejects(
    'SIGHASH_ALL altered in signed response',
    () => approval.requireMatchingSignedBody(
      jsonEncode(mockSigned(itemSighash: '02')),
    ),
  );
  rejects(
    'covenant dispatch altered in signed response',
    () => approval.requireMatchingSignedBody(
      jsonEncode(
        mockSigned(itemTail: '00' + draft.itemWitnessTemplate.substring(134)),
      ),
    ),
  );
  check(
    ins[0]['utxo']['covenantId'] == collectionId &&
        ins[1]['utxo']['scriptPublicKey'] == '0000${payer.bareScript}' &&
        request['signInputs'] is List &&
        request['scripts'] is List,
    'expected native SafeJSON and selected witness roles',
  );
  final walletReview = <String, Object?>{
    'sender': sender,
    'profile': 'generic-pskt-v2',
    'version': 1,
    'selectedInputCount': 2,
    'finalFeeKnown': true,
    'feeSompi': 12345,
    'payloadHex': nativeTx['payload'],
    'reviewHash': 'c3' * 32,
    'inputs': [
      for (var i = 0; i < ins.length; i++)
        {
          'index': i,
          'outpoint': '${ins[i]['transactionId']}:${ins[i]['index']}',
          'amountSompi': ins[i]['utxo']['amount'],
          'scriptPublicKey': ins[i]['utxo']['scriptPublicKey'],
          'covenantId': ins[i]['utxo']['covenantId'],
          'selected': true,
          'sighashType': 1,
          'scriptAware': i == 0,
          'alreadySigned': false,
          'controlledByWallet': i == 1,
        },
    ],
    'outputs': [
      for (var i = 0; i < outputs.length; i++)
        {
          'index': i,
          'amountSompi': outputs[i]['amount'],
          'scriptPublicKey': '0000${outputs[i]['script']}',
          'covenantId': (outputs[i]['covenant'] as Map?)?['covenantId'],
          'signatureBound': true,
        },
    ],
  };
  String validate(
    Map<String, Object?> review, {
    String network = 'testnet-10',
  }) => approval.requireMatchingReview(
    native: review,
    currentNetwork: network,
    currentSender: sender,
  );
  check(validate(walletReview) == 'c3' * 32, 'matching wallet review');
  rejects(
    'network changed before approval',
    () => validate(walletReview, network: 'mainnet'),
  );
  rejects(
    'native fee changed before approval',
    () => validate({...walletReview, 'feeSompi': 12346}),
  );
  final reviewedOutputs = (walletReview['outputs']! as List).cast<Map>();
  rejects(
    'native NFT output changed before approval',
    () => validate({
      ...walletReview,
      'outputs': [
        {
          ...reviewedOutputs.first,
          'scriptPublicKey': '0000${payer.bareScript}',
        },
        ...reviewedOutputs.skip(1),
      ],
    }),
  );
  stdout.writeln(
    'Genesis Zero: launch identity, mint identity, exact NFT and ticket '
    'transfer reference parity and simulated wallet review checks passed.',
  );
}
