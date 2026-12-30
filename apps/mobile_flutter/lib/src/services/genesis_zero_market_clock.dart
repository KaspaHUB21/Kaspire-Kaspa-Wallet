import 'ots_tn10_rpc.dart';

/// A price clock corroborated by two separately connected TN10 peers. The
/// original connections must be reused for a post-review observation.
final class GenesisZeroMarketClock {
  GenesisZeroMarketClock._(this._nodes);

  static Future<GenesisZeroMarketClock> connect() async =>
      GenesisZeroMarketClock._(await OtsTn10Rpc.connectClockPair());

  final List<OtsTn10Rpc> _nodes;
  bool _busy = false;
  bool _closed = false;

  Future<GenesisZeroMarketTime> read({required bool Function() current}) async {
    if (_closed || _busy || !current())
      throw StateError('TN10 clock unavailable.');
    _busy = true;
    try {
      final readings = await Future.wait(
        _nodes.map((node) async {
          final before = await node.readPeerInfo();
          final dag = await node.readDagInfo();
          final after = await node.readPeerInfo();
          if (before['p2pId'] != after['p2pId'] || before['isSynced'] != true) {
            throw const FormatException('TN10 price node changed during read.');
          }
          return (peer: after, dag: dag);
        }),
      );
      if (_closed || !current()) throw StateError('TN10 clock view changed.');
      return GenesisZeroMarketTime.decode(
        readings[0].peer,
        readings[0].dag,
        readings[1].peer,
        readings[1].dag,
      );
    } finally {
      _busy = false;
    }
  }

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    await Future.wait(_nodes.map((node) => node.close()));
  }
}

final class GenesisZeroMarketTime {
  const GenesisZeroMarketTime._(
    this._primaryId,
    this._peerId,
    this.primaryDaa,
    this.peerDaa,
  );

  static const _maxDaa = 500000000000;
  static const _maxDrift = 600;
  final String _primaryId, _peerId;
  final int primaryDaa, peerDaa;

  int get lowDaa => primaryDaa < peerDaa ? primaryDaa : peerDaa;
  int get difference => (primaryDaa - peerDaa).abs();

  static GenesisZeroMarketTime decode(
    Map<String, Object?> primary,
    Map<String, Object?> primaryDag,
    Map<String, Object?> peer,
    Map<String, Object?> peerDag,
  ) {
    final id = RegExp(r'^[A-Za-z0-9-]{8,128}$');
    final score = RegExp(r'^[1-9][0-9]{0,11}$');
    (String, int) decodeOne(
      Map<String, Object?> info,
      Map<String, Object?> dag,
    ) {
      final node = info['p2pId'];
      final value = dag['virtualDaaScore'];
      final text = value is int || value is String ? value.toString() : '';
      final daa = score.hasMatch(text) ? int.parse(text) : 0;
      if (node is! String ||
          !id.hasMatch(node) ||
          info['isSynced'] != true ||
          dag['network'] != otsTestnet ||
          daa <= 0 ||
          daa >= _maxDaa) {
        throw const FormatException('Invalid TN10 price observation.');
      }
      return (node, daa);
    }

    final (firstId, firstDaa) = decodeOne(primary, primaryDag);
    final (secondId, secondDaa) = decodeOne(peer, peerDag);
    final agreed = GenesisZeroMarketTime._(
      firstId,
      secondId,
      firstDaa,
      secondDaa,
    );
    if (firstId == secondId || agreed.difference > _maxDrift) {
      throw const FormatException(
        'The independent TN10 price clocks do not agree.',
      );
    }
    return agreed;
  }

  Map<String, String> toDraftInput() => {
    'primaryDaa': primaryDaa.toString(),
    'peerDaa': peerDaa.toString(),
  };

  bool stillHolds(GenesisZeroMarketTime observed, {required int lockTime}) =>
      _primaryId == observed._primaryId &&
      _peerId == observed._peerId &&
      lockTime > 0 &&
      lockTime < lowDaa &&
      observed.lowDaa >= lowDaa &&
      observed.lowDaa - lowDaa <= _maxDrift;
}
