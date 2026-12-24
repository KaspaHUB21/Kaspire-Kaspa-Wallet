import 'dart:async';
import 'dart:convert';
import 'dart:io';

const otsTestnet = 'testnet-10';

/// Isolated, authenticated TLS transport for the experimental TN10 vault.
final class OtsTn10Rpc {
  OtsTn10Rpc._(this._socket, this._transport)
    : _frames = StreamIterator<dynamic>(_socket);

  static const _endpoints = [
    'wss://vector-10.kaspa.green/kaspa/testnet-10/wrpc/json',
    'wss://electron-10.kaspa.blue/kaspa/testnet-10/wrpc/json',
  ];
  final WebSocket _socket;
  final HttpClient _transport;
  final StreamIterator<dynamic> _frames;
  int _id = 0;

  static bool acceptsServer(Map<String, dynamic> info) =>
      info['networkId'] == otsTestnet &&
      info['isSynced'] == true &&
      info['hasUtxoIndex'] == true;

  static Future<OtsTn10Rpc> connect() async {
    for (final endpoint in _endpoints) {
      final transport = HttpClient()
        ..connectionTimeout = const Duration(seconds: 5);
      OtsTn10Rpc? rpc;
      try {
        final socket = await WebSocket.connect(
          endpoint,
          customClient: transport,
        ).timeout(const Duration(seconds: 5));
        rpc = OtsTn10Rpc._(socket, transport);
        // getCurrentNetwork reports the network type, not its suffix.
        final info = await rpc._call('getServerInfo', const {});
        if (acceptsServer(info)) return rpc;
      } catch (_) {
        // Only try the next fixed TN10 endpoint, never a Mainnet route.
      }
      if (rpc != null) {
        await rpc.close();
      } else {
        transport.close(force: true);
      }
    }
    throw StateError(
      'No synced TN10 wRPC node is available. Nothing new was sent.',
    );
  }

  /// Preserve the explicit script version (the explorer REST API can omit it).
  static List<Map<String, dynamic>> decodeUtxos(
    Object? entries,
    String address,
  ) {
    if (!address.startsWith('kaspatest:') ||
        entries is! List ||
        entries.length > 250) {
      throw const FormatException('Invalid TN10 UTXO list');
    }
    final hex = RegExp(r'^(?:[0-9a-f]{2})+$');
    return entries
        .map((row) {
          if (row is! Map ||
              row['address'] != address ||
              row['outpoint'] is! Map ||
              row['utxoEntry'] is! Map) {
            throw const FormatException('Invalid TN10 UTXO');
          }
          final entry = (row['utxoEntry'] as Map).cast<String, dynamic>();
          final spk = entry['scriptPublicKey'];
          if (spk is! String || spk.length <= 4 || !hex.hasMatch(spk)) {
            throw const FormatException('Invalid TN10 UTXO script');
          }
          return <String, dynamic>{
            'address': address,
            'outpoint': row['outpoint'],
            'utxoEntry': {
              ...entry,
              'scriptPublicKey': {
                'version': int.parse(spk.substring(0, 4), radix: 16),
                'scriptPublicKey': spk.substring(4),
              },
            },
          };
        })
        .toList(growable: false);
  }

  Future<String> loadUtxos(String address) async {
    if (!address.startsWith('kaspatest:'))
      throw StateError('TN10 address required.');
    final result = await _call('getUtxosByAddresses', {
      'addresses': [address],
    });
    return jsonEncode(decodeUtxos(result['entries'], address));
  }

  Future<void> submitPayout(String raw, String id) async {
    final params = (jsonDecode(raw) as Map).cast<String, dynamic>();
    final response = await _call('submitTransaction', params);
    if (response['transactionId'] != id) {
      throw StateError(
        'TN10 returned a different transaction ID. Use only the saved payout.',
      );
    }
  }

  Future<Map<String, dynamic>> _call(
    String method,
    Map<String, dynamic> params,
  ) async {
    final id = ++_id;
    _socket.add(jsonEncode({'id': id, 'method': method, 'params': params}));
    if (!await _frames.moveNext().timeout(const Duration(seconds: 12))) {
      throw StateError('TN10 wRPC closed without acknowledgement.');
    }
    final frame = _frames.current;
    if (frame is! String || frame.length > 256 * 1024) {
      throw const FormatException('Invalid TN10 RPC response.');
    }
    final data = jsonDecode(frame);
    if (data is! Map ||
        data['id'] != id ||
        data['method'] != method ||
        data['error'] != null ||
        data['params'] is! Map) {
      throw StateError(
        'TN10 did not acknowledge $method. Any signed payment remains saved.',
      );
    }
    return (data['params'] as Map).cast<String, dynamic>();
  }

  Future<void> close() async {
    const deadline = Duration(seconds: 2);
    try {
      await _frames.cancel().timeout(deadline);
      await _socket.close().timeout(deadline);
    } catch (_) {
      // Transport still closes if the peer stalls or sends a broken frame.
    } finally {
      _transport.close(force: true);
    }
  }
}
