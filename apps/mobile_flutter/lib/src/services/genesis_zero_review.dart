import 'dart:convert';

/// Structural preflight for Genesis Zero. A valid envelope does not prove a
/// launch, ownership, a live coin or a quote. It never authorizes signing.
final class GenesisZeroReview {
  GenesisZeroReview._(this.operation, this.requestId, this.signer, this.version,
      this.inputIndices, this.covenantInputIndices, this.feeSompi, this._body);

  static const network = 'testnet-10';
  static const protocol = 'gz-covenant-inputs/1';
  static const _allPlain = {
    'send',
    'consolidate',
    'split',
    'void',
    'holders-pool-deposit',
    'krc721-commit',
  };
  static const _ownerAndPayer = {
    'transfer',
    'list',
    'cancel-listing',
    'cancel-auction',
    'reclaim',
    'ticket-return',
  };
  static const _secondInput = {'buy', 'bid', 'donate'};
  static const _ownerOnly = {
    'accept-offer',
    'cancel-offer',
    'return-offer',
    'redeem'
  };
  static const _firstInput = {'make-offer', 'banner'};
  static const _payerTail = {'feature', 'seal'};
  static const _plannerRoles = {'mint', 'krc721-reveal-mint'};

  final String operation, requestId, signer;
  final int version;
  final List<int> inputIndices, covenantInputIndices;
  final BigInt feeSompi;
  final String _body;

  /// Always a fresh copy. Editing it cannot modify the review.
  Map<String, Object?> get transactionBody =>
      (jsonDecode(_body) as Map).cast<String, Object?>();

  /// Only meaningful with an independently prepared, chain-verified local
  /// plan. Matching an echo of the incoming request grants no authority.
  bool matchesLocalPlan(GenesisZeroReview plan) =>
      operation == plan.operation &&
      signer == plan.signer &&
      _body == plan._body &&
      _same(inputIndices, plan.inputIndices) &&
      _same(covenantInputIndices, plan.covenantInputIndices);

  /// Requires independently resolved unspent coins from one current TN10 node
  /// view. Check transaction-specific ownership, fee policy and witnesses
  /// separately. Coins from an indexer's history are not live observations.
  void matchUnspentInputs({
    required String observedNetwork,
    required Iterable<GenesisZeroObservedCoin> unspent,
  }) {
    _require(observedNetwork == network, 'The node did not report TN10.');
    final inputs = transactionBody['inputs']! as List;
    final observed = <(String, int), GenesisZeroObservedCoin>{};
    for (final coin in unspent) {
      final outpoint = (coin.txid, coin.index);
      _require(
          observed.length < inputs.length && !observed.containsKey(outpoint),
          'Ambiguous Genesis Zero live coin view.');
      observed[outpoint] = coin;
    }
    _require(
        observed.length == inputs.length, 'Genesis Zero input is unavailable.');
    for (final input in inputs.cast<Map>()) {
      final key = (input['txid'] as String, input['index'] as int);
      final expected = input['coin'] as Map;
      final actual = observed[key];
      _require(
          actual != null &&
              actual.amount.toString() == expected['amount'] &&
              actual.bareScript == expected['script'] &&
              actual.blockDaaScore.toString() == expected['blockDaaScore'] &&
              actual.isCoinbase == expected['isCoinbase'] &&
              actual.covenantId == expected['covenantId'],
          'Genesis Zero input differs from the live node coin.');
    }
  }

  static GenesisZeroReview parse(
    Object? request, {
    required String activeNetwork,
    required String expectedSigner,
  }) {
    final req = _map(request, const {
      'protocol',
      'requestId',
      'networkId',
      'signerXOnly',
      'operation',
      'inputIndices',
      'covenantInputIndices',
      'body',
    });
    final op = req['operation'];
    _require(
        activeNetwork == network &&
            req['networkId'] == network &&
            req['protocol'] == protocol &&
            op is String,
        'Genesis Zero requires TN10.');
    final action = op as String;
    final signer = _hex(req['signerXOnly'], 64, 64);
    _require(signer == expectedSigner && signer.contains(RegExp('[1-9a-f]')),
        'The request does not match the selected TN10 signer.');
    final id = _hex(req['requestId'], 32, 32);
    final body = _map(req['body'], const {
      'version',
      'lockTime',
      'gas',
      'subnetworkId',
      'payloadHex',
      'inputs',
      'outputs',
    });
    final version = _number(body['version'], 1);
    final oldVersion = action == 'krc721-commit' || action == 'krc721-refund';
    _require(version == (oldVersion ? 0 : 1), 'Wrong transaction version.');
    final lock = _uint(body['lockTime']);
    final gas = _uint(body['gas']);
    final subnet = _hex(body['subnetworkId'], 40, 40);
    final payload = _hex(body['payloadHex'], 0, 500000);
    final inputs = _array(body['inputs'], 1);
    final outputs = _array(body['outputs'], 1);
    final signing = _indices(req['inputIndices'], inputs.length, 1);
    final scripts = _indices(req['covenantInputIndices'], inputs.length, 0);
    final scriptInputs = <int>[];
    final seen = <String>{};
    final covenants = <String?>[];
    final canonicalInputs = <Map<String, Object?>>[];
    var debit = BigInt.zero;
    for (var i = 0; i < inputs.length; i++) {
      final item = _map(inputs[i], const {
        'txid',
        'index',
        'sequence',
        'sigOpCount',
        'computeBudget',
        'signatureScript',
        'coin',
      });
      final txid = _hex(item['txid'], 64, 64);
      final index = _number(item['index'], 0xffffffff);
      _require(seen.add('$txid:$index'), 'Duplicate input outpoint.');
      final sequence = _uint(item['sequence']);
      final sigops = _number(item['sigOpCount'], 255);
      final budget = _number(item['computeBudget'], 65535);
      final signed = signing.contains(i);
      _require(
          item['signatureScript'] == '' &&
              (version == 0
                  ? sigops == 1 && budget == 0
                  : sigops == 0 && (!signed || budget >= 10)),
          'Unexpected input witness or compute budget.');
      final coin = _map(item['coin'], const {
        'amount',
        'script',
        'blockDaaScore',
        'isCoinbase',
        'covenantId'
      });
      final amount = _uint(coin['amount'], positive: true);
      final script = _hex(coin['script'], 2, 20000);
      final daa = _uint(coin['blockDaaScore']);
      _require(coin['isCoinbase'] is bool, 'Invalid coinbase flag.');
      final raw = coin['covenantId'];
      final covenant = raw == null ? null : _hex(raw, 64, 64);
      _require(
          !oldVersion || covenant == null, 'Version 0 cannot bind a covenant.');
      final p2sh = _p2sh.hasMatch(script);
      if (signed) {
        _require(p2sh || script == '20' + signer + 'ac',
            'Unsupported spend policy or wrong payer key.');
        if (p2sh || covenant != null) scriptInputs.add(i);
      }
      debit += amount;
      covenants.add(covenant);
      canonicalInputs.add({
        'txid': txid,
        'index': index,
        'sequence': sequence.toString(),
        'sigOpCount': sigops,
        'computeBudget': budget,
        'signatureScript': '',
        'coin': {
          'amount': amount.toString(),
          'script': script,
          'blockDaaScore': daa.toString(),
          'isCoinbase': coin['isCoinbase'],
          'covenantId': covenant
        },
      });
    }
    _require(_same(scriptInputs, scripts), 'Declared covenant inputs differ.');
    _checkRoles(action, inputs.length, signing, scripts);
    final canonicalOutputs = <Map<String, Object?>>[];
    var credit = BigInt.zero;
    for (final item in outputs) {
      final output = _map(item, const {'amount', 'script', 'covenant'});
      final amount = _uint(output['amount'], positive: true);
      final script = _hex(output['script'], 2, 20000);
      Map<String, Object?>? binding;
      if (output['covenant'] != null) {
        _require(!oldVersion, 'Version 0 cannot bind an output.');
        final value =
            _map(output['covenant'], const {'authorizingInput', 'covenantId'});
        final authorizer =
            _number(value['authorizingInput'], inputs.length - 1);
        final covenant = _hex(value['covenantId'], 64, 64);
        _require(
            covenants[authorizer] == null || covenants[authorizer] == covenant,
            'Covenant lineage mismatch.');
        binding = {'authorizingInput': authorizer, 'covenantId': covenant};
      }
      credit += amount;
      canonicalOutputs.add({
        'amount': amount.toString(),
        'script': script,
        'covenant': binding,
      });
    }
    _require(credit <= debit, 'Genesis Zero transaction is not funded.');
    return GenesisZeroReview._(
      action,
      id,
      signer,
      version,
      List.unmodifiable(signing),
      List.unmodifiable(scripts),
      debit - credit,
      jsonEncode({
        'version': version,
        'lockTime': lock.toString(),
        'gas': gas.toString(),
        'subnetworkId': subnet,
        'payloadHex': payload,
        'inputs': canonicalInputs,
        'outputs': canonicalOutputs,
      }),
    );
  }

  static void _checkRoles(
      String op, int n, List<int> signing, List<int> scripts) {
    final all = List.generate(n, (i) => i);
    (List<int>, List<int>)? expected;
    if (_allPlain.contains(op)) {
      expected = (all, const []);
    } else if (_ownerAndPayer.contains(op)) {
      expected = (const [0, 1], const [0]);
    } else if (_secondInput.contains(op)) {
      expected = (const [1], const []);
    } else if (_ownerOnly.contains(op)) {
      expected = (const [0], const [0]);
    } else if (_firstInput.contains(op)) {
      expected = (const [0], const []);
    } else if (_payerTail.contains(op) && n >= 2) {
      expected = (all.sublist(1), const []);
    } else if (_plannerRoles.contains(op)) {
      // Mint positions are not universal; a builder must prove them.
      return;
    } else {
      expected = switch (op) {
        'burn' => (signing.length == 1 ? const [0] : const [0, 1], const [0]),
        'sweep' when n >= 2 => ([n - 1], const []),
        'stake' || 'unstake' => (const [1, 2], const [1]),
        'profile' => (all, const [0]),
        'krc721-refund' when n >= 2 => (all, all.sublist(1)),
        _ => null,
      };
    }
    _require(
        expected != null &&
            _same(signing, expected.$1) &&
            _same(scripts, expected.$2),
        'Unexpected signer roles for $op.');
  }

  static List<int> _indices(Object? value, int n, int min) {
    final items = _array(value, min);
    final result = <int>[];
    for (final item in items) {
      final index = _number(item, n - 1);
      _require(
          result.isEmpty || result.last < index, 'Non-canonical input order.');
      result.add(index);
    }
    return result;
  }

  static final _p2sh = RegExp(r'^aa20[0-9a-f]{64}87$');
  static final _hexChar = RegExp(r'[^0-9a-f]');
  static final _notDigit = RegExp(r'[^0-9]');
  static final _max = (BigInt.one << 64) - BigInt.one;
  static String _hex(Object? value, int min, int max) {
    if (value is! String ||
        value.length < min ||
        value.length > max ||
        value.length.isOdd ||
        _hexChar.hasMatch(value)) {
      throw const FormatException('Non-canonical Genesis Zero hex.');
    }
    return value;
  }

  static BigInt _uint(Object? value, {bool positive = false}) {
    if (value is! String ||
        value.isEmpty ||
        value.length > 20 ||
        (value.length > 1 && value.startsWith('0')) ||
        _notDigit.hasMatch(value)) {
      throw const FormatException(
          'Non-canonical Genesis Zero amount or counter.');
    }
    final parsed = BigInt.parse(value);
    _require(parsed <= _max && (!positive || parsed > BigInt.zero),
        'Genesis Zero amount or counter is out of range.');
    return parsed;
  }

  static int _number(Object? value, int max) {
    if (value is! int || value < 0 || value > max) {
      throw const FormatException('Genesis Zero integer is out of range.');
    }
    return value;
  }

  static List<Object?> _array(Object? value, int min) {
    if (value is! List || value.length < min || value.length > 256) {
      throw const FormatException('Unexpected Genesis Zero array size.');
    }
    return List<Object?>.of(value);
  }

  static Map<String, Object?> _map(Object? value, Set<String> keys) {
    if (value is! Map ||
        value.length != keys.length ||
        !keys.every(value.containsKey)) {
      throw const FormatException('Unexpected Genesis Zero request fields.');
    }
    return Map<String, Object?>.from(value);
  }

  static bool _same(List<int> a, List<int> b) =>
      a.length == b.length &&
      List.generate(a.length, (i) => i).every((i) => a[i] == b[i]);

  static void _require(bool valid, String reason) {
    if (!valid) throw FormatException(reason);
  }
}

/// A coin found unspent by a TN10 chain adapter, separate from the proposed
/// transaction. The adapter must supply version-zero bare locking scripts.
final class GenesisZeroObservedCoin {
  const GenesisZeroObservedCoin({
    required this.txid,
    required this.index,
    required this.amount,
    required this.bareScript,
    required this.blockDaaScore,
    required this.isCoinbase,
    required this.covenantId,
  });
  final String txid, bareScript;
  final String? covenantId;
  final int index;
  final BigInt amount, blockDaaScore;
  final bool isCoinbase;
}
