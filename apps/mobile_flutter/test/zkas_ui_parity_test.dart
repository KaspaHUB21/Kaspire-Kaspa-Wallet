import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/models/kaspa_payment_request.dart';
import 'package:kasvault_wallet/src/screens/home_shell.dart';
import 'package:kasvault_wallet/src/screens/receive_screen.dart';
import 'package:kasvault_wallet/src/screens/send_screen.dart';
import 'package:kasvault_wallet/src/screens/wallet_screen.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';
import 'package:kasvault_wallet/src/services/dapp_session_service.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/widgets/hub21_material.dart';
import 'package:kasvault_wallet/src/widgets/kas_receive_request.dart';
import 'package:reown_walletkit/reown_walletkit.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'dapp_request_recovery_test.dart' as fixture;

const address =
    'zkas:pyqssrckr5jzkv3egpr5u42uvd48z7rls6xefxaz4xct00k9enfa4c0galm06pqtzgvjqfcrhp59xff';
const security = MethodChannel('space.kasvault/security');

class _NetworkSwitchKit extends fixture.FakeKit {
  bool disconnected = false;
  @override
  Map<String, SessionData> getActiveSessions() =>
      disconnected ? {} : super.getActiveSessions();

  @override
  Future<void> disconnectSession({
    required String topic,
    required ReownSignError reason,
  }) async {
    expect(topic, fixture.topic);
    disconnected = true;
  }
}

void main() {
  test('ZKAS request honors the checksum and network without changing Kaspa parsing', () {
    expect(isZkasMainnetAddress(address), isTrue);
    expect(
      isZkasMainnetAddress('${address.substring(0, address.length - 1)}q'),
      isFalse,
    );
    final request = KaspaPaymentRequest.encode(address, amount: '1,00000001');
    expect(
      KaspaPaymentRequest.tryParse(request, zkas: true)?.amount,
      '1.00000001',
    );
    expect(KaspaPaymentRequest.tryParse(request), isNull);
    expect(KaspaPaymentRequest.tryParse(fixture.wallet, zkas: true), isNull);
    expect(
      KaspaPaymentRequest.tryParse(fixture.wallet)?.address,
      fixture.wallet,
    );
  });

  testWidgets(
    'ZKAS is visible directly from L1 and keeps the same themed dashboard, navigation and forms',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      SharedPreferences.setMockInitialValues({});
      FlutterSecureStorage.setMockInitialValues({});
      final theme = AppSettings.theme.value;
      AppSettings.theme.value = KaspireTheme.cosmic;
      NetworkSettings.network.value = KaspaNetwork.mainnet;
      final backgroundChanges = <String>[];
      final status = Completer<String>();
      String? updatedStatus;
      var pref = 'ask';
      var preparedPayments = 0;
      var authorizedOrSubmitted = false;
      bool? batteryOptimized = true;
      var settingsOpens = 0;
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(security, (call) async {
        return switch (call.method) {
          'zkasIdentity' => address,
          'zkasBatteryOptimized' => batteryOptimized,
          'zkasOpenBatterySettings' => () {
            settingsOpens++;
            return true;
          }(),
          'zkasBackground' => () {
            final choice = (call.arguments as Map)['choice'];
            if (choice is String) {
              backgroundChanges.add(choice);
              pref = choice;
            }
            return pref;
          }(),
          'zkasOpen' || 'zkasStatus' => updatedStatus ?? await status.future,
          'zkasPrepare' => () {
            preparedPayments++;
            expect(call.arguments, {
              'walletAddress': fixture.wallet,
              'recipient': address,
              'amount': '100000001',
            });
            return jsonEncode({
              'recipient': address,
              'amount': '100000001',
              'fee': '23456789',
              'reviewHash': 'a' * 64,
            });
          }(),
          'authorizeOperation' || 'zkasSubmit' => authorizedOrSubmitted = true,
          'listWallets' => '[]',
          'hasNativeWallet' || 'isHardwareBacked' || 'hasPin' => false,
          _ => null,
        };
      });
      addTearDown(() async {
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
        messenger.setMockMethodCallHandler(security, null);
        NetworkSettings.network.value = KaspaNetwork.mainnet;
        AppSettings.theme.value = theme;
      });

      final kit = _NetworkSwitchKit();
      await tester.pumpWidget(
        MaterialApp(
          home: HomeShell(
            address: fixture.wallet,
            onDisconnect: () {},
            onSwitchWallet: (_) {},
            dappSessions: DappSessionService.forTesting(() async => kit),
          ),
        ),
      );
      await tester.pump();
      final wallet = find.byType(WalletScreen);
      final l1 = find.descendant(
        of: wallet,
        matching: find.byType(WalletDashboardHeader),
      );
      expect(l1, findsOneWidget);
      expect(find.byType(Hub21BalanceCard), findsOneWidget);
      expect(find.byType(KaspireNavigationBar), findsOneWidget);
      await tester.tap(find.text('LAYER 1'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('network-zkas')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const ValueKey('network-zkas')));
      await tester.tap(find.byKey(const ValueKey('network-zkas')));
      await tester.pumpAndSettle();
      expect(
        find.text('Let the wallet sync in the background?'),
        findsOneWidget,
      );
      expect(status.isCompleted, isFalse);
      await tester.tap(find.text('Not now'));
      await tester.pumpAndSettle();
      expect(NetworkSettings.network.value, KaspaNetwork.zkas);
      expect(kit.disconnected, isTrue);
      expect(
        find.descendant(
          of: wallet,
          matching: find.byType(WalletDashboardHeader),
        ),
        findsOneWidget,
      );
      expect(find.byType(Hub21BalanceCard), findsOneWidget);
      expect(find.byType(KaspireNavigationBar), findsOneWidget);
      expect(find.text('Starting the on-device ZKAS engine…'), findsOneWidget);

      final nav = find.byType(KaspireNavigationBar);
      await tester.tap(
        find.descendant(of: nav, matching: find.text('Settings')),
      );
      await tester.pumpAndSettle();
      final toggle = find.widgetWithText(
        SwitchListTile,
        'ZKAS background sync',
      );
      expect(tester.widget<SwitchListTile>(toggle).value, isFalse);
      final batteryButton = find.text('Open Android battery settings');
      expect(batteryButton, findsOneWidget);
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(tester.widget<SwitchListTile>(toggle).value, isTrue);
      expect(find.text('Battery optimization active'), findsOneWidget);
      await tester.ensureVisible(batteryButton);
      await tester.tap(batteryButton);
      await tester.pumpAndSettle();
      expect(settingsOpens, 1);
      expect(find.text('Battery optimization active'), findsOneWidget);
      batteryOptimized = false;
      for (final state in [
        AppLifecycleState.resumed,
        AppLifecycleState.paused,
        AppLifecycleState.resumed,
      ]) {
        await messenger.handlePlatformMessage(
          SystemChannels.lifecycle.name,
          const StringCodec().encodeMessage('$state'),
          (_) {},
        );
      }
      await tester.pumpAndSettle();
      expect(find.text('Battery optimization not applied'), findsOneWidget);
      expect(tester.widget<SwitchListTile>(toggle).value, isTrue);
      await tester.ensureVisible(batteryButton);
      await tester.tap(batteryButton);
      await tester.pumpAndSettle();
      expect(settingsOpens, 2);
      await tester.ensureVisible(toggle);
      await tester.pumpAndSettle();
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      expect(tester.widget<SwitchListTile>(toggle).value, isFalse);
      expect(backgroundChanges, ['enabled', 'never']);
      expect(batteryButton, findsOneWidget);
      batteryOptimized = null;
      await messenger.handlePlatformMessage(
        SystemChannels.lifecycle.name,
        const StringCodec().encodeMessage('${AppLifecycleState.paused}'),
        (_) {},
      );
      await messenger.handlePlatformMessage(
        SystemChannels.lifecycle.name,
        const StringCodec().encodeMessage('${AppLifecycleState.resumed}'),
        (_) {},
      );
      await tester.pumpAndSettle();
      expect(
        find.text('Battery optimization status unavailable'),
        findsOneWidget,
      );
      await tester.ensureVisible(batteryButton);
      await tester.tap(batteryButton);
      await tester.pumpAndSettle();
      expect(settingsOpens, 3);

      await tester.tap(
        find.descendant(of: nav, matching: find.text('Receive')),
      );
      await tester.pumpAndSettle();
      expect(find.byType(ReceiveScreen), findsOneWidget);
      expect(
        tester
            .widget<KasReceiveRequest>(find.byType(KasReceiveRequest))
            .address,
        address,
      );
      expect(find.text('P2SH account'), findsNothing);
      await tester.tap(find.descendant(of: nav, matching: find.text('Send')));
      await tester.pumpAndSettle();
      expect(find.byType(SendScreen), findsOneWidget);
      final review = find.ancestor(
        of: find.text(buttonLabel('REVIEW TRANSACTION')),
        matching: find.byWidgetPredicate((w) => w is FilledButton),
      );
      expect(tester.widget<FilledButton>(review).onPressed, isNull);
      expect(preparedPayments, 0);
      status.complete(
        jsonEncode({
          'address': address,
          'node_connected': true,
          'synced': true,
          'loading': false,
          'warming': false,
          'missing_history': false,
          'sync_error': false,
          'spend_ready': true,
          'balance_sompi': '0',
          'spendable_sompi': '0',
        }),
      );
      await tester.pumpAndSettle();
      expect(find.text('No spendable ZKAS available.'), findsOneWidget);
      expect(tester.widget<FilledButton>(review).onPressed, isNull);
      updatedStatus = jsonEncode({
        'address': address,
        'node_connected': true,
        'synced': true,
        'loading': false,
        'warming': true,
        'missing_history': false,
        'sync_error': false,
        'spend_ready': true,
        'balance_sompi': '200000001',
        'spendable_sompi': '200000001',
      });
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, address);
      await tester.enterText(find.byType(TextField).last, '1.00000001');
      await tester.ensureVisible(review);
      await tester.tap(review);
      // The form's loading spinner continues behind the confirmation dialog.
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 350));
      final confirm = find.widgetWithText(AlertDialog, 'Confirm payment');
      expect(confirm, findsOneWidget);
      expect(find.text('1.00000001 ZKAS'), findsOneWidget);
      expect(find.text('0.23456789 ZKAS'), findsOneWidget);
      expect(find.text('1.2345679 ZKAS'), findsOneWidget);
      await tester.tap(
        find.descendant(
          of: confirm,
          matching: find.text(buttonLabel('CANCEL')),
        ),
      );
      await tester.pumpAndSettle();
      expect(preparedPayments, 1);
      expect(authorizedOrSubmitted, isFalse);
      expect(tester.takeException(), isNull);
    },
  );
}
