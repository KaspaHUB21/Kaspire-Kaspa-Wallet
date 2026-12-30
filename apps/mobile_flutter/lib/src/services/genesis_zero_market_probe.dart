import 'dart:convert';

import 'package:flutter/services.dart';

import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_payload.dart';
import 'genesis_zero_tn10_source.dart';
import 'ots_tn10_rpc.dart';

/// Establishes the original escrow and carry cells from a selected listing.
/// It does not discover successor bids, validate settlement economics, or
/// grant the wallet permission to spend.
final class GenesisZeroMarketProbe {
  const GenesisZeroMarketProbe(this.source);
  final GenesisZeroTn10Source source;

  static const _os = MethodChannel('space.kaspire/genesis_zero');
  static const _test = bool.fromEnvironment(
    'KASPIRE_ANDROID_GENESIS_ZERO_TN10',
  );

  Future<String> check(
    GenesisZeroObservation observation, {
    required bool Function() current,
  }) async {
    if (!_test || !current() || !observation.accepted) {
      throw const FormatException(
        'The selected transaction is not available on TN10.',
      );
    }
    final style = observation.payload.marketTerms?.style;
    final isOffer =
        style == GenesisZeroMarketStyle.itemOffer ||
        style == GenesisZeroMarketStyle.collectionOffer;
    final collection = isOffer
        ? observation.payload.marketTerms?.collectionId
        : observation.covenantOutputs
              .where((o) => o.index == 0)
              .firstOrNull
              ?.covenantId;
    if (style == null ||
        collection == null ||
        !GenesisZeroTn10Source.validId(collection)) {
      throw const FormatException('Missing listing or offer collection ID.');
    }
    final tx = await source.readTransaction(observation.txid);
    if (!current()) throw const FormatException('The TN10 view changed.');
    final request = {
      'tx': tx,
      'txid': observation.txid,
      'collectionId': collection,
    };
    final locators = await _ask('market-locators', request, current);
    final rawCells = locators['cells'];
    if (rawCells is! List || rawCells.isEmpty || rawCells.length > 32) {
      throw const FormatException('No supported market cohort found.');
    }
    final cells = <int, GenesisZeroPublicCell>{};
    for (final row in rawCells) {
      if (row is! Map ||
          row['txid'] != observation.txid ||
          row['index'] is! int ||
          row['script'] is! String ||
          row['covenantId'] is! String ||
          cells.containsKey(row['index'])) {
        throw const FormatException('Invalid marketplace outpoint locator.');
      }
      final amount = BigInt.tryParse(row['amount'].toString());
      if (amount == null)
        throw const FormatException('Invalid marketplace output value.');
      final cell = GenesisZeroPublicCell(
        txid: observation.txid,
        index: row['index'] as int,
        covenant: row['covenantId'] as String,
        script: row['script'] as String,
        sompi: amount,
      );
      cells[cell.index] = cell;
    }
    final addresses = cells.values.map((c) => c.address).toSet();
    final node = await OtsTn10Rpc.connect();
    try {
      if (!current()) throw const FormatException('The TN10 view changed.');
      final rows = await node.loadCandidateUtxos(addresses);
      if (!current()) throw const FormatException('The TN10 view changed.');
      final live = decodeEvidence(observation.txid, cells, rows);
      final answer = await _ask('market-status', {
        ...request,
        'live': live,
      }, current);
      return switch ((answer['state'], answer['fundingComplete'])) {
        ('LIVE', true) =>
          'Original escrow and all related outputs match the TN10 node.',
        ('PARTIAL_COHORT', _) =>
          'The escrow is visible, but some required outputs are unavailable.',
        _ => 'The original escrow is not visible in this node view. It may have moved or been spent.',
      };
    } finally {
      await node.close();
    }
  }

  static List<Map<String, Object?>> decodeEvidence(
    String txid,
    Map<int, GenesisZeroPublicCell> candidates,
    Object? rows,
  ) {
    if (rows is! List || rows.length > 1000) {
      throw const FormatException('The TN10 UTXO view is unavailable.');
    }
    final evidence = <int, Map<String, Object?>>{};
    for (final row in rows) {
      if (row is! Map || row['outpoint'] is! Map) {
        throw const FormatException('The TN10 UTXO view is malformed.');
      }
      final outpoint = row['outpoint'] as Map;
      if (outpoint['transactionId'] != txid) continue;
      final index = outpoint['index'];
      if (index is! int)
        throw const FormatException('A marketplace output index differs.');
      final expected = candidates[index];
      if (expected == null) continue;
      if (evidence.containsKey(index) ||
          !GenesisZeroChainReadback.matchesLiveCellResponse(expected, [row])) {
        throw const FormatException(
          'The market UTXO differs from its authenticated locator.',
        );
      }
      final entry = row['utxoEntry'] as Map;
      evidence[index] = {
        'txid': txid,
        'index': index,
        'amount': expected.sompi.toString(),
        'script': expected.script,
        'scriptVersion': 0,
        'covenantId': expected.covenant,
        'blockDaaScore': entry['blockDaaScore'].toString(),
      };
    }
    return List.unmodifiable(evidence.values);
  }

  static Future<Map> _ask(
    String operation,
    Map<String, Object?> request,
    bool Function() current,
  ) async {
    if (!current()) throw const FormatException('The TN10 view changed.');
    final raw = await _os.invokeMethod<String>('inspect', {
      'network': 'testnet-10',
      'publicBodies': jsonEncode({...request, 'operation': operation}),
    });
    if (!current()) throw const FormatException('The TN10 view changed.');
    final reply = raw == null ? null : jsonDecode(raw);
    if (reply is! Map ||
        reply['ok'] != true ||
        reply['collectionId'] != request['collectionId'] ||
        reply['txid'] != request['txid']) {
      throw const FormatException(
        'The local compiler did not verify this listing.',
      );
    }
    return reply;
  }
}
