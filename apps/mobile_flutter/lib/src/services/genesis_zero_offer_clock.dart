import 'genesis_zero_tn10_source.dart';
import 'ots_tn10_rpc.dart';

/// Acquire a clock proof for the actual offer UTXO on this exact TN10 peer.
/// The offline compiler authenticates the headers and witness; the REST
/// indexer only supplies candidate block hashes.
final class GenesisZeroOfferClock {
  const GenesisZeroOfferClock(this.source, this.node);
  final GenesisZeroTn10Source source;
  final OtsTn10Rpc node;
  static const _depth = 432000;
  static const _lifetime = 6000;
  static const _margin = 120;

  Future<Map<String, Object?>> observe({
    required int birth,
    required String lane,
    required void Function() check,
  }) async {
    final dag = await _dag(check);
    final end = birth + _lifetime;
    final now = _number(dag['virtualDaaScore']);
    if (birth < 1 || now < birth || end - now < _margin) {
      throw const FormatException(
        'The offer has expired or is too close to expiry.',
      );
    }
    final tip = await _block(_id(dag['sink']), false, check);
    final oldest = _number((tip['header'] as Map)['blueScore']) - _depth + 1;
    var before = oldest + (end - now) ~/ 2 + 1;
    String? anchorId;
    for (var attempt = 0; attempt < 8 && before > oldest; attempt++) {
      check();
      final hints = await source.readBlockHintsBelow(before);
      var lower = before;
      for (final item in hints) {
        final h = item['header'], v = item['verboseData'];
        if (h is! Map || v is! Map) continue;
        final blue = _number(h['blueScore']);
        if (blue < lower) lower = blue;
        if (blue >= oldest &&
            blue < before &&
            _number(h['daaScore']) <= end - _depth &&
            v['isChainBlock'] != false) {
          final candidate = await _block(
            _id(v['hash'] ?? h['hash']),
            false,
            check,
          );
          if ((candidate['verboseData'] as Map)['isChainBlock'] == true) {
            anchorId = _id(v['hash'] ?? h['hash']);
            break;
          }
        }
      }
      if (anchorId != null || lower >= before) break;
      before = lower;
    }
    if (anchorId == null) {
      throw const FormatException('No fresh TN10 offer clock proof was found.');
    }
    final anchor = await _block(anchorId, false, check);
    final v = anchor['verboseData'] as Map;
    final blues = v['mergeSetBluesHashes'], reds = v['mergeSetRedsHashes'];
    if (v['isChainBlock'] != true ||
        blues is! List ||
        reds is! List ||
        blues.isEmpty ||
        blues.first != v['selectedParentHash'] ||
        blues.length + reds.length > 248) {
      throw const FormatException(
        'The offer clock anchor is not on the TN10 selected chain.',
      );
    }
    final blocks = <Map<String, Object?>>[];
    for (final hash in [...blues, ...reds].map(_id)) {
      blocks.add(await _block(hash, true, check));
    }
    check();
    final proof = await node.readLaneProof(anchorId, lane);
    final header = anchor['header'] as Map;
    final latest = await recheck({
      'anchorHash': anchorId,
      'commitment': header['acceptedIdMerkleRoot'],
      'blue': header['blueScore'].toString(),
      'daa': header['daaScore'].toString(),
      'birthDaa': '$birth',
    }, check);
    return {
      'network': otsTestnet,
      'virtualDaa': latest.$1,
      'birthDaa': '$birth',
      'margin': '$_margin',
      'sink': latest.$2,
      'anchor': latest.$3,
      'mergedBlocks': blocks,
      'proof': proof,
    };
  }

  Future<(String, Map<String, Object?>, Map<String, Object?>)> recheck(
    Map clock,
    void Function() check,
  ) async {
    final dag = await _dag(check);
    final sink = await _block(_id(dag['sink']), false, check);
    final anchor = await _block(_id(clock['anchorHash']), false, check);
    final h = anchor['header'] as Map;
    final end = _number(clock['birthDaa']) + _lifetime;
    final now = _number(dag['virtualDaaScore']);
    final blue = _number(h['blueScore']);
    final tipBlue = _number((sink['header'] as Map)['blueScore']);
    if ((anchor['verboseData'] as Map)['isChainBlock'] != true ||
        h['acceptedIdMerkleRoot'] != clock['commitment'] ||
        blue != _number(clock['blue']) ||
        h['daaScore'].toString() != clock['daa'] ||
        blue > tipBlue ||
        blue + _depth <= tipBlue ||
        _number(h['daaScore']) > end - _depth ||
        now < _number(clock['birthDaa']) ||
        end - now < _margin) {
      throw const FormatException(
        'The TN10 offer clock changed. Review a new quote.',
      );
    }
    return ('$now', sink, anchor);
  }

  Future<Map<String, Object?>> _dag(void Function() check) async {
    check();
    final dag = await node.readDagInfo();
    check();
    if (dag['network'] != otsTestnet)
      throw const FormatException('Expected TN10.');
    return dag;
  }

  Future<Map<String, Object?>> _block(
    String hash,
    bool coinbase,
    void Function() check,
  ) async {
    check();
    final response = await (coinbase
        ? node.readProofPayloadBlock(hash)
        : node.readProofHeader(hash));
    check();
    final block = response['block'];
    final h = block is Map ? block['header'] : null;
    final v = block is Map ? block['verboseData'] : null;
    final transactions = block is Map ? block['transactions'] : null;
    if (h is! Map ||
        v is! Map ||
        h['hash'] != hash ||
        v['hash'] != hash ||
        h.values.any((value) => value is double) ||
        (coinbase &&
            (transactions is! List ||
                transactions.isEmpty ||
                transactions.first is! Map))) {
      throw const FormatException(
        'The TN10 clock header was not received losslessly.',
      );
    }
    final coin = coinbase ? (transactions as List).first as Map : null;
    return {
      'header': h,
      'verboseData': v,
      if (coin != null)
        'transactions': [
          {'subnetworkId': coin['subnetworkId'], 'payload': coin['payload']},
        ],
    };
  }

  static int _number(Object? raw) {
    final value = int.tryParse(raw.toString());
    if (value == null || value < 0 || value > 500000000000) {
      throw const FormatException('Invalid TN10 score.');
    }
    return value;
  }

  static String _id(Object? raw) {
    if (raw is! String || !GenesisZeroTn10Source.validId(raw)) {
      throw const FormatException('Invalid TN10 block hash.');
    }
    return raw;
  }
}
