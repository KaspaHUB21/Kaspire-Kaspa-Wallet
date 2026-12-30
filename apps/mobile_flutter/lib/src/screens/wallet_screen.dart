import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import 'explorer_screen.dart';
import '../widgets/krc20_locked_balance.dart';
import '../widgets/asset_discovery_notice.dart';
import 'covenant_vault_screen.dart';
import 'ots_tn10_screen.dart';
import 'genesis_zero_tn10_screen.dart';
import '../services/ots_tn10_service.dart';
import '../widgets/hub21_material.dart';
import '../widgets/neptune_material.dart';
import '../widgets/wallet_responsive_layout.dart';
import '../platform.dart';

import '../models/wallet_snapshot.dart';
import '../number_format.dart';
import '../services/kaspa_api.dart';
import '../services/kforge_trading.dart';
import '../services/activity_store.dart';
import '../services/activity_feed.dart';
import '../services/nft_market_service.dart';
import '../services/native_security.dart';
import "../services/hd_account_service.dart";
import '../services/privacy_settings.dart';
import '../services/app_settings.dart';
import '../services/preferences_service.dart';
import '../services/signer_service.dart';
import '../services/network_settings.dart';
import '../models/asset_send_intent.dart';
import '../theme.dart';
import 'nft_collection_screen.dart';
import '../widgets/krc721_image.dart';
import 'krc20_token_detail_screen.dart';
import 'transaction_detail_screen.dart';
import 'dotk_name_screen.dart';
import 'k_agora_screen.dart';
import 'kasparocket_screen.dart';
import 'kasseal_screen.dart';
import 'dagdex_tn10_screen.dart';
import '../services/dagdex_tn10_catalog.dart';
import '../services/dagdex_tn10.dart';
import 'kasforge_screen.dart';
import 'kforge_screen.dart';
import '../widgets/kaspire_brand.dart';
import '../widgets/nexus_bell.dart';
import 'dapp_browser_selection_screen.dart';
import 'kron_dex_screen.dart';
import 'zkas_explorer_screen.dart';
import 'zkas_swap_screen.dart';
import 'zkas_session.dart';
import '../widgets/mainnet_only_info.dart';

class WalletScreen extends StatefulWidget {
  const WalletScreen({
    super.key,
    required this.address,
    required this.onSend,
    required this.onReceive,
    required this.onPairDapps,
    required this.onSendAsset,
    required this.onSwitchWallet,
    required this.onSettings,
    this.desktopNavigator,
    this.refreshRevision = 0,
    this.api,
    this.onChooseNetwork,
    this.zkas,
  });
  final String address;
  final VoidCallback onSend;
  final VoidCallback onReceive;
  final VoidCallback onPairDapps;
  final ValueChanged<AssetSendIntent> onSendAsset;
  final VoidCallback onSwitchWallet;
  final VoidCallback onSettings;
  final GlobalKey<NavigatorState>? desktopNavigator;
  final int refreshRevision;
  final KaspaApi? api;
  final VoidCallback? onChooseNetwork;
  final ZkasSession? zkas;

  @override
  State<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends State<WalletScreen> {
  String _desktopSection = 'assets';
  late KaspaApi _api;
  late Future<HdAccountScope> _account;
  late Future<WalletSnapshot> _snapshot;
  WalletSnapshot? _progress;
  WalletSnapshot? _lastSnapshot;
  int _loadGeneration = 0;
  late Future<WalletSnapshot> _balance;
  late Future<int> _kasBalance;
  late Future<String> _walletName;
  final _activity = ActivityFeed();
  bool _activityStarted = false;
  bool _activityExpanded = false;
  int _historyLimit = 50;
  Future<List<WalletTransaction>>? _nativeActivity;
  final _heldOrigins = <String, Set<String>>{};
  Timer? _originHistoryTimer;
  bool _compounding = false;

  NavigatorState get _navigator =>
      widget.desktopNavigator?.currentState ?? Navigator.of(context);

  Future<T?> _openFeature<T>(Widget page) {
    final navigator = _navigator;
    if (widget.desktopNavigator != null) {
      navigator.popUntil((route) => route.isFirst);
    }
    return navigator.push<T>(MaterialPageRoute<T>(builder: (_) => page));
  }

  void _showDesktopSection(String section) {
    setState(() {
      _desktopSection = section;
      if (section == 'activity') _activityExpanded = true;
    });
    widget.desktopNavigator?.currentState?.popUntil((route) => route.isFirst);
  }

  @override
  void didUpdateWidget(covariant WalletScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.refreshRevision != widget.refreshRevision) {
      if (widget.zkas != null) {
        _walletName = _loadWalletName();
      } else {
        _refresh();
      }
    }
  }

  @override
  void initState() {
    super.initState();
    if (widget.zkas != null) {
      _walletName = _loadWalletName();
      return;
    }
    _api = widget.api ?? KaspaApi();
    ActivityStore.changes.addListener(_reloadLocalActivity);
    NftMarketService.changes.addListener(_refresh);
    KForgeTrading.changes.addListener(_refresh);
    _account = HdAccountService().resolve(widget.address);
    _walletName = _loadWalletName();
    _kasBalance = _loadAccountBalance();
    _balance = _loadAccountBalanceSnapshot();
    _snapshot = _loadSnapshot();
    unawaited(
      Future<void>.delayed(const Duration(milliseconds: 500), () {
        if (mounted && !_activityStarted) unawaited(_loadActivity());
      }),
    );
  }

  Future<void> _openAgora() async {
    if (isAndroidNative && NetworkSettings.isTestnet) {
      await showMainnetOnlyInfo(context, 'K-Agora');
      return;
    }
    if (NetworkSettings.network.value == KaspaNetwork.mainnet) {
      await _openFeature<void>(KAgoraScreen(address: widget.address));
    } else if (NetworkSettings.network.value == KaspaNetwork.tn10) {
      await _openFeature<void>(DexSelectionScreen(address: widget.address));
      if (mounted) _refresh();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('K-Agora DEX testing is available on TN10.'),
        ),
      );
    }
  }

  void _openVaults() {
    if (isAndroidNative && NetworkSettings.isTestnet) {
      showMainnetOnlyInfo(context, 'Vaults');
      return;
    }
    _openFeature<void>(CovenantVaultScreen(address: widget.address));
  }

  void _openBrowser() {
    if (isAndroidNative && NetworkSettings.isTestnet) {
      showMainnetOnlyInfo(context, 'dApp Browser');
      return;
    }
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => const DappBrowserSelectionScreen(),
      ),
    );
  }

  void _reloadLocalActivity() {
    if (!mounted) return;
    unawaited(
      _activity.reload({'Saved activity': (_, __) => _loadLocalActivity()}),
    );
  }

  @override
  void dispose() {
    ActivityStore.changes.removeListener(_reloadLocalActivity);
    NftMarketService.changes.removeListener(_refresh);
    KForgeTrading.changes.removeListener(_refresh);
    _activity.dispose();
    _originHistoryTimer?.cancel();
    super.dispose();
  }

  Future<int> _loadAccountBalance() async {
    final account = await _account;
    return _api.loadBalanceSompiForAddresses(account.networkAddresses);
  }

  Future<WalletSnapshot> _loadAccountBalanceSnapshot() async {
    final account = await _account;
    final balance = _api.loadBalanceSompiForAddresses(account.networkAddresses);
    return _api.loadWalletBalance(
      account.primaryAddress,
      balanceSompi: balance,
    );
  }

  Future<String> _loadWalletName() async {
    final storedAddress = NetworkSettings.storageAddress(
      widget.zkas?.walletAddress ?? (await _account).primaryAddress,
    );
    final addressNames = await PreferencesService().getSubwalletNames();
    final addressName = addressNames[storedAddress.toLowerCase()];
    if (addressName != null && addressName.trim().isNotEmpty) {
      return addressName;
    }
    final native = await NativeSecurity().listWallets();
    for (final wallet in native) {
      if (wallet.address == storedAddress ||
          wallet.addresses.any((item) => item.address == storedAddress)) {
        return wallet.name;
      }
    }
    for (final wallet in await PreferencesService().getWatchWallets()) {
      if (wallet.address == storedAddress) return wallet.name;
    }
    return 'Wallet';
  }

  Future<WalletSnapshot> _loadSnapshot() async {
    final generation = ++_loadGeneration;
    _progress = _lastSnapshot;
    final account = await _account;
    final results = await Future.wait([
      _api.loadWallet(
        widget.address,
        transactionLimit: _historyLimit,
        includeNativeTransactions: false,
        includeAssetHistory: false,
        onProgress: (snapshot) {
          if (mounted && generation == _loadGeneration) {
            setState(() {
              _progress =
                  _lastSnapshot?.withFreshHoldings(snapshot) ?? snapshot;
              _lastSnapshot = _progress;
            });
            if (_activityStarted) {
              _activity.seed('Legacy covenant history', snapshot.transactions);
            }
            _rememberActivityOrigins(snapshot.kcc20Tokens);
          }
        },
      ),
      _api.loadBalanceSompiForAddresses(account.networkAddresses),
      _api.loadUtxosForAddresses(account.networkAddresses),
    ]);
    final snapshot = results[0] as WalletSnapshot;
    final balance = results[1] as int;
    final utxoCount = (jsonDecode(results[2] as String) as List).length;
    final combined = (_lastSnapshot?.withFreshHoldings(snapshot) ?? snapshot)
        .withAccountData(
          balanceSompi: balance,
          utxoCount: utxoCount,
          transactions: snapshot.transactions,
        );
    if (mounted && generation == _loadGeneration) {
      _lastSnapshot = combined;
      _progress = combined;
    }
    return combined;
  }

  void _rememberActivityOrigins(List<WalletAsset> assets) {
    var changed = false;
    for (final asset in assets) {
      final cid = asset.covenantId;
      if (cid == null || asset.activityOrigins.isEmpty) continue;
      final ids = _heldOrigins.putIfAbsent(cid, () => <String>{});
      final before = ids.length;
      ids.addAll(asset.activityOrigins);
      changed |= ids.length != before;
    }
    if (!changed) return;
    _originHistoryTimer?.cancel();
    _originHistoryTimer = Timer(const Duration(milliseconds: 800), () {
      if (mounted && _activityStarted) {
        unawaited(_loadActivity(only: {'Covenant history'}));
      }
    });
  }

  Future<void> _refresh() async {
    if (!mounted) return;
    setState(() {
      _api = widget.api ?? KaspaApi();
      _account = HdAccountService().resolve(widget.address);
      _kasBalance = _loadAccountBalance();
      _balance = _loadAccountBalanceSnapshot();
      _snapshot = _loadSnapshot();
      _walletName = _loadWalletName();
    });
    try {
      await Future.wait<Object?>([
        _snapshot,
        _kasBalance,
        _balance,
        if (_activityStarted) _loadActivity(),
      ]);
    } catch (_) {
      /* FutureBuilder/source warnings retain readable cached data. */
    }
  }

  Future<List<WalletTransaction>> _loadLocalActivity() async {
    final account = await _account;
    return Future.wait(
      {
        ...account.networkAddresses,
        widget.address,
        account.primaryAddress,
        if (dagDexTn10Enabled)
          NetworkSettings.addressForNetwork(widget.address),
      }.map(ActivityStore().load),
    ).then((lists) => lists.expand((items) => items).toList());
  }

  Future<void> _loadActivity({Set<String>? only}) {
    _activityStarted = true;
    final account = _account, limit = _historyLimit + 1;
    final Map<String, ActivitySourceLoader> sources = {
      'KAS history': (publish, warn) {
        Future<List<WalletTransaction>> task() async =>
            _api.loadNativeTransactionsForAddresses(
              (await account).networkAddresses,
              limit: limit,
              onProgress: publish,
              onWarning: warn,
            );
        return _nativeActivity = task();
      },
      'Saved activity': (_, __) => _loadLocalActivity(),
      'KRC20 history': (_, __) async => _api.loadKrc20Transactions(
        (await account).primaryAddress,
        limit: limit,
      ),
      'KRON history': (_, __) async => _api.loadKronTransactions(
        (await account).primaryAddress,
        limit: limit,
      ),
      'NFT/name history': (_, __) async =>
          _api.loadSupplementalAssetTransactions(
            (await account).primaryAddress,
            limit: limit,
          ),
      'Covenant history': (publish, warn) async {
        final native =
            await (_nativeActivity ?? Future.value(<WalletTransaction>[]));
        final refs = <String, Set<String>>{};
        for (final tx in native) {
          for (final entry in tx.covenantTransactions.entries) {
            refs.putIfAbsent(entry.key, () => <String>{}).addAll(entry.value);
          }
        }
        for (final entry in _heldOrigins.entries) {
          refs
              .putIfAbsent(entry.key, () => <String>{})
              .addAll(entry.value.take(limit));
        }
        return _api.standardKcc20.historyForTransactions(
          (await account).primaryAddress,
          refs,
          limit: limit,
          onProgress: publish,
          onWarning: warn,
        );
      },
    };
    return _activity.reload(
      only == null
          ? sources
          : {
              for (final entry in sources.entries)
                if (only.contains(entry.key)) entry.key: entry.value,
            },
    );
  }

  void _toggleActivity() {
    setState(() {
      _activityExpanded = !_activityExpanded;
      if (_activityExpanded && !_activityStarted) unawaited(_loadActivity());
    });
  }

  Future<void> _compoundUtxos() async {
    if (_compounding) return;
    setState(() => _compounding = true);
    try {
      final security = NativeSecurity();
      final account = await _account;
      if (!await security.hasNativeWalletFor(account.primaryAddress)) {
        throw StateError(
          'This watch-only wallet cannot authorize UTXO compound.',
        );
      }
      final api = KaspaApi();
      final results = await Future.wait([
        api.loadUtxosForAddresses(account.networkAddresses),
        api.loadFeeRate(),
      ]);
      final all = (jsonDecode(results[0] as String) as List)
          .whereType<Map>()
          .toList();
      if (all.length < 2) {
        throw StateError('At least two spendable UTXOs are required.');
      }
      int amount(Map item) {
        final value = item['utxoEntry'];
        final raw = value is Map ? value['amount'] : null;
        return raw is num ? raw.toInt() : int.tryParse('$raw') ?? 0;
      }

      all.sort((a, b) => amount(a).compareTo(amount(b)));
      final selected = all.length <= 80
          ? all
          : <Map>[...all.take(79), all.last];
      final payment = await SignerService().prepare(
        sender: account.primaryAddress,
        recipient: account.primaryAddress,
        amountSompi: 0,
        feeRate: results[1] as double,
        utxosJson: jsonEncode(selected),
        walletAddress: account.primaryAddress,
        signers: account.transactionSigners,
        sendAll: true,
      );
      if (!mounted) return;
      final approved = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) =>
            _ConfirmCompound(payment: payment, totalUtxos: all.length),
      );
      if (approved != true || !mounted) return;
      final authenticated = await security.authenticate(
        context,
        'Authorize UTXO compound',
      );
      if (!authenticated) return;
      final signed = await SignerService().sign(payment);
      final broadcastId = await api.broadcast(signed.submitJson);
      if (broadcastId.isNotEmpty && broadcastId != signed.transactionId) {
        throw StateError('Node returned a mismatching transaction ID.');
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '${payment.inputCount} UTXOs compounded into one. '
            'TX ${signed.transactionId.substring(0, 10)}…',
          ),
        ),
      );
      _refresh();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(error.toString().replaceFirst('Bad state: ', '')),
        ),
      );
    } finally {
      if (mounted) setState(() => _compounding = false);
    }
  }

  // Use the L1 dashboard itself; only data and available network actions differ.
  Widget _buildZkas(ZkasSession session) => ValueListenableBuilder<bool>(
    valueListenable: PrivacySettings.hideAmounts,
    builder: (context, hideAmounts, _) => SafeArea(
      child: RefreshIndicator(
        onRefresh: session.refresh,
        child: WalletResponsiveLayout(
          children: [
            WalletDashboardHeader(
              onSwitchWallet: widget.onSwitchWallet,
              onReload: session.refresh,
              networkSelector: WalletNetworkChip(onTap: widget.onChooseNetwork),
            ),
            SizedBox(height: walletDashboardSpacing),
            FutureBuilder<String>(
              future: _walletName,
              builder: (context, name) => _BalanceCard(
                fastBalanceSompi: session.balance,
                hideAmounts: hideAmounts,
                walletName: name.data ?? 'Wallet',
                onTogglePrivacy: () =>
                    PrivacySettings.setHideAmounts(!hideAmounts),
                symbol: 'ZKAS',
                balanceDetail: session.dashboardSyncLabel,
              ),
            ),
            ZkasBalanceBreakdown(session: session, hideAmounts: hideAmounts),
            if (session.showSyncActivity) ...[
              const SizedBox(height: 12),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 6),
                child: ZkasSyncActivity(session: session),
              ),
            ],
            if (session.checkpointBlocked && session.canRecheckHistory) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => confirmZkasHistoryRecheck(context, session),
                icon: const Icon(Icons.manage_search_outlined),
                label: const Text('Recheck ZKAS balance'),
              ),
            ],
            if (session.historyCheckError case final error?) ...[
              const SizedBox(height: 8),
              Text(
                error,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ],
            const SizedBox(height: 16),
            _WalletActionGrid(
              actions: [
                (Icons.arrow_upward_rounded, 'SEND', widget.onSend),
                (Icons.arrow_downward_rounded, 'RECEIVE', widget.onReceive),
                (
                  Icons.travel_explore_rounded,
                  'EXPLORER',
                  () => _openFeature<void>(const ZkasExplorerScreen()),
                ),
                if (isAndroidNative)
                  (
                    Icons.swap_horiz_rounded,
                    'SWAP',
                    () => _openFeature<void>(ZkasSwapScreen(session: session)),
                  ),
              ],
            ),
          ],
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final zkas = widget.zkas;
    if (zkas != null) return _buildZkas(zkas);
    return ValueListenableBuilder<bool>(
      valueListenable: PrivacySettings.hideAmounts,
      builder: (context, hideAmounts, _) => SafeArea(
        child: RefreshIndicator(
          onRefresh: _refresh,
          child: FutureBuilder<WalletSnapshot>(
            future: _snapshot,
            builder: (context, snapshot) => WalletResponsiveLayout(
              desktopNavigator: widget.desktopNavigator,
              desktopSection: _desktopSection,
              onDesktopOverview: () => _showDesktopSection('assets'),
              children: [
                WalletDashboardHeader(
                  onSwitchWallet: widget.onSwitchWallet,
                  onReload: _refresh,
                  networkSelector: WalletNetworkChip(
                    onTap: widget.onChooseNetwork,
                  ),
                  notifications:
                      NetworkSettings.network.value == KaspaNetwork.mainnet
                      ? NexusBell(
                          address: widget.address,
                          navigatorKey: widget.desktopNavigator,
                        )
                      : null,
                ),
                SizedBox(height: walletDashboardSpacing),
                FutureBuilder<int>(
                  future: _kasBalance,
                  builder: (context, kasBalance) =>
                      FutureBuilder<WalletSnapshot>(
                        future: _balance,
                        builder: (context, balance) => FutureBuilder<String>(
                          future: _walletName,
                          builder: (context, name) => _BalanceCard(
                            snapshot: balance,
                            fastBalanceSompi: kasBalance.data,
                            hideAmounts: hideAmounts,
                            walletName: name.data ?? 'Wallet',
                            onTogglePrivacy: () =>
                                PrivacySettings.setHideAmounts(!hideAmounts),
                          ),
                        ),
                      ),
                ),
                const SizedBox(height: 16),
                WalletDashboardActions(
                  onSend: widget.onSend,
                  onReceive: widget.onReceive,
                  onVaults: _openVaults,
                  onSwap: () async {
                    await _openFeature<void>(
                      DexSelectionScreen(
                        address: NetworkSettings.addressForNetwork(
                          widget.address,
                        ),
                      ),
                    );
                    if (mounted) _refresh();
                  },
                  onBrowser: _openBrowser,
                  onPairDapp: !isAndroidNative && NetworkSettings.isTestnet
                      ? () => ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(
                            content: Text(
                              'dApp sessions are available on Layer 1 and supported Layer 2 networks.',
                            ),
                          ),
                        )
                      : widget.onPairDapps,
                  onAgora: _openAgora,
                  onSettings: widget.onSettings,
                  onAssets: () => _showDesktopSection('assets'),
                  onActivity: () => _showDesktopSection('activity'),
                  onUtxos: () => _showDesktopSection('utxos'),
                ),
                if (otsEnabled(NetworkSettings.network.value))
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: OutlinedButton.icon(
                      icon: const Icon(Icons.lock_outline),
                      label: const Text('OTS Vault · TN10 experiment'),
                      onPressed: () => _openFeature<void>(
                        OtsTn10Screen(
                          address: NetworkSettings.addressForNetwork(
                            widget.address,
                          ),
                        ),
                      ),
                    ),
                  ),
                if (genesisZeroEnabled(NetworkSettings.network.value))
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: OutlinedButton.icon(
                      icon: const Icon(Icons.collections_bookmark_outlined),
                      label: const Text('Genesis Zero · TN10'),
                      onPressed: () {
                        final sender = NetworkSettings.addressForNetwork(
                          widget.address,
                        );
                        _openFeature<void>(
                          GenesisZeroTn10Screen(
                            sender: sender,
                            walletCurrent: () =>
                                mounted &&
                                NetworkSettings.isTestnet &&
                                NetworkSettings.addressForNetwork(
                                      widget.address,
                                    ) ==
                                    sender,
                          ),
                        );
                      },
                    ),
                  ),
                const SizedBox(height: 32),
                if (isWindowsDesktop && !snapshot.hasData && _progress == null)
                  snapshot.hasError
                      ? _ErrorCard(error: snapshot.error, onRetry: _refresh)
                      : const Center(child: CircularProgressIndicator()),
                if ((!isWindowsDesktop || _desktopSection == 'assets') &&
                    (snapshot.hasData || _progress != null)) ...[
                  Hub21Readable(
                    child: Text(
                      displayLabel('ASSETS & NAMES'),
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 1.2,
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  _AssetOverview(
                    data: _progress ?? snapshot.data!,
                    loading: snapshot.connectionState != ConnectionState.done,
                    address: widget.address,
                    onSendAsset: widget.onSendAsset,
                    hideAmounts: hideAmounts,
                  ),
                  const SizedBox(height: 12),
                ],
                if ((!isWindowsDesktop || _desktopSection == 'utxos') &&
                    (snapshot.hasData || _progress != null)) ...[
                  _UtxoCard(
                    count: (snapshot.data ?? _progress!).utxoCount,
                    working: _compounding,
                    onCompound: _compoundUtxos,
                  ),
                  const SizedBox(height: 32),
                ],
                if (!isWindowsDesktop || _desktopSection == 'activity') ...[
                  InkWell(
                    onTap: isWindowsDesktop ? null : _toggleActivity,
                    borderRadius: BorderRadius.circular(14),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      child: Row(
                        children: [
                          Expanded(
                            child: Hub21Readable(
                              child: Text(
                                displayLabel('ACTIVITY'),
                                style: const TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w900,
                                  letterSpacing: 1.2,
                                ),
                              ),
                            ),
                          ),
                          if (!isWindowsDesktop)
                            Icon(
                              _activityExpanded
                                  ? Icons.expand_less_rounded
                                  : Icons.expand_more_rounded,
                            ),
                        ],
                      ),
                    ),
                  ),
                  if (_activityExpanded || isWindowsDesktop) ...[
                    const SizedBox(height: 12),
                    ValueListenableBuilder<ActivityFeedState>(
                      valueListenable: _activity,
                      builder: (context, activity, _) => Column(
                        children: [
                          if (activity.loading.isNotEmpty &&
                              activity.items.isEmpty)
                            const Padding(
                              padding: EdgeInsets.all(36),
                              child: CircularProgressIndicator(),
                            ),
                          if (activity.loading.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              child: Text(
                                'Loading: ${activity.loading.join(', ')}',
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ),
                          if (activity.warnings.isNotEmpty)
                            Card(
                              child: Padding(
                                padding: const EdgeInsets.all(16),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    const Text('Activity is incomplete'),
                                    const SizedBox(height: 8),
                                    ...activity.warnings.values.map(
                                      (message) => Text(message),
                                    ),
                                    const SizedBox(height: 8),
                                    OutlinedButton.icon(
                                      onPressed:
                                          activity.warnings.keys.every(
                                            activity.loading.contains,
                                          )
                                          ? null
                                          : () => unawaited(
                                              _loadActivity(
                                                only: activity.warnings.keys
                                                    .toSet(),
                                              ),
                                            ),
                                      icon: const Icon(Icons.refresh_rounded),
                                      label: const Text('Retry activity'),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          if (activity.loading.isEmpty &&
                              activity.warnings.isEmpty &&
                              activity.items.isEmpty)
                            const _EmptyActivity(),
                          ...activity.items.map(
                            (tx) => WalletActivityTile(
                              transaction: tx,
                              walletAddress: widget.address,
                              hideAmounts: hideAmounts,
                            ),
                          ),
                          if (activity.hasMore)
                            OutlinedButton.icon(
                              onPressed:
                                  activity.loading.contains('KAS history')
                                  ? null
                                  : () => setState(() {
                                      _historyLimit += 50;
                                      _activity.showMore();
                                      unawaited(_loadActivity());
                                    }),
                              icon: const Icon(Icons.expand_more_rounded),
                              label: Text(buttonLabel('LOAD MORE ACTIVITY')),
                            ),
                        ],
                      ),
                    ),
                  ],
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _AssetOverview extends StatelessWidget {
  const _AssetOverview({
    required this.data,
    required this.loading,
    required this.address,
    required this.onSendAsset,
    required this.hideAmounts,
  });
  final WalletSnapshot data;
  final bool loading;
  final String address;
  final ValueChanged<AssetSendIntent> onSendAsset;
  final bool hideAmounts;

  @override
  Widget build(BuildContext context) {
    final empty =
        data.krc20Tokens.isEmpty &&
        data.kcc20Tokens.isEmpty &&
        data.krc721Collections.isEmpty &&
        data.knsDomains.isEmpty &&
        data.dotkNames.isEmpty;
    return Container(
      padding: const EdgeInsets.all(17),
      decoration: KasVaultTheme.isDecorative
          ? kaspireDecorativeDecoration()
          : BoxDecoration(
              color: KasVaultTheme.panel,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: KasVaultTheme.line),
            ),
      child: NeptuneAssetArtwork(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            AssetDiscoveryNotice(
              empty: empty,
              loading: loading,
              warning: data.assetWarning,
              complete: data.assetDiscoveryComplete,
            ),
            if (data.krc20Tokens.isNotEmpty)
              _AssetSection(
                title: 'KRC-20 TOKENS',
                count: data.krc20Tokens.length,
                children: data.krc20Tokens
                    .map(
                      (asset) => WalletAssetRow(
                        asset: asset,
                        hideAmount: hideAmounts,
                        onTap: () => Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => Krc20TokenDetailScreen(
                              asset: asset,
                              usdToFiat: data.usdToFiat,
                              fiatCode: data.fiatCode,
                              fiatSymbol: data.fiatSymbol,
                              onSend: () => onSendAsset(
                                AssetSendIntent.krc20(
                                  asset.symbol,
                                  wallet: data,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    )
                    .toList(),
              ),
            if (data.kcc20Tokens.isNotEmpty)
              _AssetSection(
                title: 'KCC20 COVENANT TOKENS',
                count: data.kcc20Tokens.length,
                children: data.kcc20Tokens
                    .map(
                      (asset) => WalletAssetRow(
                        asset: asset,
                        hideAmount: hideAmounts,
                        onTap: asset.standard == 'dagdex-kcc20'
                            ? () => Navigator.of(context).push(
                                MaterialPageRoute<void>(
                                  builder: (detailContext) => Krc20TokenDetailScreen(
                                    asset: asset,
                                    usdToFiat: data.usdToFiat,
                                    fiatCode: data.fiatCode,
                                    fiatSymbol: data.fiatSymbol,
                                    onSend: null,
                                    onSwap:
                                        dagDexTn10Enabled &&
                                            DagDexRoute.byToken.containsKey(
                                              asset.covenantId,
                                            )
                                        ? () => Navigator.of(detailContext).push(
                                            MaterialPageRoute<void>(
                                              builder: (_) => DagDexTn10Screen(
                                                sender:
                                                    NetworkSettings.addressForNetwork(
                                                      address,
                                                    ),
                                                initialTokenId:
                                                    asset.covenantId,
                                              ),
                                            ),
                                          )
                                        : null,
                                  ),
                                ),
                              )
                            : asset.standard == 'kforge-kcc20'
                            ? () => Navigator.of(context).push(
                                MaterialPageRoute<void>(
                                  builder: (_) => KForgeScreen(
                                    address: NetworkSettings.addressForNetwork(
                                      address,
                                    ),
                                    initialTokenId:
                                        asset.covenantId ?? asset.id,
                                  ),
                                ),
                              )
                            : asset.standard == 'kasforge-kcc20'
                            ? () => Navigator.of(context).push(
                                MaterialPageRoute<void>(
                                  builder: (_) => KasForgeScreen(
                                    address: NetworkSettings.addressForNetwork(
                                      address,
                                    ),
                                    initialTokenId:
                                        asset.covenantId ?? asset.id,
                                  ),
                                ),
                              )
                            : (asset.standard == 'kasseal-kcc20' ||
                                  asset.standard == 'kasparocket-kcc20')
                            ? () => Navigator.of(context).push(
                                MaterialPageRoute<void>(
                                  builder: (detailContext) => Krc20TokenDetailScreen(
                                    asset: asset,
                                    usdToFiat: data.usdToFiat,
                                    fiatCode: data.fiatCode,
                                    fiatSymbol: data.fiatSymbol,
                                    onSend: () => onSendAsset(
                                      AssetSendIntent.kcc20(
                                        asset.symbol,
                                        asset.covenantId ?? asset.id ?? '',
                                        wallet: data,
                                      ),
                                    ),
                                    onSwap: () => Navigator.of(detailContext).push(
                                      MaterialPageRoute<void>(
                                        builder: (_) =>
                                            asset.standard == 'kasseal-kcc20'
                                            ? KassealScreen(
                                                address: address,
                                                tokenId:
                                                    asset.covenantId ??
                                                    asset.id,
                                              )
                                            : KaspaRocketScreen(
                                                address:
                                                    NetworkSettings.addressForNetwork(
                                                      address,
                                                    ),
                                                initialTokenId:
                                                    asset.covenantId ??
                                                    asset.id,
                                              ),
                                      ),
                                    ),
                                  ),
                                ),
                              )
                            : () => onSendAsset(
                                AssetSendIntent.kcc20(
                                  asset.symbol,
                                  asset.covenantId ?? asset.id ?? '',
                                  wallet: data,
                                ),
                              ),
                      ),
                    )
                    .toList(),
              ),
            if (data.krc721Collections.isNotEmpty)
              _AssetSection(
                title: 'KRC-721 COLLECTIONS',
                count: data.krc721Collections.length,
                children: data.krc721Collections
                    .map(
                      (asset) => WalletAssetRow(
                        asset: asset,
                        hideAmount: hideAmounts,
                        onTap: () => Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) => NftCollectionScreen(
                              address: address,
                              ticker: asset.symbol,
                              onSend: (nft) => onSendAsset(
                                AssetSendIntent.krc721(
                                  nft.ticker,
                                  tokenId: nft.tokenId,
                                  wallet: data,
                                  nft: nft,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    )
                    .toList(),
              ),
            if (data.knsDomains.isNotEmpty)
              _AssetSection(
                title: 'KNS DOMAINS',
                count: data.knsDomains.length,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: data.knsDomains
                        .map(
                          (domain) => ActionChip(
                            avatar: Icon(
                              Icons.language_rounded,
                              size: 17,
                              color: KasVaultTheme.mint,
                            ),
                            label: Text(domain.name),
                            onPressed: () => onSendAsset(
                              AssetSendIntent.kns(
                                domain.name,
                                domain.assetId,
                                wallet: data,
                              ),
                            ),
                          ),
                        )
                        .toList(),
                  ),
                ],
              ),
            if (data.dotkNames.isNotEmpty)
              _AssetSection(
                title: 'DOT.K NAMES',
                count: data.dotkNames.length,
                children: [
                  const Padding(
                    padding: EdgeInsets.only(bottom: 8),
                    child: Text(
                      'Directory listing · tap a name to verify ownership.',
                    ),
                  ),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: data.dotkNames
                        .map(
                          (name) => ActionChip(
                            avatar: Icon(
                              Icons.alternate_email_rounded,
                              size: 17,
                              color: KasVaultTheme.mint,
                            ),
                            label: Text(name.name),
                            onPressed: () => Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => DotkNameScreen(name: name),
                              ),
                            ),
                          ),
                        )
                        .toList(),
                  ),
                ],
              ),
            if (data.assetWarning?.contains(
                  'dot.k names are temporarily unavailable',
                ) ==
                true)
              const Padding(
                padding: EdgeInsets.only(top: 12),
                child: Text(
                  'dot.k names could not be loaded. Pull to refresh to retry.',
                ),
              ),
            if (data.assetWarning?.contains('KNS loading incomplete:') == true)
              const Padding(
                padding: EdgeInsets.only(top: 12),
                child: Text(
                  'KNS: not all pages could be loaded. Already loaded '
                  'names are shown. Pull to refresh to retry.',
                  style: TextStyle(color: Color(0xFFFFD779), height: 1.4),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _AssetSection extends StatelessWidget {
  const _AssetSection({
    required this.title,
    required this.count,
    required this.children,
  });

  final String title;
  final int count;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Theme(
    data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
    child: Material(
      type: MaterialType.transparency,
      child: ExpansionTile(
        key: PageStorageKey(title),
        tilePadding: EdgeInsets.zero,
        childrenPadding: const EdgeInsets.only(bottom: 10),
        leading: Icon(Icons.layers_outlined, color: KasVaultTheme.mint),
        title: Text(
          displayLabel(title),
          style: const TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w900,
            letterSpacing: .7,
          ),
        ),
        subtitle: Text('$count asset${count == 1 ? '' : 's'}'),
        children: children,
      ),
    ),
  );
}

class WalletAssetRow extends StatelessWidget {
  const WalletAssetRow({
    super.key,
    required this.asset,
    required this.hideAmount,
    this.onTap,
  });
  final WalletAsset asset;
  final bool hideAmount;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => InkWell(
    onTap: onTap,
    borderRadius: BorderRadius.circular(12),
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 7),
      child: Row(
        children: [
          _AssetIcon(asset: asset),
          const SizedBox(width: 11),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  asset.symbol,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 3),
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    hideAmount ? '••••••' : _formatAssetBalance(asset),
                    maxLines: 1,
                    style: const TextStyle(
                      color: KasVaultTheme.muted,
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                Krc20LockedBalance(asset: asset, hideAmount: hideAmount),
              ],
            ),
          ),
          if (onTap != null) ...[
            const SizedBox(width: 6),
            const Icon(Icons.chevron_right_rounded, color: KasVaultTheme.muted),
          ],
        ],
      ),
    ),
  );

  static String _formatAssetBalance(WalletAsset asset) {
    final raw = BigInt.tryParse(asset.rawBalance ?? '');
    if (raw != null) return formatRawTokenAmount(raw, asset.decimals);
    final value = asset.balance;
    return formatEnglishNumber(
      value,
      decimals: value == value.roundToDouble() ? 0 : 8,
      trimTrailingZeros: true,
    );
  }
}

class _AssetIcon extends StatelessWidget {
  const _AssetIcon({required this.asset});
  final WalletAsset asset;

  @override
  Widget build(BuildContext context) {
    final fallback = ColoredBox(
      color: KasVaultTheme.mint.withValues(alpha: .12),
      child: Center(
        child: Text(
          asset.symbol.isEmpty ? '?' : asset.symbol.substring(0, 1),
          style: TextStyle(
            color: KasVaultTheme.mint,
            fontWeight: FontWeight.w900,
          ),
        ),
      ),
    );
    return ClipOval(
      child: SizedBox.square(
        dimension: 36,
        child: asset.imageUrl == null
            ? fallback
            : Krc721Image(
                asset.imageUrl!,
                fit: BoxFit.cover,
                placeholder: fallback,
              ),
      ),
    );
  }
}

double get walletDashboardSpacing => KasVaultTheme.isNeptune
    ? 20
    : KasVaultTheme.isDecorative
    ? 50
    : 28;

class _BalanceCard extends StatelessWidget {
  const _BalanceCard({
    this.snapshot = const AsyncSnapshot.nothing(),
    required this.fastBalanceSompi,
    required this.hideAmounts,
    required this.walletName,
    required this.onTogglePrivacy,
    this.symbol = 'KAS',
    this.balanceDetail,
  });
  final AsyncSnapshot<WalletSnapshot> snapshot;
  final int? fastBalanceSompi;
  final bool hideAmounts;
  final String walletName;
  final VoidCallback onTogglePrivacy;
  final String symbol;
  final String? balanceDetail;
  @override
  Widget build(BuildContext context) {
    final data = snapshot.data;
    final balanceKas =
        data?.balanceKas ??
        (fastBalanceSompi == null ? null : fastBalanceSompi! / 100000000);
    final kas = hideAmounts
        ? '••••••'
        : balanceKas == null
        ? '—'
        : formatEnglishNumber(balanceKas, decimals: 4);
    final fiat =
        balanceDetail ??
        (hideAmounts
            ? 'Amounts hidden'
            : data?.fiatValue == null
            ? 'Live balance'
            : '${data!.fiatSymbol}${formatEnglishNumber(data.fiatValue!, decimals: 2)} ${data.fiatCode}');
    if (KasVaultTheme.isDecorative) {
      return Hub21BalanceCard(
        walletName: walletName,
        amount: kas,
        symbol: symbol,
        fiat: fiat,
        hideAmounts: hideAmounts,
        onTogglePrivacy: onTogglePrivacy,
      );
    }
    return Container(
      padding: const EdgeInsets.all(24),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            Color.alphaBlend(
              KasVaultTheme.mint.withValues(alpha: .22),
              KasVaultTheme.panel,
            ),
            KasVaultTheme.panel,
          ],
        ),
        borderRadius: BorderRadius.circular(28),
        border: Border.all(color: KasVaultTheme.mint.withValues(alpha: .4)),
        boxShadow: [
          BoxShadow(
            color: KasVaultTheme.mint.withValues(alpha: .13),
            blurRadius: 34,
            spreadRadius: -8,
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      walletName,
                      style: const TextStyle(
                        fontSize: 17,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      displayLabel('TOTAL BALANCE'),
                      style: TextStyle(
                        color: KasVaultTheme.muted,
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 1.2,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                onPressed: onTogglePrivacy,
                tooltip: hideAmounts ? 'Show balances' : 'Hide balances',
                icon: Icon(
                  hideAmounts
                      ? Icons.visibility_off_rounded
                      : Icons.visibility_rounded,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          FittedBox(
            child: Text(
              '$kas $symbol',
              style: const TextStyle(
                fontSize: 38,
                fontWeight: FontWeight.w900,
                letterSpacing: -1.5,
              ),
            ),
          ),
          const SizedBox(height: 7),
          Text(
            fiat,
            style: TextStyle(
              color: Theme.of(context).colorScheme.primary,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}

class WalletNetworkChip extends StatelessWidget {
  const WalletNetworkChip({super.key, required this.onTap});
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: 'Switch network',
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(20),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
        decoration: KasVaultTheme.isDecorative
            ? kaspireDecorativeDecoration(radius: 20, rim: 2, gold: true)
            : BoxDecoration(
                color: Theme.of(context).colorScheme.primary
                    .withValues(alpha: .14),
                borderRadius: BorderRadius.circular(20),
              ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.circle,
              size: 8,
              color: Theme.of(context).colorScheme.primary,
            ),
            const SizedBox(width: 7),
            Text(
              NetworkSettings.label,
              style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w800),
            ),
            const SizedBox(width: 3),
            const Icon(Icons.expand_more_rounded, size: 16),
          ],
        ),
      ),
    ),
  );
}

/// The same wallet controls, kept inside the persistent pane on Windows.
class WalletDashboardHeader extends StatelessWidget {
  const WalletDashboardHeader({
    super.key,
    required this.onSwitchWallet,
    required this.onReload,
    required this.networkSelector,
    this.notifications,
  });
  final VoidCallback onSwitchWallet, onReload;
  final Widget networkSelector;
  final Widget? notifications;

  @override
  Widget build(BuildContext context) {
    final controls = <Widget>[
      KaspireHeaderIconFrame(
        child: IconButton(
          onPressed: onSwitchWallet,
          tooltip: 'Switch wallet',
          icon: const Icon(Icons.account_balance_wallet_outlined),
        ),
      ),
      if (isWindowsDesktop) const SizedBox(width: 8),
      if (isWindowsDesktop)
        Expanded(
          child: Align(alignment: Alignment.centerLeft, child: networkSelector),
        )
      else
        networkSelector,
      if (notifications != null) notifications!,
      if (isWindowsDesktop)
        KaspireHeaderIconFrame(
          child: IconButton(
            onPressed: onReload,
            tooltip: 'Reload',
            icon: const Icon(Icons.refresh_rounded),
          ),
        ),
    ];
    return isWindowsDesktop
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const KaspireWordmark(height: 19),
              const SizedBox(height: 12),
              Row(children: controls),
            ],
          )
        : LayoutBuilder(
            builder: (context, constraints) {
              if (KasVaultTheme.isCosmic &&
                  (constraints.maxWidth < 300 ||
                      MediaQuery.textScalerOf(context).scale(1) > 1.3)) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const KaspireWordmark(height: 19),
                    const SizedBox(height: 10),
                    SizedBox(
                      width: double.infinity,
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerRight,
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: controls,
                        ),
                      ),
                    ),
                  ],
                );
              }
              return Row(
                children: [
                  const Expanded(child: KaspireWordmark(height: 19)),
                  ...controls,
                ],
              );
            },
          );
  }
}

class WalletDashboardActions extends StatelessWidget {
  const WalletDashboardActions({
    super.key,
    required this.onSend,
    required this.onReceive,
    required this.onVaults,
    required this.onSwap,
    required this.onBrowser,
    required this.onPairDapp,
    required this.onAgora,
    required this.onSettings,
    required this.onAssets,
    required this.onActivity,
    required this.onUtxos,
  });
  final VoidCallback onAssets, onActivity, onUtxos;
  final VoidCallback onSend,
      onReceive,
      onVaults,
      onSwap,
      onBrowser,
      onPairDapp,
      onAgora,
      onSettings;
  @override
  Widget build(BuildContext context) {
    final actions = [
      (Icons.arrow_upward_rounded, 'SEND', onSend),
      (Icons.arrow_downward_rounded, 'RECEIVE', onReceive),
      (Icons.lock_person_outlined, 'VAULTS', onVaults),
      (Icons.swap_horiz_rounded, 'SWAP', onSwap),
      if (!isWindowsDesktop) (Icons.public_rounded, 'BROWSER', onBrowser),
      if (!isWindowsDesktop)
        (Icons.qr_code_scanner_rounded, 'PAIR DAPP', onPairDapp),
      (Icons.account_balance_rounded, 'K-AGORA', onAgora),
      if (isWindowsDesktop)
        (Icons.tune_rounded, 'SETTINGS', onSettings)
      else
        (
          Icons.travel_explore_rounded,
          'EXPLORER',
          () => Navigator.of(context).push(
            MaterialPageRoute<void>(builder: (_) => const ExplorerScreen()),
          ),
        ),
      if (isWindowsDesktop) ...[
        (Icons.layers_outlined, 'ASSETS', onAssets),
        (Icons.history_rounded, 'ACTIVITY', onActivity),
        (Icons.join_inner_rounded, 'UTXOs', onUtxos),
      ],
    ];
    return _WalletActionGrid(actions: actions);
  }
}

class _WalletActionGrid extends StatelessWidget {
  const _WalletActionGrid({required this.actions});
  final List<(IconData, String, VoidCallback)> actions;

  @override
  Widget build(BuildContext context) {
    final columns = isWindowsDesktop ? 3 : 4;
    Widget row(int start) => Row(
      children: [
        for (var i = start; i < start + columns; i++) ...[
          if (i > start) const SizedBox(width: 8),
          if (i >= actions.length)
            const Spacer()
          else
            Expanded(
              child: SizedBox(
                height:
                    (KasVaultTheme.isCosmic ||
                        AppSettings.theme.value == KaspireTheme.glacier)
                    ? (64 + MediaQuery.textScalerOf(context).scale(11)).clamp(
                        76.0,
                        140.0,
                      )
                    : 76,
                child: _Action(
                  icon: actions[i].$1,
                  label: actions[i].$2,
                  onTap: actions[i].$3,
                ),
              ),
            ),
        ],
      ],
    );
    return Column(
      children: [
        for (var start = 0; start < actions.length; start += columns) ...[
          if (start > 0) const SizedBox(height: 8),
          row(start),
        ],
      ],
    );
  }
}

class _Action extends StatelessWidget {
  const _Action({required this.icon, required this.label, required this.onTap});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final action = KasVaultTheme.isDecorative
        ? Hub21Action(icon: icon, label: label, onTap: onTap)
        : InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(18),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 8),
              decoration: BoxDecoration(
                color: KasVaultTheme.panel,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: KasVaultTheme.line),
              ),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, color: Theme.of(context).colorScheme.primary),
                  const SizedBox(height: 7),
                  FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      buttonLabel(label),
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w900,
                        letterSpacing: .2,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          );
    return isWindowsDesktop ? Semantics(button: true, child: action) : action;
  }
}

class _UtxoCard extends StatelessWidget {
  const _UtxoCard({
    required this.count,
    required this.working,
    required this.onCompound,
  });

  final int count;
  final bool working;
  final VoidCallback onCompound;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(17),
    decoration: KasVaultTheme.isDecorative
        ? kaspireDecorativeDecoration(radius: 18, rim: 2.5)
        : BoxDecoration(
            color: KasVaultTheme.panel,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: KasVaultTheme.line),
          ),
    child: Row(
      children: [
        CircleAvatar(
          backgroundColor: KasVaultTheme.mint.withValues(alpha: .13),
          child: Icon(Icons.join_inner_rounded, color: KasVaultTheme.mint),
        ),
        const SizedBox(width: 13),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'UTXOs',
                style: TextStyle(fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 3),
              Text(
                '$count spendable output${count == 1 ? '' : 's'}',
                style: const TextStyle(
                  color: KasVaultTheme.muted,
                  fontSize: 12,
                ),
              ),
            ],
          ),
        ),
        FilledButton.icon(
          onPressed: count > 1 && !working ? onCompound : null,
          icon: working
              ? const SizedBox.square(
                  dimension: 15,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.compress_rounded, size: 18),
          label: Text(buttonLabel(working ? 'WORKING' : 'COMPOUND')),
        ),
      ],
    ),
  );
}

class _ConfirmCompound extends StatelessWidget {
  const _ConfirmCompound({required this.payment, required this.totalUtxos});

  final PreparedPayment payment;
  final int totalUtxos;

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('Compound UTXOs'),
    content: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text('This sends selected KAS outputs back to your own address.'),
        const SizedBox(height: 18),
        _CompoundRow('Wallet UTXOs', '$totalUtxos'),
        _CompoundRow('Inputs selected', '${payment.inputCount}'),
        const _CompoundRow('Resulting outputs', '1'),
        _CompoundRow(
          'Network fee',
          '${formatEnglishNumber(payment.feeKas, decimals: 8)} KAS',
        ),
        if (totalUtxos > payment.inputCount) ...[
          const SizedBox(height: 12),
          Text(
            '${totalUtxos - payment.inputCount} UTXOs remain for a later '
            'compound because one transaction is limited to 80 inputs.',
            style: const TextStyle(color: KasVaultTheme.muted, fontSize: 12),
          ),
        ],
      ],
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context, false),
        child: Text(buttonLabel('CANCEL')),
      ),
      FilledButton(
        onPressed: () => Navigator.pop(context, true),
        child: Text(buttonLabel('AUTHORIZE')),
      ),
    ],
  );
}

class _CompoundRow extends StatelessWidget {
  const _CompoundRow(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 9),
    child: Row(
      children: [
        Text(label, style: const TextStyle(color: KasVaultTheme.muted)),
        const Spacer(),
        Text(value, style: const TextStyle(fontWeight: FontWeight.w800)),
      ],
    ),
  );
}

class WalletActivityTile extends StatelessWidget {
  const WalletActivityTile({
    super.key,
    required this.transaction,
    required this.walletAddress,
    required this.hideAmounts,
  });
  final WalletTransaction transaction;
  final String walletAddress;
  final bool hideAmounts;
  @override
  Widget build(BuildContext context) => InkWell(
    onTap: () {
      Navigator.of(context).push(
        MaterialPageRoute(
          builder: (_) => TransactionDetailScreen(
            transaction: transaction,
            walletAddress: walletAddress,
          ),
        ),
      );
    },
    borderRadius: BorderRadius.circular(18),
    child: Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(15),
      decoration: BoxDecoration(
        color: KasVaultTheme.panel,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: KasVaultTheme.line),
      ),
      child: Row(
        children: [
          CircleAvatar(
            backgroundColor: transaction.incoming
                ? KasVaultTheme.mint.withValues(alpha: .13)
                : const Color(0x22FF8A65),
            child: Icon(
              transaction.incoming
                  ? Icons.south_west_rounded
                  : Icons.north_east_rounded,
              color: transaction.incoming
                  ? KasVaultTheme.mint
                  : const Color(0xFFFF8A65),
            ),
          ),
          const SizedBox(width: 13),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 7,
                  runSpacing: 5,
                  children: [
                    Text(
                      transaction.operationLabel ??
                          (transaction.incoming ? 'Received' : 'Sent'),
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 6,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: KasVaultTheme.mint.withValues(alpha: .13),
                        borderRadius: BorderRadius.circular(7),
                      ),
                      child: Text(
                        transaction.assetKind,
                        style: TextStyle(
                          color: KasVaultTheme.mint,
                          fontSize: 9,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 6,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: switch (transaction.status) {
                          TransactionStatus.confirmed =>
                            KasVaultTheme.mint.withValues(alpha: .13),
                          TransactionStatus.failed => const Color(0x33FF6B6B),
                          _ => const Color(0x33FFB65C),
                        },
                        borderRadius: BorderRadius.circular(7),
                      ),
                      child: Text(
                        transaction.status.name.toUpperCase(),
                        style: TextStyle(
                          color: transaction.status == TransactionStatus.failed
                              ? const Color(0xFFFF8A65)
                              : transaction.status ==
                                    TransactionStatus.confirmed
                              ? KasVaultTheme.mint
                              : const Color(0xFFFFB65C),
                          fontSize: 9,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 3),
                Text(
                  "${'${transaction.timestamp.toLocal()}'.split('.').first}  ·  ${transaction.id.length > 10 ? '${transaction.id.substring(0, 10)}…' : transaction.id}",
                  style: const TextStyle(
                    color: KasVaultTheme.muted,
                    fontSize: 12,
                  ),
                ),
                if (transaction.counterparty != null &&
                    transaction.counterparty!.isNotEmpty) ...[
                  const SizedBox(height: 3),
                  Text(
                    '${transaction.incoming ? 'From' : 'To'} '
                    '${_shortAddress(transaction.counterparty!)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: KasVaultTheme.mint,
                      fontFamily: 'monospace',
                      fontSize: 11,
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              hideAmounts
                  ? '••••••'
                  : '${transaction.incoming ? '+' : '-'}${transaction.amountLabel}',
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.right,
              style: TextStyle(
                fontWeight: FontWeight.w900,
                color: transaction.incoming ? KasVaultTheme.mint : Colors.white,
              ),
            ),
          ),
        ],
      ),
    ),
  );

  static String _shortAddress(String value) {
    if (value.length <= 24) return value;
    return '${value.substring(0, 14)}…${value.substring(value.length - 8)}';
  }
}

class _EmptyActivity extends StatelessWidget {
  const _EmptyActivity();
  @override
  Widget build(BuildContext context) => const Padding(
    padding: EdgeInsets.symmetric(vertical: 38),
    child: Column(
      children: [
        Icon(Icons.bolt_outlined, color: KasVaultTheme.muted, size: 36),
        SizedBox(height: 10),
        Text(
          'No transactions yet',
          style: TextStyle(color: KasVaultTheme.muted),
        ),
      ],
    ),
  );
}

class _ErrorCard extends StatelessWidget {
  const _ErrorCard({required this.error, required this.onRetry});
  final Object? error;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final detail = error
        .toString()
        .replaceFirst('KaspaApiException: ', '')
        .replaceFirst('Exception: ', '');
    return Container(
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: const Color(0x22FF6B6B),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              detail.contains('returned') || detail.contains('UTXO')
                  ? 'Security check rejected network data:\n$detail'
                  : 'Live data is temporarily unavailable.\n$detail',
            ),
          ),
          TextButton(onPressed: onRetry, child: const Text('Retry')),
        ],
      ),
    );
  }
}
