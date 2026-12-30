import '../kaspa_address.dart';
import 'genesis_zero_tn10_source.dart';
import 'ots_tn10_rpc.dart';

/// Checks a transaction ID against the accepting block's own selected-chain
/// window. A REST history acceptance flag or block membership is not enough.
/// A successful read does not authenticate a transaction body fetched
/// elsewhere, nor does it mean an output is still spendable.
final class GenesisZeroChainReadback {
  const GenesisZeroChainReadback(this.node);

  final OtsTn10Rpc node;

  /// Confirms this exact version-0 P2SH output is still listed in the synced
  /// node's UTXO index. This does not confer any ownership or verify its role.
  Future<bool> matchesLiveCell({
    required GenesisZeroPublicCell cell,
    required bool Function() current,
  }) async {
    _requireCurrent(current);
    final rows = await node.loadCandidateUtxos({cell.address});
    _requireCurrent(current);
    return matchesLiveCellResponse(cell, rows);
  }

  static bool matchesLiveCellResponse(
    GenesisZeroPublicCell cell,
    Object? rows,
  ) {
    if (rows is! List || rows.length > 1000) {
      throw const FormatException(
        'TN10 returned no bounded live cell response.',
      );
    }
    var found = false;
    for (final row in rows) {
      if (row is! Map ||
          row['address'] != cell.address ||
          row['outpoint'] is! Map) {
        throw const FormatException(
          'TN10 returned an incomplete live cell response.',
        );
      }
      final outpoint = row['outpoint'] as Map;
      if (outpoint['transactionId'] != cell.txid ||
          outpoint['index'] != cell.index) {
        continue;
      }
      final entry = row['utxoEntry'];
      if (found ||
          entry is! Map ||
          entry['scriptPublicKey'] != '0000${cell.script}' ||
          entry['covenantId'] != cell.covenant ||
          _uint(entry['amount']) != cell.sompi ||
          entry['isCoinbase'] != false ||
          _uint(entry['blockDaaScore']) <= BigInt.zero) {
        throw const FormatException(
          'The live TN10 cell does not match the candidate.',
        );
      }
      found = true;
    }
    return found;
  }

  Future<GenesisZeroAcceptance> confirm({
    required String txid,
    required String acceptingBlock,
    required bool Function() current,
  }) async {
    if (!GenesisZeroTn10Source.validId(txid) ||
        !GenesisZeroTn10Source.validId(acceptingBlock)) {
      throw const FormatException(
        'TN10 acceptance references are unavailable.',
      );
    }
    _requireCurrent(current);
    final block = await node.readAcceptanceHeader(acceptingBlock);
    _requireCurrent(current);
    final view = await node.readSinkBlueScore();
    _requireCurrent(current);
    final anchor = parseAnchor(
      acceptingBlock: acceptingBlock,
      blockResponse: block,
      sinkResponse: view,
    );
    final chain = await node.readAcceptanceWindow(
      anchor.selectedParent,
      anchor.confirmationTrim,
    );
    _requireCurrent(current);
    final result = verifyWindow(txid: txid, anchor: anchor, response: chain);
    // Fail closed on reorganization during a multi-read. A new block on top
    // is fine only if the exact acceptor remains on the selected chain.
    final reread = await node.readAcceptanceHeader(acceptingBlock);
    _requireCurrent(current);
    final after = parseAnchor(
      acceptingBlock: acceptingBlock,
      blockResponse: reread,
      sinkResponse: view,
    );
    if (after.selectedParent != anchor.selectedParent ||
        after.daaScore != anchor.daaScore ||
        after.blueScore != anchor.blueScore) {
      throw const FormatException('The TN10 acceptance view changed.');
    }
    return result;
  }

  static GenesisZeroChainAnchor parseAnchor({
    required String acceptingBlock,
    required Map<String, Object?> blockResponse,
    required Map<String, Object?> sinkResponse,
  }) {
    final body = blockResponse['block'];
    final header = body is Map ? body['header'] : null;
    final verbose = body is Map ? body['verboseData'] : null;
    final parent = verbose is Map ? verbose['selectedParentHash'] : null;
    if (!GenesisZeroTn10Source.validId(acceptingBlock) ||
        verbose is! Map ||
        verbose['hash'] != acceptingBlock ||
        verbose['isChainBlock'] != true ||
        verbose['isHeaderOnly'] != false ||
        header is! Map ||
        parent is! String ||
        !GenesisZeroTn10Source.validId(parent) ||
        parent == acceptingBlock) {
      throw const FormatException(
        'The accepting block is not proven on the TN10 selected chain.',
      );
    }
    final blue = _uint(header['blueScore']);
    final daa = _uint(header['daaScore']);
    final sink = _uint(sinkResponse['blueScore']);
    final trim = sink - blue - BigInt.one;
    if (blue != _uint(verbose['blueScore']) ||
        blue <= BigInt.zero ||
        daa <= BigInt.zero ||
        trim <= BigInt.zero ||
        trim > BigInt.from(9007199254740991)) {
      throw const FormatException(
        'TN10 acceptance is too recent or its view is inconsistent.',
      );
    }
    return GenesisZeroChainAnchor._(
      acceptingBlock,
      parent,
      blue,
      daa,
      trim.toInt(),
    );
  }

  static GenesisZeroAcceptance verifyWindow({
    required String txid,
    required GenesisZeroChainAnchor anchor,
    required Map<String, Object?> response,
  }) {
    final removed = response['removedChainBlockHashes'];
    final added = response['addedChainBlockHashes'];
    final accepted = response['acceptedTransactionIds'];
    if (!GenesisZeroTn10Source.validId(txid) ||
        removed is! List ||
        removed.isNotEmpty ||
        added is! List ||
        added.isEmpty ||
        added.first != anchor.acceptingBlock ||
        accepted is! List ||
        accepted.isEmpty ||
        accepted.length != added.length) {
      throw const FormatException(
        'TN10 returned a different selected-chain window.',
      );
    }
    final row = accepted.first;
    final ids = row is Map ? row['acceptedTransactionIds'] : null;
    if (row is! Map ||
        row['acceptingBlockHash'] != anchor.acceptingBlock ||
        ids is! List ||
        ids.isEmpty ||
        ids.length > 4096 ||
        ids.any((id) => id is! String || !GenesisZeroTn10Source.validId(id)) ||
        ids.toSet().length != ids.length ||
        !ids.contains(txid)) {
      throw const FormatException(
        'TN10 did not confirm the transaction in the accepting block.',
      );
    }
    return GenesisZeroAcceptance._(
      txid,
      anchor.acceptingBlock,
      anchor.daaScore,
    );
  }

  static BigInt _uint(Object? raw) {
    if ((raw is! int && raw is! String) ||
        !RegExp(r'^(?:0|[1-9][0-9]{0,19})$').hasMatch(raw.toString())) {
      throw const FormatException('TN10 returned an invalid score.');
    }
    final n = BigInt.parse(raw.toString());
    if (n >= BigInt.one << 64) {
      throw const FormatException('TN10 returned an invalid score.');
    }
    return n;
  }

  static void _requireCurrent(bool Function() current) {
    if (!current()) throw const FormatException('The TN10 view changed.');
  }
}

final class GenesisZeroChainAnchor {
  const GenesisZeroChainAnchor._(
    this.acceptingBlock,
    this.selectedParent,
    this.blueScore,
    this.daaScore,
    this.confirmationTrim,
  );
  final String acceptingBlock, selectedParent;
  final BigInt blueScore, daaScore;
  final int confirmationTrim;
}

final class GenesisZeroAcceptance {
  const GenesisZeroAcceptance._(
    this.transactionId,
    this.blockHash,
    this.daaScore,
  );
  final String transactionId, blockHash;
  final BigInt daaScore;
}

final class GenesisZeroPublicCell {
  GenesisZeroPublicCell({
    required this.txid,
    required this.index,
    required this.covenant,
    required this.script,
    required this.sompi,
  }) {
    final scriptHash = RegExp(r'^aa20([0-9a-f]{64})87$').firstMatch(script);
    if (!GenesisZeroTn10Source.validId(txid) ||
        !GenesisZeroTn10Source.validId(covenant) ||
        index < 0 ||
        index > 0xffffffff ||
        sompi <= BigInt.zero ||
        sompi >= BigInt.one << 64 ||
        scriptHash == null) {
      throw const FormatException('Invalid Genesis Zero candidate cell.');
    }
    address = kaspaScriptHashAddress(scriptHash[1]!, prefix: 'kaspatest');
  }

  final String txid, covenant, script;
  final int index;
  final BigInt sompi;
  late final String address;
}
