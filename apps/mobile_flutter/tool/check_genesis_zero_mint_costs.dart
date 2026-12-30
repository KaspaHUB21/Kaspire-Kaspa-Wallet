import 'dart:convert';
import 'dart:io';

import '../lib/src/kaspa_address.dart';
import '../lib/src/services/genesis_zero_market_approval.dart';
import '../lib/src/services/genesis_zero_mint_costs.dart';

const owner =
    '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798';
const wallet = '000020${owner}ac';
const fee = 252063000;
const maker =
    '00002053e555570ea507b9472b6632f7f7106286e7c4884979f801b5372d8a955f8b0eac';

void check(bool value) {
  if (!value) throw StateError('The mint debit disclosure differs.');
}

void main(List<String> args) {
  final pool = '0000aa20${'f' * 64}87';
  final cid = 'c' * 64;
  final covenant = {'covenantId': cid, 'authorizingInput': 0};
  Map coin(int value, String script, [Map? cv]) => {
    'value': '$value',
    'scriptPublicKey': script,
    if (cv != null) 'covenant': cv,
  };
  final plain = '000020${'b' * 64}ac';
  GenesisZeroMintCosts quote(
    int price,
    int change,
    int contribution,
    String creator, {
    String changeScript = wallet,
    int priceDifference = 0,
  }) {
    final inputs = [
      {
        'utxo': {'amount': '${119383195 + contribution}', 'covenantId': cid},
      },
      {
        'utxo': {
          'amount': '${360000000 + fee + price + change - contribution}',
          'scriptPublicKey': wallet,
        },
      },
    ];
    final outputs = [
      coin(119383195, pool, covenant),
      coin(110000000, pool, covenant),
      coin(125000000, maker),
      coin(125000000, pool),
      if (price > 0) coin(price + priceDifference, creator),
      if (change > 0) coin(change, changeScript),
    ];
    return GenesisZeroMintCosts.fromTransaction(
      {'inputs': inputs, 'outputs': outputs},
      ownerKey: owner,
      fee: fee,
      creatorPrice: price,
    );
  }

  final free = quote(0, 8180480475332, 14336, plain);
  check(
    free.terms.creator == 0 &&
        free.total == 612048664 &&
        free.spendableDecrease == free.total &&
        free.terms.subtotal == 360000000 &&
        free.outputRoles.last == 'Change to your wallet' &&
        genesisZeroTkas(free.total) == '6.12048664 tKAS' &&
        genesisZeroTkas(-14336) == '−0.00014336 tKAS',
  );
  final priced = quote(131000000, 0, 14336, plain);
  check(
    priced.total == 743048664 &&
        priced.change == 0 &&
        priced.outputRoles.last == 'Creator mint price',
  );
  final self = quote(131000000, 20000000, -100, wallet);
  check(
    self.total == 743063100 &&
        self.spendableDecrease == 612063100 &&
        self.creatorReturnsToPayer,
  );
  for (final corrupt in <void Function()>[
    () => quote(0, 100000000, 14336, plain, changeScript: plain),
    () => quote(131000000, 0, 14336, plain, priceDifference: 1),
  ]) {
    try {
      corrupt();
    } on FormatException {
      continue;
    }
    throw StateError('Unexpected mint outputs were not rejected.');
  }
  print(
    'Mint cost disclosure: free creator, paid creator, self payout, no change and counter adjustment passed.',
  );
  if (args.isEmpty) return;
  final altbaddies = args.length == 2 && args[1] == 'altbaddies';
  final prefix = altbaddies ? 'ALT_BROWSER_REVIEW ' : 'MGB_BROWSER_REVIEW ';
  final line = File(args.first)
      .readAsLinesSync()
      .singleWhere((s) => s.startsWith(prefix));
  final packet = jsonDecode(line.substring(prefix.length)) as Map;
  final draft = GenesisZeroMarketApproval(
    'mint',
    kaspaAddressFromOwnerId(owner, prefix: 'kaspatest'),
    packet,
  );
  final costs = draft.mintCosts!;
  check(
    costs.terms.creator == (altbaddies ? 2100000000 : 131000000) &&
        costs.terms.protocol == 250000000 &&
        costs.terms.nftFunding == 110000000 &&
        costs.total == costs.payer - costs.change &&
        costs.outputRoles.length ==
            (draft.transaction['outputs'] as List).length,
  );
  print(
    'Packaged ${altbaddies ? 'Altbaddies' : 'MGB-01'} mint: wallet debit ${genesisZeroTkas(costs.total)}, explicitly excludes change.',
  );
}
