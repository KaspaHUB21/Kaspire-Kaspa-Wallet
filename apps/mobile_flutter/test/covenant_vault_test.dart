import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/screens/covenant_vault_screen.dart';
import 'package:kasvault_wallet/src/services/covenant_vault_service.dart';
import 'package:kasvault_wallet/src/services/native_security.dart';
import 'package:kasvault_wallet/src/services/kaspa_api.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/theme.dart';

const owner =
    'kaspa:qp0mtdvzscrkfft702j85s8yzdl8a87n5d6pgtm8vrxg6hqu0wywzvwkevdk3';
final cid = 'aa' * 32, txid = 'bb' * 32;
Map<String, Object?> record({String status = 'locked'}) => {
      'protocol': CovenantVaultService.protocol,
      'covenantId': cid,
      'transactionId': txid,
      'index': 0,
      'amountSompi': 100000000,
      'vaultAddress': 'kaspa:vault',
      'scriptPublicKey': 'script',
      'compiler': 'silverscript-v1.0.0',
      'status': status,
      'terms': {
        'kind': 'timeLock',
        'owner': owner,
        'beneficiary': '',
        'name': 'Test vault',
        'limitDaa': 5000,
        'instance': '01' * 32
      },
    };
Map<String, Object?> prepared() => {
      'request': {
        'action': 'create',
        'sender': owner,
        'terms': record()['terms'],
        'fundingUtxosJson': '[]',
        'cell': null
      },
      'review': {'reviewHash': 'hash', 'record': record(status: 'pending')},
    };

class VaultSecurity extends NativeSecurity {
  List<Map<String, Object?>> catalog = [];
  final List<String> log;
  bool failWrite = false;
  int signatures = 0;
  VaultSecurity(this.log);
  @override
  Future<List<Map<String, Object?>>> loadCovenantVaults() async =>
      (jsonDecode(jsonEncode(catalog)) as List).map(vaultMap).toList();
  @override
  Future<void> saveCovenantVaults(List<Map<String, Object?>> list) async {
    log.add('persist');
    if (failWrite) throw StateError('Storage failed');
    catalog = list;
  }

  @override
  Future<Map<String, Object?>> validateVaultRecord(
          Map<String, Object?> value) async =>
      value;
  @override
  Future<Map<String, Object?>> signCovenantVault(
      Map<String, Object?> request, String hash) async {
    log.add('sign');
    signatures++;
    return {
      'transactionId': txid,
      'wrpcJson': 'EXACT SIGNED BYTES',
      'submitJson': '{}',
      'record': record(status: 'pending')
    };
  }
}

class VaultApi extends KaspaApi {
  final List<String> log;
  String? bytes;
  bool failNetwork = false;
  VaultApi(this.log);
  @override
  Future<String> broadcastKcc20(String signedTxJson,
      {required String expectedTransactionId}) async {
    log.add('broadcast');
    bytes = signedTxJson;
    if (failNetwork) throw StateError('Network unavailable');
    return expectedTransactionId;
  }
}

http.Response response(Object body) => http.Response(jsonEncode(body), 200);
MockClient node(
        {Object utxos = const [],
        String? proofCovenant,
        bool accepted = true}) =>
    MockClient((req) async {
      if (req.url.path.endsWith('/info/blockdag')) {
        return response(
            {'networkName': 'kaspa-mainnet', 'virtualDaaScore': '2100'});
      }
      if (req.url.path.endsWith('/utxos')) return response(utxos);
      if (req.url.path.contains('/transactions/')) {
        return response({
          'is_accepted': accepted,
          'transaction_id': txid,
          'outputs': [
            {
              'index': 0,
              'covenant_id': proofCovenant ?? cid,
              'amount': '100000000',
              'script_public_key': 'script'
            }
          ]
        });
      }
      if (req.url.path.endsWith('/full-transactions')) return response([]);
      throw StateError('Unexpected request ${req.url}');
    });
final cellRow = {
  'outpoint': {'transactionId': txid, 'index': 0},
  'utxoEntry': {
    'amount': '100000000',
    'blockDaaScore': '2001',
    'isCoinbase': false,
    'scriptPublicKey': {'scriptPublicKey': 'script'}
  }
};

const beneficiary =
    'kaspa:qqre4wt08dp0rvmxwqgwdkz4zu4m36g9uvmfledd27mx939uxe2yjpmmd37zq';
Map<String, Object?> dmsRecord({String status = 'locked'}) => {
      ...record(status: status),
      'terms': {
        ...vaultMap(record()['terms']),
        'kind': 'deadManSwitch',
        'beneficiary': beneficiary,
      },
    };

MockClient claimedNode({String? invalid}) => MockClient((request) async {
      expect(request.method, 'GET', reason: 'Status/import must never submit');
      if (request.url.path.endsWith('/utxos')) return response([]);
      if (request.url.path.endsWith('/info/blockdag')) {
        return response(
            {'networkName': 'kaspa-mainnet', 'virtualDaaScore': 8000});
      }
      if (request.url.path.endsWith('/full-transactions')) {
        if (invalid == 'unavailable') return http.Response('offline', 503);
        final payout = {
          'script_public_key_address':
              invalid == 'recipient' ? owner : beneficiary,
          'covenant_id': null,
          'amount': invalid == 'amount' ? 100000001 : 99990000,
        };
        return response([
          {
            'transaction_id': 'cc' * 32,
            'is_accepted': invalid != 'acceptance',
            'inputs': [
              {
                'previous_outpoint_hash': txid,
                'previous_outpoint_index': invalid == 'index' ? 1 : 0
              }
            ],
            'outputs': [payout, if (invalid == 'outputs') payout],
          }
        ]);
      }
      if (request.url.path.endsWith('/transactions/$txid')) {
        return response({
          'transaction_id': txid,
          'is_accepted': true,
          'outputs': [
            {
              'index': 0,
              'covenant_id': invalid == 'covenant' ? 'dd' * 32 : cid,
              'script_public_key': 'script',
              'amount': 100000000
            }
          ],
        });
      }
      throw StateError('Unexpected read ${request.url}');
    });

class ImportVaultSecurity extends VaultSecurity {
  ImportVaultSecurity(this.imported) : super([]);
  final Map<String, Object?> imported;
  @override
  Future<Map<String, Object?>?> importVaultRecovery() async => imported;
}

class ScreenVaultService extends CovenantVaultService {
  ScreenVaultService({this.offline = false})
      : super(client: node(), security: VaultSecurity([]));
  final bool offline;
  bool confirmPending = false;
  bool failDaaOnly = false;
  int refreshCalls = 0;
  String confirmedStatus = 'locked';
  List<Map<String, Object?>> catalog = [
    {'record': record()}
  ];
  @override
  Future<int> daa() async {
    if (offline || failDaaOnly) throw StateError('Node offline');
    return 2100;
  }

  @override
  Future<List<Map<String, Object?>>> saved() async => catalog;
  @override
  Future<Map<String, Object?>> refresh(Map<String, Object?> item) async {
    refreshCalls++;
    if (offline) throw StateError('Node offline');
    if (confirmPending) {
      catalog = [
        {'record': record(status: confirmedStatus)}
      ];
      return catalog.single;
    }
    return item;
  }
}

void main() {
  setUp(() {
    NetworkSettings.network.value = KaspaNetwork.mainnet;
    AppSettings.theme.value = KaspireTheme.midnight;
  });
  test('decimal KAS parsing is exact and rejects invalid or tiny deposits', () {
    expect(parseVaultKas('1.00000001'), 100000001);
    expect(parseVaultKas('21.5'), 2150000000);
    for (final amount in ['0.9', '-1', '1,5', '1.000000001', 'NaN']) {
      expect(() => parseVaultKas(amount), throwsStateError);
    }
  });
  test(
      'durable journal precedes broadcast and storage failure never broadcasts',
      () async {
    final log = <String>[], security = VaultSecurity([]);
    final api = VaultApi(log),
        service =
            CovenantVaultService(client: node(), security: security, api: api);
    security.log.clear();
    security.failWrite = true;
    await expectLater(service.commit(prepared()), throwsStateError);
    expect(log, isEmpty);
    expect(security.signatures, 1);
    service.close();
  });
  test(
      'network error preserves signed data and resume never signs a second deposit',
      () async {
    final log = <String>[],
        security = VaultSecurity(log),
        api = VaultApi(log)..failNetwork = true;
    final service = CovenantVaultService(
        client: node(accepted: false), security: security, api: api);
    await expectLater(service.commit(prepared()), throwsStateError);
    expect(log, ['sign', 'persist', 'broadcast']);
    expect(security.catalog.single['pending'], isNotNull);
    api.failNetwork = false;
    await service.resume(security.catalog.single);
    expect(api.bytes, 'EXACT SIGNED BYTES');
    expect(security.signatures, 1);
    service.close();
  });
  test('already confirmed creation completes without a duplicate broadcast',
      () async {
    final log = <String>[], security = VaultSecurity(log), api = VaultApi(log);
    final service = CovenantVaultService(
        client: node(utxos: [cellRow]), security: security, api: api);
    expect(await service.commit(prepared()), txid);
    expect(log.where((e) => e == 'broadcast'), isEmpty);
    expect(security.catalog.single['pending'], isNull);
    expect(vaultMap(security.catalog.single['record'])['status'], 'locked');
    service.close();
  });
  test('successful broadcast immediately reconciles node confirmation',
      () async {
    final log = <String>[], security = VaultSecurity(log), api = VaultApi(log);
    final before = node(accepted: false), after = node(utxos: [cellRow]);
    final service = CovenantVaultService(
        client: MockClient((request) async =>
            (log.contains('broadcast') ? after : before).get(request.url)),
        security: security,
        api: api);
    await service.commit(prepared());
    expect(log.where((e) => e == 'broadcast'), hasLength(1));
    expect(security.catalog.single['pending'], isNull);
    expect(vaultMap(security.catalog.single['record'])['status'], 'locked');
    service.close();
    before.close();
    after.close();
  });
  test('missing transaction proof retains the journal without a false success',
      () async {
    final log = <String>[], security = VaultSecurity(log), api = VaultApi(log);
    final fallback = node(accepted: false);
    final service = CovenantVaultService(
        client: MockClient((request) async =>
            request.url.path.contains('/transactions/')
                ? http.Response('not indexed yet', 404)
                : fallback.get(request.url)),
        security: security,
        api: api);
    await service.commit(prepared());
    final journal = vaultMap(security.catalog.single['pending']);
    expect(journal['submitted'], true);
    expect(journal['wrpcJson'], 'EXACT SIGNED BYTES');
    expect(security.signatures, 1);
    service.close();
    fallback.close();
  });
  test('stale resume after confirmation cannot broadcast or resurrect journal',
      () async {
    final log = <String>[], security = VaultSecurity(log), api = VaultApi(log);
    final old = {
      'record': record(),
      'pending': {
        'transactionId': txid,
        'wrpcJson': 'SIGNED',
        'action': 'create'
      }
    };
    security.catalog = [
      {'record': record()}
    ];
    final service =
        CovenantVaultService(client: node(), security: security, api: api);
    expect(await service.resume(old), txid);
    expect(log, isEmpty);
    expect(security.catalog.single['pending'], isNull);
    service.close();
  });
  test('accepted transaction with wrong covenant does not clear the journal',
      () async {
    final security = VaultSecurity([])
      ..catalog = [
        {
          'record': record(status: 'pending'),
          'pending': {'transactionId': txid, 'action': 'create'}
        }
      ];
    final service = CovenantVaultService(
        client: node(proofCovenant: 'cc' * 32), security: security);
    final result = await service.refresh(security.catalog.single);
    expect(result['pending'], isNotNull);
    service.close();
  });
  test('old recovery import never overwrites a newer pending transaction',
      () async {
    final security = VaultSecurity([])
      ..catalog = [
        {
          'record': record(),
          'pending': {'transactionId': txid, 'wrpcJson': 'SIGNED'}
        }
      ];
    final service = CovenantVaultService(client: node(), security: security);
    await service.importRecord(record(status: 'pending'));
    expect(vaultMap(security.catalog.single['pending'])['wrpcJson'], 'SIGNED');
    service.close();
  });
  test(
      'owner snapshot reconciles a beneficiary claim without signing or submit',
      () async {
    final log = <String>[], security = VaultSecurity([]), api = VaultApi(log);
    security.catalog = [
      {'record': dmsRecord()}
    ];
    final service = CovenantVaultService(
        client: claimedNode(), security: security, api: api);
    final updated = await service.refresh(security.catalog.single);
    expect(vaultMap(updated['record'])['status'], 'opened');
    expect(security.catalog, hasLength(1));
    expect(security.signatures, 0);
    expect(log, isEmpty);
    service.close();
  });
  test(
      'import reports an already opened vault and duplicate import stays opened',
      () async {
    final security = VaultSecurity([]),
        service =
            CovenantVaultService(client: claimedNode(), security: security);
    final first = await service.importRecord(dmsRecord(), checkStatus: true);
    expect(first.added, true);
    expect(first.checked, true);
    expect(first.opened, true);
    expect(first.title, 'Vault already opened');
    expect(
        first.description, contains('hidden from the active vault overview'));
    final duplicate =
        await service.importRecord(dmsRecord(), checkStatus: true);
    expect(duplicate.added, false);
    expect(duplicate.opened, true);
    expect(duplicate.description, contains('already saved'));
    expect(security.catalog, hasLength(1));
    expect(security.signatures, 0);
    service.close();
  });
  test('active import requires node proof, not file status', () async {
    final security = VaultSecurity([]),
        service = CovenantVaultService(
            client: node(utxos: [cellRow]), security: security);
    final result =
        await service.importRecord(record(status: 'opened'), checkStatus: true);
    expect(result.status, 'locked');
    expect(result.title, 'Active vault confirmed');
    final duplicate = await service.importRecord(record(), checkStatus: true);
    expect(duplicate.title, 'Vault already saved');
    expect(security.catalog, hasLength(1));
    service.close();
  });
  test(
      'empty history does not trust imported locked/opened state or erase recovery',
      () async {
    for (final status in ['locked', 'opened']) {
      final security = VaultSecurity([]),
          service = CovenantVaultService(client: node(), security: security);
      final result =
          await service.importRecord(record(status: status), checkStatus: true);
      expect(result.checked, true);
      expect(result.status, 'pending');
      expect(result.opened, false);
      expect(result.title, 'Recovery saved · status unconfirmed');
      expect(security.catalog, hasLength(1));
      expect(security.signatures, 0);
      service.close();
    }
  });
  for (final invalid in [
    'recipient',
    'covenant',
    'amount',
    'index',
    'outputs',
    'acceptance'
  ]) {
    test('import rejects insufficient opening proof: $invalid', () async {
      final security = VaultSecurity([]),
          service = CovenantVaultService(
              client: claimedNode(invalid: invalid), security: security);
      final result = await service.importRecord(dmsRecord(), checkStatus: true);
      expect(result.status, 'pending');
      expect(result.opened, false);
      expect(security.catalog, hasLength(1));
      expect(security.signatures, 0);
      service.close();
    });
  }
  test('offline import retains metadata and explicitly says status unavailable',
      () async {
    final security = VaultSecurity([]),
        service = CovenantVaultService(
            client: claimedNode(invalid: 'unavailable'), security: security);
    final result = await service.importRecord(dmsRecord(status: 'opened'),
        checkStatus: true);
    expect(result.checked, false);
    expect(result.status, 'pending');
    expect(result.error, isNotNull);
    expect(result.title, 'Recovery saved · status unavailable');
    expect(result.description, contains('does not confirm an active vault'));
    expect(security.catalog, hasLength(1));
    expect(security.signatures, 0);
    service.close();
  });
  test('checked duplicate import preserves exact unresolved signed journal',
      () async {
    final security = VaultSecurity([]),
        service = CovenantVaultService(
            client: node(accepted: false), security: security);
    final pending = {
      'transactionId': txid,
      'wrpcJson': 'EXACT SAVED BYTES',
      'action': 'create'
    };
    security.catalog = [
      {'record': record(status: 'pending'), 'pending': pending}
    ];
    final result = await service.importRecord(record(), checkStatus: true);
    expect(result.added, false);
    expect(result.title, 'Saved vault transaction preserved');
    expect(security.catalog.single['pending'], pending);
    expect(security.signatures, 0);
    service.close();
  });
  test('import write failure cannot report saved recovery', () async {
    final security = VaultSecurity([])..failWrite = true;
    final service = CovenantVaultService(client: node(), security: security);
    await expectLater(
        service.importRecord(record(), checkStatus: true), throwsStateError);
    expect(security.catalog, isEmpty);
    expect(security.signatures, 0);
    service.close();
  });
  test(
      'manual refresh changes an unproven locked snapshot to checking, not opened',
      () async {
    final security = VaultSecurity([]),
        service = CovenantVaultService(client: node(), security: security);
    security.catalog = [
      {'record': record()}
    ];
    final result = await service.refresh(security.catalog.single);
    expect(vaultMap(result['record'])['status'], 'pending');
    expect(security.catalog, hasLength(1));
    service.close();
  });
  test('empty UTXO response is not evidence that funds were paid out',
      () async {
    final security = VaultSecurity([])
      ..catalog = [
        {'record': record()}
      ];
    final service = CovenantVaultService(client: node(), security: security);
    final updated = await service.refresh(security.catalog.single);
    expect(vaultMap(updated['record'])['status'], 'pending');
    expect(security.catalog, hasLength(1));
    expect(security.signatures, 0);
    service.close();
  });
  test('matching script and amount alone do not authorize a vault cell',
      () async {
    final wrong = CovenantVaultService(
        client: node(utxos: [cellRow], proofCovenant: 'cc' * 32),
        security: VaultSecurity([]));
    expect(await wrong.cell(record()), isNull);
    wrong.close();
    final unaccepted = CovenantVaultService(
        client: node(utxos: [cellRow], accepted: false),
        security: VaultSecurity([]));
    expect(await unaccepted.cell(record()), isNull);
    unaccepted.close();
    final valid = CovenantVaultService(
        client: node(utxos: [cellRow]), security: VaultSecurity([]));
    expect((await valid.cell(record()))?['covenantId'], cid);
    valid.close();
  });
  test('refresh confirms a deposit before removing the pending journal',
      () async {
    final security = VaultSecurity([])
      ..catalog = [
        {
          'record': record(status: 'pending'),
          'pending': {'transactionId': txid, 'action': 'create'}
        }
      ];
    final service = CovenantVaultService(
        client: node(utxos: [cellRow]), security: security);
    final updated = await service.refresh(security.catalog.single);
    expect(updated['pending'], isNull);
    expect(vaultMap(updated['record'])['status'], 'locked');
    service.close();
  });
  test('node outage never deletes encrypted records', () async {
    final security = VaultSecurity([])
      ..catalog = [
        {'record': record()}
      ];
    final service = CovenantVaultService(
        client: MockClient((_) async => http.Response('offline', 503)),
        security: security);
    await expectLater(
        service.refresh(security.catalog.single), throwsStateError);
    expect(security.catalog.length, 1);
    expect(security.log, isEmpty);
    service.close();
  });
  for (final theme in [
    KaspireTheme.midnight,
    KaspireTheme.hub21,
    KaspireTheme.glacier,
    KaspireTheme.neptune
  ]) {
    testWidgets('vault forms scroll without clipping in ${theme.name} at 320px',
        (tester) async {
      AppSettings.theme.value = theme;
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final service = ScreenVaultService();
      await tester.pumpWidget(MaterialApp(
          theme: KasVaultTheme.forTheme(theme),
          home: CovenantVaultScreen(address: owner, service: service)));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
          find.byKey(const ValueKey('start-timeLock')), 280,
          scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('start-timeLock')));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.text('Vault name'), 220,
          scrollable: find.byType(Scrollable).first);
      expect(find.text('Vault name'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('Prepare vault'), 280,
          scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      service.close();
    });
  }
  for (final kind in ['timeLock', 'deadManSwitch']) {
    testWidgets('$kind offers nine duration presets and updates the DAA',
        (tester) async {
      final service = ScreenVaultService();
      await tester.pumpWidget(MaterialApp(
          home: CovenantVaultScreen(address: owner, service: service)));
      await tester.pumpAndSettle();
      final scrollable = find.byType(Scrollable).first;
      final start = find.byKey(ValueKey('start-$kind'));
      await tester.scrollUntilVisible(start, 240, scrollable: scrollable);
      await tester.pumpAndSettle();
      await tester.tap(start);
      await tester.pumpAndSettle();
      final dropdown = find.byType(DropdownButton<int>);
      await tester.scrollUntilVisible(dropdown, 220, scrollable: scrollable);
      await tester.pumpAndSettle();
      final control = tester.widget<DropdownButton<int>>(dropdown);
      expect(control.value, 864000);
      expect(
          {
            for (final item in control.items!)
              (item.child as Text).data!: item.value
          },
          {
            '5 minutes (for tests)': 3000,
            '1 hour': 36000,
            '1 day': 864000,
            '7 days': 6048000,
            '30 days': 25920000,
            '60 days': 51840000,
            '90 days': 77760000,
            '180 days': 155520000,
            '365 days': 315360000,
          });
      final deadline = find.widgetWithText(TextField, 'Initial unlock DAA score');
      await tester.scrollUntilVisible(deadline, 180, scrollable: scrollable);
      for (final offset in [3000, 315360000]) {
        tester.widget<DropdownButton<int>>(dropdown).onChanged!(offset);
        await tester.pumpAndSettle();
        final actual =
            int.parse(tester.widget<TextField>(deadline).controller!.text);
        expect(actual - offset, inInclusiveRange(2100, 2200));
      }
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
  testWidgets('offline startup still shows local vault records',
      (tester) async {
    final service = ScreenVaultService(offline: true);
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    expect(find.text('Test vault'), findsOneWidget);
    expect(find.text('Node offline'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets(
      'pending warning is prominent and vanishes after automatic confirmation',
      (tester) async {
    final service = ScreenVaultService()
      ..catalog = [
        {
          'record': record(status: 'pending'),
          'pending': {
            'transactionId': txid,
            'action': 'create',
            'submitted': true
          }
        }
      ];
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    expect(find.text('Awaiting node confirmation'), findsOneWidget);
    expect(find.text('Resume saved transaction'), findsOneWidget);
    expect(tester.getTopLeft(find.text('Awaiting node confirmation')).dy,
        lessThan(tester.getTopLeft(find.text('Your money. Your rules.')).dy));
    service.confirmPending = true;
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(find.text('Resume saved transaction'), findsNothing);
    expect(find.text('Awaiting node confirmation'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets('confirmed opening automatically removes vault from overview',
      (tester) async {
    final service = ScreenVaultService()
      ..confirmedStatus = 'opened'
      ..catalog = [
        {
          'record': record(),
          'pending': {
            'action': 'release',
            'transactionId': txid,
            'submitted': true
          },
        }
      ];
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('My Vaults'), 220,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('Test vault'), findsOneWidget);
    service.confirmPending = true;
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(find.text('Test vault'), findsNothing);
    expect(find.text('Resume saved transaction'), findsNothing);
    expect(service.catalog.length, 1);
    expect(vaultMap(service.catalog.single['record'])['status'], 'opened');
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets('opening the screen reconciles a previously locked owner record',
      (tester) async {
    final service = ScreenVaultService()
      ..confirmPending = true
      ..confirmedStatus = 'opened';
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 1);
    expect(vaultMap(service.catalog.single['record'])['status'], 'opened');
    expect(find.text('Test vault'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets(
      'locked vaults are polled every 30 seconds without a pending journal',
      (tester) async {
    final service = ScreenVaultService();
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 1);
    service.confirmPending = true;
    service.confirmedStatus = 'opened';
    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 1);
    await tester.pump(const Duration(seconds: 25));
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 2);
    expect(find.text('Test vault'), findsNothing);
    expect(service.catalog, hasLength(1));
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets(
      'returning to the app rechecks locked vaults without background polling',
      (tester) async {
    final service = ScreenVaultService();
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 1);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump(const Duration(seconds: 30));
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 1);
    service.confirmPending = true;
    service.confirmedStatus = 'opened';
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(service.refreshCalls, 2);
    expect(find.text('Test vault'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets(
      'a later DAA failure cannot hide a successfully reconciled opening',
      (tester) async {
    final service = ScreenVaultService()
      ..confirmPending = true
      ..confirmedStatus = 'opened'
      ..failDaaOnly = true;
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    expect(vaultMap(service.catalog.single['record'])['status'], 'opened');
    expect(find.text('Test vault'), findsNothing);
    expect(find.text('Node offline'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets(
      'import UI explains why an opened vault is absent from active overview',
      (tester) async {
    final security = ImportVaultSecurity(dmsRecord()),
        service =
            CovenantVaultService(client: claimedNode(), security: security);
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: beneficiary, service: service)));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Import recovery file'), 240,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Import recovery file'));
    // Import remains busy until its result dialog is acknowledged. Its
    // indeterminate progress indicator is deliberately not pumpAndSettle-able.
    for (var i = 0;
        i < 20 && find.text('Vault already opened').evaluate().isEmpty;
        i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.text('Vault already opened'), findsOneWidget);
    expect(
        find.textContaining(
            'intentionally hidden from the active vault overview'),
        findsOneWidget);
    expect(find.textContaining('Vault data restored'), findsNothing);
    await tester.tap(find.text('Return to vaults'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('My Vaults'), -240,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('Test vault'), findsNothing);
    expect(security.catalog, hasLength(1));
    expect(vaultMap(security.catalog.single['record'])['status'], 'opened');
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets('overview hides opened vaults without deleting recovery records',
      (tester) async {
    final opened = record(status: 'opened')
      ..['covenantId'] = 'cc' * 32
      ..['terms'] = {...vaultMap(record()['terms']), 'name': 'Completed vault'};
    final service = ScreenVaultService()
      ..catalog = [
        {'record': opened},
        {'record': record()}
      ];
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('My Vaults'), 220,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('Completed vault'), findsNothing);
    expect(find.text('Test vault'), findsOneWidget);
    expect(service.catalog.length, 2);
    expect(vaultMap(service.catalog.first['record'])['status'], 'opened');
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets('overview with only opened vaults has a useful empty state',
      (tester) async {
    final service = ScreenVaultService()
      ..catalog = [
        {'record': record(status: 'opened')}
      ];
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('My Vaults'), 220,
        scrollable: find.byType(Scrollable).first);
    expect(find.text('Test vault'), findsNothing);
    expect(
        find.text(
            'No active vaults. Opened vaults are hidden from this overview.'),
        findsOneWidget);
    expect(service.catalog.length, 1);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
  testWidgets('home returns from vault details to the vault overview',
      (tester) async {
    final service = ScreenVaultService();
    await tester.pumpWidget(MaterialApp(
        home: CovenantVaultScreen(address: owner, service: service)));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('Test vault'), 220,
        scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Test vault'));
    await tester.pumpAndSettle();
    expect(find.text('Technical details'), findsOneWidget);
    await tester.tap(find.byTooltip('Vault overview'));
    await tester.pumpAndSettle();
    expect(find.text('My Vaults'), findsOneWidget);
    expect(find.text('Technical details'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    service.close();
  });
}
