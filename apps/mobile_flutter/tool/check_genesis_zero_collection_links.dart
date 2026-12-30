import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_collection_link.dart';
import '../lib/src/services/genesis_zero_collection_source.dart';
import '../lib/src/services/genesis_zero_chain_readback.dart';
import '../lib/src/services/genesis_zero_live_coins.dart';
import '../lib/src/services/genesis_zero_mint_counters.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

void check(bool yes, String message) {
  if (!yes) throw StateError(message);
}

void rejects(void Function() run) {
  try {
    run();
  } on FormatException {
    return;
  }
  throw StateError('Expected validation failure');
}

const link =
    'https://kasgenesiszero.com/#col/'
    'ba54c07ed72511f4c64b48502c35c9ca00631dbe246d1a74dcf5f4034a6a4c76';

Future<void> main(List<String> args) async {
  final collection = GenesisZeroCollectionLink.parse(link)!;
  if (args.length == 1 && args[0] == 'live-launch') {
    final tn10 = GenesisZeroTn10Source();
    final launch = await GenesisZeroCollectionSource(tn10).lookupCollection(
      collection,
      check: () {},
      progress: (page) => stderr.writeln('TN10 history page $page'),
    );
    check(
      launch.collectionId == collection &&
          launch.declaredCapacity == 7000 &&
          launch.declaredName.startsWith('MGB-01'),
      'Wrong collection',
    );
    stderr.writeln('TN10 located ${launch.declaredName} via ${launch.bindId}');
    stdout.writeln(
      jsonEncode({
        'collectionId': collection,
        'bindId': launch.bindId,
        'initId': launch.initId,
        'bindTx': await tn10.readTransaction(launch.bindId),
        'initTx': await tn10.readTransaction(launch.initId),
        'capacity': launch.declaredCapacity,
      }),
    );
    return;
  }
  if (args.length == 2 && args[0] == 'live-counters') {
    final plan = jsonDecode(File(args[1]).readAsStringSync()) as Map;
    final lanes = GenesisZeroMintLane.decode(plan['lanes'], capacity: 7000);
    check(lanes.length == 64, 'Expected 64 lanes in MGB-01');
    final node = await OtsTn10Rpc.connect();
    try {
      final launch = plan['launch'] as Map;
      final index = plan['recordIndex'] as int;
      final output = launch['bindTx']['outputs'][index] as Map;
      final record = GenesisZeroPublicCell(
        txid: launch['bindId'] as String,
        index: index,
        covenant: collection,
        script: output['script_public_key'] as String,
        sompi: BigInt.parse(output['amount'].toString()),
      );
      check(await GenesisZeroChainReadback(node).matchesLiveCell(
        cell: record, current: () => true,
      ), 'MGB-01 publication cell not present on synced TN10 node');
      final rows = await node.loadCandidateUtxos(
        lanes.map((c) => c.address).toSet(),
      );
      final counters = GenesisZeroMintCounters.read(collection, lanes, rows);
      final verified = GenesisZeroLiveCoins.decodeMintCohort(
        rows,
        collection,
        lanes,
      );
      check(verified.length == 64, 'Live MGB-01 cohort is incomplete');
      stderr.writeln(
        'Synced TN10 node: 64/64 verified counters; ${counters.left} places.',
      );
      stdout.writeln(
        jsonEncode([
          for (final c in verified)
            {
              'txid': c.txid,
              'index': c.index,
              'script': c.bareScript,
              'scriptVersion': 0,
              'amount': c.amount.toString(),
              'covenantId': c.covenantId,
              'isCoinbase': c.isCoinbase,
              'blockDaaScore': c.blockDaaScore.toString(),
            },
        ]),
      );
    } finally {
      await node.close();
    }
    return;
  }

  check(GenesisZeroCollectionLink.parse(' $link ') == collection, 'Valid link');
  for (final invalid in [
    link.replaceFirst('https:', 'http:'),
    link.replaceFirst('.com', '.com.evil.test'),
    link.replaceFirst('kasgenesiszero', 'user@kasgenesiszero'),
    link.replaceFirst('.com', '.com:8080'),
    link.replaceFirst('/#', '/other#'),
    link.replaceFirst('/#', '/?test=1#'),
    '$link/another',
  ]) {
    check(
      GenesisZeroCollectionLink.parse(invalid) == null,
      'Accepted $invalid',
    );
  }
  final bind = 'ab' * 32, mint = 'cd' * 32;
  final publish = ascii
      .encode('{"t":"genesis0/collection/publish/staking"}')
      .map((c) => c.toRadixString(16).padLeft(2, '0'))
      .join();
  Map<String, Object?> output(String id, int index) => {
    'transaction_id': id,
    'index': index,
    'covenant_id': collection,
    'covenant_authorizing_input': 0,
  };
  final anchor = {
    'transaction_id': mint,
    'block_time': 321,
    'is_accepted': true,
    'payload': '00',
    'outputs': [const {}, output(mint, 1)],
    'inputs': [
      {'previous_outpoint_hash': bind, 'previous_outpoint_index': 2},
    ],
  };
  var pages = 0;
  final trace = GenesisZeroTn10Source(
    read: (uri) async {
      check(uri.host == GenesisZeroTn10Source.host, 'Unexpected host');
      if (uri.path.endsWith('full-transactions-page')) {
        final page = pages++;
        check(
          uri.queryParameters['before'] == (page == 0 ? '0' : '501'),
          'Wrong cursor',
        );
        if (page == 0)
          return [
            {...anchor, 'is_accepted': false, 'block_time': 500},
          ];
        return [anchor];
      }
      if (uri.path.endsWith(mint)) return anchor;
      if (uri.path.endsWith(bind)) {
        return {
          ...anchor,
          'transaction_id': bind,
          'payload': publish,
          'outputs': [const {}, const {}, output(bind, 2)],
        };
      }
      throw StateError('Unexpected URL $uri');
    },
  );
  check(
    await trace.findCollectionBind(collection, check: () {}) == bind &&
        pages == 2,
    'Nonzero authorizer ancestry did not find staking BIND',
  );

  final lanes = GenesisZeroMintLane.decode([
    for (var i = 0; i < 64; i++)
      {
        'lane': i,
        'capacity': 1,
        'script': 'aa20${i.toRadixString(16).padLeft(64, '0')}87',
        'initial': '2000000',
        'floor': '1000000',
        'step': '1000000',
      },
  ], capacity: 64);
  final rows = [
    for (final lane in lanes)
      {
        'address': lane.address,
        'outpoint': {'transactionId': 'ce' * 32, 'index': lane.index},
        'utxoEntry': {
          'isCoinbase': false,
          'covenantId': collection,
          'scriptPublicKey': '0000${lane.script}',
          'amount': '2000000',
          'blockDaaScore': '100',
        },
      },
  ];
  check(
    GenesisZeroLiveCoins.decodeMintCohort(rows, collection, lanes).length == 64,
    'Mint discovery should accept all 64 exact counters',
  );
  rejects(
    () => GenesisZeroLiveCoins.decodeMintCohort(
      rows.skip(1).toList(),
      collection,
      lanes,
    ),
  );
  rejects(
    () => GenesisZeroLiveCoins.decodeMintCohort(
      [...rows, rows.first],
      collection,
      lanes,
    ),
  );
  rejects(
    () => GenesisZeroLiveCoins.decode(rows, [
      for (final lane in lanes)
        GenesisZeroCoinLocator(
          address: lane.address,
          index: lane.index,
          txid: 'ce' * 32,
          bareScript: lane.script,
          covenantId: collection,
        ),
    ]),
  );
  stdout.writeln(
    'Collection share URL, paged BIND ancestry, and 64-counter mint boundary passed.',
  );
}
