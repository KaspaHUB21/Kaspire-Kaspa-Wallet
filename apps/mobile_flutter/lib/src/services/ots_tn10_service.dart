import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

import 'kaspa_api.dart';
import 'network_settings.dart';
import 'ots_tn10_rpc.dart';

export 'ots_tn10_rpc.dart' show otsTestnet;

const otsTestBuild = bool.fromEnvironment('KASPIRE_ANDROID_OTS_TN10');

bool otsEnabled(KaspaNetwork network) =>
    otsTestBuild &&
    !kIsWeb &&
    defaultTargetPlatform == TargetPlatform.android &&
    network == KaspaNetwork.tn10;

class OtsTn10Service {
  OtsTn10Service(this.owner);
  final String owner;
  final _api = KaspaApi(baseUrl: NetworkSettings.tn10RestUrl);
  static const _channel = MethodChannel('space.kasvault/security');
  static final _id = RegExp(r'^[0-9a-f]{64}$');

  void _requireTn10() {
    if (!otsEnabled(NetworkSettings.network.value) ||
        !owner.startsWith('kaspatest:')) {
      throw StateError('The OTS Vault is available only on TN10.');
    }
  }

  Future<Map<String, dynamic>?> _native(
    String method, [
    Map<String, Object?> fields = const {},
  ]) async {
    _requireTn10();
    final raw = await _channel.invokeMethod<String>(method, {
      ...fields,
      'owner': owner,
      'network': otsTestnet,
    });
    if (raw == null) return null;
    return (jsonDecode(raw) as Map).cast<String, dynamic>();
  }

  Future<Map<String, dynamic>?> read() => _native('otsRead');

  Future<void> draft(int amount) async {
    // Do not create a funding draft while there is no usable v1 submission route.
    _requireTn10();
    final rpc = await OtsTn10Rpc.connect();
    await rpc.close();
    await _native('otsDraft', {'amount': amount});
  }

  Future<bool> confirmed(String id) async {
    _requireTn10();
    if (!_id.hasMatch(id)) return false;
    final client = http.Client();
    try {
      final req = http.Request('GET', Uri.parse(
        '${NetworkSettings.tn10RestUrl}/transactions/$id'));
      req.followRedirects = false;
      final res = await client.send(req).timeout(const Duration(seconds: 8));
      if (res.statusCode != 200) return false;
      final value = jsonDecode(await _boundedText(res));
      return value is Map &&
          value['transaction_id'] == id &&
          value['is_accepted'] == true;
    } finally {
      client.close();
    }
  }

  Future<Map<String, dynamic>> prepareFunding() async {
    _requireTn10();
    final rpc = await OtsTn10Rpc.connect();
    await rpc.close();
    final results = await Future.wait([_api.loadUtxos(owner), _api.loadFeeRate()]);
    final inputs = {'utxos': results[0] as String, 'feeRate': results[1] as double};
    final review = (await _native('otsPrepareFunding', inputs))!;
    return {'review': review, 'inputs': inputs};
  }

  Future<Map<String, dynamic>> prepareWithdrawal(Map<String, dynamic> state) async {
    _requireTn10();
    final id = state['fundingId'] as String;
    final address = state['vaultAddress'] as String;
    if (!address.startsWith('kaspatest:') || !await confirmed(id)) {
      throw StateError('The exact TN10 deposit is not confirmed yet.');
    }
    final rpc = await OtsTn10Rpc.connect();
    final String utxos;
    try {
      _requireTn10();
      utxos = await rpc.loadUtxos(address);
    } finally {
      await rpc.close();
    }
    final inputs = {'utxos': utxos};
    final review = (await _native('otsReviewWithdrawal', inputs))!;
    return {'review': review, 'inputs': inputs};
  }

  Future<void> sign(Map<String, dynamic> plan, {required bool funding}) async {
    _requireTn10();
    final operation = funding ? 'otsSignFunding' : 'otsSignWithdrawal';
    final hash = (plan['review'] as Map)['reviewHash'] as String;
    final token = await _channel.invokeMethod<String>('authorizeOperation', {
      'operation': operation,
      'binding': hash,
      'sessionMinutes': 0,
    });
    if (token == null) throw StateError('Authorization cancelled.');
    await _native(operation, {
      ...(plan['inputs'] as Map<String, Object?>),
      'authorizationToken': token,
      'reviewHash': hash,
    });
  }

  Future<void> broadcastSaved() async {
    final saved = (await _native('otsSaved'))!;
    final id = saved['transactionId'] as String;
    if (!_id.hasMatch(id)) throw StateError('Invalid saved transaction ID.');
    if (await confirmed(id)) return;
    _requireTn10();
    final raw = saved['submitJson'] as String;
    if (saved['kind'] == 'funding') {
      // v0 funding uses the same fixed TN10 service as ordinary wallet sends.
      final client = http.Client();
      try {
        final req = http.Request('POST', Uri.parse(
          '${NetworkSettings.tn10RestUrl}/transactions'));
        req.followRedirects = false;
        req.headers['content-type'] = 'application/json';
        req.body = raw;
        final res = await client.send(req).timeout(const Duration(seconds: 15));
        if (res.statusCode != 200) {
          throw StateError('TN10 did not acknowledge funding. The exact signed funding payment is still saved.');
        }
        final response = jsonDecode(await _boundedText(res));
        if (response is! Map || response['transactionId'] != id) {
          throw StateError('The funding response did not match the saved transaction.');
        }
      } finally {
        client.close();
      }
      return;
    }
    if (saved['kind'] != 'payout') throw StateError('Unsupported saved payment.');
    final rpc = await OtsTn10Rpc.connect();
    try {
      _requireTn10();
      await rpc.submitPayout(raw, id);
    } finally {
      await rpc.close();
    }
  }
}

Future<String> _boundedText(http.StreamedResponse response) async {
  final data = <int>[];
  await for (final chunk in response.stream.timeout(const Duration(seconds: 8))) {
    if (data.length + chunk.length > 512 * 1024) throw const FormatException('TN10 response too large');
    data.addAll(chunk);
  }
  return utf8.decode(data);
}
