import 'dart:convert';
import 'dart:typed_data';

import 'package:pointycastle/digests/blake2b.dart';

import 'genesis_zero_payload.dart';

/// Wire identities used by Genesis Zero, using the existing Blake2b
/// implementation. Recomputing a record's ID does not authenticate its launch.
final class GenesisZeroIdentity {
  const GenesisZeroIdentity._();
  static final _badHex = RegExp(r'[^0-9a-f]');

  static String collectionId({
    required String outpointTxid,
    required int outpointIndex,
    required BigInt initialSompi,
    required String rootHash,
  }) {
    final script = bytes('aa20' + rootHash + '87');
    final txid = bytes(outpointTxid);
    if (script.length != 35 ||
        txid.length != 32 ||
        initialSompi <= BigInt.zero) {
      throw const FormatException('Invalid Genesis Zero launch fields.');
    }
    return _hash([
      ...txid,
      ..._le(BigInt.from(outpointIndex), 4),
      ..._le(BigInt.one, 8),
      ...List.filled(4, 0),
      ..._le(initialSompi, 8),
      0,
      0,
      ..._le(BigInt.from(script.length), 8),
      ...script,
    ], key: ascii.encode('CovenantID'));
  }

  static String slotCertificate(String collectionId, int slot) {
    final id = bytes(collectionId);
    if (id.length != 32) throw const FormatException('Invalid collection ID.');
    return _hash([
      ...ascii.encode('genesis0-slot'),
      ...id,
      ..._le(BigInt.from(slot), 4),
    ]);
  }

  static String itemScript(String stateHex) =>
      'aa20' + _hash(bytes(stateHex)) + '87';

  static String scriptHash(String bareScript) =>
      _hash(bytes('0000' + bareScript));

  static String programHash(String hex) => _hash(bytes(hex));

  /// Confirms three exact bindings for a candidate. The caller must still
  /// verify the launch, acceptance, counter lineage and current unspent coin.
  static bool matchesMintClaim({
    required GenesisZeroMintClaim claim,
    required String stateHex,
    required int authenticatedWidth,
    required String collectionId,
    required String expectedTemplate,
    required String actualItemScript,
  }) {
    final item = GenesisZeroPayload.tokenState(stateHex, authenticatedWidth);
    final slot = item?.slot;
    return item != null &&
        slot != null &&
        item.owner == claim.state.owner &&
        item.salt == claim.state.salt &&
        item.program == claim.state.program &&
        item.templateHash == expectedTemplate &&
        claim.state.templateHash == expectedTemplate &&
        item.staked == claim.state.staked &&
        claim.certificate == slotCertificate(collectionId, slot) &&
        itemScript(stateHex) == actualItemScript;
  }

  static Uint8List bytes(String hex) {
    if (hex.length.isOdd || hex.length > 500000 || _badHex.hasMatch(hex)) {
      throw const FormatException('Invalid Genesis Zero byte field.');
    }
    return Uint8List.fromList(
      List.generate(
        hex.length ~/ 2,
        (i) => int.parse(hex.substring(i * 2, i * 2 + 2), radix: 16),
      ),
    );
  }

  static String hex(Iterable<int> bytes) =>
      bytes.map((v) => v.toRadixString(16).padLeft(2, '0')).join();

  static String _hash(List<int> data, {List<int>? key}) => hex(
    Blake2bDigest(
      digestSize: 32,
      key: key == null ? null : Uint8List.fromList(key),
    ).process(Uint8List.fromList(data)),
  );

  static List<int> _le(BigInt n, int size) {
    if (n < BigInt.zero || n >= (BigInt.one << (8 * size))) {
      throw const FormatException(
        'Genesis Zero little-endian field is out of range.',
      );
    }
    return List.generate(
      size,
      (i) => ((n >> (8 * i)) & BigInt.from(255)).toInt(),
    );
  }
}
