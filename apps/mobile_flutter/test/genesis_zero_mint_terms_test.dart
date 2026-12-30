import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:kasvault_wallet/src/services/genesis_zero_mint_costs.dart';
import 'package:kasvault_wallet/src/widgets/genesis_zero_mint_status.dart';

void main() {
  for (final brightness in Brightness.values) {
    testWidgets('Mint price subtotal is explicit at 320 dp ($brightness)', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 550);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(brightness: brightness),
          home: Builder(
            builder: (context) => MediaQuery(
              data: MediaQuery.of(context)
                  .copyWith(textScaler: TextScaler.linear(1.6)),
              child: const Scaffold(
                body: SingleChildScrollView(
                  padding: EdgeInsets.all(24),
                  child: GenesisZeroMintTermsNote(
                    terms: GenesisZeroMintTerms(0, 250000000, 110000000),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      expect(find.text('Mint subtotal: 3.6 tKAS'), findsOneWidget);
      expect(find.text('Creator price: 0 tKAS'), findsOneWidget);
      expect(find.text('Funding held in the NFT: 1.1 tKAS'), findsOneWidget);
      expect(find.textContaining('Before network fee'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
}
