import '../kaspa_address.dart';

/// Candidate mint-lane scripts assembled from the bound public collection.
/// An original BIND outpoint is not required: counters move with every mint.
final class GenesisZeroMintLane {
  GenesisZeroMintLane._(
    this.index,
    this.capacity,
    this.script,
    this.initial,
    this.floor,
    this.step,
  );

  static final _script = RegExp(r'^aa20([0-9a-f]{64})87$');
  static final _amount = RegExp(r'^[1-9][0-9]{0,18}$');
  final int index, capacity;
  final String script;
  final BigInt initial, floor, step;

  String get address =>
      kaspaScriptHashAddress(script.substring(4, 68), prefix: 'kaspatest');

  static List<GenesisZeroMintLane> decode(
    Object? value, {
    required int capacity,
  }) {
    if (value is! List || value.length > 64)
      throw const FormatException('Invalid mint lanes.');
    if (value.isEmpty) return const [];
    final lanes = <GenesisZeroMintLane>[];
    final scripts = <String>{};
    var total = 0;
    for (final row in value) {
      if (row is! Map ||
          row['lane'] != lanes.length ||
          row['capacity'] is! int ||
          row['script'] is! String) {
        throw const FormatException('Invalid mint lane.');
      }
      final script = row['script'] as String;
      final q = row['capacity'] as int;
      final initial = _integer(row['initial']);
      final floor = _integer(row['floor']);
      final step = _integer(row['step']);
      if (!_script.hasMatch(script) ||
          !scripts.add(script) ||
          q < 1 ||
          q > capacity ||
          initial - floor != step * BigInt.from(q)) {
        throw const FormatException('Invalid committed mint lane grid.');
      }
      lanes.add(
        GenesisZeroMintLane._(lanes.length, q, script, initial, floor, step),
      );
      total += q;
    }
    if (total != capacity)
      throw const FormatException('Mint lane capacity differs.');
    return List.unmodifiable(lanes);
  }

  int remaining(BigInt amount) {
    final spent = initial - amount;
    if (amount < floor || spent.isNegative || spent % step != BigInt.zero) {
      throw const FormatException(
        'The mint counter amount does not match its lane.',
      );
    }
    return capacity - (spent ~/ step).toInt();
  }

  static BigInt _integer(Object? value) {
    final text = value is int || value is String ? value.toString() : '';
    if (!_amount.hasMatch(text))
      throw const FormatException('Invalid mint lane integer.');
    return BigInt.parse(text);
  }
}

/// Report only the original lane scripts in one node observation. An absent
/// lane may have folded or moved to a terminal and never establishes sellout.
final class GenesisZeroMintCounters {
  const GenesisZeroMintCounters._(this.left, this.unknown);
  static final _id = RegExp(r'^[0-9a-f]{64}$');

  final int left;
  final int unknown;

  static GenesisZeroMintCounters read(
    String collectionId,
    List<GenesisZeroMintLane> lanes,
    Object? result,
  ) {
    if (!_id.hasMatch(collectionId) ||
        lanes.isEmpty ||
        result is! List ||
        result.length > 1000) {
      throw const FormatException('Mint counters are unavailable.');
    }
    final locators = {for (final lane in lanes) lane.address: lane};
    final seen = <int>{};
    final outpoints = <(String, int)>{};
    var available = 0;
    for (final row in result) {
      if (row is! Map ||
          row['utxoEntry'] is! Map ||
          row['outpoint'] is! Map ||
          row['address'] is! String) {
        throw const FormatException('Invalid mint counter response.');
      }
      final entry = row['utxoEntry'] as Map;
      final lane = locators[row['address']];
      if (lane == null)
        throw const FormatException('Unexpected mint counter destination.');
      if (entry['covenantId'] != collectionId) continue;
      final outpoint = row['outpoint'] as Map;
      final txid = outpoint['transactionId'];
      final index = outpoint['index'];
      if (txid is! String ||
          !_id.hasMatch(txid) ||
          index is! int ||
          index < 0 ||
          index > 0xffffffff ||
          !outpoints.add((txid, index)) ||
          !seen.add(lane.index) ||
          entry['scriptPublicKey'] != '0000${lane.script}' ||
          entry['isCoinbase'] != false) {
        throw const FormatException('Conflicting mint counter output.');
      }
      GenesisZeroMintLane._integer(entry['blockDaaScore']);
      available += lane.remaining(
        GenesisZeroMintLane._integer(entry['amount']),
      );
    }
    return GenesisZeroMintCounters._(available, lanes.length - seen.length);
  }
}
