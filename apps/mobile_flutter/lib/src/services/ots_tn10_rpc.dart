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
      try {
        return await _connectTo(endpoint);
      } catch (_) {
        // Only try the next fixed TN10 endpoint, never a Mainnet route.
      }
    }
    throw StateError(
      'No synced TN10 wRPC node is available. Nothing new was sent.',
    );
  }

  /// Requires both configured TN10 nodes. A fallback to the same node twice
  /// would not corroborate a time-sensitive market quote.
  static Future<List<OtsTn10Rpc>> connectClockPair() => Future.wait(
    _endpoints.map(_connectTo),
    cleanUp: (node) => unawaited(node.close()),
  );

  static Future<OtsTn10Rpc> _connectTo(String endpoint) async {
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
      if (!acceptsServer(info))
        throw StateError('Expected a synced TN10 node.');
      return rpc;
    } catch (_) {
      if (rpc != null) {
        await rpc.close();
      } else {
        transport.close(force: true);
      }
      rethrow;
    }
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

  /// Read all candidate addresses from one indexed TN10 node response.
  Future<Object?> loadCandidateUtxos(Set<String> addresses) async {
    if (addresses.isEmpty ||
        addresses.length > 64 ||
        addresses.any((value) => !value.startsWith('kaspatest:'))) {
      throw const FormatException('Invalid TN10 candidate addresses.');
    }
    final result = await _call('getUtxosByAddresses', {
      'addresses': addresses.toList(growable: false),
    });
    return result['entries'];
  }

  Future<Map<String, Object?>> readAcceptanceHeader(String hash) =>
      _call('getBlock', {'hash': hash, 'includeTransactions': false});

  /// Only the node's explicit historical-unavailable response permits the
  /// reveal reader to consult archives. Conflicting and timed-out reads do not.
  Future<Map<String, Object?>?> readHistoricalAcceptanceHeader(
    String hash,
  ) async {
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(hash)) {
      throw const FormatException('Invalid TN10 header reference.');
    }
    final result = await _call('getBlock', {
      'hash': hash,
      'includeTransactions': false,
    }, historicalHeader: hash);
    return result['historicalUnavailable'] == true ? null : result;
  }

  Future<Map<String, Object?>> readProofPayloadBlock(String hash) => _call(
    'getBlock',
    {'hash': hash, 'includeTransactions': true},
    maxFrameChars: 2 * 1024 * 1024,
    exactNonce: true,
  );

  Future<Map<String, Object?>> readProofHeader(String hash) => _call(
    'getBlock',
    {'hash': hash, 'includeTransactions': false},
    exactNonce: true,
  );

  Future<Map<String, Object?>> readSinkBlueScore() =>
      _call('getSinkBlueScore', const {});

  Future<Map<String, Object?>> readPeerInfo() => _call('getInfo', const {});

  Future<Map<String, Object?>> readDagInfo() =>
      _call('getBlockDagInfo', const {});

  Future<Map<String, Object?>> feeEstimate() =>
      _call('getFeeEstimate', const {});

  Future<void> requireSynced() async {
    final info = await _call('getServerInfo', const {});
    if (!acceptsServer(info)) {
      throw StateError('Expected a synced TN10 node.');
    }
  }

  Future<Map<String, Object?>> readLaneProof(String blockHash, String laneKey) {
    final id = RegExp(r'^[0-9a-f]{64}$');
    if (!id.hasMatch(blockHash) || !id.hasMatch(laneKey)) {
      throw const FormatException('Invalid TN10 proof coordinates.');
    }
    return _call('getSeqCommitLaneProof', {
      'blockHash': blockHash,
      'laneKey': laneKey,
    });
  }

  Future<Map<String, Object?>> readAcceptanceWindow(
    String parent,
    int confirmationCount,
  ) => _call('getVirtualChainFromBlock', {
    'startHash': parent,
    'includeAcceptedTransactionIds': true,
    'minConfirmationCount': confirmationCount,
  });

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
    Map<String, dynamic> params, {
    int maxFrameChars = 256 * 1024,
    bool exactNonce = false,
    String? historicalHeader,
  }) async {
    final id = ++_id;
    _socket.add(jsonEncode({'id': id, 'method': method, 'params': params}));
    if (!await _frames.moveNext().timeout(const Duration(seconds: 12))) {
      throw StateError('TN10 wRPC closed without acknowledgement.');
    }
    final frame = _frames.current;
    if (frame is! String || frame.length > maxFrameChars) {
      throw const FormatException('Invalid TN10 RPC response.');
    }
    final data = jsonDecode(exactNonce ? preserveRpcNonce(frame) : frame);
    if (historicalHeader != null &&
        data is Map &&
        data['id'] == id &&
        data['method'] == method &&
        data['error'] is Map) {
      final message = (data['error'] as Map)['message'];
      if (message == 'cannot find header $historicalHeader' ||
          message == 'some data is missing for block $historicalHeader') {
        return <String, dynamic>{'historicalUnavailable': true};
      }
    }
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

  /// Kaspa JSON wRPC sends the header nonce as u64. Preserve that literal
  /// before Dart can round an unsigned value larger than int64 to a double.
  /// Scan JSON string tokens so escaped text can never be rewritten as a key.
  static String preserveRpcNonce(String frame) {
    final out = StringBuffer();
    var untouched = 0;
    for (var i = 0; i < frame.length; i++) {
      if (frame.codeUnitAt(i) != 0x22) continue;
      final start = i++;
      while (i < frame.length && frame.codeUnitAt(i) != 0x22) {
        if (frame.codeUnitAt(i) == 0x5c) i++;
        i++;
      }
      if (i - start != 6 || !frame.startsWith('"nonce"', start)) continue;
      var index = i + 1;
      while (index < frame.length && _jsonSpace(frame.codeUnitAt(index))) {
        index++;
      }
      if (index >= frame.length || frame.codeUnitAt(index++) != 0x3a) continue;
      while (index < frame.length && _jsonSpace(frame.codeUnitAt(index))) {
        index++;
      }
      final digits = index;
      while (index < frame.length &&
          frame.codeUnitAt(index) >= 0x30 &&
          frame.codeUnitAt(index) <= 0x39) {
        index++;
      }
      if (index == digits || index - digits > 20 || index == frame.length)
        continue;
      final original = frame.substring(digits, index);
      if (original.length > 1 && original.startsWith('0')) continue;
      final delimiter = frame.codeUnitAt(index);
      if (delimiter != 0x2c && delimiter != 0x7d && !_jsonSpace(delimiter))
        continue;
      out.write(frame.substring(untouched, digits));
      out.write('"$original"');
      untouched = index;
      i = index - 1;
    }
    return untouched == 0
        ? frame
        : (out..write(frame.substring(untouched))).toString();
  }

  static bool _jsonSpace(int c) =>
      c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d;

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
