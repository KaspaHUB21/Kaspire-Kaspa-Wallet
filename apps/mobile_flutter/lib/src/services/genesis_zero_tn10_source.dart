import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import '../kaspa_address.dart';
import 'genesis_zero_payload.dart';

typedef GenesisZeroReadTransaction = Future<Object?> Function(Uri uri);

/// Read-only TN10 transaction lookup. It never grants spending authority.
final class GenesisZeroTn10Source {
  GenesisZeroTn10Source({GenesisZeroReadTransaction? read})
    : _read = read ?? _readPublic;
  final GenesisZeroReadTransaction _read;
  static const host = 'api-tn10.kaspa.org';
  static const _makerKey =
      '53e555570ea507b9472b6632f7f7106286e7c4884979f801b5372d8a955f8b0e';
  static const _makerBeacon = 20000000;
  static const _marketPageSize = 25;
  static final _id = RegExp(r'^[0-9a-f]{64}$');

  static bool validId(String value) =>
      value.length == 64 && _id.hasMatch(value);

  /// General, public selected-chain page on the already configured archive.
  /// No wallet, address, transaction ID, or new provider is added to this
  /// request. The caller filters the accepted transactions locally.
  Future<List<Map>> readRevealArchiveWindow(int alignedBlue) async {
    if (alignedBlue < 10 ||
        alignedBlue % 10 != 0 ||
        alignedBlue >= 9007199254740991) {
      throw const FormatException('Invalid Genesis Zero archive page.');
    }
    final page = await _read(
      Uri.https(host, '/virtual-chain', {
        'blueScoreGte': '$alignedBlue',
        'limit': '10',
        'resolveInputs': 'false',
        'includeCoinbase': 'false',
      }),
    );
    if (page is! List || page.length > 10 || page.any((r) => r is! Map)) {
      throw const FormatException('Genesis Zero archive page is incomplete.');
    }
    return page.cast<Map>();
  }

  /// Older public TN10 launches, revalidated on load. The live paged
  /// directory always runs as well, so discovery is not limited to this set.
  static const catalogAnchors = [
    '1314c466f637e333f2a8b8aaf9dc5dfcf1271ceeeea117cc115b48be7b195e85',
    'cc8951c6df6da729f229d07ab69bc41c5dc77e02259784170114756ff1c12fe5',
    '1cadfe6dda61dcc2ddbbc5ef67429cbfbc75a70f30141e68d4e72ec8e5c079e7',
    '6bd36424460c57c9493d002997f977e5be99eb0816f208448656d74a7f445afd',
    'f70dd517a0ebeac619f66d286e77a2d0e44df591bd51491d3e45841df12a6b02',
    'd919139830e9e68000966893fdeaab365e532fbdf42d416f352e95e2cb6db017',
    '89c135e3704d26025d66ea886f507a11e18fd5abb164a2522f4398ee82bd940e',
    'aff42598192fd15f0cfd49bdd671de623765b09fe1dd7cf22a4900037185eddb',
    'daba0493ee98ec551d439c79ef6f51c52c86adfc88bf3139e0e29aa40a6adda6',
  ];

  /// Newest-first, bounded history. A shared millisecond can repeat between
  /// pages; callers deduplicate IDs and never take an empty page as consensus.
  Future<GenesisZeroGalleryPage> readGalleryPage({
    String? wallet,
    int before = 0,
    int limit = 40,
  }) async {
    if (before < 0 ||
        before >= 9007199254740991 ||
        limit < 1 ||
        limit > 100 ||
        (wallet != null &&
            !RegExp(r'^kaspatest:[a-z0-9]{61,63}$').hasMatch(wallet))) {
      throw const FormatException('Invalid Genesis Zero history page.');
    }
    final address =
        wallet ?? kaspaAddressFromOwnerId(_makerKey, prefix: 'kaspatest');
    final body = await _read(
      Uri.https(host, '/addresses/$address/full-transactions-page', {
        'limit': '$limit',
        'before': '$before',
        'resolve_previous_outpoints': 'no',
        'fields':
            'transaction_id,is_accepted,version,payload,outputs,block_time',
      }),
    );
    if (body is! List ||
        body.length > limit + 256 ||
        body.any((v) => v is! Map)) {
      throw const FormatException('Genesis Zero history is unavailable.');
    }
    int? oldest;
    for (final row in body.cast<Map>()) {
      final time = row['block_time'];
      if (time is int &&
          time > 0 &&
          time < 9007199254740990 &&
          (oldest == null || time < oldest))
        oldest = time;
    }
    final next = oldest == null || (before != 0 && oldest + 1 >= before)
        ? null
        : oldest + 1;
    return GenesisZeroGalleryPage(
      List.unmodifiable(body.cast<Map>()),
      next,
      incomplete: body.isNotEmpty && next == null,
    );
  }

  static String? catalogPublication(Map row) {
    final txid = row['transaction_id'];
    final outputs = row['outputs'];
    if (row['is_accepted'] != true ||
        txid is! String ||
        !validId(txid) ||
        !_isBind(row['payload']) ||
        outputs is! List ||
        outputs.isEmpty ||
        outputs.length > 128 ||
        !outputs.whereType<Map>().any(
          (o) =>
              o['script_public_key'] == '20${_makerKey}ac' &&
              o['covenant_id'] == null,
        ))
      return null;
    return txid;
  }

  Future<List<Map>> readBlockHintsBelow(int blue) async {
    if (blue <= 0 || blue >= 500000000000)
      throw const FormatException('Invalid TN10 blue score.');
    final result = await _read(
      Uri.https(host, '/blocks-from-bluescore', {
        'blueScoreLt': '$blue',
        'includeTransactions': 'false',
      }),
    );
    if (result is! List ||
        result.length > 128 ||
        result.any((row) => row is! Map)) {
      throw const FormatException('TN10 block hints unavailable.');
    }
    return result.cast<Map>();
  }

  /// History-only candidates. Offset pages can shift as new rows arrive;
  /// neither a short nor an empty page establishes complete market coverage.
  Future<GenesisZeroMarketPage> readMarketPage({int offset = 0}) async {
    if (offset < 0 || offset > 975 || offset % _marketPageSize != 0) {
      throw const FormatException('Invalid TN10 market history page.');
    }
    final maker = kaspaAddressFromOwnerId(_makerKey, prefix: 'kaspatest');
    final url = Uri.https(host, '/addresses/$maker/full-transactions', {
      'limit': '$_marketPageSize',
      'offset': '$offset',
      'resolve_previous_outpoints': 'no',
      'fields': 'transaction_id,is_accepted,payload,outputs',
    });
    final response = await _read(url);
    if (response is! List || response.length > _marketPageSize) {
      throw const FormatException('Invalid TN10 market history response.');
    }
    final items = <GenesisZeroMarketCandidate>[];
    final seen = <String>{};
    for (final row in response) {
      if (row is! Map ||
          row['is_accepted'] != true ||
          row['payload'] is! String ||
          row['outputs'] is! List) {
        continue;
      }
      final txid = row['transaction_id'];
      if (txid is! String || !validId(txid) || !seen.add(txid)) continue;
      final hex = row['payload'] as String;
      // LIST and OFFER MAKE have short payload declarations, unlike other
      // Genesis Zero posts. Do not decode transaction data unrelated to this page.
      if (hex.isEmpty || hex.length > 2000) continue;
      final payload = GenesisZeroPayload.read(hex);
      final terms = payload?.marketTerms;
      if (terms == null) continue;
      final outputs = row['outputs'] as List;
      if (outputs.length < 2 || outputs[0] is! Map || outputs[1] is! Map)
        continue;
      final escrow = outputs[0] as Map;
      final beacon = outputs[1] as Map;
      if (beacon['script_public_key'] != '20${_makerKey}ac' ||
          (beacon['script_public_key_version'] != null &&
              _uint(beacon['script_public_key_version']) != BigInt.zero) ||
          _uint(beacon['amount']) != BigInt.from(_makerBeacon) ||
          beacon['covenant_id'] != null ||
          (beacon['index'] != null && _uint(beacon['index']) != BigInt.one))
        continue;
      final covenant = escrow['covenant_id'];
      if (covenant is! String ||
          !validId(covenant) ||
          (escrow['index'] != null && _uint(escrow['index']) != BigInt.zero) ||
          _uint(escrow['covenant_authorizing_input']) != BigInt.zero)
        continue;
      items.add(
        GenesisZeroMarketCandidate(txid, terms.collectionId ?? covenant, terms),
      );
    }
    return GenesisZeroMarketPage(
      List.unmodifiable(items),
      response.length == _marketPageSize && offset < 975
          ? offset + _marketPageSize
          : null,
    );
  }

  Future<Map<String, Object?>> readTransaction(String txid) async {
    if (!validId(txid)) {
      throw const FormatException('Enter a 64-digit TN10 transaction ID.');
    }
    final response = await _read(Uri.https(host, '/transactions/$txid'));
    if (response is! Map ||
        response['transaction_id'] != txid ||
        response['is_accepted'] is! bool ||
        response['payload'] is! String) {
      throw const FormatException(
        'TN10 returned a different or incomplete transaction.',
      );
    }
    return Map.unmodifiable(response.cast<String, Object?>());
  }

  Future<String> readPayload(String txid) async {
    if (!validId(txid))
      throw const FormatException('Invalid Genesis Zero media reference.');
    final result = await _read(
      Uri.https(host, '/transactions/$txid', {
        'inputs': 'false',
        'outputs': 'false',
      }),
    );
    if (result is! Map ||
        result['transaction_id'] != txid ||
        result['is_accepted'] != true ||
        result['payload'] is! String) {
      throw const FormatException(
        'Genesis Zero payload currently unavailable.',
      );
    }
    return result['payload'] as String;
  }

  /// History hint only. The address index can lag or be incomplete. Never
  /// interpret no result as unspent; the checkout requires a live node UTXO.
  Future<String?> findAuctionSpender(
    String address,
    String txid,
    int index, {
    required void Function() check,
  }) async {
    if (!RegExp(r'^kaspatest:[a-z0-9]{61,63}$').hasMatch(address) ||
        !validId(txid) ||
        index < 0 ||
        index > 0xffffffff) {
      throw const FormatException('Invalid TN10 auction escrow coordinates.');
    }
    const pageSize = 25;
    for (var page = 0; page < 8; page++) {
      check();
      final response = await _read(
        Uri.https(host, '/addresses/$address/full-transactions', {
          'limit': '$pageSize',
          'offset': '${page * pageSize}',
          'resolve_previous_outpoints': 'no',
          'fields': 'transaction_id,is_accepted,inputs',
        }),
      );
      check();
      if (response is! List ||
          response.length > pageSize ||
          response.any((row) => row is! Map)) {
        throw const FormatException('TN10 auction history is unavailable.');
      }
      final found = <String>{};
      for (final row in response.cast<Map>()) {
        if (row['is_accepted'] != true) continue;
        final inputs = row['inputs'];
        if (inputs is! List ||
            inputs.length > 1024 ||
            inputs.any((input) => input is! Map)) {
          throw const FormatException(
            'The auction history returned incomplete inputs.',
          );
        }
        for (final input in inputs.cast<Map>()) {
          if (input['previous_outpoint_hash'] != txid ||
              _uint(input['previous_outpoint_index']) != BigInt.from(index))
            continue;
          final spender = row['transaction_id'];
          if (spender is! String || !validId(spender) || spender == txid) {
            throw const FormatException(
              'The auction history returned an invalid spender.',
            );
          }
          found.add(spender);
        }
      }
      if (found.length > 1)
        throw const FormatException(
          'TN10 auction history has conflicting spends. Refresh and retry.',
        );
      if (found.isNotEmpty) return found.single;
      if (response.length < pageSize) return null;
    }
    return null;
  }

  /// Locate a BIND candidate by tracing the listed NFT's covenant authorizer
  /// backwards. Recent protocol-maker history is a fallback for gaps.
  /// Caller still reconstructs BIND/INIT and checks the live publication cell.
  Future<String?> findAuctionCollectionBind(
    String collectionId, {
    Map<String, Object?>? listing,
    required void Function() check,
  }) async {
    if (!validId(collectionId))
      throw const FormatException('Invalid auction collection.');
    if (listing != null) {
      final traced = await _traceAuctionBind(listing, collectionId, check);
      if (traced != null) return traced;
    }
    final maker = kaspaAddressFromOwnerId(_makerKey, prefix: 'kaspatest');
    const size = 40;
    for (var page = 0; page < 12; page++) {
      check();
      final response = await _read(
        Uri.https(host, '/addresses/$maker/full-transactions', {
          'limit': '$size',
          'offset': '${page * size}',
          'resolve_previous_outpoints': 'no',
          'fields': 'transaction_id,is_accepted,payload,outputs',
        }),
      );
      check();
      if (response is! List ||
          response.length > size ||
          response.any((row) => row is! Map)) {
        throw const FormatException('TN10 collection history is unavailable.');
      }
      final found = <String>{};
      for (final row in response.cast<Map>()) {
        final payload = row['payload'], outputs = row['outputs'];
        if (row['is_accepted'] != true ||
            payload is! String ||
            !payload.startsWith(_bindHead) ||
            outputs is! List ||
            outputs.length > 128 ||
            !outputs.whereType<Map>().any(
              (o) => o['covenant_id'] == collectionId,
            ))
          continue;
        final id = row['transaction_id'];
        if (id is! String || !validId(id))
          throw const FormatException('The auction BIND locator is invalid.');
        found.add(id);
      }
      if (found.length > 1)
        throw const FormatException(
          'Conflicting auction collection publications.',
        );
      if (found.isNotEmpty) return found.single;
      if (response.length < size) return null;
    }
    return null;
  }

  static const _bindHead =
      '7b2274223a2267656e65736973302f636f6c6c656374696f6e2f7075626c697368227d';
  static const _stakeBindHead =
      '7b2274223a2267656e65736973302f636f6c6c656374696f6e2f7075626c6973682f7374616b696e67227d';

  static bool _isBind(Object? payload) =>
      payload is String &&
      (payload.startsWith(_bindHead) || payload.startsWith(_stakeBindHead));

  /// Locate publication by covenant ID, not transaction ID. An accepted
  /// protocol event can lead back to BIND even if BIND is far older than it.
  /// The result is a hint: the caller must independently verify BIND/INIT.
  Future<String?> findCollectionBind(
    String collectionId, {
    required void Function() check,
    void Function(int page)? progress,
  }) async {
    if (!validId(collectionId)) {
      throw const FormatException('Invalid Genesis Zero collection ID.');
    }
    final maker = kaspaAddressFromOwnerId(_makerKey, prefix: 'kaspatest');
    final deadline = Stopwatch()..start();
    var before = 0;
    var size = 400;
    final tried = <String>{};
    var traces = 0;
    for (var page = 1; page <= 12; page++) {
      check();
      if (deadline.elapsed >= const Duration(seconds: 45)) return null;
      progress?.call(page);
      Future<Object?> readPage() => _read(
        Uri.https(host, '/addresses/$maker/full-transactions-page', {
          'limit': '$size',
          'before': '$before',
          'resolve_previous_outpoints': 'no',
          'fields': 'transaction_id,is_accepted,outputs,block_time',
        }),
      );
      Object? response;
      try {
        response = await readPage();
      } on FormatException catch (error) {
        check();
        if (size == 100 ||
            error.message != 'TN10 response exceeds the preview limit.') {
          rethrow;
        }
        size = 100;
        response = await readPage();
      }
      check();
      // The time-page endpoint can return more than limit when its last
      // millisecond has multiple rows. Full bodies are fetched only on hits.
      if (response is! List || response.length > size + 256) {
        throw const FormatException('TN10 collection history is unavailable.');
      }
      final direct = <String>{};
      final anchors = <(String, int)>[];
      int? oldest;
      for (final row in response.whereType<Map>()) {
        final time = _uint(row['block_time']);
        if (time != null &&
            time > BigInt.zero &&
            time < BigInt.from(9007199254740991)) {
          final ms = time.toInt();
          if (oldest == null || ms < oldest) oldest = ms;
        }
        final id = row['transaction_id'];
        final outputs = row['outputs'];
        if (row['is_accepted'] != true ||
            id is! String ||
            !validId(id) ||
            outputs is! List ||
            outputs.length > 256)
          continue;
        for (var i = 0; i < outputs.length; i++) {
          final output = outputs[i];
          if (output is! Map ||
              output['covenant_id'] != collectionId ||
              (output['index'] != null &&
                  _uint(output['index']) != BigInt.from(i)))
            continue;
          if (_isBind(row['payload'])) {
            direct.add(id);
          } else if (_uint(output['covenant_authorizing_input']) != null &&
              anchors.length < 24 &&
              tried.add(id)) {
            anchors.add((id, i));
          }
          break;
        }
      }
      if (direct.length > 1) {
        throw const FormatException('Conflicting collection publications.');
      }
      if (direct.isNotEmpty) return direct.single;
      for (final (id, index) in anchors.take(3)) {
        check();
        if (deadline.elapsed >= const Duration(seconds: 45)) return null;
        if (traces++ >= 8) break;
        Map<String, Object?> anchor;
        try {
          anchor = await readTransaction(id);
        } catch (_) {
          check();
          continue;
        }
        check();
        final bind = await _traceAuctionBind(
          anchor,
          collectionId,
          check,
          outputIndex: index,
        );
        if (bind != null) return bind;
      }
      if (oldest == null || (before != 0 && oldest + 1 >= before)) return null;
      // Include ties at the boundary; a stalled cursor is not proof of absence.
      before = oldest + 1;
    }
    return null;
  }

  Future<String?> _traceAuctionBind(
    Map<String, Object?> listing,
    String collectionId,
    void Function() check, {
    int outputIndex = 0,
  }) async {
    final deadline = Stopwatch()..start();
    var row = listing;
    var index = outputIndex;
    final seen = <String>{};
    for (
      var depth = 0;
      depth < 80 && deadline.elapsed < const Duration(seconds: 25);
      depth++
    ) {
      check();
      final id = row['transaction_id'], payload = row['payload'];
      final outs = row['outputs'], inputs = row['inputs'];
      if (id is! String ||
          !validId(id) ||
          !seen.add(id) ||
          row['is_accepted'] != true ||
          outs is! List ||
          index >= outs.length ||
          outs[index] is! Map ||
          inputs is! List ||
          inputs.isEmpty ||
          inputs.length > 256)
        return null;
      final coin = outs[index] as Map;
      if (coin['covenant_id'] != collectionId ||
          _uint(coin['index']) != BigInt.from(index) ||
          coin['transaction_id'] != id)
        return null;
      if (_isBind(payload)) return id;
      final auth = _uint(coin['covenant_authorizing_input']);
      if (auth == null ||
          auth >= BigInt.from(inputs.length) ||
          inputs[auth.toInt()] is! Map)
        return null;
      final input = inputs[auth.toInt()] as Map;
      final prev = input['previous_outpoint_hash'];
      final output = _uint(input['previous_outpoint_index']);
      if (prev is! String ||
          !validId(prev) ||
          seen.contains(prev) ||
          output == null ||
          output > BigInt.from(255))
        return null;
      Map<String, Object?> parent;
      try {
        parent = await readTransaction(prev);
      } catch (_) {
        // A missing archive row is not evidence that the chain is invalid.
        // Recheck the session before allowing lookup by another read source.
        check();
        return null;
      }
      check();
      if (parent['is_accepted'] != true) return null;
      row = parent;
      index = output.toInt();
    }
    return null;
  }

  Future<GenesisZeroObservation> lookup(String txid) async {
    final response = await readTransaction(txid);
    final payload = GenesisZeroPayload.read(response['payload'] as String);
    if (payload == null) {
      throw const FormatException(
        'No supported Genesis Zero payload in this transaction.',
      );
    }
    final rows = response['outputs'];
    if (rows is! List || rows.isEmpty || rows.length > 256) {
      throw const FormatException('TN10 output list is unavailable.');
    }
    final outputs = <GenesisZeroObservedOutput>[];
    for (var i = 0; i < rows.length; i++) {
      final row = rows[i];
      if (row is! Map ||
          (row['index'] != null && row['index'] != i && row['index'] != '$i') ||
          (row['transaction_id'] != null && row['transaction_id'] != txid)) {
        throw const FormatException('TN10 output identity differs.');
      }
      final rawCovenant = row['covenant_id'];
      if (rawCovenant == null) continue;
      if (rawCovenant is! String || !validId(rawCovenant)) {
        throw const FormatException('Invalid TN10 covenant ID.');
      }
      final authorizer = _uint(row['covenant_authorizing_input']);
      final value = _uint(row['amount']);
      if (value == null ||
          value <= BigInt.zero ||
          authorizer == null ||
          authorizer > BigInt.from(255)) {
        throw const FormatException('Incomplete TN10 covenant output.');
      }
      outputs.add(
        GenesisZeroObservedOutput(
          index: i,
          covenantId: rawCovenant,
          sompi: value,
          authorizingInput: authorizer.toInt(),
        ),
      );
    }
    return GenesisZeroObservation(
      txid: txid,
      accepted: response['is_accepted'] as bool,
      payload: payload,
      covenantOutputs: List.unmodifiable(outputs),
    );
  }

  static BigInt? _uint(Object? raw) {
    if (raw is! int && raw is! String) return null;
    final value = raw.toString();
    if (value.isEmpty ||
        value.length > 20 ||
        RegExp(r'[^0-9]').hasMatch(value) ||
        (value.length > 1 && value.startsWith('0')))
      return null;
    final parsed = BigInt.parse(value);
    return parsed < (BigInt.one << 64) ? parsed : null;
  }

  static Future<Object?> _readPublic(Uri uri) async {
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 6);
    try {
      final request = await client
          .getUrl(uri)
          .timeout(const Duration(seconds: 8));
      request.followRedirects = false;
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      final response = await request.close().timeout(
        const Duration(seconds: 10),
      );
      final status = response.statusCode;
      if (status != HttpStatus.ok) {
        throw StateError('TN10 data unavailable (HTTP $status).');
      }
      return await _decode(response).timeout(const Duration(seconds: 12));
    } finally {
      client.close(force: true);
    }
  }

  static Future<Object?> _decode(HttpClientResponse response) async {
    const limit = 2 * 1024 * 1024;
    if (response.contentLength > limit) {
      throw const FormatException('TN10 response exceeds the preview limit.');
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response) {
      if (bytes.length + chunk.length > limit) {
        throw const FormatException('TN10 response exceeds the preview limit.');
      }
      bytes.add(chunk);
    }
    return jsonDecode(utf8.decode(bytes.takeBytes()));
  }
}

final class GenesisZeroGalleryPage {
  const GenesisZeroGalleryPage(
    this.rows,
    this.next, {
    required this.incomplete,
  });
  final List<Map> rows;
  final int? next;
  final bool incomplete;
}

final class GenesisZeroMarketCandidate {
  const GenesisZeroMarketCandidate(this.txid, this.collectionId, this.terms);
  final String txid, collectionId;
  final GenesisZeroMarketTerms terms;
}

final class GenesisZeroMarketPage {
  const GenesisZeroMarketPage(this.candidates, this.nextOffset);
  final List<GenesisZeroMarketCandidate> candidates;
  final int? nextOffset;
}

final class GenesisZeroObservation {
  const GenesisZeroObservation({
    required this.txid,
    required this.accepted,
    required this.payload,
    required this.covenantOutputs,
  });
  final String txid;
  final bool accepted;
  final GenesisZeroPayload payload;
  final List<GenesisZeroObservedOutput> covenantOutputs;
}

final class GenesisZeroObservedOutput {
  const GenesisZeroObservedOutput({
    required this.index,
    required this.covenantId,
    required this.sompi,
    required this.authorizingInput,
  });
  final int index, authorizingInput;
  final String covenantId;
  final BigInt sompi;
}
