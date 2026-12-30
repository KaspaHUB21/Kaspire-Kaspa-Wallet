import 'dart:convert';
import 'dart:io';

import 'package:kasvault_wallet/src/services/genesis_zero_collection_source.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_identity.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_tn10_source.dart';

void check(bool value, String label) {
  if (!value) throw StateError(label);
}

Future<void> main(List<String> args) async {
  final fixture = jsonDecode(File(args.single).readAsStringSync()) as Map;
  final record = fixture['fixtures']['record'] as Map;
  final launch = (fixture['chainIdentity'] as List).cast<Map>().singleWhere(
    (row) => row['launch_outpoint_hash'] == record['launch_outpoint_hash'],
  );
  final d = launch['D'];
  final bindId = 'ab' * 32;
  final initId = 'cd' * 32;
  final root = 'aa20${launch['root_hash']}87';
  final name = record['name'];
  final n = record['s_lane_data']['N'];
  final init = <String, Object?>{
    'transaction_id': initId,
    'is_accepted': true,
    'payload': GenesisZeroIdentity.hex(
      utf8.encode('{"t":"genesis0/collection/deploy"}$n $name'),
    ),
    'inputs': [
      {
        'previous_outpoint_hash': launch['o']['txid'],
        'previous_outpoint_index': launch['o']['index'],
        'covenant_id': null,
      },
    ],
    'outputs': [
      {
        'index': 0,
        'script_public_key': root,
        'amount': launch['v0'],
        'covenant_id': d,
        'covenant_authorizing_input': 0,
      },
      {'index': 1},
    ],
  };
  // Only test the launch lookup. These bytes are NOT a real record projection.
  final bind = <String, Object?>{
    'transaction_id': bindId,
    'is_accepted': true,
    'payload':
        '${GenesisZeroIdentity.hex(ascii.encode('{"t":"genesis0/collection/publish"}'))}${'34' * 32}f0',
    'inputs': [
      {'previous_outpoint_hash': initId, 'previous_outpoint_index': 0},
      {'previous_outpoint_hash': initId, 'previous_outpoint_index': 1},
    ],
    'outputs': [
      for (var i = 0; i < 2; i++)
        {
          'index': i,
          'script_public_key': root,
          'amount': 100000000,
          'covenant_id': d,
          'covenant_authorizing_input': 0,
        },
    ],
  };

  GenesisZeroCollectionSource resolver(Map initRow, Map bindRow) =>
      GenesisZeroCollectionSource(
        GenesisZeroTn10Source(
          read: (uri) async {
            check(
              uri.scheme == 'https' && uri.host == 'api-tn10.kaspa.org',
              'TN10 host only',
            );
            final id = uri.pathSegments.last;
            if (id == initId) return initRow;
            if (id == bindId) return bindRow;
            throw StateError('Unexpected predecessor request');
          },
        ),
      );

  final matched = await resolver(init, bind).lookup(bindId);
  check(
    matched.collectionId == d &&
        matched.initId == initId &&
        matched.declaredName == name &&
        matched.declaredCapacity == n,
    'official fixture identifies the exact collection and its declared metadata',
  );

  Future<void> rejects(String label, Map initRow, Map bindRow) async {
    try {
      await resolver(initRow, bindRow).lookup(bindId);
    } on FormatException {
      return;
    }
    throw StateError('Accepted: $label');
  }

  await rejects('BIND is unaccepted', init, {...bind, 'is_accepted': false});
  await rejects('INIT is unaccepted', {...init, 'is_accepted': false}, bind);
  await rejects('different predecessor returned', {
    ...init,
    'transaction_id': 'ef' * 32,
  }, bind);
  final rootRows = init['outputs'] as List;
  await rejects('wrong INIT covenant', {
    ...init,
    'outputs': [
      {...rootRows.first as Map, 'covenant_id': 'ef' * 32},
      rootRows.last,
    ],
  }, bind);
  final bindRows = bind['outputs'] as List;
  await rejects('wrong BIND authorizer', init, {
    ...bind,
    'outputs': [
      bindRows.first,
      {...bindRows.last as Map, 'covenant_authorizing_input': 1},
    ],
  });
  await rejects('BIND spends change instead of root', init, {
    ...bind,
    'inputs': [
      {'previous_outpoint_hash': initId, 'previous_outpoint_index': 1},
      (bind['inputs'] as List).last,
    ],
  });
  stdout.writeln(
    'Genesis Zero: matching INIT/BIND candidate and six rejected history cases passed.',
  );
}
