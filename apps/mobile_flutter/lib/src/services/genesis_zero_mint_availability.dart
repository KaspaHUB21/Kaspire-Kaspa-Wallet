import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_collection_source.dart';
import 'genesis_zero_mint_counters.dart';
import 'genesis_zero_mint_costs.dart';
import 'genesis_zero_programs.dart';
import 'genesis_zero_tn10_source.dart';
import 'ots_tn10_rpc.dart';

enum GenesisZeroMintState { checking, open, soldOut, unsupported, unavailable }

final class GenesisZeroMintAvailability {
  const GenesisZeroMintAvailability(this.state, this.message, {this.terms});
  final GenesisZeroMintState state;
  final String message;
  final GenesisZeroMintTerms? terms;

  static GenesisZeroMintAvailability? forDeclaredPolicy(
    GenesisZeroLaunchCandidate c,
  ) {
    final note = c.mintPolicy.restriction;
    return note == null
        ? null
        : GenesisZeroMintAvailability(GenesisZeroMintState.unsupported, note);
  }

  static GenesisZeroMintAvailability counters(GenesisZeroMintCounters rows) {
    if (rows.unknown != 0)
      return const GenesisZeroMintAvailability(
        GenesisZeroMintState.unavailable,
        'Mint status unavailable: not all counters are verified.',
      );
    if (rows.left == 0)
      return const GenesisZeroMintAvailability(
        GenesisZeroMintState.soldOut,
        'Fully minted',
      );
    return GenesisZeroMintAvailability(
      GenesisZeroMintState.open,
      'Mint available · ${rows.left} slots left',
    );
  }
}

/// One verified public preview used by the catalog and its detail view.
/// A failed RPC, spent record or missing counter never means sold out.
final class GenesisZeroMintAvailabilityReader {
  GenesisZeroMintAvailabilityReader(this.source);
  final GenesisZeroTn10Source source;
  final _memo =
      <
        String,
        ({DateTime expires, Future<GenesisZeroMintAvailability> value})
      >{};
  void clear() => _memo.clear();

  Future<GenesisZeroMintAvailability> read(
    GenesisZeroLaunchCandidate c, {
    required bool Function() current,
  }) {
    final known = GenesisZeroMintAvailability.forDeclaredPolicy(c);
    if (known != null) return Future.value(known);
    final old = _memo[c.bindId];
    if (old != null && old.expires.isAfter(DateTime.now())) return old.value;
    final result = _read(c, current);
    if (_memo.length >= 24) _memo.remove(_memo.keys.first);
    _memo[c.bindId] = (
      expires: DateTime.now().add(const Duration(seconds: 60)),
      value: result,
    );
    return result;
  }

  Future<GenesisZeroMintAvailability> _read(
    GenesisZeroLaunchCandidate c,
    bool Function() current,
  ) async {
    const unavailable = GenesisZeroMintAvailability(
      GenesisZeroMintState.unavailable,
      'Mint status could not be verified. Refresh to try again.',
    );
    try {
      if (!current()) return unavailable;
      final record = await GenesisZeroPrograms.queueReveal(
        () => GenesisZeroPrograms(source).verifyOpen(c, current: current),
      );
      if (!current()) return unavailable;
      final lanes = record.mintLanes;
      if (lanes.isEmpty)
        return const GenesisZeroMintAvailability(
          GenesisZeroMintState.unsupported,
          'This collection has no supported open mint counters.',
        );
      final node = await OtsTn10Rpc.connect();
      try {
        final rows = await node.loadCandidateUtxos(
          lanes.map((l) => l.address).toSet(),
        );
        if (!current()) return unavailable;
        final report = GenesisZeroMintCounters.read(
          c.collectionId,
          lanes,
          rows,
        );
        final response = GenesisZeroMintAvailability.counters(report);
        if (response.state != GenesisZeroMintState.open) return response;
        final live = await GenesisZeroChainReadback(node).matchesLiveCell(
          cell: GenesisZeroPublicCell(
            txid: c.bindId,
            index: record.index,
            covenant: c.collectionId,
            script: record.bareScript,
            sompi: record.sompi,
          ),
          current: current,
        );
        return live && current()
            ? GenesisZeroMintAvailability(
                response.state,
                response.message,
                terms: record.mintTerms,
              )
            : unavailable;
      } finally {
        await node.close();
      }
    } catch (_) {
      return unavailable;
    }
  }
}
