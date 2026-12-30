import 'dart:convert';

import '../lib/src/services/genesis_zero_catalog_index.dart';
import '../lib/src/services/genesis_zero_collection_source.dart';
import '../lib/src/services/genesis_zero_mint_policy_display.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';

void check(bool value, String message) {
  if (!value) throw StateError(message);
}

Future<void> main(List<String> args) async {
  final items = GenesisZeroCatalogItems<int>();
  const maker =
      '2053e555570ea507b9472b6632f7f7106286e7c4884979f801b5372d8a955f8b0eac';
  final ids = List.generate(8, (i) => i.toRadixString(16).padLeft(64, '0'));
  var call = 0;
  final index = GenesisZeroCatalogIndex(
    fetch: (uri) async {
      final before = ['0', '50', '30'][call];
      check(uri.queryParameters['before'] == before, 'Exclusive cursor');
      List<int> page = [
        [0, 1, 2, 3],
        [3, 4],
        [5, 6, 7],
      ][call];
      final header = ['50', '30', null][call++];
      return GenesisZeroCatalogHttpPage([
        for (final n in page)
          {
            'transaction_id': ids[n],
            'is_accepted': true,
            'outputs': [
              {'script_public_key': maker, 'amount': 5000000000},
            ],
          },
        {
          'transaction_id': 'f' * 64,
          'is_accepted': true,
          'outputs': [
            {'script_public_key': maker, 'amount': 1},
          ],
        },
      ], header);
    },
  );
  final first = await index.page();
  for (final id in first.ids) {
    items.add(id, ids.indexOf(id));
  }
  check(items.visible((_) => true).join() == '0123', 'Four cards initially');
  items.more();
  final second = await index.page(before: first.next!);
  for (final id in second.ids) {
    items.add(id, ids.indexOf(id));
  }
  check(!items.enough && items.total == 5, 'Do not stop after one new card');
  final third = await index.page(before: second.next!);
  for (final id in third.ids) {
    items.add(id, ids.indexOf(id));
  }
  check(
    third.next == null &&
        items.enough &&
        items.visible((_) => true).join() == '01234567',
    'Next four and dedup',
  );
  check(items.visible((x) => x == 6).single == 6, 'Search prefetched cards');
  final stuck = GenesisZeroCatalogIndex(
    fetch: (_) async => const GenesisZeroCatalogHttpPage([], '50'),
  );
  try {
    await stuck.page(before: 50);
    throw StateError('Repeated cursor must not be used');
  } on FormatException catch (_) {}
  print(
    'Catalog paging: 4 + 4 across sparse pages, exact Maker fee, dedup and cursor',
  );
  if (!args.contains('--live')) return;
  final source = GenesisZeroCollectionSource(GenesisZeroTn10Source());
  final found = <String, GenesisZeroLaunchCandidate>{};
  for (final txid in GenesisZeroTn10Source.catalogAnchors) {
    final c = await source.lookup(txid);
    found[c.collectionId] = c;
    print(
      jsonEncode({
        'id': c.collectionId,
        'bind': c.bindId,
        'name': c.declaredName,
        'policy': c.mintPolicy.name,
      }),
    );
  }
  if (args.contains('--archive')) {
    final liveIndex = const GenesisZeroCatalogIndex();
    for (final inbox in [null, ...GenesisZeroCatalogIndex.inboxes]) {
      try {
        final livePage = await liveIndex.page(inbox: inbox);
        print(
          'Archive ${inbox?.substring(0, 8) ?? "Maker"}: '
          '${livePage.ids.length} candidate releases; continuation: ${livePage.next}',
        );
        for (final id in livePage.ids) {
          if (found.values.any((c) => c.bindId == id)) continue;
          try {
            final c = await source.lookup(id);
            found[c.collectionId] = c;
            print(
              jsonEncode({
                'id': c.collectionId,
                'bind': id,
                'name': c.declaredName,
                'policy': c.mintPolicy.name,
              }),
            );
          } on FormatException catch (_) {}
        }
      } on FormatException catch (error) {
        print('Archive unavailable: ${error.message}');
      }
    }
  }
  check(
    found.values.any(
      (c) =>
          c.declaredName.startsWith('MGB-01') &&
          c.mintPolicy == GenesisZeroMintPolicyDisplay.openLanes,
    ),
    'MGB-01 policy',
  );
  check(
    found.values.any(
      (c) =>
          c.declaredName == 'HNY' &&
          c.mintPolicy == GenesisZeroMintPolicyDisplay.ticket,
    ),
    'HNY policy',
  );
  check(
    found.values.any(
      (c) =>
          c.declaredName == 'The Cult' &&
          c.mintPolicy == GenesisZeroMintPolicyDisplay.staking,
    ),
    'The Cult policy',
  );
  print(
    'Live catalog publication and policy verified: ${found.length} distinct collections',
  );
}
