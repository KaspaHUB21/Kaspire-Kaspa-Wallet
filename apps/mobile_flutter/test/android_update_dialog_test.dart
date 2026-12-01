import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';
import 'package:kasvault_wallet/src/services/update_service.dart';
import 'package:kasvault_wallet/src/theme.dart';
import 'package:kasvault_wallet/src/widgets/android_update_dialog.dart';

final update = KaspireUpdate(
  version: '0.11.69',
  build: 212,
  minimumBuild: 1,
  critical: false,
  publishedAt: DateTime.utc(2026, 10, 25),
  apkUrl: Uri.parse(
    'https://kaspire.kaslab.space/downloads/Kaspire-Android-mainnet-v0.11.69.apk',
  ),
  sha256: 'a' * 64,
  releaseNotesUrl: Uri.parse(
    'https://github.com/KaspaHUB21/Kaspire-Kaspa-Wallet/releases/tag/v0.11.69',
  ),
  signedPayload: 'verified-payload',
  signature: 'verified-signature',
);

class Backend extends UpdateService {
  int downloads = 0, installs = 0, cancels = 0;
  String result = 'installer-opened';
  bool fail = false;
  Completer<Map<String, Object?>>? blocked;
  @override
  Future<Map<String, Object?>> startAndroidUpdate(KaspireUpdate value) async {
    expect(value, same(update));
    downloads++;
    if (fail) {
      throw PlatformException(
        code: 'UPDATE_ERROR',
        message: 'Verification failed. Please retry.',
      );
    }
    return {'token': 'public-fixture'};
  }

  @override
  Future<Map<String, Object?>> androidUpdateStatus(String token) async =>
      blocked == null ? {'stage': 'ready'} : blocked!.future;
  @override
  Future<String> installAndroidUpdate(String token) async {
    installs++;
    return result;
  }

  @override
  Future<void> cancelAndroidUpdate(String token) async {
    cancels++;
    if (blocked != null && !blocked!.isCompleted) {
      blocked!.complete({'stage': 'cancelled'});
    }
  }
}

Future<void> open(
  WidgetTester tester,
  Backend backend, {
  KaspireTheme theme = KaspireTheme.midnight,
  Future<bool> Function(Uri)? website,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: KasVaultTheme.forTheme(theme),
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => showDialog<void>(
              context: context,
              builder: (_) => AndroidUpdateDialog(
                update: update,
                service: backend,
                openWebsite: website,
              ),
            ),
            child: const Text('Open update'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Open update'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'both Android update choices fit narrow screens in every app theme',
    (tester) async {
      tester.view.physicalSize = const Size(320, 720);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      for (final theme in KaspireTheme.values) {
        final backend = Backend();
        await open(tester, backend, theme: theme);
        expect(find.text('Download from official website'), findsOneWidget);
        expect(find.text('Download & install'), findsOneWidget);
        expect(backend.downloads, 0);
        final dialog = tester.element(find.byType(AlertDialog));
        expect(
          Theme.of(dialog).dialogTheme.backgroundColor,
          KasVaultTheme.forTheme(theme).dialogTheme.backgroundColor,
        );
        expect(tester.takeException(), isNull, reason: theme.name);
        await tester.pumpWidget(const SizedBox.shrink());
      }
    },
  );
  testWidgets(
    'browser route opens the exact manifest APK without in-app download',
    (tester) async {
      final backend = Backend();
      final opened = <Uri>[];
      final launching = Completer<bool>();
      await open(
        tester,
        backend,
        website: (url) {
          opened.add(url);
          return launching.future;
        },
      );
      final browser = find.text('Download from official website');
      await tester.ensureVisible(browser);
      await tester.tap(browser);
      await tester.pump();
      expect(
        tester.widget<OutlinedButton>(find.byType(OutlinedButton)).onPressed,
        isNull,
      );
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNull,
      );
      launching.complete(true);
      await tester.pumpAndSettle();
      expect(opened, [update.apkUrl]);
      expect(backend.downloads, 0);
      expect(backend.installs, 0);
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNotNull,
      );
    },
  );
  testWidgets('browser launch failure is readable and can be retried', (
    tester,
  ) async {
    final backend = Backend();
    var attempts = 0;
    await open(tester, backend, website: (_) async => ++attempts == 2);
    final browser = find.text('Download from official website');
    await tester.ensureVisible(browser);
    await tester.tap(browser);
    await tester.pumpAndSettle();
    final error = find.text(
      'Could not open the official download. Please retry.',
    );
    expect(error, findsOneWidget);
    await tester.ensureVisible(browser);
    await tester.tap(browser);
    await tester.pumpAndSettle();
    expect(error, findsNothing);
    expect(attempts, 2);
    expect(backend.downloads, 0);
  });
  testWidgets(
    'the update downloads, verifies then opens Android installer without claiming success',
    (tester) async {
      final backend = Backend();
      await open(tester, backend);
      await tester.ensureVisible(find.text('Download & install'));
      await tester.tap(find.text('Download & install'));
      await tester.pumpAndSettle();
      expect(backend.downloads, 1);
      expect(backend.installs, 1);
      expect(
        find.textContaining('Opening the installer alone does not mean'),
        findsOneWidget,
      );
      expect(find.text('Update installed'), findsNothing);
    },
  );
  testWidgets(
    'unknown-source permission requires an explicit continue tap after returning',
    (tester) async {
      final backend = Backend()..result = 'permission-required';
      await open(tester, backend);
      await tester.ensureVisible(find.text('Download & install'));
      await tester.tap(find.text('Download & install'));
      await tester.pumpAndSettle();
      expect(find.text('Continue installation'), findsOneWidget);
      expect(backend.installs, 1);
      backend.result = 'installer-opened';
      await tester.ensureVisible(find.text('Continue installation'));
      await tester.tap(find.text('Continue installation'));
      await tester.pumpAndSettle();
      expect(backend.installs, 2);
    },
  );
  testWidgets(
    'verification failure is readable and leaves both choices available',
    (tester) async {
      final backend = Backend()..fail = true;
      await open(tester, backend);
      await tester.ensureVisible(find.text('Download & install'));
      await tester.tap(find.text('Download & install'));
      await tester.pumpAndSettle();
      expect(find.text('Verification failed. Please retry.'), findsOneWidget);
      expect(find.textContaining('PlatformException'), findsNothing);
      expect(backend.installs, 0);
      expect(
        tester.widget<OutlinedButton>(find.byType(OutlinedButton)).onPressed,
        isNotNull,
      );
      expect(
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
        isNotNull,
      );
    },
  );
  testWidgets('auto-lock navigation preserves the permission handoff', (
    tester,
  ) async {
    final backend = Backend()..result = 'permission-required';
    await open(tester, backend);
    await tester.ensureVisible(find.text('Download & install'));
    await tester.tap(find.text('Download & install'));
    await tester.pumpAndSettle();
    expect(backend.installs, 1);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpAndSettle();
    expect(backend.cancels, 0);
  });
  testWidgets(
    'cancel stops native download and closes without opening installer',
    (tester) async {
      final backend = Backend()..blocked = Completer();
      await open(tester, backend);
      await tester.ensureVisible(find.text('Download & install'));
      await tester.tap(find.text('Download & install'));
      await tester.pump();
      expect(
        tester.widget<OutlinedButton>(find.byType(OutlinedButton)).onPressed,
        isNull,
      );
      await tester.tap(find.text('Cancel download'));
      await tester.pumpAndSettle();
      expect(backend.cancels, greaterThan(0));
      expect(backend.installs, 0);
      expect(find.byType(AndroidUpdateDialog), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
}
