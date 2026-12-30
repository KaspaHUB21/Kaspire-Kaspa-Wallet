import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/services/encrypted_store.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_submission_journal.dart';

void main() {
  final sender = kaspaAddressFromOwnerId('12' * 32, prefix: 'kaspatest');
  final txid = '34' * 32;
  final tx = jsonEncode({
    'id': txid,
    'version': 1,
    'payload': '7b7d',
    'inputs': [{}],
    'outputs': [{}],
  });
  late _Store store;
  late GenesisZeroSubmissionJournal journal;
  setUp(() {
    store = _Store();
    journal = GenesisZeroSubmissionJournal(sender, store: store);
  });
  Future<void> prepare() =>
      journal.saveApproved(txid: txid, signedBody: tx, current: () => true);

  test('saves before broadcast and will not resend after an ambiguous acknowledgement', () async {
    await prepare();
    var submits = 0;
    await expectLater(
      journal.dispatch(
        txid: txid,
        current: () => true,
        preflight: (saved) async {
          expect(saved.signedBody, tx);
        },
        submit: (saved) async {
          submits++;
          expect(
            (await journal.read())!.state,
            GenesisZeroSubmissionState.uncertain,
          );
          throw StateError('unconfirmed transport outcome');
        },
      ),
      throwsStateError,
    );
    final reopened = GenesisZeroSubmissionJournal(sender, store: store);
    expect((await reopened.read())!.signedBody, tx);
    await expectLater(
      reopened.dispatch(
        txid: txid,
        current: () => true,
        preflight: (_) async {},
        submit: (_) async {
          submits++;
          return txid;
        },
      ),
      throwsStateError,
    );
    await expectLater(prepare(), throwsStateError);
    expect(submits, 1);
  });

  test(
    'no dispatch on stale selection, failed preflight or failed durable write',
    () async {
      await prepare();
      var submits = 0;
      Future<String> send(GenesisZeroSavedSubmission _) async {
        submits++;
        return txid;
      }

      await expectLater(
        journal.dispatch(
          txid: txid,
          current: () => false,
          preflight: (_) async {},
          submit: send,
        ),
        throwsStateError,
      );
      await expectLater(
        journal.dispatch(
          txid: txid,
          current: () => true,
          preflight: (_) async {
            throw StateError('fee moved');
          },
          submit: send,
        ),
        throwsStateError,
      );
      store.dropWrites = true;
      await expectLater(
        journal.dispatch(
          txid: txid,
          current: () => true,
          preflight: (_) async {},
          submit: send,
        ),
        throwsStateError,
      );
      expect(submits, 0);
      expect(
        (await journal.read())!.state,
        GenesisZeroSubmissionState.prepared,
      );
    },
  );

  test('only an exact node acknowledgement advances the journal', () async {
    await prepare();
    await journal.dispatch(
      txid: txid,
      current: () => true,
      preflight: (_) async {},
      submit: (_) async => txid,
    );
    expect(
      (await journal.read())!.state,
      GenesisZeroSubmissionState.acknowledged,
    );
  });
}

class _Store implements EncryptedStore {
  bool dropWrites = false;
  final _items = <String, String>{};

  @override
  Future<String?> read(String key) async => _items[key];
  @override
  Future<void> write(String key, String value) async {
    if (!dropWrites) _items[key] = value;
  }

  @override
  Future<void> delete(String key) async {
    _items.remove(key);
  }
}
