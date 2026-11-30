import 'dart:collection';
import 'dart:convert';
import 'dart:typed_data';
import 'package:pointycastle/digests/sha256.dart';

Object? _canonical(Object? value) {
  if (value is Map)
    return SplayTreeMap<String, Object?>.from(
        value.map((k, v) => MapEntry(k.toString(), _canonical(v))));
  if (value is List) return value.map(_canonical).toList();
  return value;
}

String _digest(Object value) => SHA256Digest()
    .process(Uint8List.fromList(utf8.encode(jsonEncode(_canonical(value)))))
    .map((b) => b.toRadixString(16).padLeft(2, '0'))
    .join();
Map<String, String> evmProviderBinding(
        String topic, int id, String chain, Map<String, Object?> tx) =>
    {
      'key': _digest(['$topic:$id', chain]),
      'digest': _digest([
        chain,
        'eth_sendTransaction',
        [tx]
      ])
    };

bool exactEvmReceipt(Object? value, String hash) {
  if (value == null) return false;
  if (value is! Map ||
      '${value['transactionHash']}'.toLowerCase() != hash.toLowerCase() ||
      !RegExp(r'^0x[0-9a-fA-F]{64}$').hasMatch('${value['blockHash']}') ||
      !RegExp(r'^0x[0-9a-fA-F]+$').hasMatch('${value['blockNumber']}') ||
      !RegExp(r'^0x0*[01]$').hasMatch('${value['status']}')) {
    throw const FormatException(
        'Invalid exact L2 confirmation. The saved transaction remains preserved.');
  }
  return true;
}

/// Normal Send entries intentionally have no dApp binding. They still take
/// part in the shared pending-payment guard, but never match a provider ID.
bool sameEvmProviderRequest(Map prior, Map<String, String> binding) {
  final old = prior['providerBinding'];
  if (old == null) return false;
  if (old is! Map ||
      !RegExp(r'^[0-9a-f]{64}$').hasMatch('${old['key']}') ||
      !RegExp(r'^[0-9a-f]{64}$').hasMatch('${old['digest']}')) {
    throw const FormatException('Invalid saved dApp request binding. Recovery was preserved.');
  }
  if (old['key'] != binding['key']) return false;
  if (old['digest'] != binding['digest']) {
    throw const FormatException('Duplicate dApp request ID with different parameters.');
  }
  return true;
}
