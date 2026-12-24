import 'package:flutter/material.dart';

import '../widgets/hub21_material.dart';

import 'package:flutter/services.dart';

import '../models/asset_send_intent.dart';
import 'receive_screen.dart';
import 'send_screen.dart';
import 'settings_screen.dart';
import 'dapp_sessions_screen.dart';
import 'wallet_screen.dart';
import 'evm_wallet_screen.dart';
import 'evm_send_screen.dart';
import 'evm_receive_screen.dart';
import 'zkas_session.dart';
import 'wallet_manager_screen.dart';
import 'address_book_screen.dart';
import '../services/update_service.dart';
import '../services/app_settings.dart';
import '../services/network_settings.dart';
import '../services/dapp_session_service.dart';
import '../services/evm_api.dart';
import '../theme.dart';
import '../platform.dart';
import '../widgets/windows_update_dialog.dart';
import '../widgets/android_update_dialog.dart';
import '../widgets/mainnet_only_info.dart';

class HomeShell extends StatefulWidget {
  const HomeShell({
    super.key,
    required this.address,
    required this.onDisconnect,
    required this.onSwitchWallet,
    this.dappSessions,
  });
  final String address;
  final VoidCallback onDisconnect;
  final ValueChanged<String> onSwitchWallet;
  final DappSessionService? dappSessions;

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  final _announcedUpdates = <int>{};
  @override
  void initState() {
    super.initState();
    if (isWindowsDesktop) {
      UpdateService.instance.state.addListener(_updateChanged);
      _updateChanged();
    }
  }

  void _updateChanged() {
    final update = UpdateService.instance.state.value.update;
    if (!mounted ||
        update == null ||
        !update.isDesktop ||
        !_announcedUpdates.add(update.build)) {
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) showWindowsUpdate(context, update);
    });
  }

  @override
  void dispose() {
    UpdateService.instance.state.removeListener(_updateChanged);
    super.dispose();
  }

  int _index = 0;
  int _sendRevision = 0;
  int _walletRevision = 0;
  AssetSendIntent? _sendIntent;
  EvmToken? _evmSendToken;
  DateTime? _exitRequestedAt;
  final _desktopNavigator = GlobalKey<NavigatorState>();
  NavigatorState get _navigator =>
      _desktopNavigator.currentState ?? Navigator.of(context);

  void _openDesktop(Widget page) {
    final navigator = _desktopNavigator.currentState;
    if (navigator == null) return;
    navigator.popUntil((route) => route.isFirst);
    navigator.push(MaterialPageRoute<void>(builder: (_) => page));
  }

  void _desktopTransactionDone() {
    _desktopNavigator.currentState?.popUntil((route) => route.isFirst);
    if (mounted) setState(() => _walletRevision++);
  }

  void _openKasSend() {
    if (isWindowsDesktop && !NetworkSettings.isEvm) {
      _openDesktop(
        SendScreen(
          key: UniqueKey(),
          address: NetworkSettings.addressForNetwork(widget.address),
          onDone: _desktopTransactionDone,
        ),
      );
      return;
    }
    setState(() {
      _sendIntent = null;
      _sendRevision++;
      _index = 1;
    });
  }

  void _openAssetSend(AssetSendIntent intent) {
    if (isWindowsDesktop && !NetworkSettings.isEvm) {
      _openDesktop(
        SendScreen(
          key: UniqueKey(),
          address: NetworkSettings.addressForNetwork(widget.address),
          initialAsset: intent,
          onDone: _desktopTransactionDone,
        ),
      );
      return;
    }
    setState(() {
      _sendIntent = intent;
      _sendRevision++;
      _index = 1;
    });
  }

  Future<void> _openWalletManager() async {
    final selected = await _navigator.push<String>(
      MaterialPageRoute<String>(
        builder: (_) => WalletManagerScreen(
          currentAddress: NetworkSettings.storageAddress(widget.address),
          onWalletChanged: () {
            if (mounted) setState(() => _walletRevision++);
          },
        ),
      ),
    );
    if (!mounted || selected == null) return;
    if (selected.isEmpty) {
      widget.onDisconnect();
    } else {
      widget.onSwitchWallet(selected);
    }
  }

  void _openDappSessions() {
    if (isAndroidNative && NetworkSettings.isTestnet) {
      showMainnetOnlyInfo(context, 'Pair dApp');
      return;
    }
    _navigator.push(
      MaterialPageRoute<void>(builder: (_) => const DappSessionsScreen()),
    );
  }

  void _openAddressBook() {
    _navigator.push(
      MaterialPageRoute<void>(
        builder: (_) => AddressBookScreen(zkas: NetworkSettings.isZkas),
      ),
    );
  }

  void _selectDestination(int value) => setState(() {
    if (value == 1 && _index != 1) {
      _sendIntent = null;
      _sendRevision++;
    }
    _index = value;
  });

  Future<void> _chooseNetwork() async {
    final selected = await showDialog<KaspaNetwork>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('Select network'),
        children: KaspaNetwork.values
            .where(
              (network) => !isWindowsDesktop || network != KaspaNetwork.zkas,
            )
            .map(
              (network) => ListTile(
                key: ValueKey('network-${network.name}'),
                leading: Icon(
                  network == NetworkSettings.network.value
                      ? Icons.radio_button_checked
                      : switch (network) {
                          KaspaNetwork.kasplex ||
                          KaspaNetwork.igra => Icons.layers_outlined,
                          KaspaNetwork.zkas => Icons.public_rounded,
                          _ => Icons.radio_button_unchecked,
                        },
                ),
                title: Text(switch (network) {
                  KaspaNetwork.mainnet => 'Layer 1',
                  KaspaNetwork.tn10 => 'TN10 Testnet',
                  KaspaNetwork.kasplex => 'Kasplex zkEVM',
                  KaspaNetwork.igra => 'Igra Network',
                  KaspaNetwork.zkas => 'ZKAS Mainnet',
                }),
                subtitle: Text(switch (network) {
                  KaspaNetwork.mainnet => 'Kaspa Mainnet · KAS and L1 assets',
                  KaspaNetwork.tn10 => 'Test KAS only · no monetary value',
                  KaspaNetwork.kasplex =>
                    'Chain ID 202555 · KAS and ERC-20 assets',
                  KaspaNetwork.igra =>
                    'Chain ID 38833 · iKAS and ERC-20 assets',
                  KaspaNetwork.zkas =>
                    'Independent network · Shielded payments',
                }),
                onTap: () => Navigator.pop(context, network),
              ),
            )
            .toList(),
      ),
    );
    if (!mounted ||
        selected == null ||
        selected == NetworkSettings.network.value)
      return;
    if (selected == KaspaNetwork.zkas) {
      // ZKAS is not a WalletConnect chain. Preserve its separate session
      // boundary without letting an unreachable relay hang the picker.
      try {
        await (widget.dappSessions ?? DappSessionService.instance)
            .disconnectAll()
            .timeout(const Duration(seconds: 2));
      } catch (_) {}
      if (!mounted) return;
    }
    setState(() {
      _index = 0;
      _walletRevision++;
    });
    try {
      await NetworkSettings.setNetwork(selected);
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Could not save the selected network. Please try again.',
            ),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<KaspaNetwork>(
    valueListenable: NetworkSettings.network,
    builder: (context, _, __) => _buildNetwork(context),
  );

  Widget _buildNetwork(BuildContext context) {
    if (NetworkSettings.isZkas && !isWindowsDesktop) {
      return ZkasSessionScope(
        key: ValueKey('zkas-${widget.address}'),
        address: NetworkSettings.storageAddress(widget.address),
        builder: (_, session) => _buildMobile(
          NetworkSettings.storageAddress(widget.address),
          zkas: session,
        ),
      );
    }
    final activeAddress = NetworkSettings.addressForNetwork(widget.address);
    if (NetworkSettings.isEvm) {
      void openEvmSend(EvmToken? token) => setState(() {
        _evmSendToken = token;
        _sendRevision++;
        _index = 1;
      });
      final evmPages = [
        EvmWalletScreen(
          key: ValueKey(
            'evm-$_walletRevision-${NetworkSettings.network.value.name}',
          ),
          kaspaWalletAddress: NetworkSettings.storageAddress(widget.address),
          onChooseNetwork: _chooseNetwork,
          onSwitchWallet: _openWalletManager,
          onPairDapps: _openDappSessions,
          onSend: openEvmSend,
          onReceive: () => setState(() => _index = 2),
        ),
        EvmSendScreen(
          key: ValueKey(
            'evm-send-$_sendRevision-${NetworkSettings.network.value.name}',
          ),
          initialToken: _evmSendToken,
          onDone: () => setState(() {
            _walletRevision++;
            _index = 0;
          }),
        ),
        const EvmReceiveScreen(),
        SettingsScreen(
          address: NetworkSettings.storageAddress(widget.address),
          onManageWallets: _openWalletManager,
          onManageDapps: _openDappSessions,
          onManageAddressBook: _openAddressBook,
        ),
      ];
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop && _index != 0) setState(() => _index = 0);
        },
        child: Scaffold(
          body: IndexedStack(index: _index, children: evmPages),
          bottomNavigationBar: KaspireNavigationBar(
            selectedIndex: _index,
            onDestinationSelected: (value) => setState(() {
              if (value == 1 && _index != 1) {
                _evmSendToken = null;
                _sendRevision++;
              }
              _index = value;
            }),
            destinations: const [
              NavigationDestination(
                icon: Icon(Icons.account_balance_wallet_outlined),
                selectedIcon: Icon(Icons.account_balance_wallet),
                label: 'Wallet',
              ),
              NavigationDestination(
                icon: Icon(Icons.arrow_upward_rounded),
                label: 'Send',
              ),
              NavigationDestination(
                icon: Icon(Icons.qr_code_2_rounded),
                label: 'Receive',
              ),
              NavigationDestination(
                icon: Icon(Icons.tune_rounded),
                label: 'Settings',
              ),
            ],
          ),
        ),
      );
    }
    if (isWindowsDesktop) {
      return Scaffold(
        body: WalletScreen(
          key: ValueKey(
            'desktop-${widget.address}-${NetworkSettings.network.value.name}',
          ),
          address: activeAddress,
          desktopNavigator: _desktopNavigator,
          refreshRevision: _walletRevision,
          onChooseNetwork: _chooseNetwork,
          onSend: _openKasSend,
          onSendAsset: _openAssetSend,
          onReceive: () => _openDesktop(
            ReceiveScreen(
              address: activeAddress,
              onAccountChanged: () => setState(() => _walletRevision++),
            ),
          ),
          onPairDapps: _openDappSessions,
          onSwitchWallet: _openWalletManager,
          onSettings: () => _openDesktop(
            SettingsScreen(
              address: activeAddress,
              onManageWallets: _openWalletManager,
              onManageDapps: _openDappSessions,
              onManageAddressBook: _openAddressBook,
            ),
          ),
        ),
      );
    }
    return _buildMobile(activeAddress);
  }

  Widget _buildMobile(String activeAddress, {ZkasSession? zkas}) {
    final network = NetworkSettings.network.value.name;
    final pages = [
      WalletScreen(
        key: ValueKey('$activeAddress-$network-wallet-$_walletRevision'),
        address: activeAddress,
        onSend: _openKasSend,
        onSendAsset: _openAssetSend,
        onReceive: () => setState(() => _index = 2),
        onPairDapps: _openDappSessions,
        onSwitchWallet: _openWalletManager,
        onSettings: () => setState(() => _index = 3),
        onChooseNetwork: _chooseNetwork,
        zkas: zkas,
      ),
      SendScreen(
        key: ValueKey('$activeAddress-$network-send-$_sendRevision'),
        address: activeAddress,
        initialAsset: _sendIntent,
        zkas: zkas,
        onDone: () => setState(() {
          _walletRevision++;
          _index = 0;
        }),
      ),
      ReceiveScreen(
        key: ValueKey('$activeAddress-$network-receive'),
        address: activeAddress,
        zkas: zkas,
        onAccountChanged: () => setState(() {
          _walletRevision++;
          _sendRevision++;
        }),
      ),
      SettingsScreen(
        key: ValueKey('$activeAddress-$network-settings'),
        address: activeAddress,
        onManageWallets: _openWalletManager,
        onManageDapps: _openDappSessions,
        onManageAddressBook: _openAddressBook,
        networkSetting: zkas == null
            ? null
            : ZkasBackgroundSetting(session: zkas),
      ),
    ];
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) return;
        if (_index != 0) {
          setState(() => _index = 0);
          return;
        }
        final now = DateTime.now();
        if (_exitRequestedAt == null ||
            now.difference(_exitRequestedAt!) > const Duration(seconds: 2)) {
          _exitRequestedAt = now;
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Press back again to exit Kaspire')),
          );
          return;
        }
        SystemNavigator.pop();
      },
      child: Scaffold(
        body: Column(
          children: [
            if (_index == 0)
              ValueListenableBuilder<UpdateCheckState>(
                valueListenable: UpdateService.instance.state,
                builder: (context, state, _) {
                  final update = state.update;
                  if (update == null) return const SizedBox.shrink();
                  return SafeArea(
                    bottom: false,
                    child: Container(
                      width: double.infinity,
                      margin: const EdgeInsets.fromLTRB(14, 8, 14, 0),
                      padding: const EdgeInsets.fromLTRB(14, 12, 8, 12),
                      decoration: BoxDecoration(
                        color: update.critical
                            ? const Color(0xFF4A1717)
                            : KasVaultTheme.mint.withValues(alpha: .12),
                        border: Border.all(
                          color: update.critical
                              ? const Color(0xFFFF8A65)
                              : KasVaultTheme.mint,
                        ),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            update.critical
                                ? Icons.warning_amber_rounded
                                : Icons.system_update_alt_rounded,
                            color: update.critical
                                ? const Color(0xFFFF8A65)
                                : KasVaultTheme.mint,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Kaspire ${update.version} is available',
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                                Text(
                                  'Build ${update.build}${update.critical ? ' · Security update' : ''}',
                                  style: const TextStyle(
                                    color: KasVaultTheme.muted,
                                    fontSize: 12,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          TextButton(
                            onPressed: () => update.isDesktop
                                ? showWindowsUpdate(context, update)
                                : showAndroidUpdate(context, update),
                            child: Text(buttonLabel('UPDATE')),
                          ),
                          IconButton(
                            tooltip: 'Remind me tomorrow',
                            onPressed: () =>
                                UpdateService.instance.remindLater(update),
                            icon: const Icon(Icons.close_rounded),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            Expanded(
              child: IndexedStack(index: _index, children: pages),
            ),
          ],
        ),
        bottomNavigationBar: KaspireNavigationBar(
          selectedIndex: _index,
          onDestinationSelected: _selectDestination,
          destinations: const [
            NavigationDestination(
              icon: Icon(Icons.account_balance_wallet_outlined),
              selectedIcon: Icon(Icons.account_balance_wallet),
              label: 'Wallet',
            ),
            NavigationDestination(
              icon: Icon(Icons.arrow_upward_rounded),
              label: 'Send',
            ),
            NavigationDestination(
              icon: Icon(Icons.qr_code_2_rounded),
              label: 'Receive',
            ),
            NavigationDestination(
              icon: Icon(Icons.tune_rounded),
              label: 'Settings',
            ),
          ],
        ),
      ),
    );
  }
}
