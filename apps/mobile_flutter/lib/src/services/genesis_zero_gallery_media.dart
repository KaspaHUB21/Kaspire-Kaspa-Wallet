import 'dart:convert';
import 'dart:typed_data';

import 'package:pointycastle/digests/blake2b.dart';
import 'package:pointycastle/digests/sha256.dart';

import 'genesis_zero_identity.dart';
import 'genesis_zero_tn10_source.dart';

/// Bounded, read-only media from the TN10 content format. No media URLs,
/// HTML, WebView, external gateways or full collection downloads.
final class GenesisZeroGalleryMedia {
  GenesisZeroGalleryMedia(this.source);
  final GenesisZeroTn10Source source;
  final _structures = <String, Future<_Layout>>{};
  final _payloads = <String, Future<Uint8List>>{};
  final _covers = <String, Future<Uint8List?>>{};
  final _art = <String, Future<Uint8List?>>{};
  final _names = <String, Future<String?>>{};
  static const _partHead = '{"t":"genesis0/media/file-part"}';
  static const _structureHead = '{"t":"genesis0-structure"}';
  static const _recordHead = '{"t":"genesis0/collection/record"}';
  static const _format =
      '8fd41df00ef2c14d0ab3b79d65c1460f9c1e80344ffa1fddf64160ba4743872e';
  static const _limit = 256 * 1024;
  static const _smallOriginal = 384 * 1024;
  // Visible My NFTs thumbnails may be decoded from a modest original when
  // a collection (such as MGB-01) didn't publish a separate preview strip.
  static const _nftThumbnailOriginal = 1024 * 1024;
  static const _maxPart = 240035;

  Future<Uint8List?> revealedArt(
    String bind,
    int ordinal, {
    bool largest = false,
  }) => _memo(_art, '$bind:$ordinal:$largest', largest ? 10 : 48, () async {
    final m = await _memo(
      _structures,
      bind,
      24,
      () => _payload(bind).then(_layout),
    );
    if (ordinal < 0 || ordinal >= m.items || m.profile == 3) return null;
    final preview = m.previews > 0;
    return _file(
      m,
      ordinal,
      preview: preview,
      byteLimit: preview
          ? _limit
          : (largest ? 4 * 1024 * 1024 : _nftThumbnailOriginal),
    );
  });

  Future<String?> revealedName(String bind, int ordinal) =>
      _memo(_names, '$bind:$ordinal', 96, () async {
        final m = await _memo(
          _structures,
          bind,
          24,
          () => _payload(bind).then(_layout),
        );
        if (ordinal < 0 || ordinal >= m.items || m.profile == 3) return null;
        final page = ordinal ~/ _metaCapacity;
        _need(page < m.meta.length);
        final (id, want) = m.meta[page];
        final part = _Part(await _payload(id), m);
        _need(part.n < m.parts);
        final meta = part.piece(7, page, pagePiece: true);
        _need(_hash('meta-page', [meta]) == want);
        final r = _Cursor(meta)..tag(_metaHead);
        _need(
          r.number(1) == 1 &&
              r.number(4) == page &&
              r.number(4) == m.meta.length &&
              r.number(4) == page * _metaCapacity &&
              r.number(4) == m.items,
        );
        final count = r.number(2);
        _need(
          count == mathMin(_metaCapacity, m.items - page * _metaCapacity) &&
              r.number(1) == m.profile,
        );
        final offsets = List.generate(count + 1, (_) => r.number(4));
        final start = r.at, local = ordinal - page * _metaCapacity;
        _need(
          offsets.first == 0 &&
              offsets.last == meta.length - start &&
              local >= 0 &&
              local < count &&
              offsets[local] < offsets[local + 1] &&
              offsets[local + 1] <= meta.length - start,
        );
        final entry = _Cursor(
          Uint8List.sublistView(
            meta,
            start + offsets[local],
            start + offsets[local + 1],
          ),
        );
        _need(entry.number(4) == ordinal);
        final length = entry.number(2);
        _need(length <= 192);
        final name = utf8
            .decode(entry.take(length))
            .replaceAll(
              RegExp(r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]'),
              '',
            )
            .trim();
        return name.isEmpty ? null : name;
      });

  Future<Uint8List?> cover(String bind, {bool loadOriginal = false}) => _memo(
    _covers,
    '$bind:$loadOriginal',
    loadOriginal ? 8 : 32,
    () async {
      final layout = await _memo(
        _structures,
        bind,
        24,
        () async => _layout(await _payload(bind)),
      );
      final slot = layout.cover;
      if (slot < 0 || slot >= layout.items) return null;
      // A small original is only a fallback if the collection has no previews.
      final preview = layout.previews > 0;
      return _file(
        layout,
        slot,
        preview: preview,
        byteLimit: preview
            ? _limit
            : (loadOriginal ? 4 * 1024 * 1024 : _smallOriginal),
      );
    },
  );

  static Future<T> _memo<T>(
    Map<String, Future<T>> cache,
    String id,
    int cap,
    Future<T> Function() work,
  ) {
    final old = cache[id];
    if (old != null) return old;
    if (cache.length >= cap) cache.remove(cache.keys.first);
    final future = work();
    cache[id] = future;
    return future.then(
      (value) => value,
      onError: (Object error, StackTrace stack) {
        if (identical(cache[id], future)) cache.remove(id);
        Error.throwWithStackTrace(error, stack);
      },
    );
  }

  Future<Uint8List> _payload(String id) => _memo(_payloads, id, 18, () async {
    final row = await source.readPayload(id);
    final bytes = GenesisZeroIdentity.bytes(row);
    _need(bytes.isNotEmpty && bytes.length <= _maxPart);
    return bytes;
  });

  static _Layout _layout(Uint8List bind) {
    final raw = latin1.decode(bind);
    _need(
      bind.length >= 140 && raw.startsWith('{"t":"genesis0/collection/publish'),
    );
    final count = ByteData.sublistView(bind)
        .getUint16(bind.length - 2, Endian.little);
    final header =
        _structureHead.length + 1 + 32 + 1 + 24 + 4 + 8 + 4 + 12 + 32;
    final start = bind.length - header - count * 69 - 2;
    final recordStart = raw.indexOf(_recordHead);
    _need(
      count > 0 &&
          count <= 3400 &&
          start > 0 &&
          recordStart > 0 &&
          start > recordStart + _recordHead.length &&
          start - recordStart < 15600,
    );
    final record = jsonDecode(
      utf8.decode(
        Uint8List.sublistView(bind, recordStart + _recordHead.length, start),
      ),
    );
    _need(record is Map && record['content'] is String);
    final map = record as Map;
    final content = map['content'] as String;
    _need(content.length == 250 && content.startsWith('01$_format'));
    final r = _Cursor(Uint8List.sublistView(bind, start))..tag(_structureHead);
    _need(r.number(1) == 1);
    final root = r.hex(32);
    _need(content.substring(66, 130) == root);
    final geometryStart = r.at;
    final profile = r.number(1);
    _need(profile >= 1 && profile <= 3);
    final items = r.number(4), previews = r.number(4);
    final auxiliary = List.generate(4, (_) => r.number(4));
    final files = r.number(4), total = r.number(8), parts = r.number(4);
    final pages = List.generate(3, (_) => r.number(4));
    final geometry = Uint8List.sublistView(r.data, geometryStart, r.at);
    r.take(32); // Metadata root. Cover reads use the catalog, not metadata.
    _need(
      items > 0 &&
          items <= 100000000 &&
          total > 0 &&
          parts > 0 &&
          files == items + previews + auxiliary.fold(0, (a, b) => a + b) &&
          (previews == 0 || previews == items) &&
          pages[0] == _ceil(parts, _tableCapacity) &&
          pages[1] == _ceil(files, _catalogCapacity) &&
          pages.fold(0, (a, b) => a + b) == count,
    );
    final hashes = List.generate(3, (_) => <Uint8List>[]);
    for (var k = 0; k < 3; k++) {
      for (var i = 0; i < pages[k]; i++) {
        _need(r.number(1) == k && r.number(4) == i);
        hashes[k].add(r.take(32));
      }
    }
    final derived = _hash('manifest', [
      GenesisZeroIdentity.bytes(_format),
      geometry,
      ...hashes[1],
      ...hashes[2],
      ...hashes[0],
    ]);
    _need(derived == root);
    final catalog = <(String, String)>[],
        table = <(String, String)>[],
        meta = <(String, String)>[];
    for (var k = 0; k < 3; k++) {
      for (var i = 0; i < pages[k]; i++) {
        final id = r.hex(32);
        _need(id != '0' * 64);
        if (k == 0) table.add((id, GenesisZeroIdentity.hex(hashes[k][i])));
        if (k == 1) catalog.add((id, GenesisZeroIdentity.hex(hashes[k][i])));
        if (k == 2) meta.add((id, GenesisZeroIdentity.hex(hashes[k][i])));
      }
    }
    _need(r.number(2) == count && r.at == r.data.length);
    final structureHash = content.substring(130, 194);
    _need(
      structureHash == '0' * 64 || structureHash == _hash('manifest', [r.data]),
    );
    return _Layout(
      root,
      items,
      previews,
      files,
      parts,
      table,
      catalog,
      meta,
      profile,
      map['cover_item'] is int ? map['cover_item'] as int : 0,
    );
  }

  static const _catalogHead = '{"t":"genesis0/media/catalog"}';
  static const _tableHead = '{"t":"genesis0/media/table"}';
  static const _metaHead = '{"t":"genesis0/media/metadata"}';
  static const _pageLimit = _maxPart - 74 - 49;
  static final _catalogCapacity =
      (_pageLimit - (_catalogHead.length + 19)) ~/ 61;
  static final _tableCapacity = (_pageLimit - (_tableHead.length + 19)) ~/ 68;
  static final _metaCapacity =
      (_pageLimit - (_metaHead.length + 20) - 4) ~/ 460;
  static int mathMin(int a, int b) => a < b ? a : b;
  static int _ceil(int n, int d) => (n + d - 1) ~/ d;
  static String _hash(String domain, List<List<int>> pieces) {
    final h = Blake2bDigest(digestSize: 32);
    final head = Uint8List.fromList(ascii.encode('genesis0/$domain\x00'));
    h.update(head, 0, head.length);
    for (final p in pieces) {
      final bytes = p is Uint8List ? p : Uint8List.fromList(p);
      h.update(bytes, 0, bytes.length);
    }
    final out = Uint8List(32);
    h.doFinal(out, 0);
    return GenesisZeroIdentity.hex(out);
  }

  static String _sha(Uint8List bytes) =>
      GenesisZeroIdentity.hex(SHA256Digest().process(bytes));
  static Uint8List _le(int n) =>
      (ByteData(4)..setUint32(0, n, Endian.little)).buffer.asUint8List();

  Future<Uint8List?> _file(
    _Layout m,
    int slot, {
    required bool preview,
    required int byteLimit,
  }) async {
    final n = (preview ? m.items : 0) + slot, role = preview ? 1 : 0;
    final page = n ~/ _catalogCapacity;
    final (catalogId, catalogHash) = m.catalog[page];
    final catalogPart = _Part(await _payload(catalogId), m);
    _need(catalogPart.n < m.parts);
    final catalog = catalogPart.piece(6, page, pagePiece: true);
    _need(_hash('index-page', [catalog]) == catalogHash);
    final (cursor, first, count) = _page(
      catalog,
      _catalogHead,
      page,
      m.files,
      m.catalog.length,
      _catalogCapacity,
      61,
    );
    _need(n >= first && n < first + count);
    cursor.take((n - first) * 61);
    _need(cursor.number(4) == n);
    final bytes = cursor.number(8),
        firstPart = cursor.number(4),
        parts = cursor.number(4),
        hash = cursor.hex(32);
    _need(cursor.number(1) == role && cursor.number(4) == slot);
    if (bytes <= 0 ||
        bytes > byteLimit ||
        parts <= 0 ||
        parts > (byteLimit <= _smallOriginal ? 8 : 24))
      return null;
    _need(firstPart >= 0 && firstPart + parts <= m.parts);
    final tables = <int, List<(String, String, int)>>{};
    final result = BytesBuilder(copy: false);
    for (var i = firstPart; i < firstPart + parts; i++) {
      final t = i ~/ _tableCapacity;
      final rows = tables[t] ??= await _table(m, t);
      final (id, want, length) = rows[i % _tableCapacity];
      final data = await _payload(id);
      final part = _Part(data, m);
      _need(data.length == length && part.n == i && part.headerHash() == want);
      final piece = part.piece(role, slot, file: n, offset: result.length);
      _need(result.length + piece.length <= bytes);
      result.add(piece);
    }
    final image = result.takeBytes();
    _need(image.length == bytes && _sha(image) == hash);
    return _raster(image) ? image : null;
  }

  Future<List<(String, String, int)>> _table(_Layout m, int ordinal) async {
    final (id, want) = m.table[ordinal];
    final part = _Part(await _payload(id), m);
    _need(part.n == m.parts + ordinal && part.pieces.length == 1);
    final (r, _, count) = _page(
      part.piece(8, ordinal, pagePiece: true),
      _tableHead,
      ordinal,
      m.parts,
      m.table.length,
      _tableCapacity,
      68,
    );
    final entries = List.generate(
      count,
      (_) => (r.hex(32), r.hex(32), r.number(4)),
    );
    _need(
      entries.map((x) => x.$1).toSet().length == count &&
          entries.every(
            (x) => x.$1 != '0' * 64 && x.$3 > 0 && x.$3 <= _maxPart,
          ),
    );
    final levels = <String?>[];
    String node(String a, String b) => _hash('index-node', [
      [0],
      GenesisZeroIdentity.bytes(a),
      GenesisZeroIdentity.bytes(b),
    ]);
    for (final entry in entries) {
      var h = entry.$2, i = 0;
      while (i < levels.length && levels[i] != null) {
        h = node(levels[i]!, h);
        levels[i] = null;
        i++;
      }
      if (i == levels.length) {
        levels.add(h);
      } else {
        levels[i] = h;
      }
    }
    String? root;
    for (final h in levels.whereType<String>()) {
      root = root == null ? h : node(h, root);
    }
    _need(
      root != null &&
          _hash('index-root', [
                [0],
                _le(ordinal),
                _le(m.parts),
                _le(count),
                GenesisZeroIdentity.bytes(root),
              ]) ==
              want,
    );
    return entries;
  }

  static (_Cursor, int, int) _page(
    Uint8List data,
    String tag,
    int ordinal,
    int total,
    int pages,
    int capacity,
    int width,
  ) {
    final r = _Cursor(data)..tag(tag);
    _need(r.number(1) == 1 && r.number(4) == ordinal && r.number(4) == pages);
    final start = r.number(4);
    _need(start == ordinal * capacity && r.number(4) == total);
    final count = r.number(2), left = total - start;
    _need(
      count > 0 &&
          count == (left < capacity ? left : capacity) &&
          data.length - r.at == count * width,
    );
    return (r, start, count);
  }

  // Only still raster images. Limit pixel dimensions before Flutter decodes.
  static bool _raster(Uint8List b) {
    bool size(int w, int h) =>
        w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 12000000;
    if (b.length >= 24 &&
        GenesisZeroIdentity.hex(b.take(8)) == '89504e470d0a1a0a') {
      final d = ByteData.sublistView(b);
      return GenesisZeroIdentity.hex(b.skip(12).take(4)) == '49484452' &&
          size(d.getUint32(16), d.getUint32(20));
    }
    if (b.length >= 30 &&
        ascii.decode(b.take(4).toList(), allowInvalid: true) == 'RIFF' &&
        ascii.decode(b.skip(8).take(4).toList(), allowInvalid: true) ==
            'WEBP') {
      final type = ascii.decode(
        b.skip(12).take(4).toList(),
        allowInvalid: true,
      );
      if (type == 'VP8X') {
        int u24(int i) => b[i] | b[i + 1] << 8 | b[i + 2] << 16;
        return b[20] & 2 == 0 && size(u24(24) + 1, u24(27) + 1);
      }
      if (type == 'VP8L' && b[20] == 47) {
        final n = ByteData.sublistView(b).getUint32(21, Endian.little);
        return size((n & 16383) + 1, ((n >> 14) & 16383) + 1);
      }
      if (type == 'VP8 ' && b[23] == 157 && b[24] == 1 && b[25] == 42) {
        final d = ByteData.sublistView(b);
        return size(
          d.getUint16(26, Endian.little) & 16383,
          d.getUint16(28, Endian.little) & 16383,
        );
      }
    }
    if (b.length > 4 && b[0] == 255 && b[1] == 216) {
      var i = 2;
      while (i + 9 < b.length && b[i++] == 255) {
        final m = b[i++], n = b[i] << 8 | b[i + 1];
        if (n < 2 || i + n > b.length) return false;
        if ((m == 192 || m == 193 || m == 194) && n >= 7) {
          return size(b[i + 5] << 8 | b[i + 6], b[i + 3] << 8 | b[i + 4]);
        }
        if (m == 218 || m == 217) break;
        i += n;
      }
    }
    return false;
  }

  static void _need(bool ok) {
    if (!ok)
      throw const FormatException(
        'Genesis Zero preview data could not be verified.',
      );
  }
}

final class _Layout {
  const _Layout(
    this.root,
    this.items,
    this.previews,
    this.files,
    this.parts,
    this.table,
    this.catalog,
    this.meta,
    this.profile,
    this.cover,
  );
  final String root;
  final int items, previews, files, parts, cover, profile;
  final List<(String, String)> table, catalog, meta;
}

final class _Part {
  _Part(Uint8List data, _Layout m) : r = _Cursor(data) {
    r.tag(GenesisZeroGalleryMedia._partHead);
    final version = r.number(1);
    GenesisZeroGalleryMedia._need(
      (version == 1 || version == 2) && r.hex(32) == m.root,
    );
    n = r.number(4);
    final total = r.number(4), count = r.number(2);
    GenesisZeroGalleryMedia._need(
      total == m.parts + m.table.length &&
          n < total &&
          count > 0 &&
          count <= 4096,
    );
    for (var i = 0; i < count; i++) {
      final file = r.number(4),
          role = r.number(1),
          ordinal = r.number(4),
          offset = r.number(version == 2 ? 8 : 4),
          length = r.number(4),
          hash = r.hex(32);
      GenesisZeroGalleryMedia._need(
        role <= 8 && length > 0 && length <= 240000,
      );
      pieces.add((file, role, ordinal, offset, length, hash));
    }
    header = r.at;
    GenesisZeroGalleryMedia._need(
      header + pieces.fold(0, (p, q) => p + q.$5) == data.length,
    );
  }
  final _Cursor r;
  final pieces = <(int, int, int, int, int, String)>[];
  late final int n, header;

  String headerHash() {
    final h = r.data.sublist(0, header),
        at = GenesisZeroGalleryMedia._partHead.length + 1;
    h.fillRange(at, at + 32, 0);
    return GenesisZeroGalleryMedia._hash('index-page', [h]);
  }

  Uint8List piece(
    int role,
    int ordinal, {
    bool pagePiece = false,
    int? file,
    int offset = 0,
  }) {
    Uint8List? bytes;
    var at = header;
    for (final p in pieces) {
      if (p.$2 == role && p.$3 == ordinal) {
        GenesisZeroGalleryMedia._need(
          bytes == null &&
              p.$1 == (pagePiece ? 0xffffffff : file) &&
              p.$4 == offset,
        );
        bytes = Uint8List.sublistView(r.data, at, at + p.$5);
        GenesisZeroGalleryMedia._need(
          GenesisZeroGalleryMedia._sha(bytes) == p.$6,
        );
      }
      at += p.$5;
    }
    return bytes ??
        (throw const FormatException('No verified Genesis Zero media piece.'));
  }
}

final class _Cursor {
  _Cursor(this.data);
  final Uint8List data;
  int at = 0;
  Uint8List take(int n) {
    GenesisZeroGalleryMedia._need(n >= 0 && n <= data.length - at);
    final part = Uint8List.sublistView(data, at, at + n);
    at += n;
    return part;
  }

  String hex(int n) => GenesisZeroIdentity.hex(take(n));
  void tag(String t) =>
      GenesisZeroGalleryMedia._need(latin1.decode(take(t.length)) == t);
  int number(int n) {
    final bytes = take(n);
    if (n == 8) GenesisZeroGalleryMedia._need(bytes[7] < 128);
    var v = 0;
    for (var i = bytes.length - 1; i >= 0; i--) {
      v = (v << 8) | bytes[i];
    }
    return v;
  }
}
