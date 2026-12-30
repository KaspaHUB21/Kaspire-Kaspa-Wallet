import 'genesis_zero_mint_counters.dart';
import 'genesis_zero_review.dart';

/// This request compares public outpoints against one synced node's UTXO
/// index. An absent outpoint is unavailable, not proof it was spent. Wallet
/// ownership, covenant lineage and spendability need separate checks.
final class GenesisZeroLiveCoins {
  const GenesisZeroLiveCoins._();
  static final _hash = RegExp(r'^[0-9a-f]{64}$');
  static final _script = RegExp(r'^(?:[0-9a-f]{2})+$');
  static final _uint = RegExp(r'^(?:0|[1-9][0-9]{0,19})$');

  static List<GenesisZeroObservedCoin> decode(
    Object? rows,
    List<GenesisZeroCoinLocator> candidates,
  ) => _decode(rows, candidates, 32);

  /// Mint discovery can examine 64 verified lane tips. This is not a
  /// transaction input roster: the compiler selects exactly one counter.
  static List<GenesisZeroObservedCoin> decodeMintCohort(
    Object? rows,
    String collection,
    List<GenesisZeroMintLane> lanes,
  ) {
    final counters = GenesisZeroMintCounters.read(collection, lanes, rows);
    if (counters.unknown != 0) {
      throw const FormatException('A mint-lane tip could not be verified.');
    }
    if (counters.left == 0) {
      throw const FormatException('No live mint slot was found.');
    }
    final scripts = {for (final lane in lanes) lane.address: lane.script};
    final locators = <GenesisZeroCoinLocator>[];
    for (final row in (rows as List).cast<Map>()) {
      final coin = row['utxoEntry'];
      if (coin['covenantId'] != collection) continue;
      locators.add(
        GenesisZeroCoinLocator(
          address: row['address'] as String,
          txid: row['outpoint']['transactionId'] as String,
          index: row['outpoint']['index'] as int,
          bareScript: scripts[row['address']]!,
          covenantId: collection,
        ),
      );
    }
    return _decode(rows, locators, 64);
  }

  static List<GenesisZeroObservedCoin> _decode(
    Object? rows,
    List<GenesisZeroCoinLocator> candidates,
    int limit,
  ) {
    final expected = _expected(candidates, limit: limit);
    if (rows is! List || rows.length > 1000) {
      throw const FormatException('TN10 returned no bounded UTXO view.');
    }
    final loaded = <(String, int), GenesisZeroObservedCoin>{};
    for (final row in rows) {
      if (row is! Map || row['outpoint'] is! Map) {
        throw const FormatException('Malformed TN10 outpoint.');
      }
      final outpoint = row['outpoint'] as Map;
      final id = outpoint['transactionId'];
      final index = outpoint['index'];
      if (id is! String ||
          !_hash.hasMatch(id) ||
          index is! int ||
          index < 0 ||
          index > 0xffffffff) {
        throw const FormatException('Malformed TN10 outpoint.');
      }
      final key = (id, index);
      final location = expected[key];
      if (location == null) continue;
      final entry = row['utxoEntry'];
      if (row['address'] != location.address ||
          loaded.containsKey(key) ||
          entry is! Map ||
          entry['isCoinbase'] is! bool ||
          !entry.containsKey('covenantId') ||
          entry['covenantId'] != location.covenantId ||
          entry['scriptPublicKey'] != '0000${location.bareScript}') {
        throw const FormatException(
          'TN10 returned a conflicting candidate UTXO.',
        );
      }
      final amount = _readU64(entry['amount']);
      if (amount <= BigInt.zero) {
        throw const FormatException('Invalid TN10 output amount.');
      }
      loaded[key] = GenesisZeroObservedCoin(
        txid: id,
        index: index,
        amount: amount,
        bareScript: location.bareScript,
        blockDaaScore: _readU64(entry['blockDaaScore']),
        isCoinbase: entry['isCoinbase'] as bool,
        covenantId: location.covenantId,
      );
    }
    if (loaded.length != expected.length) {
      throw const FormatException(
        'One or more candidate UTXOs are unavailable.',
      );
    }
    return List.unmodifiable(expected.keys.map((key) => loaded[key]!));
  }

  static Map<(String, int), GenesisZeroCoinLocator> _expected(
    List<GenesisZeroCoinLocator> candidates, {
    int limit = 32,
  }) {
    if (candidates.isEmpty || candidates.length > limit) {
      throw const FormatException('Invalid Genesis Zero candidate set.');
    }
    final expected = <(String, int), GenesisZeroCoinLocator>{};
    for (final coin in candidates) {
      final key = (coin.txid, coin.index);
      if (!_hash.hasMatch(coin.txid) ||
          coin.index < 0 ||
          coin.index > 0xffffffff ||
          !RegExp(r'^kaspatest:[a-z0-9]{40,100}$').hasMatch(coin.address) ||
          coin.bareScript.length > 20000 ||
          !_script.hasMatch(coin.bareScript) ||
          (coin.covenantId != null && !_hash.hasMatch(coin.covenantId!)) ||
          expected.containsKey(key)) {
        throw const FormatException('Invalid Genesis Zero candidate locator.');
      }
      expected[key] = coin;
    }
    return expected;
  }

  static BigInt _readU64(Object? raw) {
    if ((raw is! int && raw is! String) || !_uint.hasMatch(raw.toString())) {
      throw const FormatException('Invalid TN10 integer.');
    }
    final n = BigInt.parse(raw.toString());
    if (n >= BigInt.one << 64)
      throw const FormatException('Invalid TN10 integer.');
    return n;
  }
}

final class GenesisZeroCoinLocator {
  const GenesisZeroCoinLocator({
    required this.address,
    required this.txid,
    required this.index,
    required this.bareScript,
    required this.covenantId,
  });
  final String address, txid, bareScript;
  final int index;
  final String? covenantId;
}
