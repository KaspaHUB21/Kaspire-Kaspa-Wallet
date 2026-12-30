import 'dart:async';
import 'dart:convert';
import 'dart:io';

import '../kaspa_address.dart';
import '../platform.dart';
import 'dagdex_tn10_plan.dart';
import 'dagdex_tn10_catalog.dart';
import 'activity_store.dart';
import '../models/wallet_snapshot.dart';
import 'encrypted_store.dart';
import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_listed_approval.dart';
import 'native_security.dart';
import 'network_settings.dart';
import 'ots_tn10_rpc.dart';

bool get dagDexTn10Enabled =>
    const bool.fromEnvironment('KASPIRE_ANDROID_DAGDEX_TN10') &&
    isAndroidNative &&
    NetworkSettings.isTestnet;

bool kaspaOwnerIdForDagDex(String address) =>
    address.startsWith('kaspatest:') &&
    kaspaOwnerIdFromAddress(address).isNotEmpty;

final class DagDexBalances {
  const DagDexBalances(this.kas, this.tokenCells, this.complete);
  final int? kas;
  final Map<String, List<(DagDexCoin, int)>> tokenCells;
  final Set<String> complete;
  int? amount(String id) =>
      tokenCells[id]?.fold<int>(0, (n, c) => n + c.$2) ??
      (complete.contains(id) ? 0 : null);
  int largestCell(String id) => (tokenCells[id] ?? const <(DagDexCoin, int)>[])
      .fold<int>(0, (n, c) => n > c.$2 ? n : c.$2);
}

final class DagDexTn10 {
  DagDexTn10(this.sender, this.walletCurrent);
  final String sender;
  final Future<bool> Function() walletCurrent;
  static const _live = 'live.testnet.dagdex.org';
  static const _archive = 'api.testnet.dagdex.org';
  static const _public = 'api-tn10.kaspa.org';
  static const _store = KeystoreEncryptedStore();
  static final _busy = <String>{};
  String get _owner => DagDexPlan.id(kaspaOwnerIdFromAddress(sender));
  String get _key => 'dagdex_tn10_swap_pending_v1_$_owner';

  /// Same verified read for the swap screen and the KCC20 wallet list.
  /// Remote owner-index rows locate coins, but only a synced node can verify them.
  Future<DagDexBalances> balances({bool includeKas = true}) async {
    await _guard();
    final node = await OtsTn10Rpc.connect();
    try {
      final result = await _tokenHoldings(node);
      return DagDexBalances(
        includeKas ? await _spendableKas(node) : null,
        result.tokenCells,
        result.complete,
      );
    } finally {
      await node.close();
    }
  }

  Future<int> availableKas() async {
    await _guard();
    final node = await OtsTn10Rpc.connect();
    try {
      return await _spendableKas(node);
    } finally {
      await node.close();
    }
  }

  Future<int> _spendableKas(OtsTn10Rpc node) async =>
      (await _coins(node, {sender}))
          .where((c) => c.covenant == null && c.spk == '20${_owner}ac')
          .fold<int>(0, (n, c) => n + c.value);

  Future<List<WalletAsset>> walletAssets({
    void Function(String)? onWarning,
  }) async {
    final result = await balances(includeKas: false);
    final assets = <WalletAsset>[];
    for (final token in DagDexRoute.knownTokens.values) {
      final cells = result.tokenCells[token.id] ?? const <(DagDexCoin, int)>[];
      final amount = cells.fold<int>(0, (n, c) => n + c.$2);
      if (amount <= 0) continue;
      assets.add(
        WalletAsset(
          symbol: token.ticker,
          balance: amount / token.unit,
          kind: 'KCC20',
          id: token.id,
          covenantId: token.id,
          standard: 'dagdex-kcc20',
          decimals: token.decimals,
          rawBalance: '$amount',
          validationStatus: 'dagdex-tn10-live-utxo',
          discoveryComplete: result.complete.contains(token.id),
          kcc20Cells: [
            for (final (coin, quantity) in cells)
              Kcc20CellRecord(
                covenantId: token.id,
                transactionId: coin.txid,
                index: coin.index,
                valueSompi: coin.value,
                blockDaaScore: coin.daa,
                scriptPublicKey: coin.spk,
                tokenAmount: quantity,
                redeemScript: DagDexPlan.tokenProgram(
                  quantity,
                  _owner,
                  reserve: false,
                ),
              ),
          ],
        ),
      );
    }
    if (DagDexRoute.routes.any((r) => !result.complete.contains(r.token.id))) {
      onWarning?.call(
        'DagDex TN10 holdings may be partial. A missing token is not a zero balance.',
      );
    }
    return assets;
  }

  Future<DagDexBalances> _tokenHoldings(OtsTn10Rpc node) async {
    final owner = _owner;
    final source = await Future.wait([
      _read(Uri.https(_live, '/v1/cells/owner', {'owner': '00$owner'})),
      _read(Uri.https(_live, '/v1/cells/status'))
          .catchError((_) => <Object?, Object?>{}),
    ]);
    await _guard();
    final rows = source[0]['cells'], status = source[1];
    if (rows is! List || rows.length > 2000)
      throw const FormatException('DagDex token holdings unavailable.');
    final now = DateTime.now().millisecondsSinceEpoch;
    bool fresh(Object? n, int max) =>
        n is int && n <= now + 5000 && n >= now - max;
    final complete = <String>{
      if (fresh(status['updated_ms'], 120000) &&
          fresh(status['complete_ms'], 900000) &&
          status['complete'] is List &&
          source[0]['more'] is List)
        ...(status['complete'] as List).whereType<String>().where(
          (id) => !(source[0]['more'] as List).contains(id),
        ),
    };
    final byOutpoint = <String, (String, String, int)>{};
    var truncated = false;
    for (final c in rows.whereType<Map>()) {
      final token = c['fam'];
      if (token is! String ||
          !DagDexRoute.knownTokens.containsKey(token) ||
          c['owner'] != '00$owner' ||
          c['owner_scheme'] != '00')
        continue;
      if (c['borrow_scheme'] != '00' ||
          c['borrow_guard'] != '00' * 32 ||
          c['extension_commitment'] != '00' * 32) {
        complete.remove(token);
        continue;
      }
      try {
        final n = DagDexPlan.integer(c['amount_str'] ?? c['amount']);
        if (n == 0) continue;
        final outpoint = c['outpoint'];
        final spk = DagDexPlan.script(
          DagDexPlan.tokenProgram(n, owner, reserve: false),
        );
        if (outpoint is! String ||
            !RegExp(r'^[0-9a-f]{64}:[0-9]{1,10}$').hasMatch(outpoint) ||
            c['script_hex'] != spk) {
          complete.remove(token);
          continue;
        }
        byOutpoint[outpoint] = (token, spk, n);
        if (byOutpoint.length == 256) {
          truncated = true;
          break;
        }
      } on FormatException {
        complete.remove(token);
      }
    }
    if (truncated) complete.clear();
    final verified = <String, List<(DagDexCoin, int)>>{};
    final addresses = {
      for (final (_, spk, _) in byOutpoint.values) DagDexPlan.addressFor(spk),
    }.toList();
    final found = <String>{};
    for (var start = 0; start < addresses.length; start += 64) {
      final batch = addresses.skip(start).take(64).toSet();
      try {
        final result = await _coins(node, batch);
        for (final coin in result) {
          final hint = byOutpoint[coin.key];
          if (hint == null ||
              coin.covenant != hint.$1 ||
              coin.spk != hint.$2 ||
              !found.add(coin.key))
            continue;
          verified.putIfAbsent(hint.$1, () => []).add((coin, hint.$3));
        }
      } catch (_) {
        await _guard();
        for (final (token, spk, _) in byOutpoint.values) {
          if (batch.contains(DagDexPlan.addressFor(spk)))
            complete.remove(token);
        }
      }
    }
    for (final e in byOutpoint.entries) {
      if (!found.contains(e.key)) complete.remove(e.value.$1);
    }
    return DagDexBalances(null, verified, complete);
  }

  Future<void> _guard() async {
    if (!dagDexTn10Enabled ||
        !sender.startsWith('kaspatest:') ||
        !await walletCurrent() ||
        !dagDexTn10Enabled) {
      throw const FormatException(
        'The active Android wallet or TN10 network changed.',
      );
    }
  }

  Future<Map> _read(Uri uri) async {
    const hosts = {_live, _archive, _public};
    if (uri.scheme != 'https' || !hosts.contains(uri.host)) {
      throw const FormatException('Invalid DagDex TN10 read source.');
    }
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.getUrl(uri).timeout(const Duration(seconds: 8));
      req.followRedirects = false;
      final response = await req.close().timeout(const Duration(seconds: 8));
      if (response.statusCode != 200)
        throw const FormatException('TN10 read source unavailable.');
      final chunks = <int>[];
      await for (final data in response.timeout(const Duration(seconds: 8))) {
        if (chunks.length + data.length > 2000000)
          throw const FormatException('DagDex response too large.');
        chunks.addAll(data);
      }
      final result = jsonDecode(utf8.decode(chunks));
      if (result is! Map)
        throw const FormatException('Invalid DagDex response.');
      return result;
    } finally {
      client.close(force: true);
    }
  }

  Future<Map> _history(String txid) async {
    DagDexPlan.id(txid);
    final query = {
      'inputs': 'true',
      'outputs': 'true',
      'resolve_previous_outpoints': 'light',
    };
    for (final host in [_archive, _public]) {
      try {
        final tx = await _read(Uri.https(host, '/transactions/$txid', query));
        if (tx['transaction_id'] == txid && tx['is_accepted'] == true)
          return tx;
      } catch (_) {
        await _guard();
      }
    }
    throw const FormatException(
      'TN10 has not confirmed the exact transaction in history.',
    );
  }

  DagDexCoin _fromRow(Map row) {
    final p = row['outpoint'] as Map, entry = row['utxoEntry'] as Map;
    final full = entry['scriptPublicKey'];
    final covenant = entry['covenantId'];
    if (entry['isCoinbase'] != false ||
        !entry.containsKey('covenantId') ||
        full is! String ||
        !RegExp(r'^0000(?:[0-9a-f]{2}){34,35}$').hasMatch(full) ||
        row['address'] is! String) {
      throw const FormatException('Expected an ordinary, confirmed TN10 coin.');
    }
    final value = DagDexPlan.integer(entry['amount']);
    final index = DagDexPlan.integer(p['index']);
    final daa = DagDexPlan.integer(entry['blockDaaScore']);
    if (value <= 0 ||
        value > 2100000000000000000 ||
        index > 0xffffffff ||
        daa == 0) {
      throw const FormatException('Invalid confirmed TN10 coin.');
    }
    return DagDexCoin(
      DagDexPlan.id(p['transactionId']),
      index,
      value,
      full.substring(4),
      covenant == null ? null : DagDexPlan.id(covenant),
      daa,
      row['address'] as String,
    );
  }

  Future<List<DagDexCoin>> _coins(
    OtsTn10Rpc node,
    Set<String> addresses,
  ) async {
    final rows = await node.loadCandidateUtxos(addresses);
    await _guard();
    if (rows is! List || rows.length > 1000)
      throw const FormatException('TN10 UTXO view unavailable.');
    final coins = <DagDexCoin>[];
    final seen = <String>{};
    for (final row in rows.cast<Map>()) {
      if (!addresses.contains(row['address']))
        throw const FormatException('Unexpected TN10 UTXO address.');
      if ((row['utxoEntry'] as Map)['isCoinbase'] != false) continue;
      final coin = _fromRow(row);
      if (!seen.add(coin.key))
        throw const FormatException('Conflicting TN10 UTXO view.');
      coins.add(coin);
    }
    return coins;
  }

  Future<(DagDexState, DagDexCoin, DagDexCoin)> _pool(
    OtsTn10Rpc node,
    DagDexPlan plan,
  ) async {
    final location = await _read(
      Uri.https(_live, '/v1/covenant', {'id': plan.poolId}),
    );
    final tips = location['utxos'];
    if (location['more'] != false ||
        tips is! List ||
        tips.length != 1 ||
        tips.single is! Map) {
      throw const FormatException(
        'DagDex did not provide one current pool outpoint for this pair.',
      );
    }
    final hint = tips.single as Map;
    final txid = DagDexPlan.id(hint['txid']);
    final index = DagDexPlan.integer(hint['index']);
    final tx = await _history(txid);
    final state = plan.readPool(tx, index);
    final poolSpk = DagDexPlan.script(plan.poolProgram(state));
    final reserveSpk = DagDexPlan.script(
      DagDexPlan.tokenProgram(state.reserve, plan.poolId, reserve: true),
    );
    final outputs = (tx['outputs'] as List).cast<Map>();
    final poolOut = outputs.singleWhere(
      (o) =>
          o['index'] == index &&
          o['covenant_id'] == plan.poolId &&
          o['script_public_key'] == poolSpk,
    );
    final reserveOut = outputs.singleWhere(
      (o) =>
          o['covenant_id'] == plan.tokenId &&
          o['script_public_key'] == reserveSpk &&
          DagDexPlan.integer(o['amount']) == DagDexPlan.sompi,
    );
    final coins = await _coins(node, {
      DagDexPlan.addressFor(poolSpk),
      DagDexPlan.addressFor(reserveSpk),
    });
    final pool = coins
        .where(
          (c) =>
              c.txid == txid &&
              c.index == index &&
              c.spk == poolSpk &&
              c.value == DagDexPlan.integer(poolOut['amount']) &&
              c.covenant == plan.poolId,
        )
        .toList();
    final reserve = coins
        .where(
          (c) =>
              c.txid == txid &&
              c.index == reserveOut['index'] &&
              c.spk == reserveSpk &&
              c.value == DagDexPlan.sompi &&
              c.covenant == plan.tokenId,
        )
        .toList();
    if (pool.length != 1 || reserve.length != 1) {
      throw const FormatException(
        'The DagDex pool or reserve moved. Refresh the quote.',
      );
    }
    return (state, pool.single, reserve.single);
  }

  Future<(DagDexCoin, int)> _holder(
    OtsTn10Rpc node,
    int amount,
    DagDexRoute route,
  ) async {
    final owner = _owner;
    final index = await _read(
      Uri.https(_live, '/v1/cells/owner', {'owner': '00$owner'}),
    );
    final rows = index['cells'];
    if (rows is! List || rows.length > 1000)
      throw const FormatException('DagDex token holdings unavailable.');
    final candidates = <String, (String, int)>{};
    for (final c in rows.whereType<Map>()) {
      if (c['fam'] != route.token.id ||
          c['owner'] != '00$owner' ||
          c['owner_scheme'] != '00' ||
          c['borrow_scheme'] != '00' ||
          c['borrow_guard'] != '00' * 32 ||
          c['extension_commitment'] != '00' * 32)
        continue;
      final n = DagDexPlan.integer(c['amount_str'] ?? c['amount']);
      if (n <= amount) continue;
      final spk = DagDexPlan.script(
        DagDexPlan.tokenProgram(n, owner, reserve: false),
      );
      if (c['script_hex'] != spk ||
          c['outpoint'] is! String ||
          !RegExp(r'^[0-9a-f]{64}:[0-9]{1,10}$')
              .hasMatch(c['outpoint'] as String))
        continue;
      candidates[c['outpoint'] as String] = (spk, n);
      if (candidates.length == 32) break;
    }
    if (candidates.isNotEmpty) {
      final coins = await _coins(node, {
        for (final (s, _) in candidates.values) DagDexPlan.addressFor(s),
      });
      final eligible =
          coins
              .where(
                (c) =>
                    c.covenant == route.token.id &&
                    candidates[c.key]?.$1 == c.spk,
              )
              .toList()
            ..sort(
              (a, b) => candidates[a.key]!.$2.compareTo(candidates[b.key]!.$2),
            );
      if (eligible.isNotEmpty)
        return (eligible.first, candidates[eligible.first.key]!.$2);
    }
    throw const FormatException(
      'No confirmed single token cell larger than this sale was verified. Select a smaller amount.',
    );
  }

  Future<int> _fee(OtsTn10Rpc node) async {
    final estimates = (await node.feeEstimate())['estimate'] as Map?;
    final rows = estimates?['normalBuckets'];
    final rate = rows is List && rows.isNotEmpty
        ? (rows.first as Map)['feerate']
        : null;
    if (rate is! num || !rate.isFinite || rate <= 0 || rate > 100) {
      throw const FormatException('No bounded current TN10 fee estimate.');
    }
    return rate.ceil();
  }

  Future<DagDexDraft> quote(
    DagDexRoute route,
    bool buy,
    int amount,
    int slippage,
  ) async {
    await _guard();
    if (await _store.read(_key) != null) {
      throw const FormatException(
        'Check your saved DagDex swap before opening a new quote.',
      );
    }
    final node = await OtsTn10Rpc.connect();
    try {
      final plan = DagDexPlan(route);
      final (state, pool, reserve) = await _pool(node, plan);
      final funding =
          (await _coins(node, {sender}))
              .where((c) => c.covenant == null && c.spk == '20${_owner}ac')
              .toList()
            ..sort((a, b) => b.value.compareTo(a.value));
      if (funding.isEmpty)
        throw const FormatException(
          'A confirmed tKAS funding coin is required.',
        );
      final holder = buy ? null : await _holder(node, amount, route);
      return plan.build(
        state: state,
        pool: pool,
        reserve: reserve,
        payer: funding.first,
        sender: sender,
        buy: buy,
        amount: amount,
        slipBps: slippage,
        feeRate: await _fee(node),
        holder: holder?.$1,
        holderAmount: holder?.$2 ?? 0,
      );
    } finally {
      await node.close();
    }
  }

  Future<void> _fresh(OtsTn10Rpc node, DagDexDraft draft) async {
    await _guard();
    await node.requireSynced();
    final value = await _coins(node, draft.coins.map((c) => c.address).toSet());
    for (final old in draft.coins) {
      if (!value.any(
        (c) =>
            c.key == old.key &&
            c.spk == old.spk &&
            c.value == old.value &&
            c.daa == old.daa &&
            c.covenant == old.covenant,
      )) {
        throw const FormatException(
          'A reviewed DagDex input moved. Refresh the quote.',
        );
      }
    }
    final mass = DagDexPlan.integer(draft.body['storageMass']);
    if (await _fee(node) * (mass > 195000 ? mass : 195000) > draft.networkFee) {
      throw const FormatException(
        'The TN10 network fee increased. Refresh the quote.',
      );
    }
  }

  /// Stored before submission. Ambiguous transport never causes automatic
  /// replacement or replay, including after app restart.
  Future<String> approveAndSubmit(DagDexDraft draft) async {
    final key = _key;
    if (!_busy.add(key))
      throw const FormatException('A DagDex swap is already running.');
    try {
      await _guard();
      if (await _store.read(key) != null)
        throw const FormatException('A DagDex swap is already saved.');
      final node = await OtsTn10Rpc.connect();
      try {
        await _fresh(node, draft);
        final native = NativeSecurity();
        final review = await native.preparePskt(draft.request);
        final id = DagDexPlan.id(review['transactionId']);
        final hash = DagDexPlan.id(review['reviewHash']);
        final expectedOutputs = (draft.body['outputs'] as List).cast<Map>();
        final reviewOut = (review['outputs'] as List).cast<Map>();
        final selected = (review['inputs'] as List)
            .cast<Map>()
            .where((i) => i['selected'] == true)
            .toList();
        final n = draft.coins.length;
        if (review['sender'] != sender ||
            review['version'] != 1 ||
            review['payloadHex'] != draft.body['payload'] ||
            review['finalFeeKnown'] != true ||
            DagDexPlan.integer(review['feeSompi']) != draft.networkFee ||
            DagDexPlan.integer(review['fundingDeficitSompi']) != 0 ||
            reviewOut.length != expectedOutputs.length ||
            selected.map((c) => c['index']).join(',') !=
                (draft.buy ? '${n - 1}' : '2,${n - 1}') ||
            selected.any((c) => c['sighashType'] != 1)) {
          throw const FormatException(
            'Android did not prepare the exact DagDex review.',
          );
        }
        for (final (i, output) in reviewOut.indexed) {
          final want = expectedOutputs[i];
          if (output['index'] != i ||
              output['signatureBound'] != true ||
              output['amountSompi'].toString() != want['value'] ||
              output['scriptPublicKey'] != want['scriptPublicKey'] ||
              output['covenantId'] !=
                  (want['covenant'] as Map?)?['covenantId']) {
            throw const FormatException('A DagDex review output differs.');
          }
        }
        await _guard();
        final result = await native.signPsktGuarded(
          draft.request,
          hash,
          stillCurrent: () => dagDexTn10Enabled,
        );
        final signed = draft.verifySigned(result, id, hash);
        await _fresh(node, draft);
        final saved = jsonEncode({
          'id': id,
          'signed': signed,
          'sender': sender,
          'token': draft.route.token.id,
          'buy': draft.buy,
          'quantityRaw': draft.buy ? draft.receive : draft.amount,
          'tradeKasRaw': draft.buy ? draft.amount : draft.receive,
        });
        final wire = GenesisZeroListedApproval.rpcSubmission(signed);
        await _store.write(key, saved);
        if (await _store.read(key) != saved) {
          throw const FormatException(
            'Could not retain the approved DagDex swap. Nothing was sent.',
          );
        }
        await _guard();
        await node.submitPayout(wire, id);
        return id;
      } finally {
        await node.close();
      }
    } finally {
      _busy.remove(key);
    }
  }

  Future<String?> savedId() async {
    await _guard();
    final saved = await _store.read(_key);
    if (saved == null) return null;
    final row = jsonDecode(saved) as Map;
    if (row['sender'] != sender)
      throw const FormatException('Saved DagDex wallet differs.');
    return DagDexPlan.id(row['id']);
  }

  Future<String?> checkConfirmation() async {
    await _guard();
    final key = _key;
    final saved = await _store.read(key);
    if (saved == null) return null;
    final row = jsonDecode(saved) as Map;
    if (row['sender'] != sender) {
      throw const FormatException('Saved DagDex wallet differs.');
    }
    final pending = DagDexPlan.id(row['id']);
    if (_busy.contains(_key))
      throw const FormatException('The DagDex swap is still in progress.');
    final tx = await _history(pending);
    final block = DagDexPlan.id(tx['accepting_block_hash']);
    final node = await OtsTn10Rpc.connect();
    try {
      final confirmation = await GenesisZeroChainReadback(node).confirm(
        txid: pending,
        acceptingBlock: block,
        current: () => dagDexTn10Enabled,
      );
      await _guard();
      if (confirmation.transactionId != pending ||
          await _store.read(key) != saved) {
        throw const FormatException('The saved DagDex transaction differs.');
      }
      final trade = _activityEntry(tx) ?? _savedReceipt(row, tx, pending);
      if (trade != null) {
        await ActivityStore().recordAssetTransfer(
          wallet: sender,
          operation: {
            'kind': 'kcc20',
            'ticker': trade.assetSymbol,
            'covenantId': trade.tokenId,
            'displayAmount': trade.displayAmount,
            'operationLabel': trade.operationLabel,
          },
          transactionId: pending,
          timestamp: trade.timestamp,
          incoming: trade.incoming,
        );
      }
      await _store.delete(key);
      return pending;
    } finally {
      await node.close();
    }
  }

  WalletTransaction? _savedReceipt(Map row, Map tx, String pending) {
    final token = DagDexRoute.byToken[row['token']]?.token;
    final buy = row['buy'];
    final raw = row['quantityRaw'], kasRaw = row['tradeKasRaw'];
    if (token == null ||
        buy is! bool ||
        raw is! int ||
        raw <= 0 ||
        kasRaw is! int ||
        kasRaw <= 0)
      return null;
    final ts = tx['accepting_block_time'] ?? tx['block_time'];
    final kas = const DagDexToken('', 'tKAS', 8).display(kasRaw);
    return WalletTransaction(
      id: pending,
      timestamp: ts is int && ts > 0
          ? DateTime.fromMillisecondsSinceEpoch(ts, isUtc: true)
          : DateTime.now().toUtc(),
      amountSompi: kasRaw,
      incoming: buy,
      assetKind: 'KCC20',
      assetSymbol: token.ticker,
      tokenId: token.id,
      displayAmount: token.display(raw),
      operationLabel: buy
          ? 'DagDex buy · $kas tKAS'
          : 'DagDex sell · $kas tKAS',
      status: TransactionStatus.accepted,
    );
  }

  WalletTransaction? _activityEntry(Map tx) {
    if (tx['outputs'] is! List) return null;
    for (final route in DagDexRoute.routes) {
      if (!(tx['outputs'] as List).whereType<Map>().any(
        (o) => o['covenant_id'] == route.pool,
      ))
        continue;
      final trade = DagDexPlan(route).tradeFromHistory(tx, _owner, sender);
      if (trade == null) continue;
      final ts = tx['accepting_block_time'] ?? tx['block_time'];
      if (ts is! int || ts <= 0) continue;
      final kas = const DagDexToken('', 'tKAS', 8).display(trade.kas);
      return WalletTransaction(
        id: DagDexPlan.id(tx['transaction_id']),
        timestamp: DateTime.fromMillisecondsSinceEpoch(ts, isUtc: true),
        amountSompi: trade.kas,
        incoming: trade.buy,
        assetKind: 'KCC20',
        assetSymbol: route.token.ticker,
        tokenId: route.token.id,
        displayAmount: route.token.display(trade.tokens),
        operationLabel: trade.buy
            ? 'DagDex buy · $kas tKAS'
            : 'DagDex sell · $kas tKAS',
        status: TransactionStatus.accepted,
      );
    }
    return null;
  }

  Future<List<WalletTransaction>> savedActivity() async {
    await _guard();
    return (await ActivityStore().load(sender))
        .where(
          (r) =>
              r.operationLabel?.startsWith('DagDex ') == true &&
              r.status == TransactionStatus.accepted,
        )
        .toList();
  }

  /// One bounded history page complements persisted approved-and-confirmed
  /// swaps, including direct Build-318 trades that had no saved receipt.
  Future<List<WalletTransaction>> recentActivity() async {
    final saved = await savedActivity();
    final uri = Uri.https(_archive, '/addresses/$sender/full-transactions', {
      'limit': '16',
      'offset': '0',
      'resolve_previous_outpoints': 'light',
    });
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 5);
    try {
      final req = await client.getUrl(uri).timeout(const Duration(seconds: 8));
      req.followRedirects = false;
      final response = await req.close().timeout(const Duration(seconds: 8));
      if (response.statusCode != 200)
        throw const FormatException('Recent TN10 trade history unavailable.');
      final data = <int>[];
      await for (final bytes in response.timeout(const Duration(seconds: 8))) {
        if (data.length + bytes.length > 2500000)
          throw const FormatException('TN10 trade history too large.');
        data.addAll(bytes);
      }
      final list = jsonDecode(utf8.decode(data));
      await _guard();
      if (list is! List || list.length > 16)
        throw const FormatException('TN10 trade history unavailable.');
      final indexed = list
          .whereType<Map>()
          .map(_activityEntry)
          .whereType<WalletTransaction>()
          .toList();
      return mergeWalletActivity(saved, indexed)
        ..sort((a, b) => b.timestamp.compareTo(a.timestamp));
    } finally {
      client.close(force: true);
    }
  }
}
