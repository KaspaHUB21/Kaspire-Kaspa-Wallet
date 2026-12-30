import 'dart:convert';

import '../kaspa_address.dart';
import 'genesis_zero_mint_costs.dart';
import 'genesis_zero_review.dart';
import 'genesis_zero_tn10_source.dart';

/// Bound native review of an app-built Genesis Zero transaction. A v1 ID
/// alone does not commit to witnesses, compute budgets, or embedded coins.
final class GenesisZeroMarketApproval {
  GenesisZeroMarketApproval(this.action, this.sender, Map raw)
    : _unsigned = jsonEncode(raw['tx']),
      _slotJson = jsonEncode(raw['slots']),
      _scriptJson = jsonEncode(raw['scripts']),
      fee = integer(raw['feeSompi']),
      reserve = integer(raw['reserveSompi']),
      price = raw['priceSompi'] == null ? null : integer(raw['priceSompi']),
      itemSlot = raw['slot'] as int?,
      clock = _copy(raw['clock']),
      expiry = _copy(raw['expiry']) {
    final tx = transaction;
    final actor = kaspaOwnerIdFromAddress(sender);
    final inputs = (tx['inputs'] as List).cast<Map>();
    final outputs = (tx['outputs'] as List).cast<Map>();
    final wanted = switch (action) {
      'mint' || 'buy' || 'bid' => const [1],
      'transfer' || 'list' || 'cancel' => const [0, 1],
      'make-offer' ||
      'make-item-offer' ||
      'cancel-offer' ||
      'return-offer' ||
      'accept-held' => const [0],
      'settle' => const <int>[],
      _ => null,
    };
    if (raw['action'] != action ||
        wanted == null ||
        !sender.startsWith('kaspatest:') ||
        !GenesisZeroTn10Source.validId(actor) ||
        !GenesisZeroTn10Source.validId(txid) ||
        tx['version'] != 1 ||
        tx['gas'] != '0' ||
        tx['subnetworkId'] != '00' * 20 ||
        inputs.isEmpty ||
        inputs.length > 32 ||
        outputs.isEmpty ||
        outputs.length > 64 ||
        integer(tx['storageMass']) > 450000 ||
        fee < 1 ||
        fee > 300000000 ||
        !_equal(slots.map((s) => s['index']).toList(), wanted)) {
      throw const FormatException('The local TN10 action proof differs.');
    }
    final scripts = (jsonDecode(_scriptJson) as List).cast<Map>();
    final outpoints = <(String, int)>{};
    var debit = 0, credit = 0;
    for (final (i, input) in inputs.indexed) {
      final coin = input['utxo'] as Map,
          outpoint = input['transactionId'] as String;
      final out = input['index'] as int, budget = input['computeBudget'] as int;
      final witness = input['signatureScript'] as String,
          covenant = coin['covenantId'];
      final script = coin['scriptPublicKey'] as String;
      if (!GenesisZeroTn10Source.validId(outpoint) ||
          out < 0 ||
          out > 0xffffffff ||
          !outpoints.add((outpoint, out)) ||
          budget < (wanted.contains(i) ? 1 : 0) ||
          budget > 65535 ||
          coin['isCoinbase'] != false ||
          integer(coin['blockDaaScore']) <= 0 ||
          witness.length > 200000 ||
          !_hex.hasMatch(witness) ||
          (covenant == null
              ? script != '000020${actor}ac' || !wanted.contains(i)
              : covenant is! String ||
                    !GenesisZeroTn10Source.validId(covenant) ||
                    !RegExp(r'^0000aa20[0-9a-f]{64}87$').hasMatch(script))) {
        throw const FormatException(
          'Unqualified input in the TN10 action proof.',
        );
      }
      debit += integer(coin['amount']);
      if (!wanted.contains(i)) {
        if (witness.isEmpty)
          throw const FormatException('A fixed covenant witness is missing.');
        continue;
      }
      final slot = slots.singleWhere((s) => s['index'] == i);
      final at = (slot['at'] as int) * 2, template = slot['template'] as String;
      final digest = slot['expectedSighash'] as String;
      if (witness.isNotEmpty ||
          at < 2 ||
          at + 130 > template.length ||
          !_hex.hasMatch(template) ||
          !GenesisZeroTn10Source.validId(digest) ||
          template.substring(at - 2, at + 130) != '41' + '00' * 64 + '01') {
        throw const FormatException('A TN10 signature slot differs.');
      }
      if (covenant != null) {
        final s = scripts.singleWhere((s) => s['inputIndex'] == i);
        if (s['signType'] != 1 ||
            s['scriptHex'] != '' ||
            s['signatureScript'] != null ||
            s['expectedSighash'] != digest ||
            !_equal(s['signatureOffsets'], [at ~/ 2]) ||
            s['prebuiltSignatureScript'] !=
                template.replaceRange(at, at + 130, '00' * 65)) {
          throw const FormatException('A covenant signing descriptor differs.');
        }
      } else if (at != 2 || template.length != 132) {
        throw const FormatException('A payer signature slot differs.');
      }
    }
    if (scripts.length !=
        wanted.where((i) => inputs[i]['utxo']['covenantId'] != null).length) {
      throw const FormatException('Unexpected covenant signing descriptor.');
    }
    for (final output in outputs) {
      credit += integer(output['value']);
    }
    if (debit - credit != fee)
      throw const FormatException('The TN10 transaction fee differs.');
    mintCosts = action == 'mint'
        ? GenesisZeroMintCosts.fromTransaction(
            tx,
            ownerKey: actor,
            fee: fee,
            creatorPrice: price,
          )
        : null;
  }

  final String action, sender, _unsigned, _slotJson, _scriptJson;
  final int fee, reserve;
  final int? price, itemSlot;
  late final GenesisZeroMintCosts? mintCosts;
  final Map<String, Object?>? clock, expiry;
  static final _hex = RegExp(r'^(?:[0-9a-f]{2})*$');
  static Map<String, Object?>? _copy(Object? raw) => raw == null
      ? null
      : Map.unmodifiable((raw as Map).cast<String, Object?>());
  Map<String, Object?> get transaction => (jsonDecode(_unsigned) as Map).cast();
  List<Map> get slots => (jsonDecode(_slotJson) as List).cast();
  String get txid => transaction['id'] as String;
  bool get requiresSignature => slots.isNotEmpty;
  String get permissionlessBody {
    if (requiresSignature || action != 'settle')
      throw StateError('Not a permissionless settlement.');
    return _unsigned;
  }

  Map<String, Object?> get nativeRequest => {
    'sender': sender,
    'txJsonString': _unsigned,
    'signInputs': [
      for (final slot in slots)
        {
          'index': slot['index'],
          'sighashType': 1,
          'expectedSighash': slot['expectedSighash'],
        },
    ],
    'scripts': jsonDecode(_scriptJson),
  };

  void matchInputs(List<GenesisZeroObservedCoin> observed) {
    final expected = transaction['inputs'] as List;
    final actual = {for (final c in observed) (c.txid, c.index): c};
    if (observed.length != expected.length ||
        actual.length != expected.length) {
      throw const FormatException(
        'The mint counter, NFT, or escrow has moved.',
      );
    }
    for (final input in expected) {
      final c = actual[(input['transactionId'], input['index'])],
          coin = input['utxo'];
      if (c == null ||
          c.isCoinbase ||
          c.covenantId != coin['covenantId'] ||
          '0000${c.bareScript}' != coin['scriptPublicKey'] ||
          c.amount.toString() != coin['amount'] ||
          c.blockDaaScore.toString() != coin['blockDaaScore']) {
        throw const FormatException('A reviewed TN10 coin changed.');
      }
    }
  }

  String requireNativeReview(Map review) {
    final hash = review['reviewHash'], tx = transaction;
    final iRows = review['inputs'], oRows = review['outputs'];
    final inputs = tx['inputs'] as List, outputs = tx['outputs'] as List;
    final selected = slots.map((s) => s['index']).toSet();
    if (hash is! String ||
        !GenesisZeroTn10Source.validId(hash) ||
        review['transactionId'] != txid ||
        review['sender'] != sender ||
        review['profile'] != 'generic-pskt-v2' ||
        review['version'] != 1 ||
        review['selectedInputCount'] != selected.length ||
        review['finalFeeKnown'] != true ||
        review['payloadHex'] != tx['payload'] ||
        integer(review['feeSompi']) != fee ||
        iRows is! List ||
        oRows is! List ||
        iRows.length != inputs.length ||
        oRows.length != outputs.length) {
      throw const FormatException(
        'The Android review differs from the verified TN10 action.',
      );
    }
    for (final (i, row) in iRows.indexed) {
      final expected = inputs[i] as Map, coin = expected['utxo'] as Map;
      final signs = selected.contains(i);
      if (row is! Map ||
          row['index'] != i ||
          row['outpoint'] !=
              "${expected['transactionId']}:${expected['index']}" ||
          row['scriptPublicKey'] != coin['scriptPublicKey'] ||
          row['covenantId'] != coin['covenantId'] ||
          row['amountSompi'].toString() != coin['amount'] ||
          row['selected'] != signs ||
          row['alreadySigned'] != !signs ||
          row['scriptAware'] != (signs && coin['covenantId'] != null) ||
          row['sighashType'] != (signs ? 1 : null)) {
        throw const FormatException('An Android review input differs.');
      }
    }
    for (final (i, row) in oRows.indexed) {
      final expected = outputs[i];
      if (row is! Map ||
          row['index'] != i ||
          row['signatureBound'] != true ||
          row['amountSompi'].toString() != expected['value'] ||
          row['scriptPublicKey'] != expected['scriptPublicKey'] ||
          row['covenantId'] != (expected['covenant'] as Map?)?['covenantId']) {
        throw const FormatException('An Android review output differs.');
      }
    }
    return hash;
  }

  String requireSigned(Map result, String hash) {
    final raw = result['signedTxJson'];
    if (result['reviewHash'] != hash ||
        result['transactionId'] != txid ||
        !_equal(
          result['signedInputIndexes'],
          slots.map((s) => s['index']).toList(),
        ) ||
        raw is! String ||
        raw.length > 512 * 1024) {
      throw const FormatException(
        'Android did not sign the exact reviewed transaction.',
      );
    }
    final signed = jsonDecode(raw) as Map;
    final inputs = (signed['inputs'] as List).cast<Map>();
    if (inputs.length != (transaction['inputs'] as List).length) {
      throw const FormatException('The signed input set differs.');
    }
    for (final slot in slots) {
      final i = slot['index'] as int, at = (slot['at'] as int) * 2;
      final template = slot['template'] as String,
          witness = inputs[i]['signatureScript'];
      if (witness is! String ||
          witness.length != template.length ||
          !_hex.hasMatch(witness) ||
          witness.substring(0, at) != template.substring(0, at) ||
          witness.substring(at + 128) != template.substring(at + 128) ||
          witness.substring(at, at + 128) == '00' * 64) {
        throw const FormatException(
          'A signed witness differs beyond its signature slot.',
        );
      }
      inputs[i]['signatureScript'] = '';
    }
    if (!_equal(signed, transaction))
      throw const FormatException('A non-signature field changed.');
    return raw;
  }

  static int integer(Object? raw) {
    if (raw is! int && raw is! String)
      throw const FormatException('Invalid TN10 integer.');
    final n = int.tryParse(raw.toString());
    if (n == null || n < 0 || n > 3000000000000000000)
      throw const FormatException('Invalid TN10 integer.');
    return n;
  }

  static bool _equal(Object? a, Object? b) {
    if (a is Map && b is Map)
      return a.length == b.length &&
          a.keys.every((k) => b.containsKey(k) && _equal(a[k], b[k]));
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
