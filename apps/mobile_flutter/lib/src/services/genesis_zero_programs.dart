import 'dart:convert';

import 'package:flutter/services.dart';

import 'genesis_zero_collection_source.dart';
import 'genesis_zero_mint_counters.dart';
import 'genesis_zero_mint_costs.dart';
import 'genesis_zero_per_mint_reveal.dart';
import 'genesis_zero_tn10_source.dart';

/// Bridge for public-only data. A verified program result is not a request
/// to sign and never implies that the current mint counter or item was found.
final class GenesisZeroPrograms {
  const GenesisZeroPrograms(this.source);
  final GenesisZeroTn10Source source;

  static const _os = MethodChannel('space.kaspire/genesis_zero');
  static const _enabled = bool.fromEnvironment(
    'KASPIRE_ANDROID_GENESIS_ZERO_TN10',
  );
  static Future<void> _revealQueue = Future.value();

  // The verifier runs one bounded request at a time; don't spawn a WebView
  // per visible gallery card. No live URL or wallet secret enters this bridge.
  static Future<T> queueReveal<T>(Future<T> Function() work) {
    final next = _revealQueue.then((_) => work());
    _revealQueue = next.then<void>((_) {}, onError: (Object _) {});
    return next;
  }

  static Future<void> verifyRevealBodies(List<Map> rows) async {
    if (!_enabled)
      throw const FormatException('Genesis Zero test support is disabled.');
    final raw = await _os.invokeMethod<String>('inspect', {
      'network': 'testnet-10',
      'publicBodies': jsonEncode({'operation': 'reveal-bodies', 'rows': rows}),
    });
    final result = raw == null ? null : jsonDecode(raw);
    final ids = result is Map ? result['ids'] : null;
    if (result is! Map ||
        result['ok'] != true ||
        ids is! List ||
        ids.length != rows.length ||
        !List.generate(
          rows.length,
          (i) => ids[i] == rows[i]['transaction_id'],
        ).every((x) => x)) {
      throw const FormatException(
        'The local Kaspa SDK rejected reveal history.',
      );
    }
  }

  Future<GenesisZeroBoundRecord> verifyOpen(
    GenesisZeroLaunchCandidate c, {
    required bool Function() current,
  }) async {
    if (!_enabled || !current()) {
      throw const FormatException('Genesis compilation is unavailable.');
    }
    final bind = await source.readTransaction(c.bindId);
    if (!current()) throw const FormatException('The TN10 view changed.');
    final init = await source.readTransaction(c.initId);
    if (!current()) throw const FormatException('The TN10 view changed.');
    final raw = await _os.invokeMethod<String>('inspect', {
      'network': 'testnet-10',
      'publicBodies': jsonEncode({
        'bindTx': bind,
        'bindId': c.bindId,
        'initTx': init,
        'initId': c.initId,
        'collectionId': c.collectionId,
      }),
    });
    if (!current()) throw const FormatException('The TN10 view changed.');
    final verified = raw == null ? null : jsonDecode(raw);
    final idx = verified is Map ? verified['recordIndex'] : null;
    final width = verified is Map ? verified['itemWidth'] : null;
    final outputs = bind['outputs'];
    if (verified is! Map ||
        verified['ok'] != true ||
        verified['collectionId'] != c.collectionId ||
        verified['bindId'] != c.bindId ||
        verified['initId'] != c.initId ||
        width is! int ||
        idx is! int ||
        idx < 0 ||
        outputs is! List ||
        idx >= outputs.length) {
      throw const FormatException(
        'The bundled compiler did not verify this collection variant.',
      );
    }
    final row = outputs[idx];
    if (row is! Map ||
        row['covenant_id'] != c.collectionId ||
        row['covenant_authorizing_input'].toString() != '0' ||
        row['script_public_key'] is! String) {
      throw const FormatException(
        'The record output does not match the compiled collection.',
      );
    }
    final amount = BigInt.tryParse(row['amount'].toString());
    if (amount == null || amount <= BigInt.zero) {
      throw const FormatException(
        'The compiled publication has no valid amount.',
      );
    }
    return GenesisZeroBoundRecord._(
      idx,
      row['script_public_key'] as String,
      amount,
      width,
      GenesisZeroMintLane.decode(
        verified['mintLanes'],
        capacity: c.declaredCapacity,
      ),
      verified['templateHash'] is String
          ? verified['templateHash'] as String
          : null,
      verified['revealVersion'] is String
          ? verified['revealVersion'] as String
          : null,
      GenesisZeroMintTerms.decode(verified['mintTerms']),
    );
  }
}

final class GenesisZeroBoundRecord {
  const GenesisZeroBoundRecord._(
    this.index,
    this.bareScript,
    this.sompi,
    this.itemWidth,
    this.mintLanes,
    this.templateHash,
    this.revealVersion,
    this.mintTerms,
  );
  final int index, itemWidth;
  final String bareScript;
  final BigInt sompi;
  final List<GenesisZeroMintLane> mintLanes;
  final String? templateHash, revealVersion;
  final GenesisZeroMintTerms? mintTerms;

  GenesisZeroRevealLaunch revealLaunch(GenesisZeroLaunchCandidate c) =>
      GenesisZeroRevealLaunch(
        collection: c.collectionId,
        bind: c.bindId,
        capacity: c.declaredCapacity,
        width: itemWidth,
        template: templateHash ?? '',
        lanes: mintLanes,
        version: revealVersion,
      );
}
