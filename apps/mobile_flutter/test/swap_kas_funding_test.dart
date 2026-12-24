import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/services/signer_service.dart';
import 'package:kasvault_wallet/src/services/swap_kas_funding.dart';
import 'package:kasvault_wallet/src/services/swapdusk.dart';

import 'dapp_request_recovery_test.dart' as kaspa;
import 'zkas_ui_parity_test.dart' as zkas;

void main() {
  test('biometrics may return before Android resumes; broadcast only after the durable ID', () async {
    final events = <String>[];
    final id = 'a' * 64;
    final waitingForForeground = Completer<void>();
    var visible = false;
    var appResumed = false;
    final submitted = finishSwapKasFunding(
      sign: () async {
        events.add('biometric completed');
        return SignedPayment(transactionId: id, submitJson: 'opaque');
      },
      sameVisibleWallet: () => waitForSwapForeground(
        stillSameRouteAndBeforeDeadline: () => true,
        visible: () {
          if (!waitingForForeground.isCompleted)
            waitingForForeground.complete();
          return visible;
        },
        interval: const Duration(milliseconds: 5),
        limit: const Duration(seconds: 2),
      ),
      stillReceivesDeposit: () async {
        expect(appResumed, true);
        events.add('same order');
        return true;
      },
      persistTransactionId: (value) async {
        expect(value, id);
        events.add('durable transaction ID');
      },
      relay: (signed) async {
        expect(signed.transactionId, id);
        events.add('broadcast');
        return id;
      },
    );
    await waitingForForeground.future;
    expect(events, ['biometric completed']);
    visible = appResumed = true;
    expect(await submitted, id);
    expect(events, [
      'biometric completed',
      'same order',
      'durable transaction ID',
      'broadcast',
    ]);
  });

  test('cancelled signing, changed wallet, changed order and failed journal are pre-broadcast', () async {
    for (final stoppedAt in [
      'sign',
      'wallet',
      'order',
      'journal',
      'postJournal',
    ]) {
      var readyChecks = 0;
      final result = finishSwapKasFunding(
        sign: () async {
          if (stoppedAt == 'sign') throw StateError('cancelled');
          return SignedPayment(transactionId: 'a' * 64, submitJson: 'opaque');
        },
        sameVisibleWallet: () async {
          readyChecks++;
          return stoppedAt != 'wallet' &&
              !(stoppedAt == 'postJournal' && readyChecks == 2);
        },
        stillReceivesDeposit: () async => stoppedAt != 'order',
        persistTransactionId: (_) async {
          if (stoppedAt == 'journal') throw StateError('storage unavailable');
        },
        relay: (_) async => fail('Must not call relay: $stoppedAt'),
      );
      await expectLater(
        result,
        throwsA(
          isA<SwapKasFundingFailure>().having(
            (error) => error.relayInvoked,
            'relayInvoked',
            false,
          ),
        ),
      );
    }
  });

  test(
    'a timed-out relay attempt is never treated as safe to repeat',
    () async {
      final result = finishSwapKasFunding(
        sign: () async =>
            SignedPayment(transactionId: 'a' * 64, submitJson: 'opaque'),
        sameVisibleWallet: () async => true,
        stillReceivesDeposit: () async => true,
        persistTransactionId: (_) async {},
        relay: (_) async => throw TimeoutException('unknown delivery'),
      );
      await expectLater(
        result,
        throwsA(
          isA<SwapKasFundingFailure>().having(
            (error) => error.relayInvoked,
            'relayInvoked',
            true,
          ),
        ),
      );
    },
  );

  test(
    'legacy KAS pending without tx ID reopens the same unfunded order only',
    () {
      final raw = <String, dynamic>{
        'id': 'example12345',
        'status': 'waiting',
        'mode': 'live',
        'rate_type': 'floating',
        'from': 'KAS',
        'to': 'ZKAS',
        'from_network': 'Kaspa',
        'to_network': 'ZKas',
        'payout': zkas.address,
        'refund': kaspa.wallet,
        'amount': '400',
        'send_exact': '400',
        'deposit_address': kaspaAddressFromOwnerId('1' * 64),
        'deposit_deadline':
            '${DateTime.now().millisecondsSinceEpoch ~/ 1000 + 300}',
        'expected_receive': '4',
        'min_receive': '3.99',
      };
      final order = SwapOrder.checked(
        SwapCoin.kas,
        400 * swapUnit,
        zkas.address,
        kaspa.wallet,
        raw,
      );
      expect(swapKasAttemptCanReopen(order, {'local': 'funding'}, raw), true);
      expect(
        swapKasAttemptCanReopen(order, {'local': 'authorizing_kas'}, raw),
        true,
      );
      expect(
        swapKasAttemptCanReopen(order, {
          'local': 'funding',
          'sourceTx': 'a' * 64,
        }, raw),
        false,
      );
      expect(
        swapKasAttemptCanReopen(
          order,
          {'local': 'funding'},
          {...raw, 'deposit_txid': 'a' * 64},
        ),
        false,
      );
      expect(
        swapKasAttemptCanReopen(
          order,
          {'local': 'funding'},
          {...raw, 'status': 'expired'},
        ),
        false,
      );
    },
  );
}
