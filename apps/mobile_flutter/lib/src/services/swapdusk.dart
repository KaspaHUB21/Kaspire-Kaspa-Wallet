import 'dart:convert';

import 'package:http/http.dart' as http;

import '../kaspa_address.dart';
import 'encrypted_store.dart';

enum SwapCoin {
  kas('KAS', 'Kaspa'),
  zkas('ZKAS', 'ZKas');

  const SwapCoin(this.id, this.network);
  final String id, network;
  SwapCoin get other => this == kas ? zkas : kas;
  bool address(String value) => this == zkas
      ? isZkasMainnetAddress(value)
      : value.startsWith('kaspa:') && isKaspaSwapMainnetAddress(value);
}

typedef SwapJson = Map<String, dynamic>;
SwapJson swapObject(Object? value) => value is SwapJson ? value : const {};
final swapId = RegExp(r'^[a-z0-9]{12}$');
final swapTxid = RegExp(r'^[a-f0-9]{64}$');
const swapUnit = 100000000;
int? swapAtomic(Object? raw) {
  if (raw is! String || !RegExp(r'^\d{1,12}(?:\.\d{1,8}0*)?$').hasMatch(raw))
    return null;
  final parts = raw.split('.');
  final sub = parts.length == 1 ? '' : parts[1];
  if (sub.length > 8 && sub.substring(8).contains(RegExp(r'[1-9]')))
    return null;
  final amount =
      BigInt.parse(parts.first) * BigInt.from(swapUnit) +
      BigInt.parse(sub.padRight(8, '0').substring(0, 8));
  return amount <= BigInt.parse('9223372036854775807') ? amount.toInt() : null;
}

String swapDecimal(int value) {
  final text = value.toString().padLeft(9, '0');
  final tail = text.substring(text.length - 8).replaceFirst(RegExp(r'0+$'), '');
  return '${text.substring(0, text.length - 8)}${tail.isEmpty ? '' : '.$tail'}';
}

// Preserve the provider's JSON number lexemes: a Dart double must never round a deposit.
SwapJson swapDecode(String body) {
  final token = RegExp(
    r'"(?:\\[\s\S]|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?',
  );
  return swapObject(
    jsonDecode(
      body.replaceAllMapped(
        token,
        (m) => m[0]!.startsWith('"') ? m[0]! : '"${m[0]}"',
      ),
    ),
  );
}

int? swapCount(Object? value) {
  final parsed = value is String ? int.tryParse(value) : null;
  return parsed != null && parsed >= 0 && parsed <= 1000000000 ? parsed : null;
}

({int done, int required})? swapDepositProgress(SwapJson status) {
  if (!const {
        'confirming',
        'exchanging',
        'sending',
        'finished',
      }.contains(status['status']) ||
      status['external_closure'] == true ||
      status['purged'] == true)
    return null;
  final done = swapCount(status['deposit_confirmations']),
      required = swapCount(status['confirms_needed']);
  return done != null && required != null && required > 0
      ? (done: done, required: required)
      : null;
}

int? swapTimelineStep(SwapJson status) {
  if (status['external_closure'] == true || status['purged'] == true) {
    return null;
  }
  return switch (status['status']) {
    'waiting' => 0,
    'confirming' => 2,
    'exchanging' => 3,
    'sending' => 4,
    'finished' => status['settlement_stage'] == 'completion_review' ? 4 : 5,
    _ => null,
  };
}

bool swapMateriallyWorse(String? prior, String? next) {
  final before = swapAtomic(prior), after = swapAtomic(next);
  return before == null ||
      after == null ||
      BigInt.from(after) * BigInt.from(100) <
          BigInt.from(before) * BigInt.from(99);
}

String? swapMetric(Object? value) =>
    value is String && RegExp(r'^\d{1,14}(?:\.\d{1,20})?$').hasMatch(value)
    ? value
    : null;

class SwapFailure implements Exception {
  const SwapFailure(this.message);
  final String message;
}

class SwapQuote {
  SwapQuote(this.source, this.amount, this.data) : readAt = DateTime.now();
  final SwapCoin source;
  final int amount;
  final SwapJson data;
  final DateTime readAt;
  int? get low => swapAtomic(swapObject(data['limits'])['min']);
  int? get high => swapAtomic(swapObject(data['limits'])['max']);
  String? get estimate => swapMetric(data['receive']);
  String? get minimum => swapMetric(data['min_receive']);
  bool get available =>
      data['ok'] == true &&
      data['rate_type'] == 'floating' &&
      data['from'] == source.id &&
      data['to'] == source.other.id &&
      swapAtomic(data['amount']) == amount &&
      low != null &&
      high != null &&
      amount >= low! &&
      amount <= high! &&
      (swapAtomic(estimate) ?? 0) > 0 &&
      (swapAtomic(minimum) ?? 0) > 0 &&
      swapAtomic(minimum)! <= swapAtomic(estimate)! &&
      data['warnings'] is List &&
      (data['warnings'] as List).isEmpty;
  bool get fresh =>
      DateTime.now().difference(readAt) < const Duration(seconds: 20);
  String get unavailable => low != null && amount < low!
      ? 'Below SwapDusk’s minimum.'
      : high != null && amount > high!
      ? 'Above SwapDusk’s maximum.'
      : 'This swap direction is not currently quotable.';
}

class SwapDuskClient {
  SwapDuskClient([http.Client? client]) : _client = client ?? http.Client();
  final http.Client _client;
  static const host = 'swapdusk.com';
  static const path = '/api/index.php';
  static const terms = 'https://swapdusk.com/terms.html';
  static const privacy = 'https://swapdusk.com/privacy';

  Future<SwapJson> _request(
    String action,
    Map<String, String> query, {
    String? body,
    bool quote = false,
  }) async {
    try {
      final req =
          http.Request(
              body == null ? 'GET' : 'POST',
              Uri.https(host, path, {'action': action, ...query}),
            )
            ..followRedirects = false
            ..headers['Accept'] = 'application/json';
      if (body != null) {
        req.headers['Content-Type'] = 'application/json';
        req.body = body;
      }
      final response = await _client
          .send(req)
          .timeout(const Duration(seconds: 12));
      final okStatus =
          response.statusCode == 200 ||
          (body != null && response.statusCode == 201);
      if (!okStatus && !(quote && response.statusCode == 400)) {
        await response.stream.listen(null).cancel();
        throw SwapFailure(
          response.statusCode == 429
              ? 'SwapDusk is rate-limiting requests. Wait before retrying.'
              : response.statusCode == 404 && action == 'order'
              ? 'SwapDusk no longer has details for this order.'
              : 'SwapDusk is currently unavailable.',
        );
      }
      final bytes = <int>[];
      await for (final part in response.stream.timeout(
        const Duration(seconds: 10),
      )) {
        if (bytes.length + part.length > 131072)
          throw const FormatException('Swap response too large');
        bytes.addAll(part);
      }
      final value = swapDecode(utf8.decode(bytes));
      if ((!quote && value['ok'] != true) ||
          (!okStatus && value['ok'] != false)) {
        throw const SwapFailure('SwapDusk could not complete the request.');
      }
      return value;
    } on SwapFailure {
      rethrow;
    } catch (_) {
      throw const SwapFailure('Could not verify the SwapDusk response.');
    }
  }

  Future<Set<SwapCoin>> availability() async {
    final all = await Future.wait([
      _request('health', {}),
      _request('coins', {}),
    ]);
    if (all[0]['mode'] != 'live' ||
        all[0]['live_orders'] != true ||
        all[0]['rate_type'] != 'floating' ||
        all[1]['mode'] != 'live')
      return {};
    final coins = all[1]['coins'];
    final rows = coins is List
        ? coins.whereType<SwapJson>().toList()
        : <SwapJson>[];
    SwapJson coin(SwapCoin c) {
      final matches = rows.where((r) => r['id'] == c.id);
      if (matches.length != 1) return {};
      final row = matches.single;
      return row['network'] == c.network &&
              row['ticker'] == c.id &&
              row['dest_tag'] == false
          ? row
          : {};
    }

    return {
      for (final c in SwapCoin.values)
        if (coin(c)['deposit'] == true &&
            coin(c.other)['payout'] == true &&
            coin(c.other)['can_receive'] == true)
          c,
    };
  }

  Future<SwapQuote> quote(SwapCoin source, int amount) async {
    if (amount <= 0) throw const SwapFailure('Enter a positive swap amount.');
    return SwapQuote(
      source,
      amount,
      await _request('quote', {
        'from': source.id,
        'to': source.other.id,
        'amount': swapDecimal(amount),
      }, quote: true),
    );
  }

  Future<void> validate(SwapCoin coin, String address) async {
    if (!coin.address(address) ||
        (await _request('validate', {
              'coin': coin.id,
              'address': address,
            }))['valid'] !=
            true) {
      throw const SwapFailure('SwapDusk did not validate the wallet address.');
    }
  }

  Future<SwapJson> create(
    SwapCoin source,
    int amount,
    String payout,
    String refund,
  ) async {
    if (amount <= 0 || !source.other.address(payout) || !source.address(refund))
      throw const SwapFailure('Invalid swap details.');
    // Amount is a JSON number on the wire, emitted directly as an exact decimal token.
    final other = jsonEncode({
      'from': source.id,
      'to': source.other.id,
      'payout': payout,
      'refund': refund,
      'accept_terms': true,
    });
    final body = '{"amount":${swapDecimal(amount)},${other.substring(1)}';
    return swapObject((await _request('order', {}, body: body))['order']);
  }

  Future<SwapJson> status(String id) async {
    if (!swapId.hasMatch(id))
      throw const SwapFailure('Invalid swap reference.');
    final value = swapObject((await _request('order', {'id': id}))['order']);
    if (value['id'] != id)
      throw const SwapFailure('SwapDusk returned a different order.');
    return value;
  }

  void close() => _client.close();
}

class SwapOrder {
  SwapOrder.checked(
    this.source,
    this.amount,
    this.payout,
    this.refund,
    this.data,
  ) {
    final actual = swapAtomic(data['send_exact']);
    final deadline = int.tryParse('${data['deposit_deadline']}');
    final id = data['id'];
    final address = data['deposit_address'];
    final estimate =
        swapAtomic(data['expected_receive'] ?? data['estimate_receive']) ?? 0;
    final minimum = swapAtomic(data['min_receive']) ?? 0;
    if (id is! String ||
        !swapId.hasMatch(id) ||
        data['status'] != 'waiting' ||
        data['mode'] != 'live' ||
        data['rate_type'] != 'floating' ||
        data['route_kind'] == 'atomic' ||
        !matches(data) ||
        address is! String ||
        !source.address(address) ||
        address == refund ||
        data['deposit_memo'] != null && data['deposit_memo'] != '' ||
        actual == null ||
        actual <= 0 ||
        (BigInt.from(actual - amount).abs() * BigInt.from(100) >
            BigInt.from(amount)) ||
        minimum <= 0 ||
        estimate < minimum ||
        deadline == null ||
        deadline <= 0) {
      throw const SwapFailure(
        'The order details could not be verified. Do not send funds.',
      );
    }
  }
  final SwapCoin source;
  final int amount;
  final String payout, refund;
  final SwapJson data;
  String get id => data['id'] as String;
  String get deposit => data['deposit_address'] as String;
  int get exact => swapAtomic(data['send_exact'])!;
  int get secondsLeft =>
      int.parse(data['deposit_deadline'] as String) -
      DateTime.now().millisecondsSinceEpoch ~/ 1000;
  bool matches(SwapJson current) =>
      current['from'] == source.id &&
      current['to'] == source.other.id &&
      current['from_network'] == source.network &&
      current['to_network'] == source.other.network &&
      current['payout'] == payout &&
      current['refund'] == refund &&
      swapAtomic(current['amount']) == amount;
  bool canFund(SwapJson current) =>
      current['id'] == id &&
      matches(current) &&
      current['status'] == 'waiting' &&
      current['mode'] == 'live' &&
      current['rate_type'] == 'floating' &&
      current['route_kind'] != 'atomic' &&
      (current['deposit_memo'] == null || current['deposit_memo'] == '') &&
      current['deposit_address'] == deposit &&
      swapAtomic(current['send_exact']) == exact &&
      swapAtomic(current['expected_receive'] ?? current['estimate_receive']) ==
          swapAtomic(data['expected_receive'] ?? data['estimate_receive']) &&
      swapAtomic(current['min_receive']) == swapAtomic(data['min_receive']) &&
      current['deposit_deadline'] == data['deposit_deadline'] &&
      current['deposit_mismatch'] != true &&
      current['external_closure'] != true &&
      (current['deposit_txid'] == null || current['deposit_txid'] == '') &&
      secondsLeft > 60;
}

class SwapJournal {
  SwapJournal(String owner, [EncryptedStore? store])
    : _key = 'zkas_swapdusk_v1_$owner',
      _store = store ?? const KeystoreEncryptedStore();
  final String _key;
  final EncryptedStore _store;
  Future<List<SwapJson>> read() async {
    final value = await _store.read(_key);
    if (value == null) return [];
    final decoded = jsonDecode(value);
    if (decoded is! List || decoded.any((r) => r is! SwapJson))
      throw const SwapFailure('Local swap history could not be verified.');
    return decoded.cast<SwapJson>();
  }

  Future<void> save(SwapJson row, {String? replace}) async {
    final rows = await read();
    rows.removeWhere((r) => r['key'] == row['key'] || r['key'] == replace);
    final encoded = jsonEncode([row, ...rows]);
    await _store.write(_key, encoded);
    if (await _store.read(_key) != encoded)
      throw const SwapFailure('Could not verify the encrypted swap journal.');
  }
}
