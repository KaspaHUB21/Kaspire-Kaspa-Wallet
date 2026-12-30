import 'genesis_zero_review.dart';
import 'genesis_zero_transfer_approval.dart';
import 'native_security.dart';

/// Native sign-only handoff for a locally rebuilt Genesis Zero NFT transfer.
/// Not a dApp API. Do not mount a caller until it provides authenticated
/// launch/program facts, live coins and approved route economics.
final class GenesisZeroWalletSigning {
  const GenesisZeroWalletSigning(this.security);
  final NativeSecurity security;

  Future<String?> approveTransfer({
    required GenesisZeroTransferApproval approval,
    required bool Function() current,
    required String Function() currentNetwork,
    required String Function() currentSender,
    required Future<List<GenesisZeroObservedCoin>> Function() readLive,
    required Future<bool> Function(Map<String, Object?>) confirmExplicitReview,
  }) async {
    final request = approval.nativeRequest;
    bool stillCurrent() =>
        current() &&
        currentNetwork() == GenesisZeroReview.network &&
        currentSender() == request['sender'];
    void requireCurrent() {
      if (!stillCurrent()) {
        throw const FormatException(
          'Genesis Zero approval is no longer current.',
        );
      }
    }

    Future<void> checkCoins() async {
      final coins = await readLive();
      requireCurrent();
      approval.requireCurrentInputs(
        observedNetwork: currentNetwork(),
        currentSender: currentSender(),
        coins: coins,
      );
    }

    requireCurrent();
    await checkCoins();
    final native = await security.preparePskt(request);
    requireCurrent();
    final hash = approval.requireMatchingReview(
      native: native,
      currentNetwork: currentNetwork(),
      currentSender: currentSender(),
    );
    final transactionId = native['transactionId'];
    if (transactionId is! String ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(transactionId)) {
      throw const FormatException(
        'Genesis Zero native transaction ID is invalid.',
      );
    }
    // The native wallet also displays its own hash-bound summary and requires
    // fresh authorization. Denial here never opens that native prompt.
    if (!await confirmExplicitReview(Map.unmodifiable(native))) return null;
    requireCurrent();
    await checkCoins();
    final signed = await security.signPsktGuarded(
      request,
      hash,
      stillCurrent: stillCurrent,
    );
    requireCurrent();
    final indices = signed['signedInputIndexes'];
    final signedBody = signed['signedTxJson'];
    if (signed['reviewHash'] != hash ||
        signed['transactionId'] != transactionId ||
        indices is! List ||
        indices.length != 2 ||
        indices[0] != 0 ||
        indices[1] != 1 ||
        signedBody is! String ||
        signedBody.isEmpty ||
        signedBody.length > 512 * 1024) {
      throw const FormatException(
        'The native signature result does not match the reviewed transfer.',
      );
    }
    // Submission, readback and repeat prevention are separate. Do not pass
    // through any native broadcast body on this signing-only interface.
    approval.requireMatchingSignedBody(signedBody);
    return signedBody;
  }
}
