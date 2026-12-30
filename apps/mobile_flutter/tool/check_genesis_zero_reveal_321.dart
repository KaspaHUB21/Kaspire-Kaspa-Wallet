import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:pointycastle/digests/sha256.dart';

import '../lib/src/services/genesis_zero_gallery_item.dart';
import '../lib/src/services/genesis_zero_gallery_media.dart';
import '../lib/src/services/genesis_zero_identity.dart';
import '../lib/src/services/genesis_zero_mint_counters.dart';
import '../lib/src/services/genesis_zero_per_mint_reveal.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

Future<void> main(List<String> args) async {
  final single = args.length > 3 && args[3] == 'altbaddies';
  final label = single ? 'Altbaddies' : 'MGB-01';
  final fixture = jsonDecode(File(args[0]).readAsStringSync()) as Map;
  final proc = await Process.start('/opt/node-v22.23.1/bin/node', [
    args[1],
    args[2],
  ]);
  final lines = StreamIterator(
    proc.stdout.transform(utf8.decoder).transform(const LineSplitter()),
  );
  final errors = proc.stderr.listen(stderr.add);
  Future<Object?> invoke(Map request) async {
    proc.stdin.writeln(jsonEncode(request));
    if (!await lines.moveNext().timeout(const Duration(seconds: 40)))
      throw StateError('Reference stopped.');
    final response = jsonDecode(lines.current) as Map;
    if (response['ok'] != true)
      throw StateError('Reference: ${response['error']}');
    return response['result'];
  }

  try {
    final compiled =
        await invoke({'operation': 'launch', 'launch': fixture}) as Map;
    final bind = fixture['bindId'] as String,
        collection = fixture['collectionId'] as String;
    final capacity = compiled['capacity'] as int,
        width = compiled['width'] as int;
    final lanes = GenesisZeroMintLane.decode(
      compiled['lanes'],
      capacity: capacity,
    );
    final params = GenesisZeroRevealLaunch(
      collection: collection,
      bind: bind,
      capacity: capacity,
      width: width,
      template: compiled['template'] as String,
      lanes: lanes,
      version: compiled['version'] as String?,
    );
    if (single && (lanes.length != 1 || params.version != 'genesis0-reveal')) {
      throw StateError('Expected the verified single-counter reveal format.');
    }
    final src = GenesisZeroTn10Source();
    final reader = GenesisZeroPerMintReveal(src, (rows) async {
      final checked =
          await invoke({'operation': 'verify', 'rows': rows}) as List;
      if (checked.length != rows.length ||
          !List.generate(
            rows.length,
            (i) => checked[i] == rows[i]['transaction_id'],
          ).every((v) => v)) {
        throw StateError('Reference rejected compiled bodies.');
      }
    });
    List<GenesisZeroRevealDraw>? observations;
    final items = await reader.readCollection(
      params,
      current: () => true,
      onAcceptedPrefix: (rows) => observations = rows,
      progress: (text) {
        if (single || !text.startsWith('Read ') || text.startsWith('Read 64 '))
          stderr.writeln(text);
      },
    );
    final draws = observations!.toList()
      ..sort(
        (a, b) => a.blue == b.blue
            ? a.slot.compareTo(b.slot)
            : a.blue.compareTo(b.blue),
      );
    if (draws.length < 2) throw StateError('Not enough real $label draws.');
    final expected = await invoke({
      'operation': single ? 'single-draw' : 'draw',
      'collection': collection,
      'capacity': capacity,
      if (single)
        'hashes': draws.map((draw) => draw.hash).toList()
      else
        'rows': [
          for (final draw in draws) {'slot': draw.slot, 'hash': draw.hash},
        ],
    }) as List;
    for (final (i, draw) in draws.indexed) {
      if (items[draw.slot]?.ordinal != expected[i])
        throw StateError('$label ordinal differs from official reference.');
    }
    print(
      '$label: ${items.length} live reveal ordinals match the official Genesis Zero algorithm across ${lanes.length} lanes.',
    );
    final media = GenesisZeroGalleryMedia(src);
    final cover = await media.cover(bind, loadOriginal: true);
    final firstDigest = cover == null
        ? null
        : GenesisZeroIdentity.hex(SHA256Digest().process(cover));
    if (firstDigest == null) throw StateError('No verified cover.');
    final used = <String>{};
    var tested = 0;
    final node = await OtsTn10Rpc.connect();
    try {
      final tips = await node.loadCandidateUtxos(
        lanes.map((l) => l.address).toSet(),
      ) as List;
      final txids = <String>[];
      for (final tip in tips.cast<Map>()) {
        if (tip['utxoEntry']['covenantId'] != collection ||
            tip['outpoint']['index'] != 0)
          continue;
        var id = tip['outpoint']['transactionId'] as String;
        if (!single) {
          txids.add(id);
          continue;
        }
        final seen = <String>{};
        while (id != bind && seen.add(id) && seen.length <= capacity) {
          txids.add(id);
          final tx = await src.readTransaction(id);
          id = (tx['inputs'] as List).first['previous_outpoint_hash'] as String;
        }
      }
      for (final id in txids) {
        final tx = await src.readTransaction(id);
        final payload = tx['payload'] as String;
        if (!payload.startsWith(
          GenesisZeroIdentity.hex(ascii.encode('{"t":"genesis0/nft/mint"}')),
        ))
          continue;
        final o = payload.length - width * 2,
            owner = payload.substring(o + 2, o + 66);
        final itemsInBody = GenesisZeroGalleryItem.inTransaction(tx, owner);
        if (itemsInBody.length != 1) continue;
        final item = itemsInBody.single, revealed = items[item.slot];
        if (revealed == null || revealed.ordinal == 0) continue;
        final live = await node.loadCandidateUtxos({item.address}) as List;
        if (!live.whereType<Map>().any(item.matchesLive)) continue;
        await reader.verifyOwnedItem(item, params, owner);
        final name = await media.revealedName(bind, revealed.ordinal);
        final artwork = await media.revealedArt(
          bind,
          revealed.ordinal,
          largest: true,
        );
        if (name == null || artwork == null || artwork.isEmpty)
          throw StateError('$label item media missing.');
        final digest = GenesisZeroIdentity.hex(SHA256Digest().process(artwork));
        if (digest == firstDigest || !used.add(digest))
          throw StateError('Expected distinct $label item artwork, not cover.');
        tested++;
        print(
          '$label item: live owned slot ${item.slot + 1} → catalog ordinal ${revealed.ordinal}, verified name and ${artwork.length} raster bytes.',
        );
        if (single) {
          print(
            'ALT_ART ' +
                jsonEncode({
                  'ordinal': revealed.ordinal,
                  'slot': item.slot,
                  'name': name,
                  'sha256': digest,
                }),
          );
        }
        if (tested >= 2) break;
      }
    } finally {
      await node.close();
    }
    if (tested < 2)
      throw StateError('Two distinct live owned $label examples are required.');
    try {
      final duplicate = [draws.first, draws.first];
      if (single) {
        GenesisZeroPerMintReveal.drawSingle(collection, capacity, duplicate);
      } else {
        GenesisZeroPerMintReveal.draw(collection, capacity, duplicate);
      }
      throw StateError('A duplicate mint slot was accepted.');
    } on GenesisZeroRevealPending {
      print('$label negative control: duplicate mint slot rejected.');
    }
  } finally {
    await proc.stdin.close();
    await lines.cancel();
    await errors.cancel();
    await proc.exitCode;
  }
}
