import 'dart:convert';
import 'dart:typed_data';

/// A read-only description. A missing restriction does not grant mint
/// authority: the existing SDK + live-UTXO review is still mandatory.
enum GenesisZeroMintPolicyDisplay {
  openLanes(null),
  staking('Staking mint is not supported in this build.'),
  ticket('Ticket mint is not supported in this build.'),
  gated('This collection requires a mint gate not supported in this build.'),
  singleCounter(null),
  other('This collection uses a mint variant not supported in this build.'),
  unknown('Mint policy could not be read. No transaction will be prepared.');

  const GenesisZeroMintPolicyDisplay(this.restriction);
  final String? restriction;

  static GenesisZeroMintPolicyDisplay read(
    Uint8List bytes, {
    required bool stakingHead,
  }) {
    if (stakingHead) return staking;
    const marker = '{"t":"genesis0/collection/record"}';
    const structure = '{"t":"genesis0-structure"}';
    final raw = latin1.decode(bytes);
    final at = raw.indexOf(marker);
    if (at < 0) return unknown;
    final start = at + marker.length;
    final end = raw.indexOf(structure, start);
    if (end <= start || end - start > 15500) return unknown;
    try {
      final record = jsonDecode(
        utf8.decode(Uint8List.sublistView(bytes, start, end)),
      );
      if (record is! Map) return unknown;
      final family = record['family_terms'], lane = record['lanes'];
      final flavor = family is Map ? family['flavor'] : null;
      if (flavor == 'TICKET' ||
          flavor == 'SOULBOUND_TICKET' ||
          record['ticket_content'] != null)
        return ticket;
      if (record['staking_pool'] != null) return staking;
      if (record['mint_gates'] != null) return gated;
      if (flavor != 'STANDARD' || record['token_program'] != 'family')
        return other;
      if (lane == null) {
        final reveal = record['reveal'];
        return reveal is Map &&
                reveal['mode'] == 'per-mint' &&
                reveal['version'] == 'genesis0-reveal'
            ? singleCounter
            : other;
      }
      if (lane is! Map ||
          lane['L'] is! int ||
          (lane['L'] as int) < 2 ||
          (lane['L'] as int) > 64) {
        return unknown;
      }
      return openLanes;
    } catch (_) {
      return unknown;
    }
  }
}
