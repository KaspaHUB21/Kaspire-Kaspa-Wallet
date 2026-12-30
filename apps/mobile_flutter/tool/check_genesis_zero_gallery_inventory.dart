import 'dart:convert';
import 'dart:io';

import '../lib/src/kaspa_address.dart';
import '../lib/src/services/genesis_zero_gallery_item.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

Future<void> main(List<String> args) async {
  final samples = jsonDecode(File(args.single).readAsStringSync()) as Map;
  final source = GenesisZeroTn10Source();
  final ids = (samples['mints'] as List).cast<String>().take(8);
  final locators = <GenesisZeroGalleryItem>[];
  var historical = 0;
  for (final id in ids) {
    final tx = await source.readTransaction(id);
    final hex = tx['payload'] as String;
    final ownerAt = hex.indexOf('7d') + 132;
    final owner = hex.substring(ownerAt, ownerAt + 64);
    final found = GenesisZeroGalleryItem.inTransaction(tx, owner);
    locators.addAll(found);
    final time = tx['block_time'];
    if (historical < 2 && time is int) {
      final wallet = kaspaAddressFromOwnerId(owner, prefix: 'kaspatest');
      final page = await source.readGalleryPage(wallet:wallet,before:time+1);
      if (page.rows.any((row) => row['transaction_id'] == id &&
          GenesisZeroGalleryItem.inTransaction(row,owner).isNotEmpty)) {
        historical++;
      }
    }
  }
  final node = await OtsTn10Rpc.connect();
  try {
    await node.requireSynced();
    final raw = await node.loadCandidateUtxos(locators.map((x)=>x.address).toSet());
    if (raw is! List) throw StateError('TN10 inventory unavailable.');
    final verified=locators.where((item)=>raw.whereType<Map>().where(item.matchesLive).length==1).length;
    if (verified == 0 || historical == 0) throw StateError('No live or historical NFT example proved.');
    print('NFT inventory: $verified synced-node UTXOs verified; $historical recovered from prior wallet history.');
  } finally {await node.close();}
}
