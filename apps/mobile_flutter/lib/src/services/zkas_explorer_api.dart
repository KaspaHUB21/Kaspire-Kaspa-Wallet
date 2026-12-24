import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'zkas_amount.dart';

class ZkasExplorerApi {
  ZkasExplorerApi([http.Client? client]) : _client = client ?? http.Client();
  final http.Client _client;
  static const host = 'wallet.zkas.info';
  static const paths = [
    'info/blockdag',
    'info/network',
    'info/nodes',
    'info/pulse',
    'info/shielded',
    'info/coinsupply',
    'info/halving',
    'blocks/recent',
  ];

  Future<Object?> panel(String path) {
    if (!paths.contains(path))
      throw ArgumentError('Unknown public ZKAS endpoint');
    return _get(path, path == 'info/pulse' ? {'window': '1h'} : null);
  }

  Future<Map<String, dynamic>?> detail(String type, String hash) async {
    if ((type != 'blocks' && type != 'transactions') ||
        !zkasHash.hasMatch(hash)) {
      throw const FormatException('Enter a block hash or transaction ID.');
    }
    final value = await _get('$type/$hash', null, notFound: true);
    if (value == null) return null;
    if (value is! Map<String, dynamic> ||
        value[type == 'blocks' ? 'block_hash' : 'transaction_id'] != hash) {
      throw const FormatException('Explorer result has a different identity.');
    }
    return value;
  }

  Future<Object?> _get(
    String path,
    Map<String, String>? query, {
    bool notFound = false,
  }) async {
    final request = http.Request('GET', Uri.https(host, '/chain/$path', query))
      ..followRedirects = false
      ..headers['Accept'] = 'application/json';
    const deadline = Duration(seconds: 9);
    final response = await _client.send(request).timeout(deadline);
    if (notFound && response.statusCode == 404) {
      await response.stream.listen(null).cancel();
      return null;
    }
    if (response.statusCode != 200) {
      await response.stream.listen(null).cancel();
      throw StateError(
        'Public ZKAS explorer is unavailable (${response.statusCode}).',
      );
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response.stream.timeout(deadline)) {
      if (bytes.length + chunk.length > 4 * 1024 * 1024)
        throw const FormatException('Response too large.');
      bytes.add(chunk);
    }
    final result = jsonDecode(utf8.decode(bytes.takeBytes()));
    if (path == 'blocks/recent'
        ? result is! List
        : result is! Map<String, dynamic>) {
      throw const FormatException('Unexpected ZKAS explorer response.');
    }
    return result;
  }

  void close() => _client.close();
}
