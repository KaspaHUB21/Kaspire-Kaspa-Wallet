import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import '../kaspa_address.dart';
import 'dagdex_tn10_catalog.dart';
import 'dagdex_tn10_programs.dart';
import 'genesis_zero_identity.dart';

/// Pinned TN10 PoolV2 and PoolV3 pairs, one standard non-borrowed cell per sell.
/// A remote response can locate coins, but cannot supply scripts to sign.
final class DagDexPlan {
  const DagDexPlan(this.route);
  final DagDexRoute route;
  String get poolId => route.pool;
  String get tokenId => route.token.id;
  static const feeRecipient =
      'kaspatest:qrcd3sjy2pjlww06d5vxh0v2e93w9a35pzkyhxs38pwvswlxfu9tscjnm2z4m';
  static const _tokenSelector = '79c71c23';
  static const _holderSelector = 'fd3ef14a';
  String get _buySelector => route.composable ? 'adcbbeab' : '2234972f';
  String get _sellSelector => route.composable ? '0c5c02f6' : 'b37a48aa';
  static const sompi = 100000000;
  static const poolBond = 2 * sompi;
  static const minAppFee = 20000000;
  static final _poolV3 = gzip.decode(base64Decode(dagDexPoolProgram));
  static final _poolV2 = gzip.decode(base64Decode(dagDexPoolV2Program));
  List<int> get _poolCode => route.composable ? _poolV3 : _poolV2;
  static final _tokenCode = gzip.decode(base64Decode(dagDexDagtProgram));
  static String get _zeros => '00' * 32;

  static int integer(Object? value) {
    final text = value is int || value is String ? value.toString() : '';
    final result = int.tryParse(text);
    if (result == null ||
        result < 0 ||
        !RegExp(r'^(0|[1-9][0-9]{0,18})$').hasMatch(text)) {
      throw const FormatException('Invalid DagDex integer.');
    }
    return result;
  }

  static String id(Object? value) {
    if (value is! String || !RegExp(r'^[0-9a-f]{64}$').hasMatch(value)) {
      throw const FormatException('Invalid DagDex outpoint or key.');
    }
    return value;
  }

  static String _hex(Iterable<int> bytes) => GenesisZeroIdentity.hex(bytes);
  static Uint8List _bytes(String s) => GenesisZeroIdentity.bytes(s);
  static List<int> _le(int value) => [
    for (var i = 0; i < 8; ++i) (value >>> (i * 8)) & 255,
  ];
  static int _read64(List<int> bytes, int at) => integer(
    ByteData.sublistView(
      Uint8List.fromList(bytes),
      at,
      at + 8,
    ).getInt64(0, Endian.little),
  );
  static int _checked(BigInt amount) {
    if (amount < BigInt.zero || amount > BigInt.from(9223372036854775807)) {
      throw const FormatException('DagDex amount outside range.');
    }
    return amount.toInt();
  }

  static int _ratio(int a, int b, int c) =>
      _checked(BigInt.from(a) * BigInt.from(b) ~/ BigInt.from(c));
  static int _fee(int a, int b) => _checked(
    (BigInt.from(a) * BigInt.from(b) + BigInt.from(9999)) ~/ BigInt.from(10000),
  );
  static String script(String program) =>
      'aa20${GenesisZeroIdentity.programHash(program)}87';
  static String addressFor(String spk) =>
      kaspaScriptHashAddress(spk.substring(4, 68), prefix: 'kaspatest');

  String poolProgram(DagDexState s) {
    final bytes = [..._poolCode];
    bytes.setRange(35, 67, _bytes(tokenId));
    bytes.setRange(134, 166, _bytes(route.lp));
    for (final (at, amount) in [
      (167, s.lp),
      (176, s.reserve),
      (185, route.feeBps),
      (236, s.owed),
      (245, s.owedToken),
    ]) {
      bytes.setRange(at, at + 8, _le(amount));
    }
    return _hex(bytes);
  }

  static String tokenProgram(
    int amount,
    String owner, {
    required bool reserve,
  }) {
    final bytes = [..._tokenCode];
    bytes.setRange(35, 43, _le(amount));
    bytes.setRange(44, 76, _bytes(id(owner)));
    bytes[77] = reserve ? 4 : 0;
    return _hex(bytes);
  }

  static int appFee(int basis) {
    final fee = _ratio(basis, 25, 10000).clamp(minAppFee, 9223372036854775807);
    if (basis - fee < fee * 10) {
      throw const FormatException(
        'DagDex requires at least 2.2 tKAS before fees.',
      );
    }
    return fee;
  }

  (int, int) trade(DagDexState state, int poolValue, int amount, bool buy) {
    final kas = poolValue - state.owed - poolBond;
    final tok = state.reserve;
    if (amount <= 0 || kas <= 0 || tok <= 0) {
      throw const FormatException(
        'The verified DagDex pool has insufficient liquidity.',
      );
    }
    final curveIn = buy ? amount - _fee(amount, route.feeBps) : amount;
    if (curveIn <= 0)
      throw const FormatException('DagDex amount is too small.');
    // floor(rOut * curveIn / (rIn + curveIn)) equals the covenant rounding.
    final gross = _ratio(buy ? tok : kas, curveIn, (buy ? kas : tok) + curveIn);
    final fee = buy ? _fee(amount, route.feeBps) : _fee(gross, route.feeBps);
    if (gross <= 0 || (!buy && gross <= fee)) {
      throw const FormatException('DagDex output is too small.');
    }
    return (gross, fee);
  }

  static List<Uint8List> _pushes(String hex) {
    final bytes = _bytes(hex);
    final pushes = <Uint8List>[];
    var i = 0;
    while (i < bytes.length && pushes.length < 60) {
      final opcode = bytes[i++];
      var length = 0;
      if (opcode <= 75) {
        length = opcode;
      } else if (opcode == 76 && i < bytes.length) {
        length = bytes[i++];
      } else if (opcode == 77 && i + 2 <= bytes.length) {
        length = bytes[i] | bytes[i + 1] << 8;
        i += 2;
      } else if (opcode > 80 && opcode <= 96) {
        pushes.add(Uint8List.fromList([opcode - 80]));
        continue;
      } else {
        throw const FormatException('Unsupported DagDex witness encoding.');
      }
      if (i + length > bytes.length)
        throw const FormatException('Invalid DagDex witness.');
      pushes.add(Uint8List.sublistView(bytes, i, i + length));
      i += length;
    }
    if (i != bytes.length || pushes.isEmpty)
      throw const FormatException('Incomplete DagDex witness.');
    return pushes;
  }

  /// History is only a locator. The exact two script/pubkey/covenant/amount
  /// tuples MUST also be matched against the synced node before use.
  DagDexState readPool(Map tx, int poolIndex) {
    if (tx['is_accepted'] != true ||
        tx['outputs'] is! List ||
        tx['inputs'] is! List) {
      throw const FormatException('DagDex pool history is incomplete.');
    }
    final outs = (tx['outputs'] as List).cast<Map>();
    final out = outs.singleWhere(
      (o) => o['index'] == poolIndex && o['covenant_id'] == poolId,
    );
    final poolSpk = out['script_public_key'];
    final value = integer(out['amount']);
    DagDexState? state;
    final payload = tx['payload'];
    if (payload is String && payload.startsWith('6461676465783a313a')) {
      final decoded = jsonDecode(utf8.decode(_bytes(payload.substring(18))));
      if (decoded is List) {
        for (final row in decoded.whereType<List>()) {
          if (row.length != 3 ||
              row[0] != poolIndex ||
              row[1] != route.actor ||
              row[2] is! Map)
            continue;
          final s = row[2] as Map;
          final hinted = DagDexState(
            integer(s['lp_supply']),
            integer(s['reserve_tokens']),
            integer(s['owed_kas']),
            integer(s['owed_tokens']),
          );
          if (poolSpk == script(poolProgram(hinted))) state = hinted;
        }
      }
    }
    if (state == null) {
      // Other wallets may omit DagDex hints. Replay only ordinary buy/sell
      // from the previous pinned redeem and compare BOTH resulting scripts.
      final input = (tx['inputs'] as List).cast<Map>().singleWhere(
        (i) =>
            i['index'] == out['covenant_authorizing_input'] &&
            i['covenant_id'] == poolId,
      );
      final pushes = _pushes(input['signature_script'] as String);
      final program = pushes.last;
      if (program.length != _poolCode.length || pushes.length < 5) {
        throw const FormatException(
          'This DagDex pool update is not supported by the pilot.',
        );
      }
      final previous = DagDexState(
        _read64(program, 167),
        _read64(program, 176),
        _read64(program, 236),
        _read64(program, 245),
      );
      if (poolProgram(previous) != _hex(program)) {
        throw const FormatException('DagDex covenant program changed.');
      }
      final prevValue = integer(input['previous_outpoint_amount']);
      final method = _hex(pushes[pushes.length - 2]);
      if (method == _buySelector && value > prevValue) {
        final (outAmount, fee) = trade(
          previous,
          prevValue,
          value - prevValue,
          true,
        );
        state = DagDexState(
          previous.lp,
          previous.reserve - outAmount,
          previous.owed + fee ~/ 4,
          previous.owedToken,
        );
      } else if (method == _sellSelector && value < prevValue) {
        List<int> amounts = const [];
        if (route.composable) {
          amounts = pushes[3];
        } else {
          final priorReserve = tokenProgram(
            previous.reserve,
            poolId,
            reserve: true,
          );
          for (final row in (tx['inputs'] as List).whereType<Map>()) {
            if (row['covenant_id'] != tokenId ||
                row['signature_script'] is! String)
              continue;
            final part = _pushes(row['signature_script'] as String);
            if (_hex(part.last) == priorReserve) {
              if (amounts.isNotEmpty)
                throw const FormatException('Ambiguous DagDex reserve input.');
              amounts = part.first;
            }
          }
        }
        if (amounts.length < 8 || amounts.length > 16) {
          throw const FormatException(
            'Unsupported DagDex sell reserve layout.',
          );
        }
        final newReserve = _read64(amounts, 0);
        final (gross, fee) = trade(
          previous,
          prevValue,
          newReserve - previous.reserve,
          false,
        );
        if (prevValue - value == gross - fee) {
          state = DagDexState(
            previous.lp,
            newReserve,
            previous.owed + fee ~/ 4,
            previous.owedToken,
          );
        }
      }
    }
    if (state == null ||
        state.reserve <= 0 ||
        value <= state.owed + poolBond ||
        poolSpk != script(poolProgram(state))) {
      throw const FormatException(
        'The current DagDex pool state could not be verified.',
      );
    }
    return state;
  }

  /// Recovers a wallet's direct, self-receiving trade from accepted history.
  /// A payload label alone is insufficient: require the actual pool spend,
  /// its successor, our signed funding input and exact owned token scripts.
  ({bool buy, int tokens, int kas})? tradeFromHistory(
    Map tx,
    String owner,
    String sender,
  ) {
    try {
      if (tx['is_accepted'] != true || tx['version'] != 1) return null;
      final ins = (tx['inputs'] as List).cast<Map>();
      final outs = (tx['outputs'] as List).cast<Map>();
      final spk = '20${id(owner)}ac';
      if (outs.length != 5 ||
          !outs.any(
            (o) => o['script_public_key'] == spk && o['covenant_id'] == null,
          ) ||
          !ins.any(
            (i) =>
                i['covenant_id'] == null &&
                i['previous_outpoint_address'] == sender,
          ))
        return null;
      final out = outs.singleWhere((o) => o['covenant_id'] == poolId);
      final prior = ins.singleWhere(
        (i) =>
            i['covenant_id'] == poolId &&
            i['index'] == out['covenant_authorizing_input'],
      );
      final pushes = _pushes(prior['signature_script'] as String);
      final method = _hex(pushes[pushes.length - 2]);
      if (method != _buySelector && method != _sellSelector) return null;
      final before = pushes.last, buy = method == _buySelector;
      final old = DagDexState(
        _read64(before, 167),
        _read64(before, 176),
        _read64(before, 236),
        _read64(before, 245),
      );
      if (poolProgram(old) != _hex(before)) return null;
      final next = readPool(tx, out['index'] as int);
      final tokens = buy
          ? old.reserve - next.reserve
          : next.reserve - old.reserve;
      if (tokens <= 0) return null;
      if (buy) {
        if (!outs.any(
          (o) =>
              o['covenant_id'] == tokenId &&
              o['script_public_key'] ==
                  script(tokenProgram(tokens, owner, reserve: false)),
        ))
          return null;
      } else {
        var senderBound = false;
        for (final input in ins.where((i) => i['covenant_id'] == tokenId)) {
          final reveal = _pushes(input['signature_script'] as String).last;
          if (reveal.length != _tokenCode.length) continue;
          final amount = _read64(reveal, 35);
          if (amount <= tokens ||
              _hex(reveal) != tokenProgram(amount, owner, reserve: false))
            continue;
          senderBound = outs.any(
            (o) =>
                o['covenant_id'] == tokenId &&
                o['script_public_key'] ==
                    script(
                      tokenProgram(amount - tokens, owner, reserve: false),
                    ),
          );
          if (senderBound) break;
        }
        if (!senderBound) return null;
      }
      final feeSpk = '20${id(kaspaOwnerIdFromAddress(feeRecipient))}ac';
      final fee = integer(
        outs.singleWhere(
          (o) => o['script_public_key'] == feeSpk && o['covenant_id'] == null,
        )['amount'],
      );
      final movement =
          integer(out['amount']) - integer(prior['previous_outpoint_amount']);
      if ((buy && movement <= 0) || (!buy && movement >= 0)) return null;
      final kas = buy ? movement + fee : -movement - fee;
      if (kas <= 0 || fee != appFee(buy ? kas : -movement)) return null;
      return (buy: buy, tokens: tokens, kas: kas);
    } catch (_) {
      return null;
    }
  }

  static String _push(String hex) {
    final n = hex.length ~/ 2;
    return _hex(
          n < 76
              ? [n]
              : n <= 255
              ? [76, n]
              : [77, n & 255, n >> 8],
        ) +
        hex;
  }

  static String _positive(int n) {
    if (n <= 0) throw const FormatException('Invalid DagDex swap argument.');
    final le = _le(n);
    while (le.length > 1 && le.last == 0 && le[le.length - 2] < 128) {
      le.removeLast();
    }
    return _hex(le);
  }

  String _bundle(int reserve, int received, String owner) =>
      _push(_hex([..._le(reserve), ..._le(received)])) +
      _push(poolId + owner) +
      _push('0400') +
      _push('0000') +
      _push(_zeros * 2) +
      _push(_zeros * 2);

  /// KIP-9 accounting for exactly two/three covenant inputs and one funding
  /// input. All covenant outputs have plurality two; plain P2PK outputs one.
  static int _mass(List<DagDexCoin> ins, List<Map<String, Object?>> outs) {
    const c = 1000000000000;
    var outTerm = 0, inPlurality = 0, inSum = 0;
    for (final coin in ins) {
      inSum += coin.value;
      inPlurality += coin.covenant == null ? 1 : 2;
    }
    for (final o in outs) {
      final p = o['covenant'] == null ? 1 : 2;
      outTerm += c * p * p ~/ integer(o['value']);
    }
    return (outTerm - inPlurality * (c ~/ (inSum ~/ inPlurality))).clamp(
      0,
      4000000000,
    );
  }

  DagDexDraft build({
    required DagDexState state,
    required DagDexCoin pool,
    required DagDexCoin reserve,
    required DagDexCoin payer,
    required String sender,
    required bool buy,
    required int amount,
    required int slipBps,
    required int feeRate,
    DagDexCoin? holder,
    int holderAmount = 0,
    int? referenceFee,
  }) {
    final owner = id(kaspaOwnerIdFromAddress(sender));
    if (!sender.startsWith('kaspatest:') ||
        amount <= 0 ||
        amount > (buy ? 10000 * sompi : 1000000000000000000) ||
        slipBps < 1 ||
        slipBps > 500 ||
        feeRate < 1 ||
        feeRate > 100) {
      throw const FormatException(
        'DagDex pilot requires TN10, a valid amount, and 0.01–5% slippage.',
      );
    }
    final pp = poolProgram(state),
        rp = tokenProgram(state.reserve, poolId, reserve: true);
    String? hp;
    if (!buy) {
      if (holder == null || holderAmount <= amount) {
        throw const FormatException(
          'A single verified token cell must cover more than this sale amount. Choose less than that cell.',
        );
      }
      hp = tokenProgram(holderAmount, owner, reserve: false);
      if (holder.covenant != tokenId || holder.spk != script(hp))
        throw const FormatException('Unverified DagDex token holding.');
    }
    if (pool.covenant != poolId ||
        pool.spk != script(pp) ||
        reserve.txid != pool.txid ||
        reserve.covenant != tokenId ||
        reserve.spk != script(rp) ||
        reserve.value != sompi ||
        payer.covenant != null ||
        payer.spk != '20${owner}ac' ||
        payer.value > 1000000 * sompi) {
      throw const FormatException(
        'DagDex input roles do not match the reviewed pool and wallet.',
      );
    }
    final appFeeBuy = buy ? appFee(amount) : 0;
    final (gross, poolFee) = trade(state, pool.value, amount - appFeeBuy, buy);
    final kasOut = buy ? 0 : gross - poolFee;
    final app = buy ? appFeeBuy : appFee(kasOut);
    final receive = buy ? gross : kasOut - app;
    final minReceive = _ratio(receive, 10000 - slipBps, 10000);
    if (minReceive <= 0)
      throw const FormatException('DagDex minimum output is too small.');
    final after = DagDexState(
      state.lp,
      buy ? state.reserve - gross : state.reserve + amount,
      state.owed + poolFee ~/ 4,
      state.owedToken,
    );
    final giveToken = buy ? gross : holderAmount - amount;
    final bundle = _bundle(after.reserve, giveToken, owner);
    final poolArguments = route.composable
        ? (buy
                  ? _push(_positive(amount - app)) +
                        _push(_positive(gross)) +
                        '0000'
                  : _push(_positive(gross)) + '0000') +
              bundle
        : (buy
                  ? _push(_positive(amount - app)) +
                        _push(_positive(gross)) +
                        _push(_positive(gross))
                  : _push(_positive(gross)) + _push(_hex(_le(giveToken)))) +
              _push(owner) +
              _push('00') +
              _push('00') +
              _push(_zeros) +
              _push(_zeros);
    final poolWitness =
        poolArguments +
        _push('22') +
        _push('2d0f') +
        _push(buy ? _buySelector : _sellSelector) +
        _push(pp);
    final reserveWitness =
        bundle + _push('00') + _push(_tokenSelector) + _push(rp);
    final sellerWitness = hp == null
        ? ''
        : '41${'00' * 65}' + _push(_holderSelector) + _push(hp);
    final ins = [pool, reserve, if (!buy) holder!, payer];
    if (ins.map((c) => c.key).toSet().length != ins.length)
      throw const FormatException('Repeated DagDex inputs.');
    List<Map<String, Object?>> outs(int fee) {
      final nextPool = buy ? pool.value + amount - app : pool.value - kasOut;
      final change =
          payer.value +
          (buy ? -amount - sompi : receive + holder!.value - sompi) -
          fee;
      if (change < minAppFee)
        throw const FormatException(
          'Not enough confirmed tKAS in a single wallet coin.',
        );
      return [
        _output(nextPool, script(poolProgram(after)), poolId, 0),
        _output(
          sompi,
          script(tokenProgram(after.reserve, poolId, reserve: true)),
          tokenId,
          1,
        ),
        _output(
          sompi,
          script(tokenProgram(giveToken, owner, reserve: false)),
          tokenId,
          1,
        ),
        _output(
          app,
          '20${id(kaspaOwnerIdFromAddress(feeRecipient))}ac',
          null,
          0,
        ),
        _output(change, '20${owner}ac', null, 0),
      ];
    }

    final payload = _hex(
      utf8.encode(
        'dagdex:1:' +
            jsonEncode([
              [0, route.actor, after.state(route)],
              [1, 'KCC20', _tokenState(after.reserve, poolId, 4)],
              [2, 'KCC20', _tokenState(giveToken, owner, 0)],
            ]),
      ),
    );
    // Conservative mass envelope for the pinned programs (stand-in signatures
    // included), plus actual KIP-9 storage mass. Never accept a remote fee.
    const minFeeMass = 195000;
    var fee = referenceFee ?? minFeeMass * feeRate;
    for (var i = 0; i < 4; i++) {
      final mass = _mass(ins, outs(fee));
      if (mass > 400000)
        throw const FormatException(
          'DagDex transaction storage mass is too high.',
        );
      final next = (mass > minFeeMass ? mass : minFeeMass) * feeRate;
      if (referenceFee != null || fee >= next) break;
      fee = next;
    }
    final outputs = outs(fee), storageMass = _mass(ins, outs(fee));
    if (fee > 25000000 ||
        (referenceFee == null && fee < storageMass * feeRate)) {
      throw const FormatException(
        'The TN10 network fee is outside the pilot limit.',
      );
    }
    final body = <String, Object?>{
      'version': 1,
      'subnetworkId': '00' * 20,
      'lockTime': '0',
      'gas': '0',
      'storageMass': '$storageMass',
      'payload': payload,
      'inputs': [
        pool.input((buy ? 26 : 29) + (route.composable ? 3 : 0), poolWitness),
        reserve.input(buy ? 4 : 7, reserveWitness),
        if (!buy) holder!.input(13, ''),
        payer.input(10, ''),
      ],
      'outputs': outputs,
    };
    final request = <String, Object?>{
      'sender': sender,
      'txJsonString': jsonEncode(body),
      'signInputs': [
        {'index': ins.length - 1, 'sighashType': 1},
      ],
      'scripts': [
        if (!buy)
          {
            'inputIndex': 2,
            'scriptHex': hp,
            'signType': 1,
            'signatureScript': {
              'mode': 'signature-first-args',
              'args': [
                {'type': 'data', 'hex': _holderSelector},
              ],
            },
          },
      ],
    };
    return DagDexDraft(
      route,
      body,
      request,
      ins,
      buy,
      amount,
      receive,
      minReceive,
      app,
      poolFee,
      fee,
      sellerWitness,
    );
  }

  static Map<String, Object?> _output(int v, String s, String? cov, int auth) =>
      {
        'value': '$v',
        'scriptPublicKey': '0000$s',
        'covenant': cov == null
            ? null
            : {'authorizingInput': auth, 'covenantId': cov},
      };
  static Map<String, Object?> _tokenState(
    int n,
    String owner,
    int ownerScheme,
  ) => {
    'amount': '$n',
    'borrow_guard': '0x$_zeros',
    'borrow_scheme': 0,
    'extension_commitment': '0x$_zeros',
    'owner': '0x$owner',
    'owner_scheme': ownerScheme,
  };
}

final class DagDexState {
  const DagDexState(this.lp, this.reserve, this.owed, this.owedToken);
  final int lp, reserve, owed, owedToken;
  Map<String, Object?> state(DagDexRoute route) => {
    'fee_bps': '${route.feeBps}',
    'lp_covid': '0x${route.lp}',
    'lp_supply': '$lp',
    'owed_kas': '$owed',
    'owed_tokens': '$owedToken',
    'protocol_divisor': '4',
    'reserve_tokens': '$reserve',
    'token_covid': '0x${route.token.id}',
    'token_extension': '0x${'00' * 32}',
    'token_type':
        '0x734850b0af0aeef49f009167bf9ddd238fd8c5cdbe214234f97181ac6f5cc498',
    'treasury_covid':
        '0x59298c6ae4ba41b0c0617d1706c5bc24f267de7fcb14b61d00f42519bf233b56',
  };
}

final class DagDexCoin {
  const DagDexCoin(
    this.txid,
    this.index,
    this.value,
    this.spk,
    this.covenant,
    this.daa,
    this.address,
  );
  final String txid, spk, address;
  final String? covenant;
  final int index, value, daa;
  String get key => '$txid:$index';
  Map<String, Object?> input(int budget, String witness) => {
    'transactionId': txid,
    'index': index,
    'sequence': '0',
    'sigOpCount': 0,
    'computeBudget': budget,
    'signatureScript': witness,
    'utxo': {
      'amount': '$value',
      'blockDaaScore': '$daa',
      'isCoinbase': false,
      'scriptPublicKey': '0000$spk',
      'covenantId': covenant,
    },
  };
}

final class DagDexDraft {
  const DagDexDraft(
    this.route,
    this.body,
    this.request,
    this.coins,
    this.buy,
    this.amount,
    this.receive,
    this.minimum,
    this.appFee,
    this.poolFee,
    this.networkFee,
    this._holderTemplate,
  );
  final DagDexRoute route;
  final Map<String, Object?> body, request;
  final List<DagDexCoin> coins;
  final bool buy;
  final int amount, receive, minimum, appFee, poolFee, networkFee;
  final String _holderTemplate;
  String verifySigned(Map result, String id, String reviewHash) {
    if (result['reviewHash'] != reviewHash ||
        result['transactionId'] != id ||
        result['signedTxJson'] is! String)
      throw const FormatException('DagDex signed review differs.');
    final raw = result['signedTxJson'] as String;
    final signed = jsonDecode(raw) as Map;
    if ((signed['id'] != null && signed['id'] != id) ||
        signed['inputs'] is! List ||
        (signed['inputs'] as List).length != coins.length)
      throw const FormatException('DagDex signed transaction differs.');
    final expected = (body['inputs'] as List).cast<Map>();
    final inputs = (signed['inputs'] as List).cast<Map>();
    final normalized = <Map>[];
    for (var i = 0; i < inputs.length; i++) {
      final witness = inputs[i]['signatureScript'];
      String template;
      if (i == inputs.length - 1) {
        template = '41${'00' * 65}';
      } else if (!buy && i == 2) {
        template = _holderTemplate;
      } else {
        if (witness != expected[i]['signatureScript'])
          throw const FormatException('DagDex covenant witness changed.');
        normalized.add(inputs[i]);
        continue;
      }
      if (witness is! String ||
          witness.length != template.length ||
          !RegExp(r'^41[0-9a-f]{128}01').hasMatch(witness) ||
          witness.substring(132) != template.substring(132)) {
        throw const FormatException(
          'DagDex wallet signature does not match the approved plan.',
        );
      }
      normalized.add({...inputs[i], 'signatureScript': ''});
    }
    final reduced = {...signed}..remove('id');
    reduced['inputs'] = normalized;
    if (!_same(reduced, body))
      throw const FormatException(
        'DagDex changed the approved transaction body.',
      );
    return jsonEncode({...signed, 'id': id});
  }

  static bool _same(Object? a, Object? b) {
    if (a is Map && b is Map)
      return a.length == b.length &&
          a.keys.every((k) => b.containsKey(k) && _same(a[k], b[k]));
    if (a is List && b is List)
      return a.length == b.length &&
          List.generate(a.length, (i) => _same(a[i], b[i])).every((v) => v);
    return a == b;
  }
}
