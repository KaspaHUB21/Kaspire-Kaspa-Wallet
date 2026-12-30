import 'dart:io';

import '../lib/src/services/genesis_zero_market_clock.dart';

/// No wallet, signer, or transaction payload is used for this check.
Future<void> main() async {
  final clock = await GenesisZeroMarketClock.connect();
  try {
    final before = await clock.read(current: () => true);
    final after = await clock.read(current: () => true);
    if (!before.stillHolds(after, lockTime: before.lowDaa - 15)) {
      throw StateError('TN10 clock was not stable across two reads.');
    }
    stdout.writeln(
      'Two distinct TN10 peers corroborate the Dutch price clock '
      '(${before.difference} DAA apart). No transaction created or submitted.',
    );
  } finally {
    await clock.close();
  }
}
