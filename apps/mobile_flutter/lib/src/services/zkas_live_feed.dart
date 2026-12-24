import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';

import 'zkas_amount.dart';
import 'zkas_explorer_api.dart';

typedef ZkasRow = Map<String, dynamic>;
ZkasRow zkasRow(Object? value) => value is ZkasRow ? value : const {};
Iterable<ZkasRow> zkasRows(Object? value) =>
    value is List ? value.whereType<ZkasRow>() : const [];

int? _natural(Object? value) {
  final number = value is int
      ? value
      : value is String
      ? int.tryParse(value)
      : null;
  return number != null && number >= 0 ? number : null;
}

class ZkasLiveBlock {
  const ZkasLiveBlock(this.hash, this.blue, this.timestamp, this.transactions);
  final String hash;
  final int blue, timestamp;
  final int? transactions;

  static List<ZkasLiveBlock> read(Object? data) {
    final result = <String, ZkasLiveBlock>{};
    for (final row in zkasRows(data).take(100)) {
      final hash = row['block_hash'];
      final blue = _natural(row['blueScore']),
          time = _natural(row['timestamp']);
      if (hash is! String ||
          !zkasHash.hasMatch(hash) ||
          blue == null ||
          time == null ||
          time < 1000000000000 ||
          time > 8640000000000000) {
        continue;
      }
      result.putIfAbsent(
        hash,
        () => ZkasLiveBlock(hash, blue, time, _natural(row['txCount'])),
      );
    }
    return result.values.toList()..sort((a, b) {
      final byTime = b.timestamp.compareTo(a.timestamp);
      return byTime != 0 ? byTime : a.hash.compareTo(b.hash);
    });
  }
}

class ZkasGraphParents {
  const ZkasGraphParents(this.hashes, this.selected);
  final Set<String> hashes;
  final String? selected;

  static ZkasGraphParents? read(ZkasRow data, String child) {
    if (data['block_hash'] != child) return null;
    final levels = zkasRow(data['header'])['parents'];
    if (levels is! List || levels.isEmpty) return null;
    // Level-zero lists the direct parents. Higher levels are skip links.
    final direct = zkasRow(levels.first)['parentHashes'];
    if (direct is! List ||
        direct.length > 512 ||
        direct.any((x) => x is! String || !zkasHash.hasMatch(x) || x == child))
      return null;
    final hashes = direct.cast<String>().toSet();
    final selected = zkasRow(data['verboseData'])['selectedParentHash'];
    return ZkasGraphParents(
      hashes,
      hashes.contains(selected) ? selected as String : null,
    );
  }
}

class ZkasGeoPoint {
  const ZkasGeoPoint(this.lat, this.lon);
  final double lat, lon;

  static ZkasGeoPoint? read(Object? lat, Object? lon) {
    if (lat is! num ||
        lon is! num ||
        !lat.isFinite ||
        !lon.isFinite ||
        lat.abs() > 90 ||
        lon.abs() > 180)
      return null;
    return ZkasGeoPoint(lat.toDouble(), lon.toDouble());
  }
}

class ZkasMapCountry {
  const ZkasMapCountry(this.name, this.code, this.count, this.location);
  final String name, code;
  final int count;
  final ZkasGeoPoint? location;

  static List<ZkasMapCountry> read(Object? data) {
    final output = <ZkasMapCountry>[];
    final seen = <String>{};
    for (final row in zkasRows(data).take(240)) {
      final name = row['name'];
      final count = _natural(row['count']);
      final c = row['code'];
      if (name is! String ||
          name.isEmpty ||
          name.length > 100 ||
          count == null ||
          count <= 0)
        continue;
      final code = c is String && RegExp(r'^[A-Z]{2}$').hasMatch(c) ? c : '';
      if (!seen.add(code.isEmpty ? name : code)) continue;
      output.add(
        ZkasMapCountry(
          name,
          code,
          count,
          ZkasGeoPoint.read(row['lat'], row['lon']),
        ),
      );
    }
    return output..sort((a, b) => b.count.compareTo(a.count));
  }
}

class ZkasMapSnapshot {
  const ZkasMapSnapshot(
    this.countries,
    this.peers,
    this.totalNodes,
    this.totalCountries,
    this.indexedAt,
  );
  factory ZkasMapSnapshot.countries(List<ZkasRow> rows) =>
      ZkasMapSnapshot(ZkasMapCountry.read(rows), const [], null, null, null);
  final List<ZkasMapCountry> countries;
  final List<ZkasGeoPoint> peers;
  final int? totalNodes, totalCountries;
  final int? indexedAt;

  static ZkasMapSnapshot read(Object? value) {
    final data = zkasRow(value);
    final totals = zkasRow(data['totals']);
    if (data['countries'] is! List ||
        data['nodes'] is! List ||
        totals.isEmpty) {
      throw const FormatException('Node map is incomplete.');
    }
    final countries = ZkasMapCountry.read(data['countries']);
    final total = _natural(totals['nodes']),
        locations = _natural(totals['countries']);
    final indexed = _natural(data['updatedAt']);
    if (total == null ||
        locations == null ||
        indexed == null || // provider time is Unix seconds
        indexed < 1000000000 ||
        indexed > 10000000000 ||
        (locations > 0 && countries.isEmpty)) {
      throw const FormatException('Node map is incomplete.');
    }
    final peers = <ZkasGeoPoint>[];
    for (final row in zkasRows(data['nodes']).take(600)) {
      final point = ZkasGeoPoint.read(row['lat'], row['lon']);
      if (point != null) peers.add(point);
    }
    return ZkasMapSnapshot(countries, peers, total, locations, indexed);
  }
}

/// Polling stays scoped to the explorer. Blocks and nodes are independent:
/// a slow map response cannot stall the two-second block feed.
class ZkasLiveFeed extends ChangeNotifier {
  ZkasLiveFeed(this.api, {DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;
  final ZkasExplorerApi api;
  final DateTime Function() _clock;
  List<ZkasLiveBlock> blocks = const [];
  ZkasMapSnapshot? map;
  final _parents = <String, ZkasGraphParents>{};
  Map<String, ZkasGraphParents> get parents => Map.unmodifiable(_parents);
  final _retriedAt = <String, DateTime>{};
  bool _blocksBusy = false,
      _mapBusy = false,
      _graphBusy = false,
      _disposed = false;
  bool blockError = false, mapError = false;
  DateTime? lastBlocks, lastMap;
  bool livePolling = false;

  bool get blocksLive {
    final now = _clock().millisecondsSinceEpoch;
    final newest = blocks.firstOrNull?.timestamp;
    return livePolling &&
        !blockError &&
        newest != null &&
        lastBlocks != null &&
        now - lastBlocks!.millisecondsSinceEpoch < 18000 &&
        now - newest < 90000 &&
        newest - now < 30000;
  }

  bool get mapLive {
    final now = _clock().millisecondsSinceEpoch;
    final indexed = map?.indexedAt;
    return livePolling &&
        !mapError &&
        indexed != null &&
        lastMap != null &&
        now - lastMap!.millisecondsSinceEpoch < 70000 &&
        now - indexed * 1000 < 120000 &&
        indexed * 1000 - now < 30000;
  }

  void setLivePolling(bool next) {
    if (_disposed || livePolling == next) return;
    livePolling = next;
    notifyListeners();
  }

  Future<void> refreshBlocks() async {
    if (_blocksBusy || _disposed || !livePolling) return;
    _blocksBusy = true;
    try {
      final next = ZkasLiveBlock.read(await api.panel('blocks/recent'));
      if (next.isEmpty)
        throw const FormatException('Block feed is empty or invalid.');
      if (_disposed) return;
      final now = _clock();
      if (next.first.timestamp > now.millisecondsSinceEpoch + 30000) {
        throw const FormatException(
          'Block time is ahead of the explorer clock.',
        );
      }
      if (blocks.isEmpty || next.first.timestamp >= blocks.first.timestamp) {
        blocks = List.unmodifiable(next.take(60));
      } else {
        throw const FormatException('Block feed moved backward.');
      }
      lastBlocks = now;
      blockError = false;
      if (livePolling) unawaited(_refreshEdges());
    } catch (_) {
      if (!_disposed) blockError = true;
    } finally {
      _blocksBusy = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void> _refreshEdges() async {
    if (_graphBusy || _disposed || !livePolling) return;
    _graphBusy = true;
    try {
      final now = _clock();
      final current = blocks.map((b) => b.hash).toSet();
      _parents.removeWhere((hash, _) => !current.contains(hash));
      _retriedAt.removeWhere((hash, _) => !current.contains(hash));
      final missing = [
        for (final b in blocks.take(22))
          if (!_parents.containsKey(b.hash) &&
              now
                      .difference(
                        _retriedAt[b.hash] ??
                            DateTime.fromMillisecondsSinceEpoch(0),
                      )
                      .inSeconds >
                  12)
            b.hash,
      ].take(4);
      if (missing.isEmpty) return;
      await Future.wait(
        missing.map((hash) async {
          _retriedAt[hash] = now;
          try {
            final row = await api.detail('blocks', hash);
            final parent = row == null
                ? null
                : ZkasGraphParents.read(row, hash);
            if (!_disposed &&
                parent != null &&
                blocks.any((b) => b.hash == hash)) {
              _parents[hash] = parent;
            }
          } catch (_) {
            // A cube with unknown parent data stays unlinked.
          }
        }),
      );
      if (!_disposed) notifyListeners();
    } finally {
      _graphBusy = false;
    }
  }

  Future<void> refreshMap() async {
    if (_mapBusy || _disposed || !livePolling) return;
    _mapBusy = true;
    try {
      final next = ZkasMapSnapshot.read(await api.panel('info/nodes'));
      if (_disposed) return;
      if (next.indexedAt! < (map?.indexedAt ?? 0)) {
        throw const FormatException('Node map moved backward.');
      }
      map = next;
      lastMap = _clock();
      mapError = false;
    } catch (_) {
      if (!_disposed) mapError = true;
    } finally {
      _mapBusy = false;
      if (!_disposed) notifyListeners();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

/// Positions lay out blocks with equal blue scores in parallel lanes. These
/// positions are illustrative; only header-proven edges encode relationships.
List<List<ZkasLiveBlock>> zkasGraphColumns(
  List<ZkasLiveBlock> blocks,
  int width,
) {
  final groups = <int, List<ZkasLiveBlock>>{};
  for (final block in blocks.take(50)) {
    final lane = groups.putIfAbsent(block.blue, () => []);
    if (lane.length < 3) lane.add(block);
  }
  final scores = groups.keys.toList()..sort((a, b) => b.compareTo(a));
  return scores
      .take(math.max(0, width))
      .toList()
      .reversed
      .map((s) => groups[s]!)
      .toList();
}
