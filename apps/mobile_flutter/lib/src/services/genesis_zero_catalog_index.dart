import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import '../kaspa_address.dart';
import 'genesis_zero_tn10_source.dart';

/// Read-only locator for Maker releases. It pages the archive, not the live
/// UTXO set (spent releases still belong to the catalogue). A locator must
/// pass the normal on-chain INIT and BIND lookup before it can become a card.
final class GenesisZeroCatalogIndex {
  const GenesisZeroCatalogIndex({GenesisZeroCatalogHttp? fetch})
    : _fetch = fetch ?? _get;
  final GenesisZeroCatalogHttp _fetch;
  static const _makerKey =
      '53e555570ea507b9472b6632f7f7106286e7c4884979f801b5372d8a955f8b0e';
  static const _release = '5000000000';
  // Current and historical TN10 Holders Pool inboxes from the pinned
  // launch verifier. The wider Maker archive covers other registrations.
  static const inboxes = [
    'ef7fc0862fa6aff5ecb96e2b29920597358093a004697d583f242a32753606d9',
    '689c6a478fe96268b5b9c5af5ec740e22d371bc0f904b2975f88c991ea9f7096',
    '93991933ecb73611762903b58c1d21246e36daafef455eebffa0e73b3530c463',
    '57e10b33ecc162dde335888445c5c043bc56b0dda045fde1bde225c21b0a8e2a',
    '8b32c380016cb0c9273ea888fcf168f4226dac671973fa670cfa549975e18526',
  ];

  Future<GenesisZeroCatalogIndexPage> page({
    int before = 0,
    String? inbox,
  }) async {
    if (before < 0 || before >= 9007199254740991) {
      throw const FormatException('Invalid Genesis Zero catalog cursor.');
    }
    if (inbox != null && !inboxes.contains(inbox)) {
      throw const FormatException('Unknown TN10 protocol inbox.');
    }
    final address = inbox == null
        ? kaspaAddressFromOwnerId(_makerKey, prefix: 'kaspatest')
        : kaspaScriptHashAddress(inbox, prefix: 'kaspatest');
    final query = {
      'limit': '400',
      'before': '$before',
      'resolve_previous_outpoints': 'no',
      'acceptance': 'accepted',
      'fields': 'transaction_id,is_accepted,block_time,outputs',
    };
    final path = '/addresses/$address/full-transactions-page';
    GenesisZeroCatalogHttpPage result;
    try {
      result = await _fetch(Uri.https(GenesisZeroTn10Source.host, path, query));
    } on _CatalogPageTooLarge {
      result = await _fetch(
        Uri.https(GenesisZeroTn10Source.host, path, {...query, 'limit': '100'}),
      );
    }
    final body = result.rows, raw = result.before;
    if (body is! List || body.length > 1024 || body.any((r) => r is! Map)) {
      throw const FormatException('The TN10 catalog page is not available.');
    }
    final next = raw == null ? null : int.tryParse(raw);
    if (raw != null &&
        (next == null ||
            next <= 0 ||
            next >= 9007199254740991 ||
            (before != 0 && next >= before))) {
      throw const FormatException(
        'The TN10 publication cursor did not advance.',
      );
    }
    final ids = <String>{};
    for (final row in body.cast<Map>()) {
      final txid = row['transaction_id'], outputs = row['outputs'];
      if (row['is_accepted'] != true ||
          txid is! String ||
          !GenesisZeroTn10Source.validId(txid) ||
          outputs is! List ||
          outputs.length > 256)
        continue;
      if (outputs.whereType<Map>().any(
        (o) =>
            o['script_public_key'] == '20${_makerKey}ac' &&
            o['covenant_id'] == null &&
            o['amount'].toString() == _release,
      ))
        ids.add(txid);
    }
    return GenesisZeroCatalogIndexPage(ids.toList(), next);
  }

  static Future<GenesisZeroCatalogHttpPage> _get(Uri uri) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.getUrl(uri).timeout(const Duration(seconds: 7));
      req.followRedirects = false;
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      final res = await req.close().timeout(const Duration(seconds: 10));
      if (res.statusCode != 200)
        throw const FormatException('The TN10 catalog archive is unavailable.');
      return await _decode(res).timeout(const Duration(seconds: 12));
    } finally {
      client.close(force: true);
    }
  }

  static Future<GenesisZeroCatalogHttpPage> _decode(
    HttpClientResponse res,
  ) async {
    const limit = 2 * 1024 * 1024;
    if (res.contentLength > limit) throw const _CatalogPageTooLarge();
    final buf = BytesBuilder(copy: false);
    await for (final chunk in res) {
      if (buf.length + chunk.length > limit) throw const _CatalogPageTooLarge();
      buf.add(chunk);
    }
    return GenesisZeroCatalogHttpPage(
      jsonDecode(utf8.decode(buf.takeBytes())),
      res.headers.value('x-next-page-before'),
    );
  }
}

typedef GenesisZeroCatalogHttp = Future<GenesisZeroCatalogHttpPage> Function(
  Uri uri,
);

final class GenesisZeroCatalogHttpPage {
  const GenesisZeroCatalogHttpPage(this.rows, this.before);
  final Object? rows;
  final String? before;
}

final class GenesisZeroCatalogIndexPage {
  const GenesisZeroCatalogIndexPage(this.ids, this.next);
  final List<String> ids;
  final int? next;
}

final class _CatalogPageTooLarge implements Exception {
  const _CatalogPageTooLarge();
}

/// Stable four-card paging, independent of how many history pages a release
/// search took. Deduplicate by collection ID, not by BIND lookup attempt.
final class GenesisZeroCatalogItems<T> {
  GenesisZeroCatalogItems({this.step = 4}) : _limit = step;
  final int step;
  int _limit;
  final _items = <String, T>{};
  int get total => _items.length;
  int get desired => _limit;
  bool get enough => total >= _limit;
  void add(String id, T item) => _items[id] = item;
  List<T> matching(bool Function(T) filter) =>
      _items.values.where(filter).toList();
  List<T> visible(bool Function(T) filter) =>
      matching(filter).take(_limit).toList();
  void more() => _limit += step;
}
