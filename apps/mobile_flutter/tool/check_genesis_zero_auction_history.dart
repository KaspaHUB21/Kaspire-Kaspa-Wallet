import '../lib/src/kaspa_address.dart';
import '../lib/src/services/genesis_zero_auction_history.dart';
import '../lib/src/services/genesis_zero_chain_readback.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

const bidHead =
    '7b2274223a2267656e65736973302f6c697374696e672f6269642f61756374696f6e227d';
const bindHead =
    '7b2274223a2267656e65736973302f636f6c6c656374696f6e2f7075626c697368227d';
final root = '11' * 32,
    first = '22' * 32,
    second = '33' * 32,
    collection = '44' * 32;

void check(bool value) {
  if (!value) throw StateError('Auction history fixture failed.');
}

Future<void> refuses(Future<Object?> Function() run, String fragment) async {
  try {
    await run();
  } on FormatException catch (error) {
    check(error.message.toString().contains(fragment));
    return;
  }
  throw StateError('Expected auction to refuse: $fragment.');
}

Map<String, Object?> bid(
  String id,
  String previous, {
  String payload = bidHead,
}) => {
  'transaction_id': id,
  'payload': payload + '00',
  'inputs': [
    {'previous_outpoint_hash': previous, 'previous_outpoint_index': 0},
  ],
};

GenesisZeroAuctionHistory<String> scenario({
  String live = '',
  Map<String, String> spends = const {},
  Map<String, Map<String, Object?>> rows = const {},
  List<int>? progress,
  void Function()? current,
}) => GenesisZeroAuctionHistory<String>(
  authenticate: (follow) async => {
    'kind': follow.isEmpty ? 'english' : 'english-bid',
    'txid': follow.isEmpty ? root : follow.last['transaction_id'],
    'bids': follow.map((r) => r['transaction_id']).toList(),
  },
  probe: (head) async => head['txid'] == live ? 'full live cohort' : null,
  spender: (head) async => spends[head['txid']],
  read: (id) async => rows[id]!,
  check: current ?? () {},
  progress: (n) => progress?.add(n),
);

Future<void> main(List<String> args) async {
  if (args.isNotEmpty) {
    if (args.length != 2 || args.first != '--live')
      throw ArgumentError('Use --live with a public TN10 LIST ID.');
    await liveCheck(args.last);
    return;
  }
  final rows = {first: bid(first, root), second: bid(second, first)},
      spends = {root: first, first: second};
  final unbid = await scenario(live: root).resolve(root);
  check(unbid.follow.isEmpty && unbid.head['txid'] == root);
  final steps = <int>[];
  final followed = await scenario(
    live: second,
    rows: rows,
    spends: spends,
    progress: steps,
  ).resolve(root);
  check(
    followed.follow.length == 2 &&
        followed.head['txid'] == second &&
        steps.join(',') == '0,1,2',
  );
  await refuses(
    () => scenario(spends: spends, rows: rows).resolve(root),
    'no longer sees',
  );
  await refuses(
    () =>
        scenario(spends: {root: first, first: root}, rows: rows).resolve(root),
    'duplicate',
  );
  await refuses(
    () => scenario(
      spends: spends,
      rows: {first: bid(first, second)},
    ).resolve(root),
    'does not spend',
  );
  await refuses(
    () => scenario(
      spends: spends,
      rows: {first: bid(first, root, payload: bindHead)},
    ).resolve(root),
    'outside',
  );
  var active = true;
  final changed = GenesisZeroAuctionHistory<String>(
    authenticate: (_) async => {'kind': 'english', 'txid': root, 'bids': []},
    probe: (_) async => null,
    spender: (_) async {
      active = false;
      return first;
    },
    read: (_) async =>
        throw StateError('A changed wallet must not request another bid.'),
    check: () {
      if (!active) throw const FormatException('view changed');
    },
    progress: (_) {},
  );
  await refuses(() => changed.resolve(root), 'view changed');

  final address = kaspaScriptHashAddress('42' * 32, prefix: 'kaspatest');
  final calls = <int>[];
  final source = GenesisZeroTn10Source(
    read: (uri) async {
      check(
        uri.host == 'api-tn10.kaspa.org' &&
            uri.path == '/addresses/$address/full-transactions',
      );
      final offset = int.parse(uri.queryParameters['offset']!);
      calls.add(offset);
      if (offset == 0)
        return List.generate(
          25,
          (i) => {
            'transaction_id': second,
            'is_accepted': true,
            'inputs': [
              {
                'previous_outpoint_hash': root,
                'previous_outpoint_index': i + 1,
              },
            ],
          },
        );
      return [
        {...bid(second, root), 'is_accepted': false},
        {...bid(first, root), 'is_accepted': true},
      ];
    },
  );
  check(
    await source.findAuctionSpender(address, root, 0, check: () {}) == first,
  );
  check(calls.join(',') == '0,25');
  final conflicting = GenesisZeroTn10Source(
    read: (_) async => [
      {...bid(first, root), 'is_accepted': true},
      {...bid(second, root), 'is_accepted': true},
    ],
  );
  await refuses(
    () => conflicting.findAuctionSpender(address, root, 0, check: () {}),
    'conflicting',
  );
  final bind = GenesisZeroTn10Source(
    read: (uri) async => [
      {
        'transaction_id': second,
        'is_accepted': true,
        'payload': bidHead,
        'outputs': [
          {'covenant_id': collection},
        ],
      },
      {
        'transaction_id': first,
        'is_accepted': true,
        'payload': bindHead,
        'outputs': [
          {'covenant_id': collection},
        ],
      },
    ],
  );
  check(
    await bind.findAuctionCollectionBind(collection, check: () {}) == first,
  );
  Map<String, Object?> lineage(
    String id,
    String previous, {
    String payload = bidHead,
  }) => {
    'transaction_id': id,
    'is_accepted': true,
    'payload': payload,
    'inputs': [
      {'previous_outpoint_hash': previous, 'previous_outpoint_index': 0},
    ],
    'outputs': [
      {
        'transaction_id': id,
        'index': 0,
        'covenant_id': collection,
        'covenant_authorizing_input': 0,
      },
    ],
  };
  final heritage = GenesisZeroTn10Source(
    read: (uri) async {
      if (uri.path == '/transactions/$first') return lineage(first, second);
      if (uri.path == '/transactions/$second')
        return lineage(second, '55' * 32, payload: bindHead);
      throw StateError(
        'A successful ancestry walk must not scan unrelated maker history.',
      );
    },
  );
  check(
    await heritage.findAuctionCollectionBind(
          collection,
          listing: lineage(root, first),
          check: () {},
        ) ==
        second,
  );
  print(
    'Auction discovery: unbid and two-bid chain, paged spender, BIND hint and five failure/cancellation cases passed.',
  );
}

Future<void> liveCheck(String listing) async {
  final source = GenesisZeroTn10Source();
  final row = await source.readTransaction(listing);
  final output = (row['outputs'] as List).first as Map;
  final head = GenesisZeroPublicCell(
    txid: listing,
    index: 0,
    covenant: output['covenant_id'] as String,
    script: output['script_public_key'] as String,
    sompi: BigInt.parse(output['amount'].toString()),
  );
  final node = await OtsTn10Rpc.connect();
  try {
    final live = await GenesisZeroChainReadback(node)
        .matchesLiveCell(cell: head, current: () => true);
    final spender = await source.findAuctionSpender(
      head.address,
      listing,
      0,
      check: () {},
    );
    if (!live && spender == null)
      throw StateError('No verified original or successor hint available.');
    if (spender != null) {
      final next = await source.readTransaction(spender);
      check(next['is_accepted'] == true);
      final inputs = next['inputs'] as List;
      check(
        inputs.whereType<Map>().any(
          (i) =>
              i['previous_outpoint_hash'] == listing &&
              i['previous_outpoint_index'].toString() == '0',
        ),
      );
      print('Live TN10: original escrow spender matched the exact outpoint.');
    } else {
      print(
        'Live TN10: original auction escrow independently present; no spender located by the address index.',
      );
    }
    final bind = await source.findAuctionCollectionBind(
      head.covenant,
      listing: row,
      check: () {},
    );
    print(
      bind == null
          ? 'No BIND hint in bounded maker history.'
          : 'Live TN10: BIND hint found for the auction collection.',
    );
  } finally {
    await node.close();
  }
}
