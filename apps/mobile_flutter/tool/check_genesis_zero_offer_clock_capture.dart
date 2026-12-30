import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_tn10_source.dart';
import '../lib/src/services/ots_tn10_rpc.dart';

// Diagnostic only. Anchor data are real public TN10 data; birth is synthetic
// to exercise the verifier without creating or accepting someone else's offer.
Future<void> main(List<String> args) async {
  if (args.length != 1 || !GenesisZeroTn10Source.validId(args.single)) {
    throw ArgumentError('Provide the public Coinbase lane key.');
  }
  final node = await OtsTn10Rpc.connect();
  try {
    final dag = await node.readDagInfo();
    final now = _number(dag['virtualDaaScore']);
    final sinkId = _id(dag['sink']);
    if (dag['network'] != otsTestnet) throw StateError('Expected TN10.');
    final tip = await _block(node, sinkId, false);
    final tipBlue = _number((tip['header'] as Map)['blueScore']);
    const depth = 432000;
    const life = 6000;
    final birth = now - 60;
    final end = birth + life;
    final oldest = tipBlue - depth + 1;
    var before = oldest + (end - now) ~/ 2 + 1;
    String? anchorId;
    final history = GenesisZeroTn10Source();
    for (var attempt = 0; attempt < 16 && before > oldest; attempt++) {
      final hints = await history.readBlockHintsBelow(before);
      var lower = before;
      for (final item in hints) {
        final h = item['header'] as Map;
        final v = item['verboseData'] as Map;
        final blue = _number(h['blueScore']);
        if (blue < lower) lower = blue;
        if (blue >= oldest &&
            blue < before &&
            _number(h['daaScore']) <= end - depth &&
            v['isChainBlock'] != false) {
          anchorId = _id(v['hash'] ?? h['hash']);
        }
      }
      if (anchorId != null || lower >= before) break;
      before = lower;
    }
    if (anchorId == null)
      throw StateError('TN10 clock source found no anchor.');
    final anchor = await _block(node, anchorId, false);
    final v = anchor['verboseData'] as Map;
    final blues = v['mergeSetBluesHashes'] as List;
    final reds = v['mergeSetRedsHashes'] as List;
    if (v['isChainBlock'] != true ||
        blues.isEmpty ||
        blues.first != v['selectedParentHash'] ||
        blues.length + reds.length > 248)
      throw StateError('Expected TN10 selected-chain anchor.');
    final blocks = <Map<String, Object?>>[];
    for (final id in [...blues, ...reds].map(_id)) {
      blocks.add(await _block(node, id, true));
    }
    final proof = await node.readLaneProof(anchorId, args.single);
    final nowDag = await node.readDagInfo();
    final latestTip = await _block(node, _id(nowDag['sink']), false);
    final latestAnchor = await _block(node, anchorId, false);
    if (nowDag['network'] != otsTestnet ||
        (latestAnchor['verboseData'] as Map)['isChainBlock'] != true ||
        (latestAnchor['header'] as Map)['acceptedIdMerkleRoot'] !=
            (anchor['header'] as Map)['acceptedIdMerkleRoot']) {
      throw StateError('The selected TN10 anchor changed.');
    }
    stdout.writeln(
      jsonEncode({
        'network': otsTestnet,
        'virtualDaa': nowDag['virtualDaaScore'].toString(),
        'birthDaa': '$birth',
        'margin': '10',
        'sink': latestTip,
        'anchor': latestAnchor,
        'mergedBlocks': blocks,
        'proof': proof,
      }),
    );
  } finally {
    await node.close();
  }
}

Future<Map<String, Object?>> _block(
  OtsTn10Rpc node,
  String id,
  bool coinbase,
) async {
  final reply = await (coinbase
      ? node.readProofPayloadBlock(id)
      : node.readProofHeader(id));
  final b = reply['block'] as Map;
  final h = b['header'] as Map;
  final v = b['verboseData'] as Map;
  if (h['hash'] != id ||
      v['hash'] != id ||
      h.values.any((value) => value is double)) {
    throw const FormatException(
      'Node block differs or the header was not received losslessly.',
    );
  }
  return {
    'header': h,
    'verboseData': v,
    if (coinbase) 'transactions': [((b['transactions'] as List).first as Map)],
  };
}

int _number(Object? v) => int.parse(v.toString());
String _id(Object? value) {
  if (value is! String || !GenesisZeroTn10Source.validId(value))
    throw const FormatException('Invalid block hash.');
  return value;
}
