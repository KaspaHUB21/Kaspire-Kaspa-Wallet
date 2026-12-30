import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_gallery_media.dart';
import '../lib/src/services/genesis_zero_gallery_item.dart';
import '../lib/src/services/genesis_zero_collection_source.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';

Future<void> main(List<String> args) async {
  final input = jsonDecode(File(args.first).readAsStringSync()) as Map;
  final bind = input['bindId'] as String;
  final source = GenesisZeroTn10Source();
  final media = GenesisZeroGalleryMedia(source);
  final preview = await media.cover(bind);
  if (preview == null || preview.isEmpty)
    throw StateError('MGB has no supported verified preview');
  print(
    'MGB-01: decoded ${preview.length} bytes of commitment-checked cover art.',
  );
  int? cursor = 0;
  var unique = <String>{};
  for (var i = 0; i < 10 && cursor != null; i++) {
    final page = await source.readGalleryPage(before: cursor, limit: 40);
    unique.addAll(
      page.rows
          .map(GenesisZeroTn10Source.catalogPublication)
          .whereType<String>(),
    );
    cursor = page.next;
    if (unique.contains(bind)) break;
  }
  if (unique.isEmpty)
    throw StateError('Directory did not discover launch data');
  final seed = await Future.wait(
    GenesisZeroTn10Source.catalogAnchors.map(
      GenesisZeroCollectionSource(source).lookup,
    ),
  );
  if (!seed.any(
    (c) => c.bindId == bind && c.declaredName.startsWith('MGB-01'),
  )) {
    throw StateError('MGB did not resolve in the catalog');
  }
  print(
    'TN10 directory: ${unique.length} dynamic BIND publications; ${seed.length} validated anchors include MGB-01.',
  );
  if (args.length > 1) {
    final samples = jsonDecode(File(args[1]).readAsStringSync()) as Map;
    var tested = 0;
    for (final id in (samples['mints'] as List).take(4)) {
      final tx = await source.readTransaction(id as String);
      final hex = tx['payload'] as String;
      final h = hex.indexOf('7d');
      final offset = h + 2 + 128;
      final owner = hex.substring(offset + 2, offset + 66);
      final items = GenesisZeroGalleryItem.inTransaction(tx, owner);
      if (items.length != 1 ||
          !items.single.mint ||
          GenesisZeroGalleryItem.inTransaction({
            ...tx,
            'is_accepted': false,
          }, owner).isNotEmpty ||
          GenesisZeroGalleryItem.inTransaction(tx, '00' * 32).isNotEmpty) {
        throw StateError(
          'Mint receipt parser did not prove the holder and exact output.',
        );
      }
      tested++;
    }
    if (tested == 0) throw StateError('No real mint fixture');
    print(
      'NFT receipt: ${tested} accepted real TN10 mints matched; wrong owners and unaccepted copies rejected.',
    );
  }
}
