import 'dart:convert';

import '../kaspa_address.dart';
import 'genesis_zero_review.dart';
import 'genesis_zero_transfer_draft.dart';

/// Reviewed transfer adapter for the existing wallet PSKT ABI. It has no
/// wallet, key, device authentication or broadcast access. Until an
/// authenticated collection can produce its inputs, keep it off the app path.
final class GenesisZeroTransferApproval {
  const GenesisZeroTransferApproval._(this._draft, this._sender, this._json);
  final GenesisZeroTransferDraft _draft;
  final String _sender, _json;

  static final _hash = RegExp(r'^[0-9a-f]{64}$');

  /// Requires exact digests for every selected input from the independently
  /// assembled TN10 transaction. The native wallet recomputes them.
  static GenesisZeroTransferApproval prepare({
    required GenesisZeroTransferDraft draft,
    required String observedNetwork,
    required String sender,
    required String itemDigest,
    required String payerDigest,
    required Iterable<GenesisZeroObservedCoin> liveInputs,
  }) {
    if (observedNetwork != GenesisZeroReview.network ||
        !sender.startsWith('kaspatest:') ||
        kaspaOwnerIdFromAddress(sender) != draft.review.signer ||
        !_hash.hasMatch(itemDigest) ||
        !_hash.hasMatch(payerDigest) ||
        itemDigest == payerDigest) {
      throw const FormatException('Genesis Zero approval context differs.');
    }
    draft.review.matchUnspentInputs(
      observedNetwork: observedNetwork,
      unspent: liveInputs,
    );
    final body = draft.review.transactionBody;
    final inputs = (body['inputs']! as List).cast<Map>();
    final outputs = (body['outputs']! as List).cast<Map>();
    if (inputs.any((row) => row['coin']['isCoinbase'] != false)) {
      throw const FormatException(
        'Genesis Zero approval requires non-coinbase inputs.',
      );
    }
    final tx = {
      'version': body['version'],
      'lockTime': body['lockTime'],
      'gas': body['gas'],
      'subnetworkId': body['subnetworkId'],
      'payload': body['payloadHex'],
      'inputs': [
        for (final row in inputs)
          {
            'transactionId': row['txid'],
            'index': row['index'],
            'sequence': row['sequence'],
            'computeBudget': row['computeBudget'],
            'signatureScript': '',
            'utxo': {
              'amount': row['coin']['amount'],
              'scriptPublicKey': '0000${row['coin']['script']}',
              'blockDaaScore': row['coin']['blockDaaScore'],
              'isCoinbase': row['coin']['isCoinbase'],
              if (row['coin']['covenantId'] != null)
                'covenantId': row['coin']['covenantId'],
            },
          },
      ],
      'outputs': [
        for (final row in outputs)
          {
            'value': row['amount'],
            'scriptPublicKey': '0000${row['script']}',
            if (row['covenant'] != null) 'covenant': row['covenant'],
          },
      ],
    };
    final request = {
      'sender': sender,
      'txJsonString': jsonEncode(tx),
      'signInputs': [
        {'index': 1, 'sighashType': 1, 'expectedSighash': payerDigest},
      ],
      'scripts': [
        {
          'inputIndex': 0,
          'scriptHex': '',
          'signType': 1,
          'prebuiltSignatureScript': draft.itemWitnessTemplate,
          'signatureOffsets': [1],
          'expectedSighash': itemDigest,
        },
      ],
    };
    return GenesisZeroTransferApproval._(draft, sender, jsonEncode(request));
  }

  Map<String, Object?> get nativeRequest =>
      (jsonDecode(_json) as Map).cast<String, Object?>();

  void requireCurrentInputs({
    required String observedNetwork,
    required String currentSender,
    required Iterable<GenesisZeroObservedCoin> coins,
  }) {
    if (currentSender != _sender) {
      throw const FormatException('The selected Genesis Zero sender changed.');
    }
    _draft.review.matchUnspentInputs(
      observedNetwork: observedNetwork,
      unspent: coins,
    );
  }

  /// V1 IDs do not commit to witnesses or budgets. Compare the entire returned
  /// body, allowing only the two exact SIGHASH_ALL signature slots to change.
  void requireMatchingSignedBody(String signedJson) {
    if (signedJson.isEmpty || signedJson.length > 512 * 1024) {
      throw const FormatException('Genesis Zero signed body size is invalid.');
    }
    final actual = jsonDecode(signedJson);
    final expected = jsonDecode(nativeRequest['txJsonString']! as String);
    if (actual is! Map || expected is! Map || actual['inputs'] is! List) {
      throw const FormatException('Genesis Zero signed body format differs.');
    }
    final inputs = actual['inputs'] as List;
    if (inputs.length != 2 || inputs.any((row) => row is! Map)) {
      throw const FormatException('Genesis Zero signed input set differs.');
    }
    final hex = RegExp(r'^(?:[0-9a-f]{2})+$');
    bool signaturePush(Object? value, int bytes) =>
        value is String &&
        value.length == bytes * 2 &&
        hex.hasMatch(value) &&
        value.startsWith('41') &&
        value.substring(130, 132) == '01' &&
        value.substring(2, 130) != '00' * 64;

    final item = (inputs[0] as Map)['signatureScript'];
    final payer = (inputs[1] as Map)['signatureScript'];
    final template = _draft.itemWitnessTemplate;
    if (!signaturePush(item, template.length ~/ 2) ||
        (item as String).substring(132) != template.substring(132) ||
        !signaturePush(payer, 66)) {
      throw const FormatException('Genesis Zero signed witness differs.');
    }
    final stripped = {
      ...actual,
      'inputs': [
        for (final row in inputs.cast<Map>()) {...row, 'signatureScript': ''},
      ],
    };
    if (!_sameJson(stripped, expected)) {
      throw const FormatException(
        'Genesis Zero signed transaction fields differ.',
      );
    }
  }

  static bool _sameJson(Object? a, Object? b) {
    if (a is Map && b is Map) {
      return a.length == b.length &&
          a.keys.every(
            (key) => b.containsKey(key) && _sameJson(a[key], b[key]),
          );
    }
    if (a is List && b is List) {
      if (a.length != b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!_sameJson(a[i], b[i])) return false;
      }
      return true;
    }
    return a.runtimeType == b.runtimeType && a == b;
  }

  /// Compare the native review with the draft shown to the user. This does
  /// not call signPskt and does not allow using the hash after a session change.
  String requireMatchingReview({
    required Map<String, Object?> native,
    required String currentNetwork,
    required String currentSender,
  }) {
    final body = _draft.review.transactionBody;
    final inputs = native['inputs'];
    final outputs = native['outputs'];
    final expectedInputs = (body['inputs']! as List).cast<Map>();
    final expectedOutputs = (body['outputs']! as List).cast<Map>();
    final reviewHash = native['reviewHash'];
    if (currentNetwork != GenesisZeroReview.network ||
        currentSender != _sender ||
        native['sender'] != _sender ||
        native['profile'] != 'generic-pskt-v2' ||
        native['version'] != 1 ||
        native['selectedInputCount'] != 2 ||
        native['finalFeeKnown'] != true ||
        native['feeSompi'].toString() != _draft.review.feeSompi.toString() ||
        native['payloadHex'] != body['payloadHex'] ||
        reviewHash is! String ||
        !_hash.hasMatch(reviewHash) ||
        inputs is! List ||
        inputs.length != expectedInputs.length ||
        outputs is! List ||
        outputs.length != expectedOutputs.length) {
      throw const FormatException(
        'The native review differs from the TN10 transfer.',
      );
    }
    for (var i = 0; i < inputs.length; i++) {
      final row = inputs[i];
      final expected = expectedInputs[i];
      if (row is! Map ||
          row['index'] != i ||
          row['outpoint'] != '${expected['txid']}:${expected['index']}' ||
          row['amountSompi'].toString() != expected['coin']['amount'] ||
          row['scriptPublicKey'] != '0000${expected['coin']['script']}' ||
          row['covenantId'] != expected['coin']['covenantId'] ||
          row['selected'] != true ||
          row['sighashType'] != 1 ||
          row['scriptAware'] != (i == 0) ||
          row['alreadySigned'] != false ||
          row['controlledByWallet'] != (i == 1)) {
        throw const FormatException(
          'The native review changed a Genesis Zero input.',
        );
      }
    }
    for (var i = 0; i < outputs.length; i++) {
      final row = outputs[i];
      final expected = expectedOutputs[i];
      if (row is! Map ||
          row['index'] != i ||
          row['amountSompi'].toString() != expected['amount'] ||
          row['scriptPublicKey'] != '0000${expected['script']}' ||
          row['covenantId'] != (expected['covenant'] as Map?)?['covenantId'] ||
          row['signatureBound'] != true) {
        throw const FormatException(
          'The native review changed a Genesis Zero output.',
        );
      }
    }
    return reviewHash;
  }
}
