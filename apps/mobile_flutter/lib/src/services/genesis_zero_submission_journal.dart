import 'dart:convert';

import '../kaspa_address.dart';
import 'encrypted_store.dart';
import 'genesis_zero_chain_readback.dart';
import 'genesis_zero_review.dart';

/// One bound TN10 submission at a time per wallet. Pending entries are
/// never sent automatically. This service is not called by the inspector.
final class GenesisZeroSubmissionJournal {
  GenesisZeroSubmissionJournal(
    this.sender, {
    EncryptedStore store = const KeystoreEncryptedStore(),
  }) : _store = store,
       _key = _keyFor(sender);

  final String sender, _key;
  final EncryptedStore _store;
  static final _id = RegExp(r'^[0-9a-f]{64}$');
  static final _busy = <String>{};

  static String _keyFor(String sender) {
    final key = kaspaOwnerIdFromAddress(sender);
    if (!sender.startsWith('kaspatest:') || !_id.hasMatch(key)) {
      throw const FormatException(
        'Genesis Zero requires a TN10 Schnorr account.',
      );
    }
    return 'genesis_zero_tn10_pending_v1_$key';
  }

  Future<T> _exclusive<T>(Future<T> Function() work) async {
    if (!_busy.add(_key))
      throw StateError('A Genesis Zero submission is busy.');
    try {
      return await work();
    } finally {
      _busy.remove(_key);
    }
  }

  Future<GenesisZeroSavedSubmission?> read() async {
    final value = await _store.read(_key);
    if (value == null) return null;
    if (value.length > 700000)
      throw const FormatException('The saved Genesis Zero payment is invalid.');
    final row = jsonDecode(value);
    if (row is! Map ||
        row['sender'] != sender ||
        row['network'] != GenesisZeroReview.network ||
        row['txid'] is! String ||
        row['signedBody'] is! String ||
        row['state'] is! String) {
      throw const FormatException('The saved Genesis Zero payment is invalid.');
    }
    final state = GenesisZeroSubmissionState.values.byName(
      row['state'] as String,
    );
    _checkBody(row['txid'] as String, row['signedBody'] as String);
    return GenesisZeroSavedSubmission._(
      row['txid'] as String,
      row['signedBody'] as String,
      state,
    );
  }

  Future<void> saveApproved({
    required String txid,
    required String signedBody,
    required bool Function() current,
  }) => _exclusive(() async {
    _checkBody(txid, signedBody);
    if (!current() || await read() != null || !current()) {
      throw StateError(
        'The selected wallet changed or has a pending Genesis Zero payment.',
      );
    }
    await _write(
      GenesisZeroSavedSubmission._(
        txid,
        signedBody,
        GenesisZeroSubmissionState.prepared,
      ),
    );
  });

  /// Requires explicit submission by the caller and its route-specific native
  /// preflight. Unknown transport outcome leaves the exact body in state
  /// uncertain; a restart or another tap cannot resume or replace it blindly.
  Future<void> dispatch({
    required String txid,
    required bool Function() current,
    required Future<void> Function(GenesisZeroSavedSubmission) preflight,
    required Future<String> Function(GenesisZeroSavedSubmission) submit,
  }) => _exclusive(() async {
    final saved = await read();
    if (!current() ||
        saved == null ||
        saved.txid != txid ||
        saved.state != GenesisZeroSubmissionState.prepared) {
      throw StateError(
        'Original Genesis Zero submission is not ready to send.',
      );
    }
    await preflight(saved);
    if (!current())
      throw StateError('The selected wallet changed before submission.');
    final pending = GenesisZeroSavedSubmission._(
      saved.txid,
      saved.signedBody,
      GenesisZeroSubmissionState.uncertain,
    );
    await _write(pending);
    if (!current())
      throw StateError('The selected wallet changed before submission.');
    final acknowledged = await submit(pending);
    if (acknowledged != txid)
      throw StateError('TN10 did not acknowledge the exact saved transaction.');
    await _write(
      GenesisZeroSavedSubmission._(
        saved.txid,
        saved.signedBody,
        GenesisZeroSubmissionState.acknowledged,
      ),
    );
  });

  /// Current selected-chain acceptance, not absence from an indexer or mempool.
  Future<bool> clearConfirmed(GenesisZeroAcceptance proved) =>
      _exclusive(() async {
        final entry = await read();
        if (entry == null ||
            entry.txid != proved.transactionId ||
            entry.state == GenesisZeroSubmissionState.prepared) {
          return false;
        }
        await _store.delete(_key);
        return true;
      });

  /// A prepared entry has never reached the transport: dispatch durably
  /// changes it to uncertain first. Clearing an uncertain entry is forbidden.
  Future<bool> discardUnsent(String txid) => _exclusive(() async {
    final entry = await read();
    if (entry == null ||
        entry.txid != txid ||
        entry.state != GenesisZeroSubmissionState.prepared) {
      return false;
    }
    await _store.delete(_key);
    return true;
  });

  Future<void> _write(GenesisZeroSavedSubmission entry) async {
    final serialized = jsonEncode({
      'sender': sender,
      'network': GenesisZeroReview.network,
      'txid': entry.txid,
      'signedBody': entry.signedBody,
      'state': entry.state.name,
    });
    await _store.write(_key, serialized);
    if (await _store.read(_key) != serialized)
      throw StateError('Could not verify the saved Genesis Zero payment.');
  }

  static void _checkBody(String txid, String value) {
    if (!_id.hasMatch(txid) || value.isEmpty || value.length > 512 * 1024) {
      throw const FormatException('Invalid Genesis Zero signed body.');
    }
    final body = jsonDecode(value);
    if (body is! Map ||
        body['version'] != 1 ||
        body['inputs'] is! List ||
        (body['inputs'] as List).isEmpty ||
        (body['inputs'] as List).length > 32 ||
        body['outputs'] is! List ||
        (body['outputs'] as List).isEmpty ||
        body['payload'] is! String ||
        body['id'] != null && body['id'] != txid) {
      throw const FormatException('Invalid Genesis Zero signed body.');
    }
  }
}

enum GenesisZeroSubmissionState { prepared, uncertain, acknowledged }

final class GenesisZeroSavedSubmission {
  const GenesisZeroSavedSubmission._(this.txid, this.signedBody, this.state);
  final String txid, signedBody;
  final GenesisZeroSubmissionState state;
}
