import 'dart:convert';

import 'package:flutter/services.dart';

import '../kaspa_address.dart';
import '../platform.dart';
import 'genesis_zero_auction_history.dart';
import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_collection_source.dart';
import 'genesis_zero_listed_approval.dart';
import 'genesis_zero_listed_checkout.dart';
import 'genesis_zero_live_coins.dart';
import 'genesis_zero_market_approval.dart';
import 'genesis_zero_market_clock.dart';
import 'genesis_zero_mint_counters.dart';
import 'genesis_zero_offer_clock.dart';
import 'genesis_zero_review.dart';
import 'genesis_zero_submission_journal.dart';
import 'genesis_zero_tn10_source.dart';
import 'native_security.dart';
import 'network_settings.dart';
import 'ots_tn10_rpc.dart';

enum GenesisZeroAction {
  mint('mint', 'Mint NFT', payer: true),
  transfer('transfer', 'Transfer NFT', payer: true, item: true),
  list('list', 'List NFT', payer: true, item: true),
  buy('buy', 'Buy listed NFT', payer: true, listing: true, timed: true),
  cancel('cancel', 'Cancel listing', payer: true, listing: true),
  bid(
    'bid',
    'Bid or outbid',
    payer: true,
    listing: true,
    timed: true,
    lineage: true,
  ),
  settle(
    'settle',
    'Settle ended auction',
    listing: true,
    timed: true,
    lineage: true,
  ),
  collectionOffer('make-offer', 'Make collection offer', payer: true),
  itemOffer('make-item-offer', 'Make NFT offer', payer: true, item: true),
  cancelOffer('cancel-offer', 'Cancel offer', offer: true),
  returnOffer('return-offer', 'Return expired offer', offer: true, timed: true),
  acceptHeld(
    'accept-held',
    'Accept offer for held NFT',
    offer: true,
    item: true,
  );

  const GenesisZeroAction(
    this.id,
    this.label, {
    this.payer = false,
    this.item = false,
    this.listing = false,
    this.offer = false,
    this.timed = false,
    this.lineage = false,
  });
  final String id, label;
  final bool payer, item, listing, offer, timed, lineage;
}

/// No dApp entry point, secret, or signed transaction is given to the
/// offline WebView. The exact action is reviewed, signed and journaled in
/// the same active Android TN10 account as the original listed-offer path.
final class GenesisZeroMarketCheckout {
  GenesisZeroMarketCheckout(this.source, this.sender, this.current)
    : _pending = GenesisZeroListedCheckout(source, sender, current);
  final GenesisZeroTn10Source source;
  final String sender;
  final bool Function() current;
  final GenesisZeroListedCheckout _pending;
  static const _os = MethodChannel('space.kaspire/genesis_zero');
  static const _build = bool.fromEnvironment(
    'KASPIRE_ANDROID_GENESIS_ZERO_TN10',
  );
  GenesisZeroSubmissionJournal get journal => _pending.journal;
  Future<bool> confirmSaved({
    Future<void> Function(Map<String, Object?> tx)? onConfirmed,
  }) => _pending.confirmSaved(onConfirmed: onConfirmed);
  bool get _eligible =>
      _build &&
      isAndroidNative &&
      NetworkSettings.isTestnet &&
      sender.startsWith('kaspatest:') &&
      current();

  void _check() {
    if (!_eligible)
      throw const FormatException('The active Android TN10 wallet changed.');
  }

  Future<String?> execute({
    required GenesisZeroAction action,
    required String bindId,
    required Future<bool> Function(GenesisZeroMarketApproval) review,
    required void Function(String) report,
    String? itemId,
    int? itemIndex,
    String? itemLockTime,
    String? marketId,
    int style = 0,
    Map<String, String> terms = const {},
    String? recipient,
    String? amountSompi,
    String? collectionFromLink,
  }) async {
    _check();
    final actor = kaspaOwnerIdFromAddress(sender);
    final autoBind = action.lineage && bindId.isEmpty;
    final ids = [
      if (!autoBind) bindId,
      if (itemId != null) itemId,
      if (marketId != null) marketId,
    ];
    if (!ids.every(GenesisZeroTn10Source.validId) ||
        !GenesisZeroTn10Source.validId(actor) ||
        ids.toSet().length != ids.length ||
        (action.item &&
            (itemId == null ||
                itemIndex == null ||
                itemIndex < 0 ||
                itemIndex > 63)) ||
        ((action.offer || action.listing) && marketId == null)) {
      throw const FormatException(
        'Enter the referenced TN10 transaction IDs and item output index.',
      );
    }
    final recipientKey = recipient == null
        ? null
        : kaspaOwnerIdFromAddress(recipient);
    if (action == GenesisZeroAction.transfer &&
        (recipient == null ||
            !recipient.startsWith('kaspatest:') ||
            recipientKey == null ||
            !GenesisZeroTn10Source.validId(recipientKey) ||
            recipientKey == actor)) {
      throw const FormatException('Enter a different TN10 Schnorr address.');
    }
    if (await journal.read() != null)
      throw const FormatException(
        'Resolve the saved Genesis Zero transaction first.',
      );
    Map<String, Object?>? auctionRoot;
    String? expectedCollection;
    if (action.lineage) {
      auctionRoot = await _history(marketId!, marketWitness: true);
      expectedCollection = _auctionCollection(auctionRoot);
      if (autoBind) {
        report('Finding the collection publication automatically…');
        final found = await source.findAuctionCollectionBind(
          expectedCollection,
          listing: auctionRoot,
          check: _check,
        );
        if (found == null) {
          throw const FormatException(
            'Collection publication was not found in recent TN10 history. Use the collection field under Advanced.',
          );
        }
        bindId = found;
      }
    }
    report('Verifying the collection on Testnet 10…');
    final declaration = await GenesisZeroCollectionSource(source)
        .lookup(bindId, expectedCollection: collectionFromLink);
    _check();
    final restriction = declaration.mintPolicy.restriction;
    if (action == GenesisZeroAction.mint && restriction != null) {
      throw FormatException(restriction);
    }
    final collectionId = declaration.collectionId;
    if (expectedCollection != null && collectionId != expectedCollection) {
      throw const FormatException(
        'The publication does not belong to this auction.',
      );
    }
    final bind = await _history(bindId);
    final init = await _history(declaration.initId);
    final launch = {
      'bindTx': bind,
      'bindId': bindId,
      'initTx': init,
      'initId': declaration.initId,
      'collectionId': collectionId,
    };
    final publication = await _compile(
      launch,
      mint: action == GenesisZeroAction.mint,
    );
    final recordIndex = publication['recordIndex'];
    final bindOutputs = bind['outputs'] as List;
    if (publication['collectionId'] != collectionId ||
        publication['bindId'] != bindId ||
        publication['initId'] != declaration.initId ||
        recordIndex is! int ||
        recordIndex < 0 ||
        recordIndex >= bindOutputs.length) {
      throw const FormatException(
        'The Genesis Zero collection publication differs.',
      );
    }
    final record = _publicCell(
      bindId,
      bindOutputs[recordIndex] as Map,
      index: recordIndex,
      covenant: collectionId,
    );
    final node = await OtsTn10Rpc.connect();
    GenesisZeroMarketClock? peers;
    try {
      final readback = GenesisZeroChainReadback(node);
      if (!await readback.matchesLiveCell(
        cell: record,
        current: () => _eligible,
      )) {
        throw const FormatException(
          'The verified collection publication is not live.',
        );
      }
      report('Finding the current NFT, mint counter, or escrow outputs…');
      final tx =
          auctionRoot ??
          (marketId != null
              ? await _history(marketId, marketWitness: true)
              : null);
      final market = tx == null
          ? null
          : {'tx': tx, 'txid': marketId, 'collectionId': collectionId};
      var follow = const <Map<String, Object?>>[];
      final locators = <GenesisZeroCoinLocator>[];
      List<GenesisZeroObservedCoin> marketCoins = [];
      if (action.lineage && market != null) {
        final tip = await _auction(node, market, (bids) {
          report('Finding the current auction escrow · $bids verified bids…');
        });
        follow = tip.follow;
        if (action == GenesisZeroAction.settle && follow.isEmpty) {
          throw const FormatException(
            'This auction has no confirmed bid to settle.',
          );
        }
        marketCoins = tip.live;
        locators.addAll(_auctionCells(tip.head).map(_locator));
      } else if (market != null) {
        final response = await _compile({
          ...market,
          'operation': 'market-locators',
        });
        final kind = response['kind'];
        if (response['txid'] != marketId ||
            response['collectionId'] != collectionId ||
            (action.offer && kind != 'offer') ||
            (action.listing &&
                !['fixed', 'dutch', 'english', 'english-bid'].contains(kind))) {
          throw const FormatException(
            'This transaction is not the selected marketplace operation.',
          );
        }
        final cells = response['cells'];
        if (cells is! List || cells.isEmpty || cells.length > 16) {
          throw const FormatException('The escrow output set is incomplete.');
        }
        locators.addAll(
          cells.map(
            (c) => _locator(_publicCell(response['txid'] as String, c as Map)),
          ),
        );
        marketCoins = await _coins(node, locators);
      }
      Map<String, Object?>? itemTx;
      GenesisZeroObservedCoin? itemCoin;
      if (itemId != null) {
        itemTx = await _history(itemId);
        if (itemLockTime != null &&
            itemLockTime.isNotEmpty &&
            itemTx['lock_time'] == null) {
          itemTx = {
            ...itemTx,
            'lock_time': GenesisZeroMarketApproval.integer(itemLockTime),
          };
        }
        final position = await _compile({
          'operation': 'market-item-locator',
          'launch': launch,
          'itemTx': itemTx,
          'itemId': itemId,
          'itemIndex': itemIndex,
        });
        final locator = _locator(_publicCell(itemId, position));
        itemCoin = (await _coins(node, [locator])).single;
        locators.add(locator);
      }
      if (action == GenesisZeroAction.mint) {
        final lanes = GenesisZeroMintLane.decode(
          publication['mintLanes'],
          capacity: declaration.declaredCapacity,
        );
        marketCoins = await _mintCoins(node, collectionId, lanes);
        locators.addAll(
          marketCoins.map(
            (coin) => _locator(
              GenesisZeroPublicCell(
                txid: coin.txid,
                index: coin.index,
                covenant: collectionId,
                script: coin.bareScript,
                sompi: coin.amount,
              ),
            ),
          ),
        );
      }
      final payer = action.payer ? await _payer(node, actor) : null;
      if (payer != null) {
        locators.add(
          GenesisZeroCoinLocator(
            address: sender,
            txid: payer.txid,
            index: payer.index,
            bareScript: payer.bareScript,
            covenantId: null,
          ),
        );
      }
      report('Checking node fees and covenant conditions…');
      final rate = await _fee(node);
      final needsClock =
          action.timed || (action == GenesisZeroAction.list && style != 0);
      GenesisZeroMarketTime? marketStart;
      if (needsClock) {
        peers = await GenesisZeroMarketClock.connect();
        marketStart = await peers.read(current: () => _eligible);
      }
      final expiryClock = GenesisZeroOfferClock(source, node);
      Map<String, Object?>? expiry;
      if (action == GenesisZeroAction.acceptHeld) {
        final lane =
            (await _compile({'operation': 'offer-clock-lane'}))['lane']
                as String;
        expiry = await expiryClock.observe(
          birth: marketCoins
              .singleWhere((c) => c.txid == marketId && c.index == 0)
              .blockDaaScore
              .toInt(),
          lane: lane,
          check: _check,
        );
      }
      final raw = await _compile({
        'operation': 'market-action-review',
        'action': action.id,
        'actorKey': actor,
        'launch': launch,
        'live': marketCoins.map(_evidence).toList(),
        if (payer != null) 'payer': _evidence(payer),
        if (market != null) 'context': market,
        'follow': follow,
        if (itemTx != null) 'itemTx': itemTx,
        if (itemId != null) 'itemId': itemId,
        if (itemIndex != null) 'itemIndex': itemIndex,
        if (itemCoin != null) 'itemCoin': _evidence(itemCoin),
        if (marketStart != null) 'clock': marketStart.toDraftInput(),
        if (expiry != null) 'witnessSnapshot': expiry,
        'ratePerKg': '$rate',
        'style': style,
        'requested': terms,
        'recipientKey': recipientKey,
        if (amountSompi != null) ...{
          'bidSompi': amountSompi,
          'priceSompi': amountSompi,
        },
      });
      final draft = GenesisZeroMarketApproval(
        action.id,
        sender,
        raw['review'] as Map,
      );
      final inputs = (draft.transaction['inputs'] as List).cast<Map>();
      final used = [
        for (final i in inputs)
          locators.singleWhere(
            (c) => c.txid == i['transactionId'] && c.index == i['index'],
          ),
      ];
      Future<void> checkFresh() async {
        _check();
        await node.requireSynced();
        draft.matchInputs(await _coins(node, used));
        if (await _fee(node) > rate) {
          throw const FormatException('The TN10 fee rose. Review a new quote.');
        }
        if (draft.expiry case final witness?)
          await expiryClock.recheck(witness, _check);
        final start = marketStart;
        final clockPeers = peers;
        if (start != null && clockPeers != null) {
          final later = await clockPeers.read(current: () => _eligible);
          final data = draft.clock;
          final lock = GenesisZeroMarketApproval.integer(
            data?['lockTime'] ?? 0,
          );
          final deadline = data?['deadline'] == null
              ? null
              : GenesisZeroMarketApproval.integer(data!['deadline']);
          if (later.lowDaa < start.lowDaa ||
              later.lowDaa - start.lowDaa > 600 ||
              (lock > 0 && !start.stillHolds(later, lockTime: lock)) ||
              (deadline != null && later.lowDaa + 15 >= deadline)) {
            throw const FormatException(
              'The market clock changed. Review the current quote again.',
            );
          }
        }
        _check();
      }

      await checkFresh();
      final security = NativeSecurity();
      final request = draft.nativeRequest;
      final hash = draft.requiresSignature
          ? draft.requireNativeReview(await security.preparePskt(request))
          : null;
      _check();
      if (!await review(draft)) return null;
      await checkFresh();
      final signed = hash == null
          ? draft.permissionlessBody
          : draft.requireSigned(
              await security.signPsktGuarded(
                request,
                hash,
                stillCurrent: () => _eligible,
              ),
              hash,
            );
      _check();
      final wire = GenesisZeroListedApproval.rpcSubmission(signed);
      await journal.saveApproved(
        txid: draft.txid,
        signedBody: signed,
        current: () => _eligible,
      );
      report('Submitting the reviewed transaction to Testnet 10…');
      await journal.dispatch(
        txid: draft.txid,
        current: () => _eligible,
        preflight: (saved) async {
          if (saved.signedBody != signed)
            throw const FormatException('The saved transaction differs.');
          await checkFresh();
        },
        submit: (saved) async {
          _check();
          await node.submitPayout(wire, saved.txid);
          return saved.txid;
        },
      );
      return draft.txid;
    } finally {
      await peers?.close();
      await node.close();
    }
  }

  /// Inspector needs only the public original LIST ID. BIND and payout
  /// program checks still run independently at checkout.
  Future<Map> inspectAuction(
    String listing,
    void Function(int) progress,
  ) async {
    _check();
    final tx = await _history(listing, marketWitness: true);
    final collection = _auctionCollection(tx);
    final node = await OtsTn10Rpc.connect();
    try {
      final tip = await _auction(node, {
        'tx': tx,
        'txid': listing,
        'collectionId': collection,
      }, progress);
      return tip.head;
    } finally {
      await node.close();
    }
  }

  static String _auctionCollection(Map tx) {
    final outputs = tx['outputs'];
    final collection = outputs is List && outputs.isNotEmpty
        ? outputs.first['covenant_id']
        : null;
    if (collection is! String || !GenesisZeroTn10Source.validId(collection)) {
      throw const FormatException(
        'The auction listing has no TN10 collection covenant.',
      );
    }
    return collection;
  }

  Future<GenesisZeroAuctionTip<List<GenesisZeroObservedCoin>>> _auction(
    OtsTn10Rpc node,
    Map context,
    void Function(int) progress,
  ) {
    return GenesisZeroAuctionHistory<List<GenesisZeroObservedCoin>>(
      authenticate: (follow) async {
        final row = await _compile({
          'operation': 'auction-history-head',
          'context': context,
          'follow': follow,
        });
        if (row['collectionId'] != context['collectionId']) {
          throw const FormatException(
            'This auction belongs to a different collection.',
          );
        }
        return row;
      },
      probe: (head) async {
        final cells = _auctionCells(head);
        final rows = await node.loadCandidateUtxos(
          cells.map((c) => c.address).toSet(),
        );
        _check();
        if (rows is! List ||
            rows.length > 1000 ||
            rows.any((row) => row is! Map)) {
          throw const FormatException(
            'The TN10 auction UTXO view is unavailable.',
          );
        }
        final headCell = cells.first;
        final atAddress = rows
            .whereType<Map>()
            .where((row) => row['address'] == headCell.address)
            .toList();
        if (!GenesisZeroChainReadback.matchesLiveCellResponse(
          headCell,
          atAddress,
        ))
          return null;
        final coins = GenesisZeroLiveCoins.decode(
          rows,
          cells.map(_locator).toList(),
        );
        if (coins.length != cells.length ||
            coins.indexed.any(
              (r) => r.$2.amount != cells[r.$1].sompi || r.$2.isCoinbase,
            )) {
          throw const FormatException('The TN10 auction cohort differs.');
        }
        return coins;
      },
      spender: (head) {
        final cell = _auctionCells(head).first;
        return source.findAuctionSpender(
          cell.address,
          cell.txid,
          cell.index,
          check: _check,
        );
      },
      read: (id) => _history(id, marketWitness: true),
      check: _check,
      progress: progress,
    ).resolve(context['txid'] as String);
  }

  static List<GenesisZeroPublicCell> _auctionCells(Map response) {
    final cells = response['cells'], txid = response['txid'];
    if (cells is! List ||
        cells.length != 16 ||
        txid is! String ||
        cells.first['index'] != 0) {
      throw const FormatException('The verified auction cohort is incomplete.');
    }
    return cells.map((c) => _publicCell(txid, c as Map)).toList();
  }

  Future<Map<String, Object?>> _history(
    String id, {
    bool marketWitness = false,
  }) async {
    _check();
    final row = await source.readTransaction(id);
    _check();
    if (row['is_accepted'] != true)
      throw const FormatException(
        'The referenced transaction is not accepted on TN10.',
      );
    final inputs = (row['inputs'] as List).cast<Map>(),
        outputs = (row['outputs'] as List).cast<Map>();
    // Keep only authoritative body fields, and the head witness only when
    // needed for protocol discovery. Avoid forwarding large carry witnesses
    // or indexer's unrelated account metadata to the offline compiler.
    return {
      for (final key in [
        'transaction_id',
        'version',
        'lock_time',
        'subnetwork_id',
        'gas',
        'payload',
        'accepting_block_daa_score',
      ])
        if (row[key] != null) key: row[key],
      'inputs': [
        for (final (i, input) in inputs.indexed)
          {
            for (final key in [
              'transaction_id',
              'index',
              'previous_outpoint_hash',
              'previous_outpoint_index',
              'sequence',
            ])
              if (input[key] != null) key: input[key],
            if (marketWitness && i == 0)
              'signature_script': input['signature_script'],
          },
      ],
      'outputs': [
        for (final output in outputs)
          {
            for (final key in [
              'transaction_id',
              'index',
              'amount',
              'script_public_key',
              'script_public_key_version',
              'covenant_id',
              'covenant_authorizing_input',
            ])
              key: output[key],
          },
      ],
    };
  }

  Future<Map> _compile(Map request, {bool mint = false}) async {
    _check();
    final reply = await _os.invokeMethod<String>('inspect', {
      'network': otsTestnet,
      'publicBodies': jsonEncode(request),
    });
    _check();
    final result = reply == null ? null : jsonDecode(reply);
    if (result is! Map || result['ok'] != true) {
      if (mint || request['action'] == 'mint') {
        throw const FormatException(
          'Kaspire could not verify the mint program or current mint inputs. No transaction was prepared.',
        );
      }
      throw const FormatException(
        'Genesis Zero refused the action. Verify the input IDs, open escrow and protocol fee reserve.',
      );
    }
    return result;
  }

  Future<List<GenesisZeroObservedCoin>> _coins(
    OtsTn10Rpc node,
    List<GenesisZeroCoinLocator> cells,
  ) async {
    _check();
    final rows = await node.loadCandidateUtxos(
      cells.map((c) => c.address).toSet(),
    );
    _check();
    return GenesisZeroLiveCoins.decode(rows, cells);
  }

  Future<List<GenesisZeroObservedCoin>> _mintCoins(
    OtsTn10Rpc node,
    String collection,
    List<GenesisZeroMintLane> lanes,
  ) async {
    if (lanes.isEmpty)
      throw const FormatException(
        'This collection has no supported open mint lanes.',
      );
    final rows = await node.loadCandidateUtxos(
      lanes.map((c) => c.address).toSet(),
    );
    _check();
    return GenesisZeroLiveCoins.decodeMintCohort(rows, collection, lanes);
  }

  Future<GenesisZeroObservedCoin> _payer(OtsTn10Rpc node, String actor) async {
    final rows = await node.loadCandidateUtxos({sender});
    _check();
    if (rows is! List || rows.length > 1000)
      throw const FormatException('TN10 wallet funding is unavailable.');
    final script = '20${actor}ac';
    GenesisZeroObservedCoin? largest;
    for (final row in rows.cast<Map>()) {
      final c = row['utxoEntry'], out = row['outpoint'];
      if (row['address'] != sender ||
          c is! Map ||
          out is! Map ||
          c['covenantId'] != null ||
          c['isCoinbase'] != false ||
          c['scriptPublicKey'] != '0000$script')
        continue;
      final locator = GenesisZeroCoinLocator(
        address: sender,
        txid: out['transactionId'] as String,
        index: out['index'] as int,
        bareScript: script,
        covenantId: null,
      );
      final good = GenesisZeroLiveCoins.decode([row], [locator]).single;
      if (largest == null || good.amount > largest.amount) largest = good;
    }
    if (largest == null)
      throw const FormatException(
        'No confirmed ordinary tKAS input for this address.',
      );
    return largest;
  }

  Future<int> _fee(OtsTn10Rpc node) async {
    _check();
    final estimate = (await node.feeEstimate())['estimate'] as Map?;
    _check();
    final buckets = estimate?['normalBuckets'];
    final rate = buckets is List && buckets.isNotEmpty
        ? (buckets.first as Map)['feerate']
        : null;
    if (rate is! num || !rate.isFinite || rate <= 0 || rate > 100) {
      throw const FormatException('No bounded current TN10 fee estimate.');
    }
    return rate < 1 ? 1000 : (rate * 1000).ceil();
  }

  static GenesisZeroPublicCell _publicCell(
    String txid,
    Map row, {
    int? index,
    String? covenant,
  }) {
    if (row['txid'] != null && row['txid'] != txid ||
        row['transaction_id'] != null && row['transaction_id'] != txid ||
        (covenant != null && row['covenant_id'] != covenant)) {
      throw const FormatException('The verified TN10 output differs.');
    }
    return GenesisZeroPublicCell(
      txid: txid,
      index: index ?? row['index'] as int,
      covenant: covenant ?? row['covenantId'] as String,
      script: (row['script'] ?? row['script_public_key']) as String,
      sompi: BigInt.parse(row['amount'].toString()),
    );
  }

  static GenesisZeroCoinLocator _locator(GenesisZeroPublicCell c) =>
      GenesisZeroCoinLocator(
        address: c.address,
        txid: c.txid,
        index: c.index,
        bareScript: c.script,
        covenantId: c.covenant,
      );
  static Map<String, Object?> _evidence(GenesisZeroObservedCoin c) => {
    'txid': c.txid,
    'index': c.index,
    'script': c.bareScript,
    'amount': c.amount.toString(),
    'scriptVersion': 0,
    'isCoinbase': c.isCoinbase,
    'covenantId': c.covenantId,
    'blockDaaScore': c.blockDaaScore.toString(),
  };
}
