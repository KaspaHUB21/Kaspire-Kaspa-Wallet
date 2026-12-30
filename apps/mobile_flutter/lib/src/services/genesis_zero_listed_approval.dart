import 'dart:convert';

import '../kaspa_address.dart';
import 'genesis_zero_review.dart';
import 'genesis_zero_tn10_source.dart';

/// Checks the exact locally rebuilt body against the native signer’s review
/// and result. This holds no key, never signs and cannot submit.
final class GenesisZeroListedApproval {
  GenesisZeroListedApproval(this.sender, Map raw)
    : _unsigned = jsonEncode(raw['tx']),
      _descriptor = jsonEncode(raw['script']),
      clock = Map.unmodifiable((raw['clock'] as Map).cast<String, Object?>()),
      slot = raw['slot'] as int,
      proceeds = _uint(raw['sellerReceivesSompi']),
      returnedCapital = _uint(raw['sellerCapitalSompi']),
      fee = _uint(raw['feeSompi']),
      _itemWitness = raw['itemWitness'] as String,
      _offset = (raw['signatureOffset'] as int) * 2 {
    final inputs = transaction['inputs'] as List,
        outputs = transaction['outputs'] as List;
    final owner = kaspaOwnerIdFromAddress(sender);
    final seller = outputs[1] as Map, capital = outputs.last as Map;
    if (!sender.startsWith('kaspatest:') ||
        !GenesisZeroTn10Source.validId(owner) ||
        !GenesisZeroTn10Source.validId(txid) ||
        transaction['version'] != 1 ||
        transaction['gas'] != '0' ||
        transaction['subnetworkId'] != '00' * 20 ||
        transaction['lockTime'] != '0' ||
        (inputs.length != 14 && inputs.length != 23) ||
        inputs.first['signatureScript'] != '' ||
        outputs.length < 6 ||
        seller['scriptPublicKey'] != '000020${owner}ac' ||
        capital['scriptPublicKey'] != seller['scriptPublicKey'] ||
        _uint(seller['value']) != proceeds ||
        _uint(capital['value']) != returnedCapital ||
        fee <= 0 ||
        _uint(transaction['storageMass']) > 450000 ||
        _offset < 2 ||
        _offset + 130 > _itemWitness.length ||
        _itemWitness.substring(_offset - 2, _offset + 130) !=
            '41' + '00' * 64 + '01') {
      throw const FormatException(
        'The local offer review does not match the selected wallet.',
      );
    }
    final debit = inputs.fold<int>(
      0,
      (sum, i) => sum + _uint(i['utxo']['amount']),
    );
    final credit = outputs.fold<int>(0, (sum, o) => sum + _uint(o['value']));
    if (debit - credit != fee)
      throw const FormatException('The offer fee differs.');
  }

  final String sender, _unsigned, _descriptor, _itemWitness;
  final int _offset, slot, proceeds, returnedCapital, fee;
  final Map<String, Object?> clock;
  Map<String, Object?> get transaction => (jsonDecode(_unsigned) as Map).cast();
  String get txid => transaction['id'] as String;

  Map<String, Object?> get nativeRequest => {
    'sender': sender,
    'txJsonString': _unsigned,
    'signInputs': [
      {'index': 0, 'sighashType': 1},
    ],
    'scripts': [jsonDecode(_descriptor)],
  };

  void matchInputs(List<GenesisZeroObservedCoin> observed) {
    final inputs = transaction['inputs'] as List;
    if (observed.length != inputs.length) {
      throw const FormatException('The listing or offer has moved.');
    }
    final coins = {for (final c in observed) (c.txid, c.index): c};
    if (coins.length != inputs.length)
      throw const FormatException('Duplicate live offer input.');
    for (final input in inputs) {
      final expected = input['utxo'];
      final actual = coins[(input['transactionId'], input['index'])];
      if (actual == null ||
          actual.isCoinbase ||
          actual.covenantId != expected['covenantId'] ||
          expected['scriptPublicKey'] != '0000${actual.bareScript}' ||
          actual.amount.toString() != expected['amount'] ||
          actual.blockDaaScore.toString() != expected['blockDaaScore']) {
        throw const FormatException('A TN10 listing or offer input changed.');
      }
    }
  }

  String requireNativeReview(Map<String, Object?> review) {
    final hash = review['reviewHash'], tx = transaction;
    final inputs = review['inputs'], outputs = review['outputs'];
    final expectedInputs = tx['inputs'] as List,
        expectedOutputs = tx['outputs'] as List;
    if (hash is! String ||
        !GenesisZeroTn10Source.validId(hash) ||
        review['transactionId'] != txid ||
        review['sender'] != sender ||
        review['profile'] != 'generic-pskt-v2' ||
        review['version'] != 1 ||
        review['selectedInputCount'] != 1 ||
        review['finalFeeKnown'] != true ||
        review['payloadHex'] != tx['payload'] ||
        _uint(review['feeSompi']) != fee ||
        inputs is! List ||
        outputs is! List ||
        inputs.length != expectedInputs.length ||
        outputs.length != expectedOutputs.length) {
      throw const FormatException(
        'Native Android review differs from the verified offer.',
      );
    }
    for (var i = 0; i < inputs.length; i++) {
      final actual = inputs[i], expected = expectedInputs[i];
      if (actual is! Map ||
          actual['index'] != i ||
          actual['outpoint'] !=
              "${expected['transactionId']}:${expected['index']}" ||
          actual['scriptPublicKey'] != expected['utxo']['scriptPublicKey'] ||
          actual['covenantId'] != expected['utxo']['covenantId'] ||
          actual['amountSompi'].toString() != expected['utxo']['amount'] ||
          actual['selected'] != (i == 0) ||
          actual['scriptAware'] != (i == 0) ||
          actual['alreadySigned'] != (i != 0) ||
          actual['sighashType'] != (i == 0 ? 1 : null)) {
        throw const FormatException(
          'A native review input differs from the verified offer.',
        );
      }
    }
    for (var i = 0; i < outputs.length; i++) {
      final actual = outputs[i], expected = expectedOutputs[i];
      if (actual is! Map ||
          actual['index'] != i ||
          actual['signatureBound'] != true ||
          actual['scriptPublicKey'] != expected['scriptPublicKey'] ||
          actual['covenantId'] !=
              (expected['covenant'] as Map?)?['covenantId'] ||
          actual['amountSompi'].toString() != expected['value']) {
        throw const FormatException(
          'A native review output differs from the verified offer.',
        );
      }
    }
    return hash;
  }

  String requireExactSignature(Map result, String hash) {
    final selected = result['signedInputIndexes'], raw = result['signedTxJson'];
    if (result['reviewHash'] != hash ||
        result['transactionId'] != txid ||
        selected is! List ||
        selected.length != 1 ||
        selected.single != 0 ||
        raw is! String ||
        raw.length > 512 * 1024) {
      throw const FormatException(
        'Native Android signing did not return the exact offer.',
      );
    }
    final body = (jsonDecode(raw) as Map).cast<String, Object?>();
    final inputs = body['inputs'] as List, item = inputs.first as Map;
    final witness = item['signatureScript'];
    if (witness is! String ||
        witness.length != _itemWitness.length ||
        witness.substring(0, _offset) != _itemWitness.substring(0, _offset) ||
        witness.substring(_offset + 128) !=
            _itemWitness.substring(_offset + 128) ||
        !RegExp(r'^[0-9a-f]{128}$')
            .hasMatch(witness.substring(_offset, _offset + 128)) ||
        witness.substring(_offset, _offset + 128) == '00' * 64 ||
        !_equal({
          ...body,
          'inputs': [
            {...item, 'signatureScript': ''},
            ...inputs.skip(1),
          ],
        }, transaction)) {
      throw const FormatException(
        'The signed offer body changed beyond its signature slot.',
      );
    }
    return raw;
  }

  /// Typed projection of the already verified SafeJSON, not the independent
  /// REST or wRPC sidecar from the signer. Amounts retain integer precision.
  static String rpcSubmission(String raw) {
    final tx = jsonDecode(raw) as Map;
    return jsonEncode({
      'transaction': {
        'version': tx['version'],
        'lockTime': _uint(tx['lockTime']),
        'gas': _uint(tx['gas']),
        'subnetworkId': tx['subnetworkId'],
        'storageMass': _uint(tx['storageMass']),
        'payload': tx['payload'],
        'inputs': [
          for (final input in tx['inputs'])
            {
              'previousOutpoint': {
                'transactionId': input['transactionId'],
                'index': input['index'],
              },
              'signatureScript': input['signatureScript'],
              'sequence': _uint(input['sequence']),
              'computeBudget': input['computeBudget'],
              'sigOpCount': 0,
            },
        ],
        'outputs': [
          for (final output in tx['outputs'])
            {
              'value': _uint(output['value']),
              'scriptPublicKey': output['scriptPublicKey'],
              'covenant': output['covenant'],
            },
        ],
      },
      'allowOrphan': false,
    });
  }

  static int _uint(Object? raw) {
    final n = int.tryParse(raw.toString());
    if (n == null || n < 0 || n > 3000000000000000000) {
      throw const FormatException('Invalid Genesis Zero amount.');
    }
    return n;
  }

  static bool _equal(Object? a, Object? b) {
    if (a is Map && b is Map) {
      return a.length == b.length &&
          a.keys.every((k) => b.containsKey(k) && _equal(a[k], b[k]));
    }
    if (a is List && b is List) {
      if (a.length != b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!_equal(a[i], b[i])) return false;
      }
      return true;
    }
    return a == b;
  }
}
