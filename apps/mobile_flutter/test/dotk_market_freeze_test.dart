import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/screens/dotk_market_screen.dart';
import 'package:kasvault_wallet/src/services/dotk_market_service.dart';
import 'package:kasvault_wallet/src/services/dotk_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

DotkOffer offer(String name, String seller, String id) => DotkOffer(
  terms: {
    'name': name,
    'seller': seller,
    'priceSompi': 100000000,
    'feeAddress': seller,
  },
  listingTxId: id * 64,
  saleId: 'c' * 64,
);

class ReadOnlyMarket extends DotkMarketService {
  final mine = offer('my-listing', 'owner', 'a');
  final others = offer('other-listing', 'seller', 'b');

  @override
  Future<List<DotkName>> namesOf(String address) async => [
    DotkName(name: 'my-name.k', address: address),
  ];

  @override
  Future<List<DotkOffer>> search(String query) async => [others];

  @override
  Future<List<DotkOffer>> saved([String? seller]) async => [mine];

  @override
  Future<DotkOfferStatus> status(DotkOffer offer) async =>
      const DotkOfferStatus(DotkOfferState.active);
}

void main() {
  test(
    'Android guards every write path and keeps local recovery data',
    () async {
      SharedPreferences.setMockInitialValues({});
      final service = DotkMarketService(
        client: MockClient((_) async => throw StateError('Unexpected HTTP')),
      );
      addTearDown(service.close);
      final current = offer('my-listing', 'owner', 'a');
      final paused = throwsA(
        isA<StateError>().having(
          (error) => error.message,
          'message',
          DotkMarketService.pauseNotice,
        ),
      );
      for (final attempt in <Future<dynamic> Function()>[
        () => service.listingRequest('owner', 'my-name.k', 100000000),
        () => service.spendingRequest('owner', current, cancel: false),
        () => service.spendingRequest('owner', current, cancel: true),
        () => service.prepare({'action': 'list'}),
        () => service.sign({'action': 'buy'}, {}),
        () => service.broadcast({}),
        () => service.publish(current),
      ]) {
        await expectLater(Future.sync(attempt), paused);
      }
      await service.save(current);
      expect(
        (await service.saved('owner')).single.listingTxId,
        current.listingTxId,
      );
    },
  );

  testWidgets('Android reads names and offers without trading controls', (
    tester,
  ) async {
    final service = ReadOnlyMarket();
    tester.view.physicalSize = const Size(393, 852);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: DotkMarketScreen(address: 'owner', service: service),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text(DotkMarketService.pauseTitle), findsOneWidget);
    expect(find.text(DotkMarketService.pauseNotice), findsOneWidget);
    expect(find.text('other-listing.k'), findsOneWidget);
    expect(find.text('Listed · locked in sale covenant'), findsOneWidget);
    expect(find.byIcon(Icons.shopping_bag_outlined), findsNothing);
    await tester.tap(find.text('My names'));
    await tester.pumpAndSettle();
    expect(find.text('my-name.k'), findsOneWidget);
    expect(find.text('List for sale'), findsNothing);
    await tester.tap(find.text('My listings'));
    await tester.pumpAndSettle();
    expect(find.text('my-listing.k'), findsOneWidget);
    expect(find.text('Publish'), findsNothing);
    expect(
      find.textContaining(RegExp('Cancel listing', caseSensitive: false)),
      findsNothing,
    );
    expect(find.text('Recovery code'), findsOneWidget);
  });

  test('the Android freeze does not change other Flutter targets', () {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    expect(DotkMarketService.writesPaused, isFalse);
  });
}
