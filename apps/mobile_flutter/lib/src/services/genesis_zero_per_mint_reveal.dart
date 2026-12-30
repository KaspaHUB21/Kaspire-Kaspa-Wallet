import 'dart:convert';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:pointycastle/digests/blake2b.dart';

import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_gallery_item.dart';
import 'genesis_zero_identity.dart';
import 'genesis_zero_mint_counters.dart';
import 'genesis_zero_payload.dart';
import 'genesis_zero_tn10_source.dart';
import 'ots_tn10_rpc.dart';

typedef GenesisZeroVerifyRevealBodies = Future<void> Function(List<Map> rows);

final class GenesisZeroRevealLaunch {
  const GenesisZeroRevealLaunch({
    required this.collection,
    required this.bind,
    required this.capacity,
    required this.width,
    required this.template,
    required this.lanes,
    required this.version,
  });
  final String collection, bind, template;
  final int capacity, width;
  final List<GenesisZeroMintLane> lanes;
  final String? version;
}

final class GenesisZeroRevealPending implements Exception {
  const GenesisZeroRevealPending(this.message);
  final String message;
  @override
  String toString() => message;
}

final class GenesisZeroRevealDraw {
  const GenesisZeroRevealDraw(
    this.slot,
    this.blue,
    this.hash, {
    this.archive = false,
  });
  final int slot, blue;
  final String hash;
  final bool archive;
}

final class GenesisZeroRevealedItem {
  const GenesisZeroRevealedItem(
    this.ordinal,
    this.rank,
    this.archive,
    this.provisional,
  );
  final int ordinal, rank;
  final bool archive, provisional;
}

/// Read-only mirror of the pinned Genesis Zero per-mint reveals. There is no
/// signing, no direct slot-to-file guess, and no secret in this context.
final class GenesisZeroPerMintReveal {
  GenesisZeroPerMintReveal(this.source, this.verifyBodies);
  final GenesisZeroTn10Source source;
  final GenesisZeroVerifyRevealBodies verifyBodies;
  static const _settled = 600;
  static const _archiveDepth = 432000;
  static const _mintLimit = 2048;

  /// Official BLAKE2b-256 draw and sparse swap-remove, in accepting blue score
  /// then global slot order. BigInt preserves the unsigned first eight bytes.
  static Map<int, GenesisZeroRevealedItem> draw(
    String collection,
    int capacity,
    Iterable<GenesisZeroRevealDraw> observations, {
    (int, int)? strictFrontier,
  }) => _draw(
    collection,
    capacity,
    observations,
    single: false,
    strictFrontier: strictFrontier,
  );

  /// Official single-counter draw: slot order starting at zero, no separate
  /// rank field. A missing earlier accepting block changes every later item.
  static Map<int, GenesisZeroRevealedItem> drawSingle(
    String collection,
    int capacity,
    Iterable<GenesisZeroRevealDraw> observations,
  ) => _draw(collection, capacity, observations, single: true);

  static Map<int, GenesisZeroRevealedItem> _draw(
    String collection,
    int capacity,
    Iterable<GenesisZeroRevealDraw> observations, {
    required bool single,
    (int, int)? strictFrontier,
  }) {
    _need(
      GenesisZeroTn10Source.validId(collection) &&
          capacity > 0 &&
          capacity <= 100000000,
      'The collection reveal parameters are invalid.',
    );
    final rows = observations.toList();
    _need(rows.length <= capacity, 'The reveal exceeds the collection supply.');
    rows.sort(
      (a, b) => single || a.blue == b.blue
          ? a.slot.compareTo(b.slot)
          : a.blue.compareTo(b.blue),
    );
    final result = <int, GenesisZeroRevealedItem>{}, remaining = <int, int>{};
    final collectionBytes = GenesisZeroIdentity.bytes(collection);
    final hashBlue = <String, int>{}, blueHash = <int, String>{};
    var len = capacity, archive = false, previousBlue = 0;
    final domain = ascii.encode(
      single ? 'genesis0-reveal-key' : 'genesis0-lanes-reveal',
    );
    for (final (rank, r) in rows.indexed) {
      _need(
        r.slot >= 0 &&
            r.slot < capacity &&
            r.blue > 0 &&
            GenesisZeroTn10Source.validId(r.hash) &&
            !result.containsKey(r.slot) &&
            (!single || (r.slot == rank && r.blue >= previousBlue)) &&
            (hashBlue[r.hash] ?? r.blue) == r.blue &&
            (blueHash[r.blue] ?? r.hash) == r.hash,
        'Conflicting mint rank or accepting block.',
      );
      hashBlue[r.hash] = r.blue;
      blueHash[r.blue] = r.hash;
      previousBlue = r.blue;
      final rankSlot =
          (single
                  ? (ByteData(4)..setUint32(0, r.slot, Endian.little))
                  : (ByteData(8)
                      ..setUint32(0, rank, Endian.little)
                      ..setUint32(4, r.slot, Endian.little)))
              .buffer
              .asUint8List();
      final key = Blake2bDigest(digestSize: 32).process(
        Uint8List.fromList([
          ...domain,
          ...collectionBytes,
          ...rankSlot,
          ...GenesisZeroIdentity.bytes(r.hash),
        ]),
      );
      var u = BigInt.zero;
      for (var i = 7; i >= 0; i--) {
        u = (u << 8) | BigInt.from(key[i]);
      }
      final index = (u % BigInt.from(len)).toInt(), last = len - 1;
      final chosen = remaining[index] ?? index;
      if (index != last) remaining[index] = remaining[last] ?? last;
      remaining.remove(last);
      len--;
      archive |= r.archive;
      final provisional =
          strictFrontier != null && !_before((r.blue, r.slot), strictFrontier);
      result[r.slot] = GenesisZeroRevealedItem(
        chosen,
        rank,
        archive,
        provisional,
      );
    }
    return Map.unmodifiable(result);
  }

  /// Holds the canonical body checks and the address-index snapshots for one
  /// collection, not per wallet or NFT. Each known lane is walked back from its
  /// current tip, so omission by an address-history query cannot shift ranks.
  Future<Map<int, GenesisZeroRevealedItem>> readCollection(
    GenesisZeroRevealLaunch launch, {
    required bool Function() current,
    void Function(String)? progress,
    void Function(List<GenesisZeroRevealDraw>)? onAcceptedPrefix,
  }) async {
    final single = launch.version == 'genesis0-reveal';
    _need(
      (single
              ? launch.lanes.length == 1 &&
                    launch.lanes.single.index == 0 &&
                    launch.lanes.single.capacity == launch.capacity
              : launch.version == 'genesis0-lanes-reveal') &&
          launch.lanes.isNotEmpty &&
          launch.lanes.length <= 64 &&
          GenesisZeroTn10Source.validId(launch.collection) &&
          GenesisZeroTn10Source.validId(launch.bind) &&
          GenesisZeroTn10Source.validId(launch.template),
      'This collection does not use a supported Per-Mint-Reveal.',
    );
    _current(current);
    final pair = await OtsTn10Rpc.connectClockPair();
    try {
      _current(current);
      progress?.call('Checking the live mint lanes…');
      final first = await Future.wait(
        pair.map((node) => _snapshot(node, launch)),
      );
      final tips = first.first.tips;
      _need(
        _same(first[0], first[1]),
        'TN10 nodes disagree about the current mint lanes. Retry shortly.',
      );
      final minted = tips.fold(0, (n, t) => n + t.minted);
      _need(
        minted <= _mintLimit,
        'The reveal history exceeds this mobile scan limit.',
      );
      final bodies = <String, Future<Map<String, Object?>>>{};
      Future<Map<String, Object?>> body(String id) => bodies.putIfAbsent(
        id,
        () => source.readTransaction(id).then((row) {
          _current(current);
          _need(
            row['is_accepted'] == true && row['version'] == 1,
            'A mint-lane transaction is not available in TN10 history.',
          );
          return row;
        }),
      );
      final transitions = <int, List<(int, Map)>>{};
      final splitOrigins = <String>{};
      await _groups(tips, 4, (tip) async {
        var point = tip.point;
        final lane = tip.lane, rows = <(int, Map)>[];
        for (var i = tip.minted - 1; i >= 0; i--) {
          _current(current);
          final tx = await body(point.$1);
          final counter = _output(tx, point.$2, launch.collection);
          final slot = lane.index + launch.lanes.length * i;
          final old = lane.initial - lane.step * BigInt.from(i);
          final payload = tx['payload'] as String;
          final claim = GenesisZeroPayload.mintClaim(payload, launch.width);
          final item = _output(tx, 1, launch.collection);
          final auth = counter['covenant_authorizing_input'];
          _need(
            point.$2 == 0 &&
                counter['amount'].toString() == '${old - lane.step}' &&
                counter['script_public_key'] == lane.script &&
                claim != null &&
                auth is int &&
                item['covenant_authorizing_input'] == auth &&
                !claim.isTicket &&
                !claim.state.staked &&
                claim.state.slot == slot &&
                claim.state.templateHash == launch.template &&
                GenesisZeroIdentity.programHash(claim.state.program) ==
                    launch.template &&
                claim.certificate ==
                    GenesisZeroIdentity.slotCertificate(
                      launch.collection,
                      slot,
                    ) &&
                GenesisZeroIdentity.itemScript(
                      payload.substring(payload.length - launch.width * 2),
                    ) ==
                    item['script_public_key'],
            'A counter transition does not prove its Genesis Zero mint slot.',
          );
          final next = _predecessor(tx, auth);
          _need(next.$1 != point.$1, 'A mint counter is its own predecessor.');
          rows.add((slot, tx));
          point = next;
        }
        final initial = await body(point.$1);
        final o = _output(initial, point.$2, launch.collection);
        _need(
          o['script_public_key'] == lane.script &&
              o['amount'].toString() == '${lane.initial}' &&
              splitOrigins.add('${point.$1}:${point.$2}'),
          'The mint counter origin does not match the compiled lane.',
        );
        if (single) {
          _need(
            point == (launch.bind, 0) && o['covenant_authorizing_input'] == 0,
            'The single mint counter does not start at the verified BIND.',
          );
        }
        final seen = <String>{};
        for (var depth = 0; point.$1 != launch.bind; depth++) {
          _current(current);
          _need(
            depth < 12 && seen.add(point.$1),
            'A lane is not linked to the collection BIND.',
          );
          final split = await body(point.$1);
          final carrier = _output(split, point.$2, launch.collection);
          _need(
            GenesisZeroPayload.read(split['payload'] as String)?.tag ==
                'genesis0/lane/split',
            'An unsupported counter transition is in the lane history.',
          );
          point = _predecessor(split, carrier['covenant_authorizing_input']);
        }
        _output(await body(point.$1), point.$2, launch.collection);
        transitions[lane.index] = rows.reversed.toList();
        progress?.call(
          'Read ${transitions.length} of ${tips.length} mint lanes…',
        );
      });
      _current(current);
      final bodiesRead = await Future.wait(bodies.values);
      progress?.call('Verifying the recorded mint transactions…');
      // Recompute each ID with the bundled Kaspa SDK. Only the canonical ID
      // projection is bridged; omit bulky input witnesses and explorer extras.
      final batch = <Map>[];
      var bytes = 0;
      for (final body in bodiesRead) {
        final projection = bodyProjection(body),
            size = jsonEncode(projection).length;
        _need(
          size <= 500000,
          'A reveal transaction exceeds the local verification limit.',
        );
        if (batch.isNotEmpty && (bytes + size > 470000 || batch.length >= 36)) {
          await verifyBodies(List.of(batch));
          _current(current);
          batch.clear();
          bytes = 0;
        }
        batch.add(projection);
        bytes += size;
      }
      if (batch.isNotEmpty) await verifyBodies(batch);
      _current(current);
      final groups = <String, (int, Set<String>)>{};
      final byBlue = <int, String>{};
      for (final tx in bodiesRead) {
        final hash = tx['accepting_block_hash'],
            blue = tx['accepting_block_blue_score'];
        _need(
          hash is String &&
              GenesisZeroTn10Source.validId(hash) &&
              blue is int &&
              blue > 0 &&
              (byBlue[blue] ?? hash) == hash,
          'A mint acceptance reference is missing or conflicting.',
        );
        final h = hash as String, b = blue as int;
        final ids = groups.putIfAbsent(h, () => (b, <String>{}));
        _need(ids.$1 == b, 'The archived accepting blue score changed.');
        ids.$2.add(tx['transaction_id'] as String);
        byBlue[b] = h;
      }
      final sink = math.min(first[0].blue, first[1].blue);
      final archives = <String>{};
      final windows = <int, Future<List<Map>>>{};
      final queue = groups.entries.toList();
      progress?.call('Checking selected-chain acceptance…');
      // Two independent RPC sessions, each used sequentially. The exposure
      // to the archive is only blue-score windows of its existing public API.
      Future<void> verifyBlocks(int k) async {
        final node = pair[k];
        for (var i = k; i < queue.length; i += pair.length) {
          _current(current);
          final hash = queue[i].key;
          final (blue, ids) = queue[i].value;
          _need(
            blue < sink,
            'Wait for the mint acceptance to reach the TN10 selected chain.',
          );
          final header = await node.readHistoricalAcceptanceHeader(hash);
          final data = header?['block'];
          final verbose = data is Map ? data['verboseData'] : null;
          if (header == null ||
              (verbose is Map &&
                  verbose['hash'] == hash &&
                  verbose['isChainBlock'] == true &&
                  verbose['isHeaderOnly'] == true)) {
            _need(
              sink - blue >= _archiveDepth,
              'The node does not retain this proof yet.',
            );
            final window = blue - blue % 10;
            final page = await windows.putIfAbsent(
              window,
              () => source.readRevealArchiveWindow(window),
            );
            _checkArchive(page, hash, blue, ids);
            archives.add(hash);
          } else {
            final anchor = GenesisZeroChainReadback.parseAnchor(
              acceptingBlock: hash,
              blockResponse: header,
              sinkResponse: {'blueScore': first[k].blue},
            );
            _need(
              anchor.blueScore == BigInt.from(blue),
              'The TN10 node returned a different accepting score.',
            );
            final vc = await node.readAcceptanceWindow(
              anchor.selectedParent,
              anchor.confirmationTrim,
            );
            for (final id in ids) {
              GenesisZeroChainReadback.verifyWindow(
                txid: id,
                anchor: anchor,
                response: vc,
              );
            }
          }
        }
      }

      await Future.wait([verifyBlocks(0), verifyBlocks(1)]);
      final settled = <(int, int)>[];
      final draws = <GenesisZeroRevealDraw>[];
      for (final tip in tips) {
        final rows = transitions[tip.lane.index]!;
        var last = 0;
        for (final (slot, tx) in rows) {
          final hash = tx['accepting_block_hash'] as String;
          final blue = groups[hash]!.$1;
          _need(blue >= last, 'A mint lane is not in selected-chain order.');
          last = blue;
          draws.add(
            GenesisZeroRevealDraw(
              slot,
              blue,
              hash,
              archive: archives.contains(hash),
            ),
          );
        }
        if (tip.minted < tip.lane.capacity) {
          settled.add((
            last,
            tip.lane.index + launch.lanes.length * tip.minted,
          ));
        }
      }
      final check = await Future.wait(
        pair.map((node) => _snapshot(node, launch)),
      );
      _current(current);
      _need(
        _same(first[0], check[0]) &&
            _same(first[0], check[1]) &&
            check[0].blue >= first[0].blue &&
            check[1].blue >= first[1].blue,
        'The mint lanes changed during the reveal. Check again.',
      );
      settled.sort(
        (a, b) => a == b
            ? 0
            : _before(a, b)
            ? -1
            : 1,
      );
      final prefix = draws.where((row) => row.blue <= sink - _settled).toList();
      onAcceptedPrefix?.call(List.unmodifiable(prefix));
      if (single) return drawSingle(launch.collection, launch.capacity, prefix);
      return draw(
        launch.collection,
        launch.capacity,
        prefix,
        strictFrontier: settled.firstOrNull,
      );
    } finally {
      await Future.wait(pair.map((node) => node.close()));
    }
  }

  Future<void> verifyOwnedItem(
    GenesisZeroGalleryItem item,
    GenesisZeroRevealLaunch launch,
    String owner,
  ) async {
    _need(
      item.collection == launch.collection && item.slot < launch.capacity,
      'The selected NFT is not part of this collection.',
    );
    final row = await source.readTransaction(item.txid);
    final candidates = GenesisZeroGalleryItem.inTransaction(row, owner);
    final payload = row['payload'] as String;
    _need(
      payload.length >= 2 * launch.width &&
          candidates.any(
            (i) =>
                i.key == item.key &&
                i.slot == item.slot &&
                i.script == item.script &&
                i.collection == launch.collection,
          ),
      'The selected NFT output could not be verified.',
    );
    final state = GenesisZeroPayload.tokenState(
      payload.substring(payload.length - 2 * launch.width),
      launch.width,
    );
    _need(
      state != null &&
          state.templateHash == launch.template &&
          GenesisZeroIdentity.programHash(state.program) == launch.template,
      'The NFT does not use the authenticated collection program.',
    );
    await verifyBodies([bodyProjection(row)]);
  }

  static Map bodyProjection(Map body) => {
    for (final key in [
      'version',
      'transaction_id',
      'is_accepted',
      'subnetwork_id',
      'payload',
      'lock_time',
      'gas',
    ])
      if (body.containsKey(key)) key: body[key],
    'inputs': [
      for (final i in (body['inputs'] as List).cast<Map>())
        {
          for (final key in [
            'transaction_id',
            'index',
            'previous_outpoint_hash',
            'previous_outpoint_index',
            'sequence',
          ])
            if (i.containsKey(key)) key: i[key],
        },
    ],
    'outputs': [
      for (final o in (body['outputs'] as List).cast<Map>())
        {
          for (final key in [
            'transaction_id',
            'index',
            'amount',
            'script_public_key',
            'script_public_key_version',
            'covenant_id',
            'covenant_authorizing_input',
          ])
            if (o.containsKey(key)) key: o[key],
        },
    ],
  };

  static void _checkArchive(
    List<Map> page,
    String hash,
    int blue,
    Set<String> ids,
  ) {
    final matches = page
        .where((r) => r['hash'] == hash && r['blue_score'] == blue)
        .toList();
    final tx = matches.length == 1 ? matches.single['transactions'] : null;
    _need(
      tx is List && tx.length <= 4096,
      'The archive has no matching selected-chain block.',
    );
    final accepted = (tx as List)
        .whereType<Map>()
        .where((row) => row['is_accepted'] == true)
        .map((row) => row['transaction_id'])
        .whereType<String>()
        .toSet();
    _need(
      accepted.containsAll(ids),
      'The archive cannot prove an accepted mint in its block.',
    );
  }

  static Map _output(Map body, int index, String collection) {
    final rows = body['outputs'];
    _need(
      rows is List && index >= 0 && index < rows.length,
      'A mint transaction output is unavailable.',
    );
    final row = (rows as List)[index];
    _need(
      row is Map &&
          row['index'] == index &&
          row['covenant_id'] == collection &&
          row['transaction_id'] == body['transaction_id'],
      'A mint transaction spends a different collection.',
    );
    return row as Map;
  }

  static (String, int) _predecessor(Map body, Object? index) {
    final rows = body['inputs'];
    _need(
      rows is List && index is int && index >= 0 && index < rows.length,
      'A mint counter authorizer is unavailable.',
    );
    final row = (rows as List)[index as int];
    final id = row is Map ? row['previous_outpoint_hash'] : null;
    final field = row is Map ? row['previous_outpoint_index'] : null;
    final n = field is int
        ? field
        : field is String && RegExp(r'^(0|[1-9][0-9]{0,9})$').hasMatch(field)
        ? int.tryParse(field)
        : null;
    _need(
      row is Map &&
          row['index'] == index &&
          id is String &&
          GenesisZeroTn10Source.validId(id) &&
          n is int &&
          n >= 0 &&
          n <= 0xffffffff,
      'The mint counter predecessor is malformed.',
    );
    return (id as String, n as int);
  }

  static Future<_Snapshot> _snapshot(
    OtsTn10Rpc node,
    GenesisZeroRevealLaunch launch,
  ) async {
    await node.requireSynced();
    final blue = int.tryParse(
      '${(await node.readSinkBlueScore())['blueScore']}',
    );
    final data = await node.loadCandidateUtxos(
      launch.lanes.map((l) => l.address).toSet(),
    );
    _need(
      blue != null &&
          blue > 0 &&
          blue < 9007199254740991 &&
          data is List &&
          data.length <= 1000,
      'The synced TN10 counter snapshot is unavailable.',
    );
    final byAddress = {for (final l in launch.lanes) l.address: l};
    final coins = <int, _LaneTip>{};
    for (final row in (data as List).whereType<Map>()) {
      final lane = byAddress[row['address']];
      final entry = row['utxoEntry'];
      if (entry is! Map || entry['covenantId'] != launch.collection) continue;
      final out = row['outpoint'];
      final id = out is Map ? out['transactionId'] : null,
          index = out is Map ? out['index'] : null;
      final amount = BigInt.tryParse('${entry['amount']}');
      _need(
        lane != null &&
            !coins.containsKey(lane.index) &&
            entry['isCoinbase'] == false &&
            entry['scriptPublicKey'] == '0000${lane.script}' &&
            id is String &&
            GenesisZeroTn10Source.validId(id) &&
            index is int &&
            index >= 0 &&
            index <= 0xffffffff &&
            amount != null,
        'A live Genesis Zero lane tip is conflicting.',
      );
      coins[lane!.index] = _LaneTip(lane, (
        id as String,
        index as int,
      ), lane.capacity - lane.remaining(amount!));
    }
    _need(
      coins.length == launch.lanes.length,
      'Not all live Genesis Zero mint lanes could be read. The reveal stays pending.',
    );
    return _Snapshot(blue!, launch.lanes.map((l) => coins[l.index]!).toList());
  }

  static bool _same(_Snapshot a, _Snapshot b) {
    if (a.tips.length != b.tips.length) return false;
    for (var i = 0; i < a.tips.length; i++) {
      if (a.tips[i].point != b.tips[i].point ||
          a.tips[i].minted != b.tips[i].minted)
        return false;
    }
    return true;
  }

  static bool _before((int, int) a, (int, int) b) =>
      a.$1 < b.$1 || a.$1 == b.$1 && a.$2 < b.$2;
  static void _current(bool Function() current) =>
      _need(current(), 'The active TN10 view changed.');
  static void _need(bool good, String message) {
    if (!good) throw GenesisZeroRevealPending(message);
  }

  static Future<void> _groups<T>(
    List<T> rows,
    int size,
    Future<void> Function(T) f,
  ) async {
    for (var i = 0; i < rows.length; i += size) {
      await Future.wait(rows.skip(i).take(size).map(f));
    }
  }
}

final class _LaneTip {
  const _LaneTip(this.lane, this.point, this.minted);
  final GenesisZeroMintLane lane;
  final (String, int) point;
  final int minted;
}

final class _Snapshot {
  const _Snapshot(this.blue, this.tips);
  final int blue;
  final List<_LaneTip> tips;
}
