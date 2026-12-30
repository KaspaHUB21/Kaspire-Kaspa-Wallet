import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_review.dart';

// Upstream vectors are data, not scripts. This test never connects, signs, or
// submits a transaction. Pass the pinned covenant-v1-vectors.json as argv[0].
void main(List<String> args) {
  if (args.length != 1) throw ArgumentError('Pass covenant-v1-vectors.json.');
  final data = jsonDecode(File(args.single).readAsStringSync()) as Map;
  GenesisZeroReview read(Map request, {String network = 'testnet-10'}) =>
      GenesisZeroReview.parse(request,
          activeNetwork: network,
          expectedSigner: request['signerXOnly'] as String);
  void rejects(String name, void Function() action) {
    try {
      action();
    } on FormatException {
      return;
    }
    throw StateError('Accepted malformed vector: $name');
  }

  var valid = 0, rejected = 0;
  for (final row in data['valid'] as List) {
    final request = row['request'] as Map;
    final review = read(request);
    if (review.requestId != request['requestId'] ||
        review.feeSompi.isNegative ||
        !review.matchesLocalPlan(read(request))) {
      throw StateError('Wrong review for ' + (row['id'] as String));
    }
    rejects('wrong network', () => read(request, network: 'mainnet'));
    valid++;
  }
  for (final row in data['invalid'] as List) {
    rejects(row['id'] as String, () => read(row['request'] as Map));
    rejected++;
  }
  final req = (data['valid'] as List).first['request'] as Map;
  final baseline = read(req);
  final observed = [
    for (final item in (baseline.transactionBody['inputs'] as List).cast<Map>())
      GenesisZeroObservedCoin(
        txid: item['txid'] as String,
        index: item['index'] as int,
        amount: BigInt.parse(item['coin']['amount'] as String),
        bareScript: item['coin']['script'] as String,
        blockDaaScore: BigInt.parse(item['coin']['blockDaaScore'] as String),
        isCoinbase: item['coin']['isCoinbase'] as bool,
        covenantId: item['coin']['covenantId'] as String?,
      ),
  ];
  baseline.matchUnspentInputs(observedNetwork: 'testnet-10', unspent: observed);
  rejects(
      'wrong node network',
      () => baseline.matchUnspentInputs(
            observedNetwork: 'mainnet',
            unspent: observed,
          ));
  rejects(
      'missing unspent input',
      () => baseline.matchUnspentInputs(
            observedNetwork: 'testnet-10',
            unspent: [],
          ));
  final coin = observed.single;
  final changedCoin = GenesisZeroObservedCoin(
    txid: coin.txid,
    index: coin.index,
    amount: coin.amount + BigInt.one,
    bareScript: coin.bareScript,
    blockDaaScore: coin.blockDaaScore,
    isCoinbase: coin.isCoinbase,
    covenantId: coin.covenantId,
  );
  rejects(
      'altered live coin',
      () => baseline.matchUnspentInputs(
            observedNetwork: 'testnet-10',
            unspent: [changedCoin],
          ));
  final returned = baseline.transactionBody;
  final original =
      ((returned['outputs'] as List).first as Map)['script'] as String;
  ((returned['outputs'] as List).first as Map)['script'] =
      original == '51' ? '52' : '51';
  final changed = read({...req, 'body': returned});
  if (changed.matchesLocalPlan(baseline) ||
      !baseline.matchesLocalPlan(read(req))) {
    throw StateError('The reviewed output was not bound immutably.');
  }
  final outputs = baseline.transactionBody['outputs'] as List;
  final first = Map.of(outputs.first as Map)
    ..['amount'] = '18446744073709551615';
  rejects(
      'unfunded body',
      () => read({
            ...req,
            'body': {
              ...baseline.transactionBody,
              'outputs': [first, ...outputs.skip(1)]
            },
          }));
  stdout.writeln('Genesis Zero: $valid valid and $rejected invalid fixture '
      'requests; TN10 restriction, live coin matching, exact output binding '
      'and fee bounds passed.');
}
