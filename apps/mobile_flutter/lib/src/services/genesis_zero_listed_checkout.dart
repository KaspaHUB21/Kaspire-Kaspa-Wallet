import 'dart:convert';

import 'package:flutter/services.dart';

import '../kaspa_address.dart';
import '../platform.dart';
import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_collection_source.dart';
import 'genesis_zero_listed_approval.dart';
import 'genesis_zero_live_coins.dart';
import 'genesis_zero_offer_clock.dart';
import 'genesis_zero_review.dart';
import 'genesis_zero_submission_journal.dart';
import 'genesis_zero_tn10_source.dart';
import 'native_security.dart';
import 'network_settings.dart';
import 'ots_tn10_rpc.dart';

final class GenesisZeroListedCheckout {
  GenesisZeroListedCheckout(this.source, this.sender, this.current)
    : journal = GenesisZeroSubmissionJournal(sender);
  final GenesisZeroTn10Source source;
  final String sender;
  final bool Function() current;
  final GenesisZeroSubmissionJournal journal;
  static const _os = MethodChannel('space.kaspire/genesis_zero');
  static const _enabled = bool.fromEnvironment(
    'KASPIRE_ANDROID_GENESIS_ZERO_TN10',
  );

  bool get _eligible =>
      _enabled &&
      isAndroidNative &&
      NetworkSettings.isTestnet &&
      sender.startsWith('kaspatest:') &&
      current();

  void _check() {
    if (!_eligible)
      throw const FormatException('The selected TN10 wallet or view changed.');
  }

  Future<String?> accept({
    required String bindId,
    required String listingId,
    required String offerId,
    required Future<bool> Function(GenesisZeroListedApproval) review,
    required void Function(String) progress,
  }) async {
    _check();
    if ({bindId, listingId, offerId}.length != 3 ||
        ![bindId, listingId, offerId].every(GenesisZeroTn10Source.validId)) {
      throw const FormatException(
        'Enter the three distinct TN10 transaction IDs.',
      );
    }
    if (await journal.read() != null) {
      throw const FormatException(
        'Check your saved Genesis Zero transaction first.',
      );
    }
    progress('Verifying the collection and live escrows…');
    final collection = await GenesisZeroCollectionSource(source).lookup(bindId);
    final bind = await source.readTransaction(collection.bindId);
    final init = await source.readTransaction(collection.initId);
    final listing = await source.readTransaction(listingId);
    final offer = await source.readTransaction(offerId);
    final launch = {
      'bindTx': bind,
      'bindId': bindId,
      'initTx': init,
      'initId': collection.initId,
      'collectionId': collection.collectionId,
    };
    final listingContext = {
      'tx': listing,
      'txid': listingId,
      'collectionId': collection.collectionId,
    };
    final context = {
      'tx': offer,
      'txid': offerId,
      'collectionId': collection.collectionId,
    };
    final listingCoins = await _locate(listingContext, {
      'fixed',
      'dutch',
      'english',
    });
    final offerCoins = await _locate(context, {'offer'});
    final node = await OtsTn10Rpc.connect();
    try {
      final readback = GenesisZeroChainReadback(node);
      // The exact current publication UTXO proves the BIND was accepted
      // (and therefore its INIT input existed), even if historical blocks
      // were pruned. The complete listing/offer cohorts below must likewise
      // come from the synced node's confirmed UTXO index, not REST history.
      final publication = await _compile(launch);
      final idx = publication['recordIndex'];
      final rows = bind['outputs'] as List;
      if (idx is! int ||
          idx < 0 ||
          idx >= rows.length ||
          publication['collectionId'] != collection.collectionId ||
          publication['bindId'] != bindId ||
          publication['initId'] != collection.initId) {
        throw const FormatException(
          'The published collection record could not be verified.',
        );
      }
      final row = rows[idx] as Map;
      final cell = GenesisZeroPublicCell(
        txid: bindId,
        index: idx,
        covenant: collection.collectionId,
        script: row['script_public_key'] as String,
        sompi: BigInt.parse(row['amount'].toString()),
      );
      if (!await readback.matchesLiveCell(
        cell: cell,
        current: () => _eligible,
      )) {
        throw const FormatException(
          'The collection’s publication cell is not live.',
        );
      }
      final locators = [...listingCoins, ...offerCoins];
      Future<List<GenesisZeroObservedCoin>> read() async {
        _check();
        final rows = await node.loadCandidateUtxos(
          locators.map((c) => c.address).toSet(),
        );
        final live = GenesisZeroLiveCoins.decode(rows, locators);
        _check();
        return live;
      }

      final live = await read();
      final head = live.singleWhere((c) => c.txid == offerId && c.index == 0);
      progress('Checking the TN10 offer deadline and execution fee…');
      final lane =
          (await _compile({'operation': 'offer-clock-lane'}))['lane'] as String;
      final clock = GenesisZeroOfferClock(source, node);
      final snapshot = await clock.observe(
        birth: head.blockDaaScore.toInt(),
        lane: lane,
        check: _check,
      );
      final raw = await _compile({
        'operation': 'listed-offer-review',
        'launch': launch,
        'context': context,
        'listingContext': listingContext,
        'actorKey': kaspaOwnerIdFromAddress(sender),
        'live': live.where((c) => c.txid == offerId).map(_evidence).toList(),
        'listingLive': live
            .where((c) => c.txid == listingId)
            .map(_evidence)
            .toList(),
        'witnessSnapshot': snapshot, 'ratePerKg': await _normalRate(node),
        // Absolute ceiling, separate from the measured target and reserve.
        'feeCeilingSompi': '300000000',
      });
      final approval = GenesisZeroListedApproval(sender, raw['review'] as Map);
      approval.matchInputs(live);
      Future<void> checkFresh() async {
        _check();
        await node.requireSynced();
        approval.matchInputs(await read());
        await clock.recheck(approval.clock, _check);
      }

      final security = NativeSecurity();
      final request = approval.nativeRequest;
      final prepared = await security.preparePskt(request);
      _check();
      final hash = approval.requireNativeReview(prepared);
      if (!await review(approval)) return null;
      progress('Checking that the reviewed listing and offer are still live…');
      await checkFresh();
      progress('Waiting for Android wallet authorization…');
      final signed = await security.signPsktGuarded(
        request,
        hash,
        stillCurrent: () => _eligible,
      );
      _check();
      final body = approval.requireExactSignature(signed, hash);
      final params = GenesisZeroListedApproval.rpcSubmission(body);
      await journal.saveApproved(
        txid: approval.txid,
        signedBody: body,
        current: () => _eligible,
      );
      progress('Submitting the signed transaction to TN10…');
      await journal.dispatch(
        txid: approval.txid,
        current: () => _eligible,
        preflight: (saved) async {
          if (saved.signedBody != body)
            throw const FormatException('The saved offer differs.');
          await checkFresh();
        },
        submit: (saved) async {
          _check();
          await node.submitPayout(params, saved.txid);
          return saved.txid;
        },
      );
      return approval.txid;
    } finally {
      await node.close();
    }
  }

  /// History supplies the block hint only. The selected-chain readback
  /// must confirm this exact submitted ID before the journal is cleared.
  Future<bool> confirmSaved({
    Future<void> Function(Map<String, Object?> tx)? onConfirmed,
  }) async {
    _check();
    final saved = await journal.read();
    if (saved == null || saved.state == GenesisZeroSubmissionState.prepared)
      return false;
    final tx = await source.readTransaction(saved.txid);
    final node = await OtsTn10Rpc.connect();
    try {
      final proven = await GenesisZeroChainReadback(node).confirm(
        txid: saved.txid,
        acceptingBlock: _accepting(tx),
        current: () => _eligible,
      );
      _check();
      await onConfirmed?.call(tx);
      _check();
      return await journal.clearConfirmed(proven);
    } finally {
      await node.close();
    }
  }

  Future<Map> _compile(Map request) async {
    _check();
    final raw = await _os.invokeMethod<String>('inspect', {
      'network': otsTestnet,
      'publicBodies': jsonEncode(request),
    });
    _check();
    final reply = raw == null ? null : jsonDecode(raw);
    if (reply is! Map || reply['ok'] != true) {
      throw const FormatException(
        'The bundled compiler refused the collection, offer or live fee quote.',
      );
    }
    return reply;
  }

  Future<List<GenesisZeroCoinLocator>> _locate(
    Map context,
    Set<String> kinds,
  ) async {
    final reply = await _compile({...context, 'operation': 'market-locators'});
    final cells = reply['cells'];
    if (!kinds.contains(reply['kind']) ||
        reply['txid'] != context['txid'] ||
        reply['collectionId'] != context['collectionId'] ||
        cells is! List ||
        ![7, 16].contains(cells.length) ||
        cells.first['index'] != 0) {
      throw const FormatException(
        'The original offer or listing could not be authenticated.',
      );
    }
    return [
      for (final row in cells) _locator(row as Map, context['txid'] as String),
    ];
  }

  static GenesisZeroCoinLocator _locator(Map row, String txid) {
    if (row['txid'] != txid)
      throw const FormatException('A market outpoint differs.');
    final output = GenesisZeroPublicCell(
      txid: txid,
      index: row['index'] as int,
      covenant: row['covenantId'] as String,
      script: row['script'] as String,
      sompi: BigInt.parse(row['amount'].toString()),
    );
    return GenesisZeroCoinLocator(
      address: output.address,
      txid: output.txid,
      index: output.index,
      bareScript: output.script,
      covenantId: output.covenant,
    );
  }

  static String _accepting(Map row) {
    final hash = row['accepting_block_hash'];
    if (row['is_accepted'] != true ||
        hash is! String ||
        !GenesisZeroTn10Source.validId(hash)) {
      throw const FormatException('Waiting for the TN10 accepting block.');
    }
    return hash;
  }

  static Map<String, Object?> _evidence(GenesisZeroObservedCoin c) => {
    'txid': c.txid,
    'index': c.index,
    'amount': c.amount.toString(),
    'script': c.bareScript,
    'scriptVersion': 0,
    'isCoinbase': c.isCoinbase,
    'covenantId': c.covenantId,
    'blockDaaScore': c.blockDaaScore.toString(),
  };

  Future<String> _normalRate(OtsTn10Rpc node) async {
    _check();
    final estimates = (await node.feeEstimate())['estimate'] as Map?;
    _check();
    final buckets = estimates?['normalBuckets'];
    final rate = buckets is List && buckets.isNotEmpty
        ? (buckets.first as Map)['feerate']
        : null;
    if (rate is! num || !rate.isFinite || rate <= 0 || rate > 100) {
      throw const FormatException('No bounded TN10 network fee is available.');
    }
    return (rate < 1 ? 1000 : (rate * 1000).ceil()).toString();
  }
}
