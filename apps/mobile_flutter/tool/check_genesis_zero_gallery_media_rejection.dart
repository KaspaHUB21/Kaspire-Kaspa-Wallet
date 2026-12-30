import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_gallery_media.dart';
import '../lib/src/services/genesis_zero_identity.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';

Future<void> main(List<String> args) async {
  final fixture = jsonDecode(File(args.single).readAsStringSync()) as Map;
  final bind = fixture['bindId'] as String;
  final published = fixture['bindTx']['payload'] as String;
  final prefix = GenesisZeroIdentity.hex(ascii.encode('{"t":"genesis0-structure"}'));
  final at = published.indexOf(prefix) + prefix.length + 2;
  final bad = published.replaceRange(at, at+2, published.substring(at,at+2)=='00'?'01':'00');
  var reads=0;
  final source=GenesisZeroTn10Source(read:(uri) async {
    if(uri.pathSegments.last!=bind) throw StateError('A tampered publication triggered another read.');
    reads++;
    return {'transaction_id':bind,'is_accepted':true,'payload':bad};
  });
  try {
    await GenesisZeroGalleryMedia(source).cover(bind);
    throw StateError('Tampered content commitment was accepted.');
  } on FormatException {
    if(reads!=1) throw StateError('Unexpected media reads.');
    print('NFT cover: a tampered BIND ContentRoot was refused before any media fetch.');
  }
}
