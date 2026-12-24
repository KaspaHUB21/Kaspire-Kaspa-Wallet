import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/screens/zkas_explorer_screen.dart';
import 'package:kasvault_wallet/src/screens/zkas_session.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';
import 'package:kasvault_wallet/src/theme.dart';
import 'package:kasvault_wallet/src/widgets/hub21_material.dart';

import 'zkas_ui_parity_test.dart' as fixture;

void main() {
  for (final theme in [
    KaspireTheme.midnight,
    KaspireTheme.neptune,
    KaspireTheme.hub21,
    KaspireTheme.cosmic,
    KaspireTheme.glacier,
  ]) {
    testWidgets(
      'ZKAS map and country counts stay framed and readable in ${theme.name}',
      (tester) async {
        tester.view.physicalSize = const Size(320, 680);
        tester.view.devicePixelRatio = 1;
        final before = AppSettings.theme.value;
        AppSettings.theme.value = theme;
        addTearDown(() {
          AppSettings.theme.value = before;
          tester.view.resetPhysicalSize();
          tester.view.resetDevicePixelRatio();
        });
        await tester.pumpWidget(
          MaterialApp(
            theme: KasVaultTheme.forTheme(theme),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: const TextScaler.linear(1.3)),
              child: child!,
            ),
            home: ZkasNetworkMapScreen(
              countries: [
                {'name': 'United States', 'lat': 39, 'lon': -98, 'count': 24},
                {'name': 'United Kingdom', 'lat': 54, 'lon': -3, 'count': 6},
                for (var i = 1; i <= 20; i++)
                  {'name': 'Country $i', 'count': i},
              ],
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('ZKAS network map'), findsOneWidget);
        expect(find.text('Observed nodes by country'), findsOneWidget);
        expect(find.text('United States'), findsOneWidget);
        for (final id in ['zkas-map-panel', 'zkas-map-country-panel']) {
          final panel = find.byKey(ValueKey(id));
          final type = theme == KaspireTheme.midnight ? Card : Hub21Panel;
          expect(
            find.descendant(of: panel, matching: find.byType(type)),
            findsOneWidget,
          );
          if (type == Hub21Panel) {
            expect(
              find.descendant(of: panel, matching: find.byType(Hub21Readable)),
              findsOneWidget,
            );
          }
        }
        await tester.ensureVisible(find.text('Country 20'));
        await tester.pumpAndSettle();
        expect(tester.getCenter(find.text('Country 20')).dy, lessThan(680));
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets(
    'changing ZKAS wallet shows local derivation then retries a pending scan without showing 502',
    (tester) async {
      final derivation = Completer<String>();
      var pending = true;
      var openCalls = 0;
      final channel =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      channel.setMockMethodCallHandler(fixture.security, (call) async {
        switch (call.method) {
          case 'zkasIdentity':
            return (call.arguments as Map)['walletAddress'] == 'second'
                ? await derivation.future
                : fixture.address;
          case 'zkasBackground':
            return 'never';
          case 'zkasBatteryOptimized':
            return true;
          case 'zkasOpen':
            if ((call.arguments as Map)['walletAddress'] == 'second') {
              openCalls++;
              if (pending)
                throw PlatformException(
                  code: 'ZKAS_OPENING',
                  message: 'HTTP 502',
                );
            }
            return jsonEncode({
              'address': fixture.address,
              'node_connected': true,
              'synced': true,
              'loading': false,
              'missing_history': false,
              'warming': false,
              'sync_error': false,
              'balance_sompi': '0',
              'spendable_sompi': '0',
            });
          default:
            return null;
        }
      });
      addTearDown(
        () => channel.setMockMethodCallHandler(fixture.security, null),
      );
      final selected = ValueNotifier('first');
      addTearDown(selected.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ValueListenableBuilder<String>(
            valueListenable: selected,
            builder: (context, wallet, _) => ZkasSessionScope(
              key: ValueKey(wallet),
              address: wallet,
              builder: (_, session) => Scaffold(body: Text(session.syncLabel)),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Direct sync · Up to date'), findsOneWidget);
      selected.value = 'second';
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(
        find.widgetWithText(AlertDialog, 'Deriving ZKAS wallet'),
        findsOneWidget,
      );
      expect(openCalls, 0);
      derivation.complete(fixture.address);
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(
        find.text('Waiting for the ZKAS node to open the wallet…'),
        findsOneWidget,
      );
      expect(find.textContaining('502'), findsNothing);
      pending = false;
      await tester.pump(const Duration(seconds: 5));
      await tester.pumpAndSettle();
      expect(openCalls, 2);
      expect(find.text('Direct sync · Up to date'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );
}
