import '../kaspa_address.dart';
import 'genesis_zero_identity.dart';
import 'genesis_zero_payload.dart';
import 'genesis_zero_tn10_source.dart';

/// A wallet-specific output locator and display identity. This is not a
/// signing input or proof that the output is unspent. The gallery checks it
/// against TN10 and the checkout still proves its collection and program.
final class GenesisZeroGalleryItem {
  const GenesisZeroGalleryItem._(
    this.txid,
    this.index,
    this.slot,
    this.collection,
    this.script,
    this.amount,
    this.mint,
  );
  final String txid, collection, script;
  final int index, slot;
  final BigInt amount;
  final bool mint;
  String get address =>
      kaspaScriptHashAddress(script.substring(4, 68), prefix: 'kaspatest');
  String get key => '$txid:$index';

  static List<GenesisZeroGalleryItem> inTransaction(Map row, String owner) {
    final txid = row['transaction_id'],
        payload = row['payload'],
        outputs = row['outputs'];
    if (row['is_accepted'] != true ||
        row['version'] != 1 ||
        txid is! String ||
        !GenesisZeroTn10Source.validId(txid) ||
        payload is! String ||
        payload.length > 500000 ||
        outputs is! List ||
        outputs.length > 128)
      return const [];
    final type = GenesisZeroPayload.read(payload)?.tag;
    if (type == null ||
        !(type.startsWith('genesis0/nft/') ||
            type.startsWith('genesis0/offer/')))
      return const [];
    final isMint = type.startsWith('genesis0/nft/mint');
    if (type.startsWith('genesis0/nft/list')) return const [];
    final result = <GenesisZeroGalleryItem>[];
    for (final width in [3776, 8576, 8960]) {
      if (payload.length < width * 2) continue;
      final stateHex = payload.substring(payload.length - width * 2);
      if (!stateHex.startsWith('20$owner')) continue;
      final state = GenesisZeroPayload.tokenState(stateHex, width);
      final slot = state?.slot;
      if (state == null ||
          state.owner != owner ||
          slot == null ||
          slot >= 100000000 ||
          state.staked ||
          GenesisZeroIdentity.programHash(state.program) != state.templateHash)
        continue;
      final claim = isMint
          ? GenesisZeroPayload.mintClaim(payload, width)
          : null;
      final script = GenesisZeroIdentity.itemScript(stateHex);
      for (final (i, output) in outputs.indexed) {
        if (output is! Map ||
            output['index'] != i ||
            output['script_public_key'] != script ||
            (output['script_public_key_version'] != null &&
                output['script_public_key_version'] != 0))
          continue;
        final collection = output['covenant_id'];
        final amount = BigInt.tryParse('${output['amount']}');
        if (collection is! String ||
            !GenesisZeroTn10Source.validId(collection) ||
            amount == null ||
            amount <= BigInt.zero ||
            amount >= (BigInt.one << 64))
          continue;
        if (isMint &&
            (claim == null ||
                claim.isTicket ||
                claim.certificate !=
                    GenesisZeroIdentity.slotCertificate(collection, slot)))
          continue;
        result.add(
          GenesisZeroGalleryItem._(
            txid,
            i,
            slot,
            collection,
            script,
            amount,
            isMint,
          ),
        );
      }
    }
    return result;
  }

  bool matchesLive(Map row) {
    final out = row['outpoint'], coin = row['utxoEntry'];
    return row['address'] == address &&
        out is Map &&
        coin is Map &&
        out['transactionId'] == txid &&
        out['index'] == index &&
        coin['isCoinbase'] == false &&
        coin['covenantId'] == collection &&
        coin['scriptPublicKey'] == '0000$script' &&
        '${coin['amount']}' == '$amount';
  }
}
