import 'dart:convert';

import 'genesis_zero_identity.dart';
import 'genesis_zero_mint_policy_display.dart';
import 'genesis_zero_tn10_source.dart';

/// Read-only launch lookup by BIND txid. TN10 history can locate a candidate,
/// but cannot authorize a mint or a trade. A separate verifier must rebuild
/// the committed programs, prove acceptance and resolve the live cells.
final class GenesisZeroCollectionSource {
  const GenesisZeroCollectionSource(this.history);

  final GenesisZeroTn10Source history;

  static const _initHead = '{"t":"genesis0/collection/deploy"}';
  static const _bindHead = '{"t":"genesis0/collection/publish"}';
  static const _stakeHead = '{"t":"genesis0/collection/publish/staking"}';
  static final _p2sh = RegExp(r'^aa20([0-9a-f]{64})87$');
  static final _initText = RegExp(r'^([1-9][0-9]{0,8}) (.+)$');
  static final _labelControl = RegExp(
    r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]',
  );

  Future<GenesisZeroLaunchCandidate> lookupCollection(
    String collectionId, {
    required void Function() check,
    void Function(int page)? progress,
  }) async {
    final bind = await history.findCollectionBind(
      collectionId,
      check: check,
      progress: progress,
    );
    check();
    if (bind == null) {
      throw const FormatException(
        'Publication not found in the TN10 history checked. Retry or use the BIND transaction ID.',
      );
    }
    return lookup(bind, expectedCollection: collectionId);
  }

  Future<GenesisZeroLaunchCandidate> lookup(
    String bindId, {
    String? expectedCollection,
  }) async {
    final bind = await history.readTransaction(bindId);
    if (bind['is_accepted'] != true) {
      throw const FormatException(
        'The indexer does not report this BIND as accepted.',
      );
    }
    final payload = bind['payload'] as String;
    final plain = GenesisZeroIdentity.hex(ascii.encode(_bindHead));
    final staking = GenesisZeroIdentity.hex(ascii.encode(_stakeHead));
    final String prefix;
    final bool hasStaking;
    if (payload.startsWith(plain)) {
      prefix = plain;
      hasStaking = false;
    } else if (payload.startsWith(staking)) {
      prefix = staking;
      hasStaking = true;
    } else {
      throw const FormatException(
        'Enter a Genesis Zero collection BIND transaction ID.',
      );
    }
    if (payload.length <= prefix.length + 64 || payload.length > 500000) {
      throw const FormatException('The BIND record projection is incomplete.');
    }
    final bindBytes = GenesisZeroIdentity.bytes(payload);
    final declaredRecordHash = payload.substring(
      prefix.length,
      prefix.length + 64,
    );
    if (bindBytes.isEmpty || !declaredRecordHash.contains(RegExp('[1-9a-f]'))) {
      throw const FormatException('Invalid BIND record commitment.');
    }
    final bindInputs = _rows(bind['inputs']);
    if (bindInputs.length < (hasStaking ? 3 : 2)) {
      throw const FormatException(
        'The BIND transaction is missing its inputs.',
      );
    }
    final (initId, initIndex) = _outpoint(bindInputs.first);
    if (initId == bindId || initIndex != 0) {
      throw const FormatException('BIND does not spend INIT output 0.');
    }
    final init = await history.readTransaction(initId);
    if (init['is_accepted'] != true) {
      throw const FormatException(
        'The indexer does not report INIT as accepted.',
      );
    }
    final initInputs = _rows(init['inputs']);
    final initOutputs = _rows(init['outputs']);
    if (initInputs.length != 1 ||
        initOutputs.length != 2 ||
        initInputs.first['covenant_id'] != null) {
      throw const FormatException('Unsupported collection INIT shape.');
    }
    final (fundingId, fundingIndex) = _outpoint(initInputs.single);
    if (fundingId == initId ||
        fundingId == bindId ||
        initOutputs[1]['covenant_id'] != null ||
        _uint(initOutputs[1]['index'], 1) != 1) {
      throw const FormatException('Invalid Genesis Zero INIT output layout.');
    }
    final root = initOutputs.first;
    final script = root['script_public_key'];
    final match = script is String ? _p2sh.firstMatch(script) : null;
    final amount = _readAmount(root['amount']);
    if (match == null ||
        _uint(root['index'], 0) != 0 ||
        _uint(root['covenant_authorizing_input'], 0) != 0 ||
        (root['script_public_key_version'] != null &&
            _uint(root['script_public_key_version'], 0) != 0)) {
      throw const FormatException('Invalid Genesis Zero INIT root output.');
    }
    final collection = GenesisZeroIdentity.collectionId(
      outpointTxid: fundingId,
      outpointIndex: fundingIndex,
      initialSompi: amount,
      rootHash: match[1]!,
    );
    if (root['covenant_id'] != collection) {
      throw const FormatException(
        'The INIT covenant ID does not match the derived collection ID.',
      );
    }
    if (expectedCollection != null && collection != expectedCollection) {
      throw const FormatException(
        'The BIND does not belong to the requested collection.',
      );
    }
    final bindOutputs = _rows(bind['outputs']);
    var carried = 0;
    for (var i = 0; i < bindOutputs.length; i++) {
      final output = bindOutputs[i];
      if (_uint(output['index'], 255) != i) {
        throw const FormatException(
          'The BIND output index does not match its position.',
        );
      }
      if (output['covenant_id'] == collection) {
        final spk = output['script_public_key'];
        if (_uint(output['covenant_authorizing_input'], 0) != 0 ||
            spk is! String ||
            !_p2sh.hasMatch(spk) ||
            (output['script_public_key_version'] != null &&
                _uint(output['script_public_key_version'], 0) != 0)) {
          throw const FormatException(
            'A BIND continuation has a different authorizer or script.',
          );
        }
        _readAmount(output['amount']);
        carried++;
      }
    }
    if (carried < 2 || bindOutputs.first['covenant_id'] != collection) {
      throw const FormatException(
        'BIND does not report a counter and a record under this collection ID.',
      );
    }
    final initPayload = init['payload'] as String;
    if (initPayload.length < 74 || initPayload.length > 472) {
      throw const FormatException('Invalid Genesis Zero INIT declaration.');
    }
    final declared = utf8.decode(GenesisZeroIdentity.bytes(initPayload));
    final label = declared.startsWith(_initHead)
        ? _initText.firstMatch(declared.substring(_initHead.length))
        : null;
    if (label == null ||
        _labelControl.hasMatch(label[2]!) ||
        label[2]!.trim() != label[2]) {
      throw const FormatException('Unsupported Genesis Zero INIT declaration.');
    }
    final capacity = int.parse(label[1]!);
    if (capacity > 100000000) {
      throw const FormatException(
        'Invalid declared Genesis Zero collection size.',
      );
    }
    return GenesisZeroLaunchCandidate._(
      bindId: bindId,
      initId: initId,
      collectionId: collection,
      declaredName: label[2]!,
      declaredCapacity: capacity,
      declaredRecordHash: declaredRecordHash,
      mintPolicy: GenesisZeroMintPolicyDisplay.read(
        bindBytes,
        stakingHead: hasStaking,
      ),
      bindAcceptingBlockHint: _acceptingHint(bind),
      initAcceptingBlockHint: _acceptingHint(init),
    );
  }

  static String? _acceptingHint(Map<String, Object?> row) {
    final block = row['accepting_block_hash'];
    return block is String && GenesisZeroTn10Source.validId(block)
        ? block
        : null;
  }

  static List<Map> _rows(Object? raw) {
    if (raw is! List ||
        raw.isEmpty ||
        raw.length > 256 ||
        raw.any((row) => row is! Map)) {
      throw const FormatException(
        'Missing or oversized Genesis Zero transaction history.',
      );
    }
    return raw.cast<Map>();
  }

  static (String, int) _outpoint(Map input) {
    final id = input['previous_outpoint_hash'];
    final index = _uint(input['previous_outpoint_index'], 0xffffffff);
    if (id is! String || !GenesisZeroTn10Source.validId(id) || index == null) {
      throw const FormatException('Invalid Genesis Zero predecessor.');
    }
    return (id, index);
  }

  static int? _uint(Object? raw, int ceiling) {
    if (raw is! int && raw is! String) return null;
    final text = raw.toString();
    if (!RegExp(r'^(?:0|[1-9][0-9]{0,9})$').hasMatch(text)) return null;
    final n = int.parse(text);
    return n <= ceiling ? n : null;
  }

  static BigInt _readAmount(Object? raw) {
    if ((raw is! int && raw is! String) ||
        !RegExp(r'^[1-9][0-9]{0,19}$').hasMatch(raw.toString())) {
      throw const FormatException('Invalid Genesis Zero amount.');
    }
    final n = BigInt.parse(raw.toString());
    if (n >= BigInt.one << 64) {
      throw const FormatException('Invalid Genesis Zero amount.');
    }
    return n;
  }
}

/// The collection ID is derived; name and capacity are still declarations.
/// This object is intentionally not accepted by wallet signing code.
final class GenesisZeroLaunchCandidate {
  const GenesisZeroLaunchCandidate._({
    required this.bindId,
    required this.initId,
    required this.collectionId,
    required this.declaredName,
    required this.declaredCapacity,
    required this.declaredRecordHash,
    required this.mintPolicy,
    required this.bindAcceptingBlockHint,
    required this.initAcceptingBlockHint,
  });
  final GenesisZeroMintPolicyDisplay mintPolicy;

  final String bindId, initId, collectionId, declaredName, declaredRecordHash;
  final int declaredCapacity;
  final String? bindAcceptingBlockHint, initAcceptingBlockHint;
}
