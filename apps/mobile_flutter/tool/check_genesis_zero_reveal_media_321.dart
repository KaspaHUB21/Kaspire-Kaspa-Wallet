import 'dart:convert';
import 'dart:io';

import 'package:pointycastle/digests/sha256.dart';

import '../lib/src/services/genesis_zero_gallery_media.dart';
import '../lib/src/services/genesis_zero_identity.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';

Future<void> main(List<String> args) async {
  final launch = jsonDecode(File(args[0]).readAsStringSync()) as Map;
  final expected = (jsonDecode(File(args[1]).readAsStringSync()) as List)
      .cast<Map>();
  final media = GenesisZeroGalleryMedia(GenesisZeroTn10Source());
  final label = args.length > 2 ? args[2] : 'MGB-01';
  for (final row in expected) {
    final id = launch['bindId'] as String, ordinal = row['ordinal'] as int;
    final name = await media.revealedName(id, ordinal);
    final small = await media.revealedArt(id, ordinal);
    final large = await media.revealedArt(id, ordinal, largest: true);
    if (name != row['name'] ||
        small == null ||
        large == null ||
        GenesisZeroIdentity.hex(SHA256Digest().process(small)) !=
            row['sha256'] ||
        GenesisZeroIdentity.hex(SHA256Digest().process(large)) !=
            row['sha256']) {
      throw StateError(
        '$label artwork or title differs from the official reader.',
      );
    }
    print(
      '$label official media match: ordinal $ordinal, title and actual bytes agree in the thumbnail and detail view.',
    );
  }
}
