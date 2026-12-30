import 'dart:convert';

import '../kaspa_address.dart';
import 'genesis_zero_review.dart';
import 'native_security.dart';

/// In-app sign-only adapter for actions with one ordinary P2PK signer and
/// already assembled keyless covenant witnesses. Not dispatched by dApps or
/// the inspector's WebView bridge. The caller first qualifies the route from
/// the pinned compiler, chain read, and current fee policy.
final class GenesisZeroPayerApproval {
  const GenesisZeroPayerApproval._(
    this.plan,
    this.sender,
    this.payerIndex,
    this._request,
  );

  final GenesisZeroReview plan;
  final String sender;
  final int payerIndex;
  final String _request;

  static final _hash = RegExp(r'^[0-9a-f]{64}$');
  static final _script = RegExp(r'^(?:[0-9a-f]{2})+$');
  static const _routes = {'mint': 1, 'buy': 1, 'bid': 1, 'make-offer': 0};

  static GenesisZeroPayerApproval prepare({
    required GenesisZeroReview localPlan,
    required String observedNetwork,
    required String sender,
    required Map<int, String> covenantWitnesses,
    required List<GenesisZeroObservedCoin> liveInputs,
  }) {
    final payer = _routes[localPlan.operation];
    if (observedNetwork != GenesisZeroReview.network ||
        payer == null ||
        localPlan.inputIndices.length != 1 ||
        localPlan.inputIndices.single != payer ||
        !sender.startsWith('kaspatest:') ||
        kaspaOwnerIdFromAddress(sender) != localPlan.signer) {
      throw const FormatException(
        'Genesis Zero payer approval context differs.',
      );
    }
    localPlan.matchUnspentInputs(
      observedNetwork: observedNetwork,
      unspent: liveInputs,
    );
    final body = localPlan.transactionBody;
    final inputs = (body['inputs']! as List).cast<Map>();
    final outputs = (body['outputs']! as List).cast<Map>();
    if (covenantWitnesses.length != inputs.length - 1 ||
        covenantWitnesses.containsKey(payer)) {
      throw const FormatException(
        'Unexpected Genesis Zero covenant witness roster.',
      );
    }
    for (var i = 0; i < inputs.length; i++) {
      final coin = inputs[i]['coin'] as Map;
      final witness = covenantWitnesses[i];
      if (coin['isCoinbase'] != false ||
          (i == payer
              ? coin['covenantId'] != null ||
                    coin['script'] != '20${localPlan.signer}ac'
              : coin['covenantId'] == null ||
                    witness == null ||
                    witness.length > 200000 ||
                    !_script.hasMatch(witness))) {
        throw const FormatException(
          'Unqualified Genesis Zero payer or covenant input.',
        );
      }
    }
    final tx = {
      'version': body['version'],
      'lockTime': body['lockTime'],
      'gas': body['gas'],
      'subnetworkId': body['subnetworkId'],
      'payload': body['payloadHex'],
      'inputs': [
        for (var i = 0; i < inputs.length; i++)
          {
            'transactionId': inputs[i]['txid'],
            'index': inputs[i]['index'],
            'sequence': inputs[i]['sequence'],
            'computeBudget': inputs[i]['computeBudget'],
            'signatureScript': covenantWitnesses[i] ?? '',
            'utxo': {
              'amount': inputs[i]['coin']['amount'],
              'scriptPublicKey': '0000${inputs[i]['coin']['script']}',
              'blockDaaScore': inputs[i]['coin']['blockDaaScore'],
              'isCoinbase': false,
              if (i != payer) 'covenantId': inputs[i]['coin']['covenantId'],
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
        {'index': payer, 'sighashType': 1},
      ],
    };
    return GenesisZeroPayerApproval._(
      localPlan,
      sender,
      payer,
      jsonEncode(request),
    );
  }

  Map<String, Object?> get nativeRequest =>
      (jsonDecode(_request) as Map).cast<String, Object?>();

  Future<String?> approve({
    required NativeSecurity security,
    required bool Function() current,
    required String Function() currentNetwork,
    required String Function() currentSender,
    required Future<List<GenesisZeroObservedCoin>> Function() readLive,
    required Future<bool> Function(Map<String, Object?>) confirmExplicitReview,
  }) async {
    bool held() =>
        current() &&
        currentNetwork() == GenesisZeroReview.network &&
        currentSender() == sender;
    void requireCurrent() {
      if (!held())
        throw const FormatException(
          'Genesis Zero payer approval is no longer current.',
        );
    }

    Future<void> check() async {
      requireCurrent();
      final unspent = await readLive();
      requireCurrent();
      plan.matchUnspentInputs(
        observedNetwork: currentNetwork(),
        unspent: unspent,
      );
    }

    await check();
    final request = nativeRequest;
    final native = await security.preparePskt(request);
    requireCurrent();
    final txid = native['transactionId'], hash = native['reviewHash'];
    if (txid is! String ||
        !_hash.hasMatch(txid) ||
        hash is! String ||
        !_hash.hasMatch(hash)) {
      throw const FormatException('Invalid native Genesis Zero review.');
    }
    _requireReview(native);
    if (!await confirmExplicitReview(Map.unmodifiable(native))) return null;
    await check();
    final result = await security.signPsktGuarded(
      request,
      hash,
      stillCurrent: held,
    );
    requireCurrent();
    final sigs = result['signedInputIndexes'];
    final body = result['signedTxJson'];
    if (result['reviewHash'] != hash ||
        result['transactionId'] != txid ||
        sigs is! List ||
        sigs.length != 1 ||
        sigs.single != payerIndex ||
        body is! String ||
        body.isEmpty ||
        body.length > 512 * 1024) {
      throw const FormatException(
        'Genesis Zero native signing result differs from the review.',
      );
    }
    _requireSignedBody(body, request['txJsonString']! as String);
    return body;
  }

  void _requireReview(Map<String, Object?> native) {
    final body = plan.transactionBody;
    final expectedInputs = (body['inputs']! as List).cast<Map>();
    final expectedOutputs = (body['outputs']! as List).cast<Map>();
    final inputs = native['inputs'], outputs = native['outputs'];
    if (native['profile'] != 'generic-pskt-v2' ||
        native['sender'] != sender ||
        native['version'] != 1 ||
        native['selectedInputCount'] != 1 ||
        native['finalFeeKnown'] != true ||
        native['feeSompi'].toString() != plan.feeSompi.toString() ||
        native['payloadHex'] != body['payloadHex'] ||
        inputs is! List ||
        outputs is! List ||
        inputs.length != expectedInputs.length ||
        outputs.length != expectedOutputs.length) {
      throw const FormatException(
        'The native review differs from the Genesis Zero draft.',
      );
    }
    for (var i = 0; i < inputs.length; i++) {
      final actual = inputs[i], expected = expectedInputs[i];
      final payer = i == payerIndex;
      if (actual is! Map ||
          actual['index'] != i ||
          actual['outpoint'] != '${expected['txid']}:${expected['index']}' ||
          actual['amountSompi'].toString() != expected['coin']['amount'] ||
          actual['scriptPublicKey'] != '0000${expected['coin']['script']}' ||
          actual['covenantId'] != expected['coin']['covenantId'] ||
          actual['selected'] != payer ||
          actual['controlledByWallet'] != payer ||
          actual['alreadySigned'] != !payer ||
          actual['sighashType'] != (payer ? 1 : null) ||
          actual['scriptAware'] != false) {
        throw const FormatException('The native Genesis Zero input differs.');
      }
    }
    for (var i = 0; i < outputs.length; i++) {
      final actual = outputs[i], expected = expectedOutputs[i];
      if (actual is! Map ||
          actual['index'] != i ||
          actual['amountSompi'].toString() != expected['amount'] ||
          actual['scriptPublicKey'] != '0000${expected['script']}' ||
          actual['covenantId'] !=
              (expected['covenant'] as Map?)?['covenantId'] ||
          actual['signatureBound'] != true)
        throw const FormatException('The native Genesis Zero output differs.');
    }
  }

  void _requireSignedBody(String signed, String unsigned) {
    final actual = jsonDecode(signed);
    final expected = jsonDecode(unsigned);
    if (actual is! Map || expected is! Map || actual['inputs'] is! List) {
      throw const FormatException('Invalid signed Genesis Zero body.');
    }
    final inputs = actual['inputs'] as List;
    if (payerIndex >= inputs.length || inputs[payerIndex] is! Map) {
      throw const FormatException('Missing Genesis Zero payer witness.');
    }
    final payer = inputs[payerIndex] as Map;
    final witness = payer['signatureScript'];
    if (witness is! String ||
        witness.length != 132 ||
        !witness.startsWith('41') ||
        !witness.endsWith('01') ||
        !_script.hasMatch(witness) ||
        witness.substring(2, 130) == '00' * 64) {
      throw const FormatException(
        'Expected an exact SIGHASH_ALL payer witness.',
      );
    }
    final stripped = {
      ...actual,
      'inputs': [
        for (var i = 0; i < inputs.length; i++)
          if (i == payerIndex) {...payer, 'signatureScript': ''} else inputs[i],
      ],
    };
    if (!_sameJson(stripped, expected))
      throw const FormatException('A signed Genesis Zero field changed.');
  }

  static bool _sameJson(Object? a, Object? b) {
    if (a is Map && b is Map)
      return a.length == b.length &&
          a.keys.every((k) => b.containsKey(k) && _sameJson(a[k], b[k]));
    if (a is List && b is List) {
      if (a.length != b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!_sameJson(a[i], b[i])) return false;
      }
      return true;
    }
    return a.runtimeType == b.runtimeType && a == b;
  }
}
