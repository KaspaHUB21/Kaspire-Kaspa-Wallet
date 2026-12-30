import 'dart:convert';
import 'dart:typed_data';

import 'package:pointycastle/ecc/curves/secp256k1.dart';

import 'genesis_zero_identity.dart';
import 'genesis_zero_payload.dart';
import 'genesis_zero_review.dart';

enum GenesisZeroTransferFlavor { standard, ticket }

/// Unsigned family TRANSFER body. Collection identity, program, flavor and
/// budget must come from the verified family plan, not transaction metadata.
/// This does not resolve those facts or provide a live signing route.
final class GenesisZeroTransferDraft {
  const GenesisZeroTransferDraft._(
    this.review,
    this.successorState,
    this.itemWitnessTemplate,
  );
  final GenesisZeroReview review;
  final String successorState;

  /// Complete item witness except for the zeroed signature and sighash bytes.
  /// The native verifier must check the template and all inputs before signing.
  final String itemWitnessTemplate;

  static const _makerHash =
      'bee1f201c2dff84646af31f3dca726ad6fe58c1dd5be45ddae192d58a4d19a24';
  static final _beaconAmount = BigInt.from(20000000);
  static const _selector = '04de5ac30f';

  static GenesisZeroTransferDraft build({
    required String observedNetwork,
    required String requestId,
    required String ownerKey,
    required String recipientKey,
    required String collectionId,
    required GenesisZeroTransferFlavor flavor,
    required String itemState,
    required int authenticatedWidth,
    required String expectedTemplate,
    required bool pointChecked,
    required int measuredBudget,
    required GenesisZeroObservedCoin item,
    required GenesisZeroObservedCoin payer,
    required String makerScript,
    required BigInt networkFeeSompi,
    required BigInt approvedFeeCeiling,
  }) {
    final budget = switch ((pointChecked, authenticatedWidth)) {
      (false, 3776) => 13,
      (true, 3776) => 23,
      (true, 8576) => 26,
      (true, 8960) => 27,
      _ => null,
    };
    if (observedNetwork != GenesisZeroReview.network ||
        item.covenantId != collectionId ||
        payer.covenantId != null ||
        payer.bareScript != '20' + ownerKey + 'ac' ||
        GenesisZeroIdentity.scriptHash(makerScript) != _makerHash ||
        networkFeeSompi <= BigInt.zero ||
        networkFeeSompi > approvedFeeCeiling ||
        measuredBudget != budget) {
      throw const FormatException('Genesis Zero transfer evidence differs.');
    }
    final state = GenesisZeroPayload.tokenState(itemState, authenticatedWidth);
    if (state == null ||
        state.owner != ownerKey ||
        state.staked ||
        state.templateHash != expectedTemplate ||
        GenesisZeroIdentity.programHash(state.program) != expectedTemplate ||
        GenesisZeroIdentity.itemScript(itemState) != item.bareScript) {
      throw const FormatException(
        'Genesis Zero item does not match the live cell.',
      );
    }
    _checkKey(ownerKey);
    _checkKey(recipientKey);
    final change = payer.amount - _beaconAmount - networkFeeSompi;
    if (change <= BigInt.zero) {
      throw const FormatException(
        'Insufficient ordinary tKAS for this transfer.',
      );
    }
    final nextState = '20' + recipientKey + itemState.substring(66);
    final kind = flavor == GenesisZeroTransferFlavor.ticket ? 'ticket' : 'nft';
    final head = GenesisZeroIdentity.hex(
      ascii.encode('{"t":"genesis0/$kind/transfer"}'),
    );
    final body = {
      'version': 1,
      'lockTime': '0',
      'gas': '0',
      'subnetworkId': '0' * 40,
      'payloadHex': head + nextState,
      'inputs': [_input(item, measuredBudget), _input(payer, 10)],
      'outputs': [
        {
          'amount': item.amount.toString(),
          'script': GenesisZeroIdentity.itemScript(nextState),
          'covenant': {'authorizingInput': 0, 'covenantId': collectionId},
        },
        {
          'amount': _beaconAmount.toString(),
          'script': makerScript,
          'covenant': null,
        },
        {
          'amount': change.toString(),
          'script': payer.bareScript,
          'covenant': null,
        },
      ],
    };
    final review = GenesisZeroReview.parse(
      {
        'protocol': GenesisZeroReview.protocol,
        'requestId': requestId,
        'networkId': observedNetwork,
        'signerXOnly': ownerKey,
        'operation': 'transfer',
        'inputIndices': [0, 1],
        'covenantInputIndices': [0],
        'body': body,
      },
      activeNetwork: observedNetwork,
      expectedSigner: ownerKey,
    );
    review.matchUnspentInputs(
      observedNetwork: observedNetwork,
      unspent: [item, payer],
    );
    if (review.feeSompi != networkFeeSompi) {
      throw const FormatException('Genesis Zero transfer fee differs.');
    }
    final n = itemState.length ~/ 2;
    final push = GenesisZeroIdentity.hex(
      n < 76
          ? [n]
          : n < 256
          ? [76, n]
          : [77, n & 255, n >> 8],
    );
    return GenesisZeroTransferDraft._(
      review,
      nextState,
      '41' + '00' * 65 + _selector + push + itemState,
    );
  }

  static Map<String, Object?> _input(
    GenesisZeroObservedCoin coin,
    int budget,
  ) => {
    'txid': coin.txid,
    'index': coin.index,
    'sequence': '0',
    'sigOpCount': 0,
    'computeBudget': budget,
    'signatureScript': '',
    'coin': {
      'amount': coin.amount.toString(),
      'script': coin.bareScript,
      'blockDaaScore': coin.blockDaaScore.toString(),
      'isCoinbase': coin.isCoinbase,
      'covenantId': coin.covenantId,
    },
  };

  static void _checkKey(String hex) {
    final key = GenesisZeroIdentity.bytes(hex);
    if (key.length != 32)
      throw const FormatException('A Schnorr key is required.');
    try {
      final compressed = Uint8List.fromList([0x02, ...key]);
      final point = ECCurve_secp256k1().curve.decodePoint(compressed);
      if (point == null ||
          point.isInfinity ||
          GenesisZeroIdentity.hex(point.getEncoded(true)) !=
              GenesisZeroIdentity.hex(compressed)) {
        throw const FormatException('Invalid Schnorr key.');
      }
    } catch (_) {
      throw const FormatException('Invalid Schnorr key.');
    }
  }
}
