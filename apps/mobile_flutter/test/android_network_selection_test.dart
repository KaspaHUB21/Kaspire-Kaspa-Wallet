import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/widgets/mainnet_only_info.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const key = 'kaspa_network_v1';
  test('one selection updates the UI and is restored on launch for both L2s and TN10', () async {
    SharedPreferences.setMockInitialValues({});
    await NetworkSettings.initialize();
    expect(NetworkSettings.network.value, KaspaNetwork.mainnet);
    for (final selected in [
      KaspaNetwork.kasplex,
      KaspaNetwork.igra,
      KaspaNetwork.tn10,
    ]) {
      final write = NetworkSettings.setNetwork(selected);
      expect(NetworkSettings.network.value, selected);
      await write;
      final settings = await SharedPreferences.getInstance();
      expect(settings.getString(key), selected.name);
      NetworkSettings.network.value = KaspaNetwork.mainnet;
      SharedPreferences.setMockInitialValues({key: settings.getString(key)!});
      await NetworkSettings.initialize();
      expect(NetworkSettings.network.value, selected);
    }
  });

  test('rapid consecutive switches persist the last network', () async {
    SharedPreferences.setMockInitialValues({});
    await NetworkSettings.initialize();
    final first = NetworkSettings.setNetwork(KaspaNetwork.kasplex);
    final last = NetworkSettings.setNetwork(KaspaNetwork.igra);
    expect(NetworkSettings.network.value, KaspaNetwork.igra);
    await Future.wait([first, last]);
    expect((await SharedPreferences.getInstance()).getString(key), 'igra');
    await NetworkSettings.initialize();
    expect(NetworkSettings.network.value, KaspaNetwork.igra);
  });

  testWidgets(
    'mainnet info box fits a narrow Android screen and never changes the network',
    (tester) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final previous = NetworkSettings.network.value;
      NetworkSettings.network.value = KaspaNetwork.tn10;
      addTearDown(() => NetworkSettings.network.value = previous);
      for (final feature in [
        'dApp Browser',
        'Pair dApp',
        'K-Agora',
        'Vaults',
      ]) {
        await tester.pumpWidget(
          MaterialApp(
            home: Builder(
              builder: (context) => Scaffold(
                body: Center(
                  child: TextButton(
                    onPressed: () => showMainnetOnlyInfo(context, feature),
                    child: const Text('Open feature'),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.tap(find.text('Open feature'));
        await tester.pumpAndSettle();
        expect(find.text('Kaspa Mainnet only'), findsOneWidget);
        expect(find.textContaining(feature), findsOneWidget);
        expect(tester.takeException(), isNull);
        await tester.tap(find.text('OK'));
        await tester.pumpAndSettle();
        expect(NetworkSettings.network.value, KaspaNetwork.tn10);
      }
    },
  );
}
