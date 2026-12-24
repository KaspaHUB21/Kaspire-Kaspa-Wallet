import 'signer_service.dart';
import 'swapdusk.dart';

class SwapKasFundingFailure implements Exception {
  const SwapKasFundingFailure({required this.relayInvoked});
  final bool relayInvoked;
}

/// A legacy KAS attempt with no stored ID cannot have reached broadcast:
/// build 293 committed and verified that ID in the journal before the POST.
/// ZKAS signs and broadcasts inside its engine, so it cannot use this rule.
bool swapKasAttemptCanReopen(SwapOrder order, SwapJson row, SwapJson status) =>
    order.source == SwapCoin.kas &&
    (row['local'] == 'funding' || row['local'] == 'authorizing_kas') &&
    (row['sourceTx'] == null && !row.containsKey('sourceTx')) &&
    order.canFund(status);

/// No signing or relay retry is initiated automatically. A failed operation
/// before calling the relay is distinct from a request that may have arrived.
Future<String> finishSwapKasFunding({
  required Future<SignedPayment> Function() sign,
  required Future<bool> Function() sameVisibleWallet,
  required Future<bool> Function() stillReceivesDeposit,
  required Future<void> Function(String) persistTransactionId,
  required Future<String> Function(SignedPayment) relay,
}) async {
  var invoked = false;
  try {
    final signed = await sign();
    if (!swapTxid.hasMatch(signed.transactionId) ||
        !await sameVisibleWallet() ||
        !await stillReceivesDeposit()) {
      throw StateError('The approved payment cannot be submitted.');
    }
    await persistTransactionId(signed.transactionId);
    if (!await sameVisibleWallet()) {
      throw StateError('The approved wallet is no longer visible.');
    }
    invoked = true;
    final id = await relay(signed);
    if (id != signed.transactionId) throw StateError('Relay ID mismatch.');
    return id;
  } catch (_) {
    throw SwapKasFundingFailure(relayInvoked: invoked);
  }
}

/// BiometricPrompt may deliver its callback before Flutter reports resumed.
/// Wait only for the already-approved route; never submit in the background.
Future<bool> waitForSwapForeground({
  required bool Function() stillSameRouteAndBeforeDeadline,
  required bool Function() visible,
  Duration limit = const Duration(seconds: 8),
  Duration interval = const Duration(milliseconds: 100),
}) async {
  final checks = limit.inMicroseconds ~/ interval.inMicroseconds;
  for (var i = 0; i <= checks; i++) {
    if (!stillSameRouteAndBeforeDeadline()) return false;
    if (visible()) return true;
    if (i < checks) await Future<void>.delayed(interval);
  }
  return false;
}
