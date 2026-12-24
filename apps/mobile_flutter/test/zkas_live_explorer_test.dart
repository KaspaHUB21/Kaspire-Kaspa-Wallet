import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';
import 'package:http/http.dart' as http;
import 'package:kasvault_wallet/src/screens/zkas_explorer_screen.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';
import 'package:kasvault_wallet/src/services/zkas_explorer_api.dart';
import 'package:kasvault_wallet/src/services/zkas_live_feed.dart';
import 'package:kasvault_wallet/src/theme.dart';
import 'package:kasvault_wallet/src/widgets/hub21_material.dart';
import 'package:kasvault_wallet/src/widgets/zkas_live_dag.dart';
import 'package:kasvault_wallet/src/widgets/zkas_live_globe.dart';

const _capture = bool.fromEnvironment('KASPIRE_ZKAS_PREVIEW');
String _hash(int n) => n.toRadixString(16).padLeft(64, '0');
ZkasRow _block(int n, int score, int timestamp) => {
  'block_hash': _hash(n),
  'blueScore': '$score',
  'timestamp': '$timestamp',
  'txCount': 1,
};
ZkasRow _detail(String hash, List<String> direct) => {
  'block_hash': hash,
  'header': {
    'parents': [
      {'parentHashes': direct},
      {
        'parentHashes': [_hash(90)],
      },
    ],
  },
  'verboseData': {
    'selectedParentHash': direct.firstOrNull,
    'transactionIds': [],
  },
};
ZkasRow _map(int time) {
  const countries = [
    ['US', 'United States', 24, 37.09, -95.71],
    ['DE', 'Germany', 7, 51.01, 10.1],
    ['FR', 'France', 6, 46.14, 2.2],
    ['JP', 'Japan', 3, 37.07, 138.6],
    ['BR', 'Brazil', 3, -13.27, -48.63],
    ['AU', 'Australia', 3, -27.13, 133.66],
  ];
  return {
    'updatedAt': time ~/ 1000,
    'totals': {'nodes': 48, 'countries': countries.length},
    'countries': [
      for (final row in countries)
        {
          'code': row[0],
          'name': row[1],
          'count': row[2],
          'lat': row[3],
          'lon': row[4],
        },
    ],
    'nodes': [
      {'country': null, 'lat': null, 'lon': null},
      for (final row in countries)
        for (var i = 0; i < (row[2] as int); i++)
          {
            'lat': (row[3] as double) + (i % 6 - 3) * .8,
            'lon': (row[4] as double) + (i % 7 - 3) * 1.6,
          },
    ],
  };
}

List<ZkasRow> _blocks(int now) => [
  for (var i = 1; i < 13; i++)
    _block(i, 11145000 + i ~/ 2, now - 13000 + i * 1000),
];

class _FakeApi extends ZkasExplorerApi {
  _FakeApi(this.now) : super(MockClient((_) async => http.Response('', 500)));
  final int now;
  final calls = <String>[];
  int version = 0;
  bool failBlocks = false, failMap = false;
  Completer<Object?>? slowMap;
  @override
  Future<Object?> panel(String path) async {
    calls.add(path);
    if (path == 'info/nodes') {
      if (failMap) throw StateError('map unavailable');
      return slowMap?.future ?? _map(now);
    }
    if (path == 'blocks/recent') {
      if (failBlocks) throw StateError('blocks unavailable');
      return [
        ..._blocks(now),
        if (version > 0) _block(13, 11145007, now - 200),
      ];
    }
    return {
      if (path == 'info/shielded') 'noteCount': 11273920,
      if (path == 'info/blockdag') 'virtualDaaScore': '11183212',
    };
  }

  @override
  Future<ZkasRow?> detail(String type, String hash) async {
    calls.add('$type/$hash');
    if (type == 'transactions')
      return {
        'transaction_id': hash,
        'is_accepted': true,
        'confirmations': 1045,
        'mass': 11275,
        'block_time': now,
        'block_hash': [_hash(1)],
      };
    final n = int.parse(hash.substring(62), radix: 16);
    return _detail(hash, [if (n > 1) _hash(n - 1), if (n > 2) _hash(n - 2)]);
  }
}

Future<void> _export(WidgetTester tester, GlobalKey key, String name) async {
  if (!_capture) return;
  final output = Platform.environment['LOCKSCREEN_PREVIEW_DIR'];
  if (output == null) return;
  final boundary =
      key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  await tester.runAsync(() async {
    final frame = await boundary.toImage(pixelRatio: 1.5);
    try {
      final png = (await frame.toByteData(format: ui.ImageByteFormat.png))!;
      await File('$output/$name.png').writeAsBytes(png.buffer.asUint8List());
    } finally {
      frame.dispose();
    }
  });
}

Future<void> _fonts(WidgetTester tester) async {
  if (!_capture) return;
  await tester.runAsync(() async {
    const root =
        '/srv/kaspire/toolchains/flutter/bin/cache/artifacts/material_fonts';
    for (final (family, names) in [
      ('ExplorerPreview', ['Roboto-Regular.ttf', 'Roboto-Bold.ttf']),
      ('MaterialIcons', ['MaterialIcons-Regular.otf']),
    ]) {
      final loader = FontLoader(family);
      for (final name in names) {
        loader.addFont(
          File('$root/$name')
              .readAsBytes()
              .then((bytes) => ByteData.sublistView(bytes)),
        );
      }
      await loader.load();
    }
    await (FontLoader('monospace')..addFont(
          File('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf')
              .readAsBytes()
              .then((bytes) => ByteData.sublistView(bytes)),
        ))
        .load();
  });
}

void main() {
  testWidgets('a fresh block visibly slides into the DAG window', (
    tester,
  ) async {
    final events = ValueNotifier(ZkasLiveBlock.read(_blocks(1796256600123)));
    addTearDown(events.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: ValueListenableBuilder<List<ZkasLiveBlock>>(
          valueListenable: events,
          builder: (context, blocks, child) => Scaffold(
            body: ZkasDagStage(
              blocks: blocks,
              parents: const {},
              live: true,
              onBlock: (_) {},
            ),
          ),
        ),
      ),
    );
    events.value = ZkasLiveBlock.read([
      ..._blocks(1796256600123),
      _block(13, 11145007, 1796256601000),
    ]);
    await tester.pump();
    final latest = find.byKey(ValueKey(_hash(13)));
    final beginning = tester.getTopLeft(latest);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 280));
    final during = tester.getTopLeft(latest);
    await tester.pumpAndSettle();
    expect(during.dx, lessThan(beginning.dx));
    expect(tester.getTopLeft(latest).dx, lessThan(during.dx));
  });

  testWidgets('the globe can be paused and dragged without leaving the map', (
    tester,
  ) async {
    final map = ZkasMapSnapshot.read(_map(1796256600123));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: ZkasGlobeStage(map: map, height: 240, live: true)),
      ),
    );
    await tester.pump(const Duration(milliseconds: 80));
    await tester.tap(find.byTooltip('Pause globe rotation'));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Resume globe rotation'), findsOneWidget);
    await tester.dragFrom(const Offset(250, 110), const Offset(120, 0));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Resume globe rotation'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  for (final theme in [
    KaspireTheme.neptune,
    KaspireTheme.cosmic,
    KaspireTheme.hub21,
    KaspireTheme.glacier,
  ]) {
    testWidgets(
      'ZKAS transaction details use readable frames in ${theme.name}',
      (tester) async {
        await _fonts(tester);
        tester.view.physicalSize = Size(_capture ? 390 : 320, 920);
        tester.view.devicePixelRatio = 1;
        final previous = AppSettings.theme.value;
        AppSettings.theme.value = theme;
        addTearDown(() {
          AppSettings.theme.value = previous;
          tester.view.resetPhysicalSize();
          tester.view.resetDevicePixelRatio();
        });
        final key = GlobalKey();
        final api = _FakeApi(DateTime.now().millisecondsSinceEpoch);
        addTearDown(api.close);
        final base = KasVaultTheme.forTheme(theme);
        await tester.pumpWidget(
          MaterialApp(
            theme: base.copyWith(
              textTheme: base.textTheme.apply(
                fontFamily: _capture ? 'ExplorerPreview' : null,
              ),
            ),
            builder: (context, child) => RepaintBoundary(
              key: key,
              child: MediaQuery(
                data: MediaQuery.of(context).copyWith(
                  disableAnimations: true,
                  textScaler: TextScaler.linear(_capture ? 1 : 1.28),
                ),
                child: child!,
              ),
            ),
            home: ZkasExplorerScreen(initialHash: _hash(2), api: api),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.text('ZKAS transaction'), findsOneWidget);
        expect(find.widgetWithText(SelectableText, 'Accepted'), findsOneWidget);
        expect(find.widgetWithText(SelectableText, _hash(2)), findsOneWidget);
        if (theme == KaspireTheme.neptune) {
          await _export(tester, key, 'zkas-295-neptune-detail');
        }
        for (final id in ['identifier', 'facts', 'links']) {
          final panel = find.byKey(ValueKey('zkas-detail-$id'));
          if (panel.evaluate().isEmpty) {
            await tester.scrollUntilVisible(
              panel.hitTestable(),
              140,
              scrollable: find
                  .descendant(
                    of: find.byType(ListView),
                    matching: find.byType(Scrollable),
                  )
                  .first,
            );
          }
          expect(
            find.descendant(of: panel, matching: find.byType(Hub21Panel)),
            findsOneWidget,
          );
          expect(
            find.descendant(of: panel, matching: find.byType(Hub21Readable)),
            findsOneWidget,
          );
        }
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump();
      },
    );
  }

  test('graph edges use exact identity and direct parents only; equal scores branch', () {
    final rows = [
      _block(2, 10, 1796256600123),
      _block(3, 10, 1796256600223),
      _block(1, 9, 1796256600023),
      _block(1, 9, 1796256600023),
      {..._block(7, 10, 1796256600000), 'block_hash': 'bad'},
    ];
    final blocks = ZkasLiveBlock.read(rows);
    expect(
      zkasGraphColumns(blocks, 4).map((g) => g.map((b) => b.hash).toList()),
      [
        [_hash(1)],
        [_hash(3), _hash(2)],
      ],
    );
    final row = _detail(_hash(3), [_hash(1), _hash(2)]);
    expect(ZkasGraphParents.read(row, _hash(2)), isNull);
    final parents = ZkasGraphParents.read(row, _hash(3))!;
    expect(parents.hashes, {_hash(1), _hash(2)});
    expect(parents.selected, _hash(1));
    expect(
      ZkasGraphParents.read(_detail(_hash(3), [_hash(3)]), _hash(3)),
      isNull,
    );
  });

  test('slow map does not delay blocks; errors preserve snapshots, not live badges', () async {
    final start = DateTime.utc(2026, 12, 3, 1, 30);
    var now = start;
    final api = _FakeApi(start.millisecondsSinceEpoch)
      ..slowMap = Completer<Object?>();
    final feed = ZkasLiveFeed(api, clock: () => now)..setLivePolling(true);
    addTearDown(() {
      feed.dispose();
      api.close();
    });
    final loadingMap = feed.refreshMap();
    await feed.refreshBlocks();
    expect(feed.blocksLive, true);
    expect(feed.map, isNull);
    expect(
      api.calls.where((p) => p.startsWith('blocks/0')).length,
      lessThanOrEqualTo(4),
    );
    api.slowMap!.complete(_map(now.millisecondsSinceEpoch));
    await loadingMap;
    expect(feed.mapLive, true);
    expect(feed.map!.peers.length, 46); // null source location is never mapped
    api.failMap = api.failBlocks = true;
    await Future.wait([feed.refreshMap(), feed.refreshBlocks()]);
    expect(feed.blocks, isNotEmpty);
    expect(feed.map!.totalNodes, 48);
    expect(feed.blocksLive || feed.mapLive, false);
    now = now.add(const Duration(minutes: 5));
    api.failMap = api.failBlocks = false;
    await Future.wait([feed.refreshMap(), feed.refreshBlocks()]);
    expect(
      feed.blocksLive || feed.mapLive,
      false,
    ); // old chain timestamps are not "live"
    feed.setLivePolling(false);
    final oldCalls = api.calls.length;
    await Future.wait([feed.refreshMap(), feed.refreshBlocks()]);
    expect(api.calls.length, oldCalls);
  });

  testWidgets(
    'phone explorer is tappable, full cards refresh, detail routes stop polling',
    (tester) async {
      await _fonts(tester);
      tester.view.physicalSize = Size(_capture ? 390 : 320, 940);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final key = GlobalKey();
      final api = _FakeApi(DateTime.now().millisecondsSinceEpoch);
      addTearDown(api.close);
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark().copyWith(
            textTheme: ThemeData.dark().textTheme.apply(
              fontFamily: _capture ? 'ExplorerPreview' : null,
            ),
          ),
          builder: (context, child) => RepaintBoundary(
            key: key,
            child: MediaQuery(
              data: MediaQuery.of(context).copyWith(
                disableAnimations: true,
                textScaler: TextScaler.linear(_capture ? 1 : 1.28),
              ),
              child: child!,
            ),
          ),
          home: ZkasExplorerScreen(api: api),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(ZkasDagStage), findsOneWidget);
      final fullDag = find.text('Full BlockDAG');
      await tester.ensureVisible(fullDag);
      await _export(tester, key, 'zkas-295-dag');
      await tester.tap(fullDag);
      await tester.pumpAndSettle();
      expect(find.text('ZKAS Live BlockDAG'), findsOneWidget);
      api.version = 1;
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();
      final latest = find.byTooltip('Blue score 11,145,007 · 00000000…');
      expect(latest, findsOneWidget);
      await tester.tap(latest);
      await tester.pumpAndSettle();
      expect(find.text('ZKAS block'), findsOneWidget);
      final feedCalls = api.calls.where((p) => p == 'blocks/recent').length;
      await tester.pump(const Duration(seconds: 4));
      expect(api.calls.where((p) => p == 'blocks/recent').length, feedCalls);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.pageBack();
      await tester.pumpAndSettle();
      final fullMap = find.text('Full map').hitTestable();
      await tester.scrollUntilVisible(
        fullMap,
        180,
        scrollable: find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.tap(fullMap);
      await tester.pumpAndSettle();
      expect(find.text('ZKAS network map'), findsOneWidget);
      expect(find.text('Observed nodes by country'), findsOneWidget);
      expect(find.byType(ZkasGlobeStage), findsOneWidget);
      expect(
        tester
            .widget<IconButton>(
              find.widgetWithIcon(IconButton, Icons.pause_rounded),
            )
            .onPressed,
        isNull,
      );
      if (_capture) {
        await tester.runAsync(() async {
          expect(
            (await rootBundle.load('assets/zkas_explorer/landdots.json'))
                .lengthInBytes,
            greaterThan(50000),
          );
          await Future<void>.delayed(const Duration(milliseconds: 45));
        });
        await tester.pump(const Duration(milliseconds: 60));
        expect(
          find.byKey(const ValueKey('zkas-map-continents')),
          findsOneWidget,
        );
      }
      await _export(tester, key, 'zkas-295-map');
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    },
  );
}
