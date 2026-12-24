import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/kaspa_address.dart';
import 'package:kasvault_wallet/src/screens/zkas_session.dart';
import 'package:kasvault_wallet/src/screens/zkas_swap_screen.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/services/swapdusk.dart';
import 'package:kasvault_wallet/src/widgets/zkas_swap_visuals.dart';

import 'dapp_request_recovery_test.dart' as kaspa;
import 'zkas_ui_parity_test.dart' as zkas;

const _capture = bool.fromEnvironment('KASPIRE_SWAP_PREVIEW');

Future<void> _preview(
  WidgetTester tester,
  GlobalKey boundary,
  String name,
) async {
  if (!_capture) return;
  final directory = Platform.environment['LOCKSCREEN_PREVIEW_DIR'];
  if (directory == null) return;
  final render =
      boundary.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  await tester.runAsync(() async {
    final image = await render.toImage(pixelRatio: 1.5);
    final data = (await image.toByteData(format: ui.ImageByteFormat.png))!;
    await File('$directory/$name.png').writeAsBytes(data.buffer.asUint8List());
    image.dispose();
  });
}

void main() {
  for (final (width, brightness, textScale) in [
    (320.0, Brightness.dark, 1.4),
    (390.0, Brightness.light, 1.0),
    if (_capture) (390.0, Brightness.dark, 1.0),
  ]) {
    testWidgets('SwapDusk tracking fits ${width}px, ${brightness.name}', (
      tester,
    ) async {
      tester.view.physicalSize = Size(width, 720);
      tester.view.devicePixelRatio = 1;
      final repaint = GlobalKey();
      if (_capture) {
        await tester.runAsync(() async {
          final loader = FontLoader('LocalPreviewRoboto');
          for (final weight in ['Regular', 'Bold', 'Black']) {
            loader.addFont(
              File(
                '/srv/kaspire/toolchains/flutter/bin/cache/artifacts/material_fonts/Roboto-$weight.ttf',
              ).readAsBytes().then((bytes) => ByteData.sublistView(bytes)),
            );
          }
          await loader.load();
          await (FontLoader('MaterialIcons')..addFont(
                File(
                  '/srv/kaspire/toolchains/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf',
                ).readAsBytes().then((bytes) => ByteData.sublistView(bytes)),
              ))
              .load();
        });
      }
      final previous = NetworkSettings.network.value;
      NetworkSettings.network.value = KaspaNetwork.zkas;
      final session = ZkasSession(kaspa.wallet, NativeSecurity())
        ..address = zkas.address;
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      addTearDown(() {
        NetworkSettings.network.value = previous;
        messenger.setMockMethodCallHandler(zkas.security, null);
        messenger.setMockMethodCallHandler(SystemChannels.platform, null);
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
        session.dispose();
      });
      final hash = 'a' * 64;
      final order = {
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
        'amount': '500',
        'send_exact': '500.00000001',
        'deposit_address': kaspaAddressFromOwnerId('1' * 64),
        'deposit_deadline': '1900000000',
        'expected_receive': '4.00000001',
        'min_receive': '3.99999999',
      };
      final sending = {
        ...order,
        'status': 'sending',
        'settlement_stage': 'wallet_funding',
        'deposit_txid': hash,
        'deposit_confirmations': '25473',
        'confirms_needed': '25000',
        'deposit_eta_min': '42',
        'eta_min': '52',
      };
      var stored = jsonEncode([
        {
          'key': order['id'],
          'local': 'broadcast',
          'source': 'KAS',
          'requested': '50000000000',
          'data': order,
          'status': sending,
        },
      ]);
      messenger.setMockMethodCallHandler(zkas.security, (call) async {
        if (call.method == 'zkasSwapJournalRead') return stored;
        if (call.method == 'hasNativeWallet') return true;
        if (call.method == 'zkasSwapJournalWrite') {
          stored = (call.arguments as Map)['value'] as String;
        }
        return null;
      });
      Object? copied;
      messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData')
          copied = (call.arguments as Map)['text'];
        return null;
      });
      final provider = SwapDuskClient(
        MockClient((request) async {
          if (request.url.queryParameters['action'] == 'order') {
            return http.Response(
              jsonEncode({'ok': true, 'order': sending}),
              200,
            );
          }
          return http.Response(
            '{"ok":true,"mode":"live","rate_type":"floating","live_orders":true,"coins":[]}',
            200,
          );
        }),
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(
            brightness: brightness,
            fontFamily: _capture ? 'LocalPreviewRoboto' : null,
          ),
          builder: (context, child) => RepaintBoundary(
            key: repaint,
            child: MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: TextScaler.linear(textScale)),
              child: child!,
            ),
          ),
          home: ZkasSwapScreen(session: session, provider: provider),
        ),
      );
      await tester.pumpAndSettle();
      await _preview(
        tester,
        repaint,
        'swap-${brightness.name}-${width.toInt()}-top',
      );
      final route = find.byType(SwapCoinRoute);
      final privacy = find.byType(SwapPrivacyCard);
      expect(route, findsOneWidget);
      expect(privacy, findsOneWidget);
      expect(
        tester.getTopLeft(route).dy,
        lessThan(tester.getTopLeft(privacy).dy),
      );
      expect(find.text('Instant'), findsNothing);
      final copy = find.widgetWithText(OutlinedButton, 'aaaaaaa…aaaaaa');
      final viewport = find.byType(Scrollable).first;
      await tester.scrollUntilVisible(
        copy.hitTestable(),
        100,
        scrollable: viewport,
      );
      await tester.tap(copy);
      expect(copied, hash);
      final meter = find.byType(SwapConfirmationMeter);
      await tester.scrollUntilVisible(meter, 190, scrollable: viewport);
      await tester.ensureVisible(find.text('100%'));
      if (_capture) {
        tester
            .state<ScaffoldMessengerState>(find.byType(ScaffoldMessenger))
            .removeCurrentSnackBar();
        await Scrollable.ensureVisible(tester.element(meter), alignment: .34);
        await tester.pumpAndSettle();
        await _preview(
          tester,
          repaint,
          'swap-${brightness.name}-${width.toInt()}-meter',
        );
      }
      expect(find.text('25473 / 25000', findRichText: true), findsOneWidget);
      expect(find.text('Deposit fully confirmed'), findsOneWidget);
      expect(find.text('100%'), findsOneWidget);
      expect(find.text('Payout confirmed by your wallet'), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });
  }

  testWidgets(
    'Swap form stacks amount tiles, reverses coins and keeps review disabled without an offer',
    (tester) async {
      tester.view.physicalSize = const Size(320, 680);
      tester.view.devicePixelRatio = 1;
      final session = ZkasSession(kaspa.wallet, NativeSecurity())
        ..address = zkas.address;
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      messenger.setMockMethodCallHandler(zkas.security, (_) async => null);
      addTearDown(() {
        messenger.setMockMethodCallHandler(zkas.security, null);
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
        session.dispose();
      });
      final provider = SwapDuskClient(
        MockClient(
          (_) async => http.Response(
            '{"ok":true,"mode":"live","rate_type":"floating","live_orders":true,"coins":[]}',
            200,
          ),
        ),
      );
      await tester.pumpWidget(
        MaterialApp(
          home: ZkasSwapScreen(session: session, provider: provider),
        ),
      );
      await tester.pumpAndSettle();
      final send = find.text('You send');
      final receive = find.text('You receive (estimated)');
      expect(
        tester.getTopLeft(send).dy,
        lessThan(tester.getTopLeft(receive).dy),
      );
      final input = find.byType(TextField);
      await tester.enterText(input, '10.12345678');
      await tester.tap(find.byTooltip('Reverse swap direction'));
      await tester.pumpAndSettle();
      final route = find.byType(SwapCoinRoute);
      final viewport = find.byType(Scrollable).first;
      await tester.scrollUntilVisible(route, 160, scrollable: viewport);
      expect(tester.widget<SwapCoinRoute>(route).source, SwapCoin.kas);
      final review = find.widgetWithText(FilledButton, 'Review Swap');
      await tester.scrollUntilVisible(review, 180, scrollable: viewport);
      expect(tester.widget<FilledButton>(review).onPressed, isNull);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );
}
