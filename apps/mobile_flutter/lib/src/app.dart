import 'dart:async';
import 'platform.dart';
import 'dart:convert';

import 'package:app_links/app_links.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:reown_walletkit/reown_walletkit.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'number_format.dart';
import 'kaspa_address.dart';
import 'screens/home_shell.dart';
import 'screens/genesis_zero_tn10_screen.dart';
import 'screens/onboarding_screen.dart';
import 'services/dapp_session_service.dart';
import 'services/genesis_zero_collection_link.dart';
import 'services/dapp_kcc20_payment.dart';
import 'services/dapp_pskt_request.dart';
import 'services/pskt_token_review.dart';
import 'services/kcc20_payment_plan.dart';
import 'services/activity_store.dart';
import 'services/kaspa_api.dart';
import 'services/native_security.dart';
import 'services/preferences_service.dart';
import 'services/app_settings.dart';
import 'services/signer_service.dart';
import 'services/update_service.dart';
import 'services/network_settings.dart';
import 'services/evm_api.dart';
import 'services/evm_quantities.dart';
import 'services/evm_request_recovery.dart';
import 'theme.dart';
import 'widgets/hub21_material.dart';
import 'widgets/desktop_frame.dart';
import 'widgets/windows_security_dialog.dart';
import 'widgets/wallet_unlock_screen.dart';

class KasVaultApp extends StatefulWidget {
  const KasVaultApp({super.key, this.dappSessions, this.dappApiFactory});
  final DappSessionService? dappSessions;
  final KaspaApi Function()? dappApiFactory;

  @override
  State<KasVaultApp> createState() => _KasVaultAppState();
}

class _KasVaultAppState extends State<KasVaultApp> with WidgetsBindingObserver {
  final _preferences = PreferencesService();
  final _security = NativeSecurity();
  late final _dapps = widget.dappSessions ?? DappSessionService.instance;
  final _appLinks = AppLinks();
  final _navigatorKey = GlobalKey<NavigatorState>();
  StreamSubscription<Uri>? _linkSubscription;
  StreamSubscription<SessionProposalEvent>? _proposalSubscription;
  StreamSubscription<SessionRequestEvent>? _requestSubscription;
  Future<void> _dappQueue = Future.value();
  final Set<String> _handledAppLinks = {};
  final Set<String> _handledRequestIds = {};
  late Future<String?> _address;
  DateTime _lastActivity = DateTime.now();
  DateTime? _lastPersistedActivity;
  DateTime? _backgroundedAt;
  Timer? _inactivityTimer;
  Timer? _dappStateTimer;
  Timer? _dappRecoveryTimer;
  String? _lastDappAddress;
  KaspaNetwork? _lastDappNetwork;
  final Map<String, int> _lastDappBalances = {};
  bool _locked = false;
  String? _pendingGenesisLink;
  String? _openGenesisLink;
  String? _genesisWallet;
  bool _genesisFrameQueued = false;
  bool _genesisNetworkNotice = false;

  void _lockWallet() {
    unawaited(_security.lockWindowsSession());
    unawaited(_security.setInternalNexusUnlocked(false));
    setState(() => _locked = true);
  }

  @override
  void initState() {
    super.initState();
    WindowsSecurityDialogs.install(_navigatorKey,
        onInteraction: _recordActivity);
    WidgetsBinding.instance.addObserver(this);
    _address = _loadInitialAddress();
    _proposalSubscription = _dapps.proposals.listen(
      (event) => _enqueueDapp(() => _handleProposal(event)),
    );
    _requestSubscription = _dapps.requests.listen(
      (event) => _enqueueDapp(() => _handleRequest(event)),
    );
    _linkSubscription = _appLinks.uriLinkStream.listen(_queueAppLink);
    if (genesisZeroLinksSupported) {
      NetworkSettings.network.addListener(_scheduleGenesisLink);
    }
    unawaited(_loadInitialAppLink());
    _dapps.initialize();
    _dappRecoveryTimer = Timer.periodic(const Duration(seconds: 2), (_) {
      if (mounted &&
          _dapps.ready &&
          WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed) {
        unawaited(_dapps.refreshPending());
      }
    });
    unawaited(UpdateService.instance.checkIfDue());
    _inactivityTimer = Timer.periodic(
      const Duration(seconds: 30),
      (_) => _checkInactivity(),
    );
    _dappStateTimer = Timer.periodic(
      const Duration(seconds: 15),
      (_) => unawaited(_publishDappState()),
    );
  }

  @override
  void dispose() {
    if (genesisZeroLinksSupported) {
      NetworkSettings.network.removeListener(_scheduleGenesisLink);
    }
    WindowsSecurityDialogs.dispose();
    unawaited(_security.setInternalNexusUnlocked(false));
    WidgetsBinding.instance.removeObserver(this);
    _inactivityTimer?.cancel();
    _dappStateTimer?.cancel();
    _dappRecoveryTimer?.cancel();
    _linkSubscription?.cancel();
    _proposalSubscription?.cancel();
    _requestSubscription?.cancel();
    super.dispose();
  }

  Future<void> _publishDappState() async {
    if (_dapps.activeSessions().isEmpty) {
      _lastDappAddress = null;
      _lastDappNetwork = null;
      _lastDappBalances.clear();
      return;
    }
    final storedAddress = await _preferences.getAddress();
    final network = NetworkSettings.network.value;
    if (_lastDappAddress != null && storedAddress != _lastDappAddress) {
      for (final chain in DappSessionService.supportedKaspaChains) {
        final address = storedAddress == null
            ? null
            : kaspaAddressWithPrefix(
                storedAddress,
                chain == DappSessionService.testnet10ChainId
                    ? 'kaspatest'
                    : 'kaspa',
              );
        await _dapps.emitKaspaEvent(
          'accountsChanged',
          address == null ? const <String>[] : <String>[address],
          forChainId: chain,
        );
      }
    }
    if (_lastDappNetwork != null &&
        network != _lastDappNetwork &&
        (network == KaspaNetwork.mainnet || network == KaspaNetwork.tn10)) {
      final chain = network == KaspaNetwork.tn10
          ? DappSessionService.testnet10ChainId
          : DappSessionService.chainId;
      await _dapps.emitKaspaEvent(
        'networkChanged',
        network == KaspaNetwork.tn10 ? 'testnet-10' : network.name,
        forChainId: chain,
      );
    }
    _lastDappAddress = storedAddress;
    _lastDappNetwork = network;
    if (network != KaspaNetwork.mainnet && network != KaspaNetwork.tn10) {
      _lastDappBalances.clear();
      return;
    }
    final activeChain = network == KaspaNetwork.tn10
        ? DappSessionService.testnet10ChainId
        : DappSessionService.chainId;
    final sessionAddresses = _dapps
        .activeSessions()
        .keys
        .map((topic) => _dapps.addressForTopic(topic, chainId: activeChain))
        .whereType<String>()
        .toSet();
    for (final address in sessionAddresses) {
      try {
        final sompi = await KaspaApi().loadBalanceSompi(address);
        final previous = _lastDappBalances[address];
        if (previous != null && previous != sompi) {
          await _dapps.emitKaspaEvent(
              'balanceChanged',
              <String, Object?>{
                'current': sompi / 100000000,
                'pending': 0,
                'outgoing': 0,
              },
              forChainId: activeChain);
        }
        _lastDappBalances[address] = sompi;
      } catch (_) {
        // A temporary node failure must not terminate the WalletConnect session.
      }
    }
    _lastDappBalances.removeWhere(
      (address, _) => !sessionAddresses.contains(address),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached ||
        state == AppLifecycleState.hidden) {
      unawaited(_security.setInternalNexusUnlocked(false));
      _backgroundedAt ??= DateTime.now();
      unawaited(AppSettings.recordBackgroundedAt(_backgroundedAt!));
      if (AppSettings.lockMinutes.value == 0 && mounted) {
        _lockWallet();
      }
      return;
    }
    if (state == AppLifecycleState.resumed) {
      unawaited(_dapps.refreshPending());
      final since = _backgroundedAt;
      _backgroundedAt = null;
      final minutes = AppSettings.lockMinutes.value;
      if (since != null &&
          (minutes == 0 ||
              DateTime.now().difference(since) >= Duration(minutes: minutes)) &&
          mounted) {
        _lockWallet();
      }
      if (!_locked) unawaited(_security.setInternalNexusUnlocked(true));
    }
  }

  void _recordActivity() {
    // Locked-screen touches are not authenticated wallet activity.
    if (_locked) return;
    final now = DateTime.now();
    _lastActivity = now;
    if (_lastPersistedActivity == null ||
        now.difference(_lastPersistedActivity!) > const Duration(seconds: 15)) {
      _lastPersistedActivity = now;
      unawaited(AppSettings.recordBackgroundedAt(now));
      if (isWindowsDesktop &&
          !_locked &&
          NativeSecurity.internalNexusUnlocked) {
        unawaited(_security.refreshWindowsUnlock().then((valid) {
          if (!valid && mounted && !_locked) _lockWallet();
        }).catchError((Object _) {
          if (mounted && !_locked) _lockWallet();
        }));
      }
    }
  }

  void _checkInactivity() {
    final minutes = AppSettings.lockMinutes.value;
    if (minutes == 0 || _locked || !mounted) return;
    if (DateTime.now().difference(_lastActivity) >=
        Duration(minutes: minutes)) {
      _lockWallet();
    }
  }

  void _didUnlock() {
    setState(() {
      _locked = false;
      _lastActivity = DateTime.now();
      _lastPersistedActivity = _lastActivity;
      unawaited(AppSettings.recordBackgroundedAt(_lastActivity));
    });
  }

  void _enqueueDapp(Future<void> Function() operation) {
    _dappQueue = _dappQueue.then((_) => operation()).catchError((_) {});
  }

  void _queueAppLink(Uri link) {
    if (genesisZeroLinksSupported && link.host == GenesisZeroCollectionLink.host) {
      final text = link.toString();
      if (GenesisZeroCollectionLink.parse(text) != null &&
          _openGenesisLink != text) {
        _pendingGenesisLink = text;
        _genesisNetworkNotice = false;
        _scheduleGenesisLink();
      }
      return;
    }
    // Every payment uses the same wake URL. It is not a one-time pairing URI
    // and must not wait behind the approval operation it is meant to wake.
    if (DappSessionService.isWakeLink(link)) {
      unawaited(_handleLink(link));
      return;
    }
    final key = link.toString();
    if (!_handledAppLinks.add(key)) return;
    if (_handledAppLinks.length > 32) {
      _handledAppLinks.remove(_handledAppLinks.first);
    }
    unawaited(_handleLink(link));
  }

  void _scheduleGenesisLink() {
    if (_pendingGenesisLink == null || _genesisFrameQueued || !mounted) return;
    _genesisFrameQueued = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _genesisFrameQueued = false;
      final link = _pendingGenesisLink;
      final address = _genesisWallet;
      final nav = _navigatorKey.currentState;
      if (!mounted || _locked || link == null || address == null || nav == null) return;
      if (!genesisZeroEnabled(NetworkSettings.network.value)) {
        if (!_genesisNetworkNotice) {
          _genesisNetworkNotice = true;
          ScaffoldMessenger.maybeOf(nav.context)?.showSnackBar(const SnackBar(
            content: Text('Switch to Testnet 10 to open the Genesis Zero collection.'),
          ));
        }
        return;
      }
      _pendingGenesisLink = null;
      _openGenesisLink = link;
      final sender = NetworkSettings.addressForNetwork(address);
      unawaited(nav.push<void>(MaterialPageRoute(
        builder: (_) => GenesisZeroTn10Screen(
          initialCollectionLink: link,
          sender: sender,
          walletCurrent: () => mounted && !_locked && _genesisWallet == address &&
            genesisZeroEnabled(NetworkSettings.network.value),
        ),
      )).whenComplete(() {
        if (_openGenesisLink == link) _openGenesisLink = null;
      }));
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  Future<void> _loadInitialAppLink() async {
    try {
      final link = await _appLinks.getInitialLink();
      if (link != null) _queueAppLink(link);
    } catch (_) {
      // A later uriLinkStream event can still deliver a resumed-app link.
    }
  }

  Future<BuildContext?> _contextWhenReady() async {
    for (var attempt = 0; attempt < 20; attempt++) {
      final context = _navigatorKey.currentContext;
      if (context != null) return context;
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    return null;
  }

  Future<void> _handleLink(Uri link) async {
    try {
      await _dapps.handleAppLink(link);
    } catch (error) {
      _handledAppLinks.remove(link.toString());
      final context = await _contextWhenReady();
      if (context == null || !context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            error
                .toString()
                .replaceFirst('FormatException: ', '')
                .replaceFirst('Bad state: ', ''),
          ),
        ),
      );
    }
  }

  Future<void> _handleProposal(SessionProposalEvent event) async {
    final problem = _dapps.proposalProblem(event);
    final evmChains = _dapps.requestedEvmChains(event);
    final kaspaChains = _dapps.requestedKaspaChains(event);
    final address = await _preferences.getAddress();
    final methods = _dapps.requestedMethods(event).toList()..sort();
    final needsKey = methods.any((method) =>
        method != 'kaspa_getAccounts' &&
        method != 'eth_accounts' &&
        method != 'eth_requestAccounts' &&
        method != 'eth_chainId' &&
        method != 'wallet_switchEthereumChain');
    final hasKey =
        address != null && await _security.hasNativeWalletFor(address);
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      await _dapps.reject(event, message: 'Wallet UI is unavailable.');
      return;
    }
    if (problem != null || address == null || (needsKey && !hasKey)) {
      final message = problem ??
          (address == null
              ? 'No wallet is open.'
              : 'This dApp requires a signing wallet, but the selected address is watch-only.');
      await _dapps.reject(event, message: message);
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('dApp connection rejected: $message')),
      );
      return;
    }
    final metadata = event.params.proposer.metadata;
    final verification = event.verifyContext;
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: const Text('Connect dApp?'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                metadata.name,
                style:
                    const TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 4),
              SelectableText(metadata.url),
              const SizedBox(height: 12),
              Text(metadata.description),
              const SizedBox(height: 16),
              _DappVerification(context: verification),
              const SizedBox(height: 16),
              const Text('Requested permissions:',
                  style: TextStyle(fontWeight: FontWeight.w800)),
              const SizedBox(height: 6),
              ...methods.map((method) => Text('• ${_methodLabel(method)}')),
              ...kaspaChains.map((chain) => Text(
                  '• Network: ${chain == DappSessionService.testnet10ChainId ? 'Kaspa Testnet 10' : 'Kaspa Mainnet'}')),
              ...evmChains.map((chain) => Text(
                  '• Network: ${chain == DappSessionService.kasplexChainId ? 'Kasplex L2' : 'Igra L2'}')),
              const SizedBox(height: 14),
              SelectableText('Wallet: $address'),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(buttonLabel('REJECT')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(buttonLabel('CONNECT')),
          ),
        ],
      ),
    );
    if (approved == true) {
      final evmAddress =
          evmChains.isEmpty ? null : await _security.getEvmAddress();
      await _dapps.approve(event, address, evmAddress: evmAddress);
    } else {
      await _dapps.reject(event);
    }
  }

  String _methodLabel(String method) => switch (method) {
        'kaspa_getAccounts' => 'View the approved Kaspa address',
        'kaspa_getNetwork' => 'Read the approved Kaspa network',
        'kaspa_getBalance' => 'Read the current KAS balance',
        'kaspa_getPublicKey' => 'Read the approved Kaspa public key',
        'kaspa_switchNetwork' => 'Switch between Kaspa Mainnet and Testnet 10',
        'kaspa_signPersonal' => 'Request KIP-5 personal-message signatures',
        'kaspa_signAuth' =>
          'Request an authentication signature and public key',
        'kaspa_sendTransaction' => 'Request KAS payments',
        'kaspa_sendKrc20' => 'Request reviewed KRC-20 transfers',
        'kaspa_sendKrc721' => 'Request reviewed KRC-721 NFT transfers',
        'kaspa_sendKcc20' => 'Request verified KCC20 covenant transfers',
        'kaspa_mintCovenantWyrm' =>
          'Request Covenant Wyrm genesis transactions',
        'kaspa_actCovenantWyrm' => 'Request Covenant Wyrm state transitions',
        'kaspa_signPskt' =>
          'Request reviewed partial transaction signatures (PSKT)',
        'kaspa_signVaultTransaction' =>
          'Request policy-verified vault heartbeat signatures',
        'eth_accounts' => 'View the approved L2 address',
        'eth_requestAccounts' => 'View the approved L2 address',
        'eth_chainId' => 'Read the approved L2 network',
        'wallet_switchEthereumChain' => 'Switch between Kasplex and Igra',
        'eth_sendTransaction' => 'Request a reviewed L2 transaction',
        _ => method,
      };

  Future<void> _handleRequest(SessionRequestEvent request) async {
    final requestKey = '${request.topic}:${request.id}';
    if (!_handledRequestIds.add(requestKey)) {
      await _dapps.respondError(request, 'Duplicate request rejected.',
          code: -32600);
      return;
    }
    if (_handledRequestIds.length > 1024) {
      _handledRequestIds.remove(_handledRequestIds.first);
    }
    try {
      if (request.chainId == DappSessionService.kasplexChainId ||
          request.chainId == DappSessionService.igraChainId) {
        await _handleEvmRequest(request);
        return;
      }
      if (!DappSessionService.supportedKaspaChains.contains(request.chainId) ||
          !DappSessionService.supportedMethods.contains(request.method)) {
        await _dapps.respondError(request, 'Unsupported Kaspa request.',
            code: -32601);
        return;
      }
      final requestedNetwork =
          request.chainId == DappSessionService.testnet10ChainId
              ? KaspaNetwork.tn10
              : KaspaNetwork.mainnet;
      if (NetworkSettings.network.value != requestedNetwork) {
        await NetworkSettings.setNetwork(requestedNetwork);
        _lastDappNetwork = requestedNetwork;
        await _dapps.emitKaspaEvent(
          'networkChanged',
          requestedNetwork == KaspaNetwork.tn10 ? 'testnet-10' : 'mainnet',
          forChainId: request.chainId,
        );
      }
      final address =
          _dapps.addressForTopic(request.topic, chainId: request.chainId);
      if (address == null) {
        await _dapps.respondError(request, 'Session account is invalid.',
            code: -32602);
        return;
      }
      switch (request.method) {
        case 'kaspa_getAccounts':
          await _dapps.respondResult(request, [address]);
        case 'kaspa_getNetwork':
          await _dapps.respondResult(request,
              requestedNetwork == KaspaNetwork.tn10 ? 'testnet-10' : 'mainnet');
        case 'kaspa_getBalance':
          final sompi = await KaspaApi().loadBalanceSompi(address);
          await _dapps.respondResult(request, <String, Object?>{
            'current': sompi / 100000000,
            'pending': 0,
            'outgoing': 0,
          });
        case 'kaspa_getPublicKey':
          await _dapps.respondResult(
              request, await _security.publicKey(address));
        case 'kaspa_switchNetwork':
          await _handleKaspaNetworkSwitch(request);
        case 'kaspa_signPersonal':
          await _handlePersonalSign(request, address);
        case 'kaspa_signAuth':
          await _handlePersonalSign(request, address, includePublicKey: true);
        case 'kaspa_sendTransaction':
          await _handleDappPayment(request, address);
        case 'kaspa_sendKrc20':
          if (requestedNetwork == KaspaNetwork.tn10) {
            throw const FormatException(
                'KRC-20 transfers are not supported on Testnet 10.');
          }
          await _handleDappKrc20(request, address);
        case 'kaspa_sendKrc721':
          if (requestedNetwork == KaspaNetwork.tn10) {
            throw const FormatException(
                'KRC-721 transfers are not supported on Testnet 10.');
          }
          await _handleDappKrc721(request, address);
        case 'kaspa_sendKcc20':
          if (requestedNetwork == KaspaNetwork.tn10) {
            throw const FormatException(
                'KCC20 transfers are not supported on Testnet 10.');
          }
          await _handleDappKcc20(request, address);
        case 'kaspa_mintCovenantWyrm':
          if (requestedNetwork == KaspaNetwork.tn10) {
            throw const FormatException(
                'Covenant Wyrms are available on Mainnet only.');
          }
          await _handleWyrmGenesis(request, address);
        case 'kaspa_actCovenantWyrm':
          if (requestedNetwork == KaspaNetwork.tn10) {
            throw const FormatException(
                'Covenant Wyrms are available on Mainnet only.');
          }
          await _handleWyrmTransition(request, address);
        case 'kaspa_signPskt':
          await _handlePskt(request, address);
        case 'kaspa_signVaultTransaction':
          if (requestedNetwork == KaspaNetwork.tn10) {
            throw const FormatException(
                'The typed vault policy is available on Mainnet only.');
          }
          await _handleVaultTransaction(request, address);
      }
    } catch (error) {
      final message = switch (error) {
        FormatException() => error.message,
        PlatformException() => _safeNativeDappError(error),
        KaspaApiException() => error.message,
        _ => 'Request failed safely inside Kaspire.',
      };
      await _dapps.respondError(request, message, code: -32000);
      final context = await _contextWhenReady();
      if (context != null && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text("dApp request failed: $message")),
        );
      }
    }
  }

  String _safeNativeDappError(PlatformException error) {
    final message =
        (error.message ?? '').replaceAll(RegExp(r'[\r\n]+'), ' ').trim();
    if (message.isEmpty) return 'Native signing failed safely inside Kaspire.';
    return message.length <= 240 ? message : '${message.substring(0, 237)}...';
  }

  Future<void> _handleKaspaNetworkSwitch(SessionRequestEvent request) async {
    final params = _paramsMap(request.params);
    if (params.keys.any((key) => key != 'network')) {
      throw const FormatException('Unknown network-switch field.');
    }
    final network = params['network'];
    if (network != 'mainnet' && network != 'testnet-10') {
      throw const FormatException(
          'Only mainnet and testnet-10 can be selected.');
    }
    final chain = network == 'testnet-10'
        ? DappSessionService.testnet10ChainId
        : DappSessionService.chainId;
    if (!_dapps.sessionSupportsKaspaChain(request.topic, chain)) {
      throw const FormatException(
          'The requested network was not approved for this session.');
    }
    final target =
        network == 'testnet-10' ? KaspaNetwork.tn10 : KaspaNetwork.mainnet;
    if (NetworkSettings.network.value != target) {
      await NetworkSettings.setNetwork(target);
      _lastDappNetwork = target;
      await _dapps.emitKaspaEvent(
        'networkChanged',
        network,
        forChainId: chain,
      );
    }
    await _dapps.respondResult(request, network);
  }

  Future<void> _handleEvmRequest(SessionRequestEvent request) async {
    if (!DappSessionService.evmMethods.contains(request.method)) {
      await _dapps.respondError(request, 'Unsupported L2 request.',
          code: -32601);
      return;
    }
    final network = request.chainId == DappSessionService.kasplexChainId
        ? KaspaNetwork.kasplex
        : KaspaNetwork.igra;
    await NetworkSettings.setNetwork(network);
    final address =
        _dapps.evmAddressForTopic(request.topic, chainId: request.chainId);
    if (address == null) {
      throw const FormatException('Session L2 account is invalid.');
    }
    if (request.method == 'eth_accounts' ||
        request.method == 'eth_requestAccounts') {
      await _dapps.respondResult(request, [address]);
      return;
    }
    if (request.method == 'eth_chainId') {
      await _dapps.respondResult(
          request, '0x${EvmNetworkConfig.current.chainId.toRadixString(16)}');
      return;
    }
    if (request.method == 'wallet_switchEthereumChain') {
      final params = request.params;
      final first = params is List && params.isNotEmpty ? params.first : null;
      final requested =
          first is Map ? '${first['chainId'] ?? ''}'.toLowerCase() : '';
      final expected =
          '0x${EvmNetworkConfig.current.chainId.toRadixString(16)}';
      if (requested != expected) {
        throw const FormatException(
            'The requested L2 network is not approved for this session.');
      }
      await _dapps.respondResult(request, null);
      return;
    }
    final params = request.params;
    final txRaw = params is List && params.isNotEmpty ? params.first : null;
    if (txRaw is! Map) {
      throw const FormatException('Invalid L2 transaction request.');
    }
    final tx = txRaw.map((key, value) => MapEntry(key.toString(), value));
    final from = '${tx['from'] ?? ''}';
    final to = '${tx['to'] ?? ''}';
    if (from.toLowerCase() != address.toLowerCase() ||
        !RegExp(r'^0x[0-9a-fA-F]{40}$').hasMatch(to)) {
      throw const FormatException('Invalid L2 sender or recipient.');
    }
    final api = EvmApi();
    final walletBefore = await _preferences.getAddress();
    final nativeBefore = await _security.getNativeAddress();
    Future<void> guardEvmRequest() async {
      if (_locked || NetworkSettings.network.value != network ||
          await _preferences.getAddress() != walletBefore ||
          await _security.getNativeAddress() != nativeBefore) {
        throw const FormatException('Wallet, lock or network changed. The original signed payment remains preserved.');
      }
    }
    final expectedChain = EvmNetworkConfig.current.chainId;
    if (parseEvmHexQuantity(await api.rpc('eth_chainId', [])) != BigInt.from(expectedChain)) {
      throw const FormatException('L2 RPC chain differs from the approved network.');
    }
    final binding = evmProviderBinding(request.topic, request.id, request.chainId, tx);
    await guardEvmRequest();
    final journal = await _security.loadEvmProviderJournal();
    Map<String, Object?>? savedRequest;
    for (final row in journal) {
      final prior = (row['request'] as Map).cast<String, Object?>();
      if ('${prior['from']}'.toLowerCase() != address.toLowerCase() || prior['chainId'] != expectedChain) continue;
      final same = sameEvmProviderRequest(prior, binding);
      final signed = row['signed'] as Map, hash = '${signed['transactionHash']}';
      if (row['completed'] != true) {
        final receipt = await api.rpc('eth_getTransactionReceipt', [hash]);
        if (exactEvmReceipt(receipt, hash)) {
          await guardEvmRequest();
          await _security.completeEvmProviderPayment(hash, receipt as Map);
        } else if (!same) {
          throw StateError('A signed L2 payment is unresolved: $hash. Open Send or Pair dApps → Saved L2 payments to recover the original transaction; no new payment was created.');
        }
      }
      if (same) savedRequest = row;
    }
    if (savedRequest != null) {
      final signed = savedRequest['signed'] as Map, hash = '${signed['transactionHash']}';
      final receipt = await api.rpc('eth_getTransactionReceipt', [hash]);
      if (!exactEvmReceipt(receipt, hash)) {
        final known = await api.rpc('eth_getTransactionByHash', [hash]);
        if (known != null && (known is! Map || '${known['hash']}'.toLowerCase() != hash.toLowerCase())) throw StateError('RPC returned another transaction.');
        if (known == null) {
          final context = await _contextWhenReady();
          if (context == null || !context.mounted) throw StateError('Wallet UI unavailable. Signed transaction remains saved.');
          final resend = await showDialog<bool>(context: context, builder: (_) => AlertDialog(
            title: const Text('Resume the same saved L2 payment'),
            content: SelectableText('Transaction $hash\nOnly the original signed bytes will be sent. No new nonce, signature or payment is created.'),
            actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Resend same bytes'))],
          ));
          if (resend != true) throw const FormatException('Recovery cancelled. Signed payment remains saved.');
          await guardEvmRequest();
          final returned = await api.broadcast('${signed['rawTransaction']}');
          if (returned.toLowerCase() != hash.toLowerCase()) throw StateError('RPC returned a different transaction hash. Original bytes remain saved.');
        }
      }
      await guardEvmRequest();
      await _dapps.respondResult(request, hash);
      return;
    }
    BigInt hexValue(Object? value) {
      return parseEvmHexQuantity(value ?? '0x0');
    }

    final value = hexValue(tx['value']);
    final data = '${tx['data'] ?? tx['input'] ?? ''}';
    final nonce =
        evmNonce(tx['nonce'] == null ? await api.nonce(address) : hexValue(tx['nonce']));
    final gasPrice = tx['gasPrice'] == null
        ? await api.gasPrice()
        : hexValue(tx['gasPrice']);
    final gas = tx['gas'] == null
        ? await api.estimateGas(address, to, value.toString(), data)
        : hexValue(tx['gas']);
    if (gas < BigInt.from(21000) || gas > BigInt.from(30000000)) {
      throw const FormatException('Invalid L2 gas limit. Nothing was signed.');
    }
    final requestMap = <String, Object?>{
      'walletAddress': walletBefore ?? '',
      'from': address,
      'to': to,
      'recipient': to,
      'valueWei': value.toString(),
      'nonce': nonce.toInt(),
      'gasLimit': gas.toInt(),
      'gasPriceWei': gasPrice.toString(),
      'chainId': EvmNetworkConfig.current.chainId,
      'data': data,
      'tokenSymbol': EvmNetworkConfig.current.nativeSymbol,
      'displayAmount': formatUnits(value, 18, visible: 18),
      'providerBinding': binding,
    };
    final prepared = await _security.prepareEvmTransaction(requestMap);
    await guardEvmRequest();
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (_) => AlertDialog(
                title: Text(
                    '${_dapps.dappName(request.topic)} requests an L2 transaction'),
                content: SelectableText(
                    'Network\n${EvmNetworkConfig.current.name}\n\nFrom\n$address\n\nTo / contract\n$to\n\nValue\n${formatUnits(value, 18, visible: 18)} ${EvmNetworkConfig.current.nativeSymbol}\n\nMaximum network fee\n${formatUnits(gas * gasPrice, 18, visible: 18)} ${EvmNetworkConfig.current.nativeSymbol}\n\nGas\n$gas\n\nData\n${data.isEmpty ? 'None' : data}'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(context, false),
                      child: const Text('Reject')),
                  FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: const Text('Sign'))
                ]));
    if (approved != true) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    await guardEvmRequest();
    final signed = await _security.signEvmTransaction(
        requestMap, '${prepared['reviewHash']}');
    await guardEvmRequest();
    final hash = await api.broadcast('${signed['rawTransaction']}');
    final expectedHash = '${signed['transactionHash']}';
    if (hash.toLowerCase() != expectedHash.toLowerCase()) {
      throw StateError('L2 broadcaster returned a mismatching transaction ID.');
    }
    await _dapps.respondResult(request, expectedHash);
  }

  Map<String, Object?> _paramsMap(dynamic params) {
    if (params is! Map) {
      throw const FormatException('Invalid request parameters.');
    }
    return params.map((key, value) => MapEntry(key.toString(), value));
  }

  Future<void> _requireActiveSessionAddress(String address) async {
    if (await _preferences.getAddress() !=
        NetworkSettings.storageAddress(address)) {
      throw const FormatException(
        'The WalletConnect account is no longer the active wallet. Reconnect the dApp.',
      );
    }
  }

  Future<void> _handlePersonalSign(SessionRequestEvent request, String address,
      {bool includePublicKey = false}) async {
    await _requireActiveSessionAddress(address);
    final params = _paramsMap(request.params);
    if (params.keys.any((key) => key != 'message' && key != 'address')) {
      throw const FormatException('Unknown message-signing field.');
    }
    final message = params['message'];
    final requestedAddress = params['address'] ?? address;
    if (message is! String ||
        message.length > 4096 ||
        requestedAddress != address) {
      throw const FormatException('Invalid personal-message request.');
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final selectedAddressBeforeApproval = await _preferences.getAddress();
    final networkBeforeApproval = NetworkSettings.network.value;
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text('${_dapps.dappName(request.topic)} wants a signature'),
        content: SizedBox(
          width: double.maxFinite,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                  'Read the complete message. A signature can prove wallet ownership.'),
              const SizedBox(height: 14),
              Container(
                constraints: const BoxConstraints(maxHeight: 260),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: KasVaultTheme.ink,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: KasVaultTheme.line),
                ),
                child: SingleChildScrollView(child: SelectableText(message)),
              ),
              const SizedBox(height: 12),
              SelectableText('Signing address:\n$address'),
            ],
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(buttonLabel('REJECT'))),
          FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(buttonLabel('SIGN'))),
        ],
      ),
    );
    if (approved != true) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    if (!context.mounted) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    if (NetworkSettings.network.value != networkBeforeApproval ||
        await _preferences.getAddress() != selectedAddressBeforeApproval) {
      throw const FormatException(
        'Wallet account or network changed during approval. Build a fresh request.',
      );
    }
    final signature = await _security.signPersonalMessage(address, message);
    await _dapps.respondResult(
      request,
      includePublicKey
          ? <String, Object?>{
              'publicKey': await _security.publicKey(address),
              'signedMessage': signature,
              'signature': signature,
            }
          : signature,
    );
  }

  Future<void> _handleDappPayment(
    SessionRequestEvent request,
    String address,
  ) async {
    await _requireActiveSessionAddress(address);
    final params = _paramsMap(request.params);
    if (params.keys.any(
      (key) =>
          key != 'to' &&
          key != 'amountSompi' &&
          key != 'from' &&
          key != 'priorityFeeSompi',
    )) {
      throw const FormatException('Unknown payment field.');
    }
    final recipient = params['to'];
    final rawAmount = params['amountSompi'];
    final from = params['from'] ?? address;
    final rawPriorityFee = params['priorityFeeSompi'] ?? 0;
    const maxKasSupplySompi = 21000000 * 100000000;
    final amount = rawAmount is int
        ? rawAmount
        : rawAmount is String
            ? int.tryParse(rawAmount)
            : null;
    final priorityFeeSompi = rawPriorityFee is int
        ? rawPriorityFee
        : rawPriorityFee is String
            ? int.tryParse(rawPriorityFee)
            : null;
    final expectedPrefix = NetworkSettings.isTestnet ? 'kaspatest:' : 'kaspa:';
    if (recipient is! String ||
        !recipient.startsWith(expectedPrefix) ||
        !RegExp(r'^kaspa(test)?:[a-z0-9]{61,63}$').hasMatch(recipient) ||
        amount == null ||
        amount <= 0 ||
        amount > maxKasSupplySompi ||
        priorityFeeSompi == null ||
        priorityFeeSompi < 0 ||
        priorityFeeSompi > 100000000 ||
        from != address) {
      throw const FormatException('Invalid KAS payment request.');
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final api = KaspaApi();
    final results = await Future.wait([
      api.loadUtxos(address),
      api.loadFeeRate(),
    ]);
    var feeRate = results[1] as double;
    var payment = await SignerService().prepare(
      sender: address,
      recipient: recipient,
      amountSompi: amount,
      feeRate: feeRate,
      utxosJson: results[0] as String,
    );
    if (priorityFeeSompi > 0) {
      feeRate =
          (feeRate + priorityFeeSompi / payment.mass).clamp(1, 1000).toDouble();
      payment = await SignerService().prepare(
        sender: address,
        recipient: recipient,
        amountSompi: amount,
        feeRate: feeRate,
        utxosJson: results[0] as String,
      );
    }
    final selectedAddressBeforeApproval = await _preferences.getAddress();
    final networkBeforeApproval = NetworkSettings.network.value;
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text('${_dapps.dappName(request.topic)} requests a payment'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('${formatEnglishNumber(payment.amountKas)} KAS',
                  style: const TextStyle(
                      fontSize: 26, fontWeight: FontWeight.w900)),
              const SizedBox(height: 14),
              const Text('Recipient',
                  style: TextStyle(color: KasVaultTheme.muted)),
              SelectableText(recipient),
              const SizedBox(height: 12),
              Text('Network fee: ${formatEnglishNumber(payment.feeKas)} KAS'),
              Text('Change: ${formatEnglishNumber(payment.changeKas)} KAS'),
              Text(
                  '${payment.inputCount} inputs · ${payment.outputCount} outputs · mass ${payment.mass}'),
            ],
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(buttonLabel('REJECT'))),
          FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(buttonLabel('PAY'))),
        ],
      ),
    );
    if (approved != true) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    if (!context.mounted) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    if (NetworkSettings.network.value != networkBeforeApproval ||
        await _preferences.getAddress() != selectedAddressBeforeApproval) {
      throw const FormatException(
        'Wallet account or network changed during approval. Build a fresh request.',
      );
    }
    final signed = await SignerService().sign(payment);
    final broadcastId = await api.broadcast(signed.submitJson);
    if (broadcastId.isNotEmpty && broadcastId != signed.transactionId) {
      throw const FormatException(
          'Node returned a mismatching transaction ID.');
    }
    await _dapps.respondResult(
      request,
      params.containsKey('priorityFeeSompi')
          ? <String, Object?>{'transactionId': signed.transactionId}
          : signed.transactionId,
    );
  }

  String _displayKrc20Amount(BigInt amount, int decimals) {
    return formatRawTokenAmount(amount, decimals);
  }

  Future<void> _handleDappKrc20(
    SessionRequestEvent request,
    String address,
  ) async {
    await _requireActiveSessionAddress(address);
    final pendingKey =
        'kaspire_pending_inscription_v2_${address.toLowerCase()}';
    const legacyPendingKey = 'kaspire_pending_inscription_v1';
    final params = _paramsMap(request.params);
    if (params.keys.any(
      (key) =>
          key != 'to' && key != 'ticker' && key != 'amount' && key != 'from',
    )) {
      throw const FormatException('Unknown KRC-20 transfer field.');
    }
    final recipient = params['to'];
    final ticker = params['ticker']?.toString().trim().toUpperCase();
    final rawAmount = params['amount']?.toString();
    final amount = rawAmount == null ? null : BigInt.tryParse(rawAmount);
    final from = params['from'] ?? address;
    if (recipient is! String ||
        !RegExp(r'^kaspa:[a-z0-9]{61,63}$').hasMatch(recipient) ||
        ticker == null ||
        ticker.isEmpty ||
        ticker.length > 32 ||
        !RegExp(r'^[A-Z0-9_-]+$').hasMatch(ticker) ||
        amount == null ||
        amount <= BigInt.zero ||
        from != address) {
      throw const FormatException('Invalid KRC-20 transfer request.');
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final prefs = await SharedPreferences.getInstance();
    if (prefs.containsKey(pendingKey) || prefs.containsKey(legacyPendingKey)) {
      throw const FormatException(
        'Finish the saved pending asset transfer in Kaspire first.',
      );
    }

    final api = widget.dappApiFactory?.call() ?? KaspaApi();
    // Payment approval must not wait for NFT/KNS/KCC20/DEX discovery, market
    // enrichment or transaction history belonging to unrelated protocols.
    final holdings = await api.loadKrc20Holdings(address);
    final token = holdings
        .where((asset) => asset.symbol.toUpperCase() == ticker)
        .firstOrNull;
    final available = BigInt.tryParse(token?.rawBalance ?? '');
    if (token == null || available == null || amount > available) {
      throw const FormatException(
        'The approved wallet does not hold enough of this KRC-20 token.',
      );
    }
    final displayAmount = _displayKrc20Amount(amount, token.decimals);
    final operation = <String, Object?>{
      'kind': 'krc20',
      'sender': address,
      'recipient': recipient,
      'ticker': ticker,
      'amount': amount.toString(),
      'displayAmount': displayAmount,
      'tokenId': '',
      'assetId': '',
    };
    final plan = await _security.prepareInscription(operation);
    final results = await Future.wait([
      api.loadUtxos(address),
      api.loadFeeRate(),
    ]);
    final signer = SignerService();
    final commit = await signer.prepare(
      sender: address,
      recipient: plan['commitAddress']! as String,
      amountSompi: (plan['commitAmountSompi'] as num).toInt(),
      feeRate: results[1] as double,
      utxosJson: results[0] as String,
    );
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text('${_dapps.dappName(request.topic)} requests KRC-20'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '$displayAmount $ticker',
                style:
                    const TextStyle(fontSize: 26, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 14),
              const Text('Recipient',
                  style: TextStyle(color: KasVaultTheme.muted)),
              SelectableText(recipient),
              const SizedBox(height: 12),
              const Text('Commit amount: 0.30000000 KAS'),
              Text(
                  'Commit network fee: ${formatEnglishNumber(commit.feeKas)} KAS'),
              const SizedBox(height: 12),
              const Text(
                'KRC-20 uses commit/reveal. Keep Kaspire open and approve both signing steps. The commit value returns as change minus network fees.',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(buttonLabel('REJECT')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(buttonLabel('CONTINUE')),
          ),
        ],
      ),
    );
    if (approved != true || !context.mounted) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }

    final signedCommit = await signer.sign(commit);
    final commitBroadcastId = await api.broadcast(signedCommit.submitJson);
    if (commitBroadcastId.isNotEmpty &&
        commitBroadcastId != signedCommit.transactionId) {
      throw const FormatException('Node returned a mismatching commit ID.');
    }
    final pending = <String, Object?>{
      'operation': operation,
      'plan': plan,
      'commitTransactionId': signedCommit.transactionId,
      'commitFeeSompi': commit.feeSompi,
      'createdAt': DateTime.now().toIso8601String(),
    };
    await prefs.setString(pendingKey, jsonEncode(pending));
    if (!context.mounted) {
      throw const FormatException(
        'Commit saved. Resume the reveal from Kaspire.',
      );
    }
    final messenger = ScaffoldMessenger.of(context);
    messenger.showSnackBar(
      const SnackBar(
        duration: Duration(minutes: 2),
        content: Text(
          'Commit accepted. Keep Kaspire open while the reveal becomes available.',
        ),
      ),
    );
    try {
      String? commitUtxos;
      for (var attempt = 0; attempt < 40; attempt++) {
        try {
          final candidate =
              await api.loadUtxos(plan['commitAddress']! as String);
          final rows = jsonDecode(candidate) as List;
          if (rows.any((entry) =>
              (entry as Map)['outpoint']?['transactionId'] ==
              signedCommit.transactionId)) {
            commitUtxos = candidate;
            break;
          }
        } catch (_) {}
        await Future<void>.delayed(const Duration(seconds: 3));
      }
      if (commitUtxos == null) {
        throw const FormatException(
          'Commit saved but not spendable yet. Resume the reveal in Kaspire.',
        );
      }
      final revealRequest = <String, Object?>{
        'operation': operation,
        'commitTransactionId': signedCommit.transactionId,
        'commitUtxosJson': commitUtxos,
        'feeRate': await api.loadFeeRate(),
      };
      final reveal = await _security.prepareReveal(revealRequest);
      if (!context.mounted) {
        throw const FormatException(
          'Reveal approval cancelled. Resume it from Kaspire.',
        );
      }
      final signedReveal = await _security.signReveal(
        revealRequest,
        reveal['reviewHash']! as String,
      );
      final revealBroadcastId =
          await api.broadcast(signedReveal['submitJson']! as String);
      if (revealBroadcastId.isNotEmpty &&
          revealBroadcastId != signedReveal['transactionId']) {
        throw const FormatException('Node returned a mismatching reveal ID.');
      }
      await prefs.remove(pendingKey);
      await ActivityStore().recordAssetTransfer(
        wallet: address,
        operation: operation,
        transactionId: signedReveal['transactionId']! as String,
        timestamp: DateTime.now(),
      );
      await _dapps.respondResult(request, <String, Object?>{
        'ticker': ticker,
        'amount': amount.toString(),
        'commitTransactionId': signedCommit.transactionId,
        'revealTransactionId': signedReveal['transactionId'],
        'commitFeeSompi': commit.feeSompi,
        'revealFeeSompi': reveal['feeSompi'],
      });
    } finally {
      messenger.hideCurrentSnackBar();
    }
  }

  Future<void> _handleDappKrc721(
    SessionRequestEvent request,
    String address,
  ) async {
    await _requireActiveSessionAddress(address);
    final pendingKey =
        'kaspire_pending_inscription_v2_${address.toLowerCase()}';
    const legacyPendingKey = 'kaspire_pending_inscription_v1';
    final params = _paramsMap(request.params);
    if (params.keys.any(
      (key) =>
          key != 'to' && key != 'ticker' && key != 'tokenId' && key != 'from',
    )) {
      throw const FormatException('Unknown KRC-721 transfer field.');
    }
    final recipient = params['to'];
    final ticker = params['ticker']?.toString().trim().toUpperCase();
    final tokenId = params['tokenId']?.toString().trim();
    final from = params['from'] ?? address;
    if (recipient is! String ||
        !RegExp(r'^kaspa:[a-z0-9]{61,63}$').hasMatch(recipient) ||
        ticker == null ||
        ticker.isEmpty ||
        ticker.length > 32 ||
        !RegExp(r'^[A-Z0-9_-]+$').hasMatch(ticker) ||
        tokenId == null ||
        tokenId.isEmpty ||
        tokenId.length > 128 ||
        tokenId.runes.any((value) => value < 0x20 || value == 0x7f) ||
        from != address) {
      throw const FormatException('Invalid KRC-721 transfer request.');
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final prefs = await SharedPreferences.getInstance();
    if (prefs.containsKey(pendingKey) || prefs.containsKey(legacyPendingKey)) {
      throw const FormatException(
        'Finish the saved pending asset transfer in Kaspire first.',
      );
    }

    final api = KaspaApi();
    var ownsNft = false;
    var offset = 0;
    for (var pageNumber = 0; pageNumber < 100; pageNumber++) {
      final page = await api.loadNftCollection(
        address,
        ticker,
        offset: offset,
      );
      if (page.nfts.any(
        (nft) => nft.ticker.toUpperCase() == ticker && nft.tokenId == tokenId,
      )) {
        ownsNft = true;
        break;
      }
      final next = page.nextOffset;
      if (next == null || next <= offset) break;
      offset = next;
    }
    if (!ownsNft) {
      throw const FormatException(
        'The approved wallet does not hold this KRC-721 token.',
      );
    }

    final operation = <String, Object?>{
      'kind': 'krc721',
      'sender': address,
      'recipient': recipient,
      'ticker': ticker,
      'amount': '',
      'displayAmount': '1',
      'tokenId': tokenId,
      'assetId': '',
    };
    final plan = await _security.prepareInscription(operation);
    final results = await Future.wait([
      api.loadUtxos(address),
      api.loadFeeRate(),
    ]);
    final signer = SignerService();
    final commit = await signer.prepare(
      sender: address,
      recipient: plan['commitAddress']! as String,
      amountSompi: (plan['commitAmountSompi'] as num).toInt(),
      feeRate: results[1] as double,
      utxosJson: results[0] as String,
    );
    final selectedAddressBeforeApproval = await _preferences.getAddress();
    final networkBeforeApproval = NetworkSettings.network.value;
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text('${_dapps.dappName(request.topic)} requests KRC-721'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '$ticker #$tokenId',
                style: const TextStyle(
                  fontSize: 26,
                  fontWeight: FontWeight.w900,
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'Escrow / recipient',
                style: TextStyle(color: KasVaultTheme.muted),
              ),
              SelectableText(recipient),
              const SizedBox(height: 12),
              const Text('Commit amount: 0.30000000 KAS'),
              Text(
                'Commit network fee: ${formatEnglishNumber(commit.feeKas)} KAS',
              ),
              const SizedBox(height: 12),
              const Text(
                'KRC-721 uses commit/reveal. Kaspire verifies ownership of the exact NFT, constructs both transactions locally, and requires fresh authorization for signing.',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(buttonLabel('REJECT')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(buttonLabel('CONTINUE')),
          ),
        ],
      ),
    );
    if (approved != true || !context.mounted) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    if (NetworkSettings.network.value != networkBeforeApproval ||
        await _preferences.getAddress() != selectedAddressBeforeApproval) {
      throw const FormatException(
        'Wallet account or network changed during approval. Build a fresh request.',
      );
    }

    final signedCommit = await signer.sign(commit);
    final commitBroadcastId = await api.broadcast(signedCommit.submitJson);
    if (commitBroadcastId.isNotEmpty &&
        commitBroadcastId != signedCommit.transactionId) {
      throw const FormatException('Node returned a mismatching commit ID.');
    }
    final pending = <String, Object?>{
      'operation': operation,
      'plan': plan,
      'commitTransactionId': signedCommit.transactionId,
      'commitFeeSompi': commit.feeSompi,
      'createdAt': DateTime.now().toIso8601String(),
    };
    await prefs.setString(pendingKey, jsonEncode(pending));
    if (!context.mounted) {
      throw const FormatException(
        'Commit saved. Resume the reveal from Kaspire.',
      );
    }
    final messenger = ScaffoldMessenger.of(context);
    messenger.showSnackBar(
      const SnackBar(
        duration: Duration(minutes: 2),
        content: Text(
          'NFT commit accepted. Keep Kaspire open while the reveal becomes available.',
        ),
      ),
    );
    try {
      String? commitUtxos;
      for (var attempt = 0; attempt < 40; attempt++) {
        try {
          final candidate =
              await api.loadUtxos(plan['commitAddress']! as String);
          final rows = jsonDecode(candidate) as List;
          if (rows.any((entry) =>
              (entry as Map)['outpoint']?['transactionId'] ==
              signedCommit.transactionId)) {
            commitUtxos = candidate;
            break;
          }
        } catch (_) {}
        await Future<void>.delayed(const Duration(seconds: 3));
      }
      if (commitUtxos == null) {
        throw const FormatException(
          'Commit saved but not spendable yet. Resume the reveal in Kaspire.',
        );
      }
      final revealRequest = <String, Object?>{
        'operation': operation,
        'commitTransactionId': signedCommit.transactionId,
        'commitUtxosJson': commitUtxos,
        'feeRate': await api.loadFeeRate(),
      };
      final reveal = await _security.prepareReveal(revealRequest);
      if (!context.mounted) {
        throw const FormatException(
          'Reveal approval cancelled. Resume it from Kaspire.',
        );
      }
      final signedReveal = await _security.signReveal(
        revealRequest,
        reveal['reviewHash']! as String,
      );
      final revealBroadcastId =
          await api.broadcast(signedReveal['submitJson']! as String);
      if (revealBroadcastId.isNotEmpty &&
          revealBroadcastId != signedReveal['transactionId']) {
        throw const FormatException('Node returned a mismatching reveal ID.');
      }
      await prefs.remove(pendingKey);
      await ActivityStore().recordAssetTransfer(
        wallet: address,
        operation: operation,
        transactionId: signedReveal['transactionId']! as String,
        timestamp: DateTime.now(),
      );
      await _dapps.respondResult(request, <String, Object?>{
        'ticker': ticker,
        'tokenId': tokenId,
        'commitTransactionId': signedCommit.transactionId,
        'revealTransactionId': signedReveal['transactionId'],
        'commitFeeSompi': commit.feeSompi,
        'revealFeeSompi': reveal['feeSompi'],
      });
    } finally {
      messenger.hideCurrentSnackBar();
    }
  }

  Future<void> _handlePskt(
    SessionRequestEvent request,
    String address,
  ) async {
    await _requireActiveSessionAddress(address);
    final params = _paramsMap(request.params);
    final normalized = normalizeDappPsktRequest(params, address);
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final selectedAddressBeforeApproval = await _preferences.getAddress();
    final networkBeforeApproval = NetworkSettings.network.value;
    final psktRequest = normalized.request;
    final review = await _security.preparePskt(psktRequest);
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final inputs = (review['inputs'] as List).whereType<Map>().toList();
    final outputs = (review['outputs'] as List).whereType<Map>().toList();
    final warnings =
        (review['warnings'] as List).map((item) => item.toString()).toList();
    final payloadText = review['payloadUtf8']?.toString();
    final walletNet = (review['walletNetSompi'] as num).toInt();
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text('${_dapps.dappName(request.topic)} requests PSKT signing'),
        content: SizedBox(
          width: double.maxFinite,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'Kaspire verified the Kaspa transaction structure and will sign only the selected inputs. You must decide whether the dApp action and any covenant rules are trustworthy.',
                ),
                const SizedBox(height: 14),
                ...psktTokenDetails(review).map((line) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Text(line, style: const TextStyle(fontWeight: FontWeight.w700)),
                )),
                Text(
                  'Draft wallet balance change: ${walletNet <= 0 ? '−' : '+'}${formatSompi(walletNet.abs())} KAS',
                  style: const TextStyle(
                      fontSize: 23, fontWeight: FontWeight.w900),
                ),
                Text(review['finalFeeKnown'] == true &&
                        review['feeSompi'] is num
                    ? 'Network fee: ${formatSompi((review['feeSompi'] as num).toInt())} KAS'
                    : 'Final network fee: determined when the buyer completes the transaction'),
                if ((review['fundingDeficitSompi'] as num? ?? 0) > 0)
                  Text(
                      'Buyer funding required: ${formatSompi((review['fundingDeficitSompi'] as num).toInt())} KAS plus network fee · Sign only'),
                Text(
                    'Signing ${review['selectedInputCount']} of ${review['inputCount']} inputs · ${review['outputCount']} outputs'),
                const SizedBox(height: 12),
                const Text('Transaction ID',
                    style: TextStyle(color: KasVaultTheme.muted)),
                SelectableText(review['transactionId']!.toString()),
                if (warnings.isNotEmpty) ...[
                  const SizedBox(height: 16),
                  const Text('Important Warnings',
                      style: TextStyle(
                          color: Color(0xFFFFC857),
                          fontWeight: FontWeight.w900)),
                  const SizedBox(height: 6),
                  ...warnings.map((warning) => Padding(
                        padding: const EdgeInsets.only(bottom: 5),
                        child: Text('• $warning',
                            style: const TextStyle(color: Color(0xFFFFC857))),
                      )),
                ],
                const SizedBox(height: 16),
                const Text('Inputs',
                    style: TextStyle(fontWeight: FontWeight.w900)),
                ...inputs.map((raw) {
                  final item = raw.cast<String, Object?>();
                  return Padding(
                    padding: const EdgeInsets.only(top: 9),
                    child: SelectableText(
                      '#${item['index']} · ${formatSompi((item['amountSompi'] as num).toInt())} KAS'
                      '${item['selected'] == true ? ' · SIGN ${item['sighashLabel']}' : ''}'
                      '${item['scriptAware'] == true ? ' · ${item['signatureScriptMode']}' : ''}\n'
                      '${item['address'] ?? 'Non-standard/covenant script'}\n'
                      '${item['covenantId'] == null ? '' : 'Covenant: ${item['covenantId']}\n'}'
                      '${item['outpoint']}',
                    ),
                  );
                }),
                const SizedBox(height: 16),
                const Text('Outputs',
                    style: TextStyle(fontWeight: FontWeight.w900)),
                ...outputs.map((raw) {
                  final item = raw.cast<String, Object?>();
                  return Padding(
                    padding: const EdgeInsets.only(top: 9),
                    child: SelectableText(
                      '#${item['index']} · ${formatSompi((item['amountSompi'] as num).toInt())} KAS'
                      '${item['returnsToWallet'] == true ? ' · RETURNS TO WALLET' : ''}\n'
                      '${item['signatureBound'] == true ? 'SIGNATURE-BOUND PAYOUT\n' : 'NOT BOUND BY THIS SIGNATURE\n'}'
                      '${item['address'] ?? 'Non-standard/covenant script'}'
                      '${item['covenantId'] == null ? '' : '\nCovenant: ${item['covenantId']}'}\n'
                      'Script: ${item['scriptPublicKey']}',
                    ),
                  );
                }),
                if ((review['payloadHex'] as String).isNotEmpty) ...[
                  const SizedBox(height: 16),
                  const Text('Payload',
                      style: TextStyle(fontWeight: FontWeight.w900)),
                  SelectableText(payloadText ?? review['payloadHex'] as String),
                ],
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(buttonLabel('REJECT')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(buttonLabel('SIGN SELECTED INPUTS')),
          ),
        ],
      ),
    );
    if (approved != true) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    if (NetworkSettings.network.value != networkBeforeApproval ||
        await _preferences.getAddress() != selectedAddressBeforeApproval) {
      throw const FormatException(
        'Wallet account or network changed during approval. Build a fresh request.',
      );
    }
    final signed = await _security.signPskt(
      psktRequest,
      review['reviewHash']! as String,
    );
    // Keep the legacy string response while also supporting KaspaCom's
    // normalized sign-only adapter contract.
    await _dapps.respondResult(
      request,
      normalized.normalizedResponse
          ? <String, Object?>{
              'psktTransactionJson': signed['signedTxJson'],
            }
          : signed['signedTxJson'],
    );
  }

  Future<void> _handleVaultTransaction(
    SessionRequestEvent request,
    String address,
  ) async {
    await _requireActiveSessionAddress(address);
    final params = _paramsMap(request.params);
    if (params.keys.any((key) =>
        key != 'txJsonString' &&
        key != 'signInputIndexes' &&
        key != 'redeemScript')) {
      throw const FormatException('Unknown vault-signing field.');
    }
    final txJson = params['txJsonString'];
    final indexes = params['signInputIndexes'];
    final redeemScript = params['redeemScript'];
    final isCreate = indexes is List && indexes.length == 1 && indexes[0] == 0;
    final isHeartbeat = indexes is List &&
        indexes.length == 2 &&
        indexes[0] == 0 &&
        indexes[1] == 1;
    if (txJson is! String ||
        txJson.length > 256 * 1024 ||
        (!isCreate && !isHeartbeat) ||
        redeemScript is! String ||
        (isHeartbeat &&
            !RegExp(r'^(?:0x)?[0-9a-fA-F]+$').hasMatch(redeemScript)) ||
        (isCreate && redeemScript.isNotEmpty) ||
        redeemScript.length > 32768) {
      throw const FormatException('Invalid vault-signing request.');
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final policyRequest = <String, Object?>{
      'sender': address,
      'txJsonString': txJson,
      'signInputIndexes': indexes,
      'redeemScript': redeemScript,
    };
    final review = await _security.preparePolicyTransaction(policyRequest);
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title:
            Text('${_dapps.dappName(request.topic)} requests a vault action'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Kaspire verified that this transaction recreates the same covenant with the same locked amount and returns all remaining change to this wallet.',
              ),
              const SizedBox(height: 14),
              Text(
                '${formatEnglishNumber((review['vaultAmountSompi'] as num).toInt() / 100000000)} KAS ${review['action'] == 'dms-heartbeat' ? 'remain locked' : 'will be locked'}',
                style:
                    const TextStyle(fontSize: 23, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 10),
              Text(
                'Network fee: ${formatEnglishNumber((review['feeSompi'] as num).toInt() / 100000000)} KAS',
              ),
              const SizedBox(height: 10),
              const Text(
                'Only the two reviewed inputs will be signed. Unknown PSKT and arbitrary scripts are rejected.',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(buttonLabel('REJECT')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(buttonLabel('AUTHORIZE')),
          ),
        ],
      ),
    );
    if (approved != true) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    final signed = await _security.signPolicyTransaction(
      policyRequest,
      review['reviewHash']! as String,
    );
    await _dapps.respondResult(request, <String, Object?>{
      'signedTxJson': signed['signedTxJson'],
      'profile': review['profile'],
      'reviewHash': review['reviewHash'],
    });
  }

  void _requireGothDagWyrmOrigin(SessionRequestEvent request) {
    final origin = _dapps.dappUrl(request.topic).replaceAll(RegExp(r"/+$"), "");
    if (origin != "https://gothdag.kaslab.space") {
      throw const FormatException(
          "Covenant Wyrm requests are restricted to GothDAG.");
    }
  }

  Future<bool> _approveWyrmRequest(
    SessionRequestEvent request,
    String title,
    String description,
    List<String> details,
  ) async {
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException("Wallet UI is unavailable.");
    }
    return await showDialog<bool>(
          context: context,
          barrierDismissible: false,
          builder: (context) => AlertDialog(
            title: Text("${_dapps.dappName(request.topic)} · $title"),
            content: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(description),
                  const SizedBox(height: 14),
                  ...details.map((detail) => Padding(
                        padding: const EdgeInsets.only(bottom: 7),
                        child: SelectableText(detail),
                      )),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: Text(buttonLabel("REJECT")),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: Text(buttonLabel("AUTHORIZE")),
              ),
            ],
          ),
        ) ??
        false;
  }

  Future<void> _recordWyrmActivitySafely({
    required String wallet,
    required String transactionId,
    required String operationLabel,
    required String stateLabel,
  }) async {
    try {
      await ActivityStore().recordCovenantWyrmTransaction(
        wallet: wallet,
        transactionId: transactionId,
        operationLabel: operationLabel,
        stateLabel: stateLabel,
        timestamp: DateTime.now(),
      );
    } catch (error, stackTrace) {
      debugPrint('Covenant activity recording deferred: $error');
      debugPrintStack(stackTrace: stackTrace);
    }
  }

  Future<void> _showWyrmSuccess(String title, String message) async {
    final dialogContext = await _contextWhenReady();
    if (dialogContext == null || !dialogContext.mounted) return;
    await showDialog<void>(
      context: dialogContext,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(context),
            child: Text(buttonLabel("RETURN TO GOTHDAG")),
          ),
        ],
      ),
    );
  }

  String _wyrmCommitKey(String covenantId, String action) =>
      "kaspire_wyrm_commit_v1:${covenantId.toLowerCase()}:$action";

  Future<void> _handleWyrmGenesis(
    SessionRequestEvent request,
    String address,
  ) async {
    var diagnosticStage = "origin validation";
    try {
      _requireGothDagWyrmOrigin(request);
      diagnosticStage = "active WalletConnect account validation";
      await _requireActiveSessionAddress(address);
      const testWallet =
          "kaspa:qp0mtdvzscrkfft702j85s8yzdl8a87n5d6pgtm8vrxg6hqu0wywzvwkevdk3";
      diagnosticStage = "request parameter validation";
      final params = _paramsMap(request.params);
      if (params.keys
          .any((key) => key != "from" && key != "serial" && key != "element")) {
        throw const FormatException("Unknown Covenant Wyrm genesis field.");
      }
      final serial = params["serial"] is int
          ? params["serial"] as int
          : int.tryParse(params["serial"]?.toString() ?? "");
      final element = params["element"] is int
          ? params["element"] as int
          : int.tryParse(params["element"]?.toString() ?? "");
      final from = params["from"] ?? address;
      if (address != testWallet ||
          from != address ||
          serial == null ||
          serial < 1 ||
          serial > 13 ||
          element == null ||
          element < 0 ||
          element > 12 ||
          serial != element + 1) {
        throw const FormatException(
            "Invalid or unauthorized Covenant Wyrm genesis request.");
      }
      diagnosticStage = "native wallet key lookup";
      if (!await _security.hasNativeWalletFor(address)) {
        throw const FormatException("The session wallet is watch-only.");
      }
      final api = KaspaApi();
      diagnosticStage = "UTXO and fee-rate loading";
      final funding =
          await Future.wait([api.loadUtxos(address), api.loadFeeRate()]);
      final genesis = <String, Object?>{
        "sender": address,
        "serial": serial,
        "element": element,
        "feeRate": funding[1] as double,
        "fundingUtxosJson": funding[0] as String,
      };
      diagnosticStage = "native Covenant transaction preparation";
      final review = await _security.prepareWyrmGenesis(genesis);
      diagnosticStage = "approval dialog";
      final approved = await _approveWyrmRequest(
        request,
        "Mint Covenant Wyrm Genesis Egg?",
        "This creates a permanent Mainnet Covenant asset. One KAS remains locked inside its living state cell.",
        [
          "Genesis serial: $serial / 287",
          "Element index: $element",
          "Covenant ID: ${review["covenantId"]}",
          "Permanent template: ${review["templateHash"]}",
          "Network fee: ${formatSompi((review["feeSompi"] as num).toInt())} KAS",
        ],
      );
      if (!approved) {
        await _dapps.respondError(request, "User rejected.", code: 4001);
        return;
      }
      diagnosticStage = "native Covenant signing";
      final signed = await _security.signWyrmGenesis(
          genesis, review["reviewHash"] as String);
      final transactionId = signed["transactionId"] as String;
      diagnosticStage = "Kaspa node broadcast";
      await api.broadcastKcc20(signed["wrpcJson"] as String,
          expectedTransactionId: transactionId);
      diagnosticStage = "WalletConnect result delivery";
      await _dapps.respondResult(request, <String, Object?>{
        "transactionId": transactionId,
        "covenantId": signed["covenantId"],
        "serial": serial,
        "element": element,
        "templateHash": review["templateHash"],
        "feeSompi": review["feeSompi"],
        "cell": <String, Object?>{
          "covenantId": signed["covenantId"],
          "transactionId": transactionId,
          "index": 0,
          "valueSompi": signed["valueSompi"],
          "outputAddress": signed["outputAddress"],
          "scriptPublicKey": signed["scriptPublicKey"],
          "state": signed["state"],
        },
      });
      await _recordWyrmActivitySafely(
        wallet: address,
        transactionId: transactionId,
        operationLabel: "Covenant Egg Minted",
        stateLabel: "Covenant Wyrm #$serial · Genesis Egg",
      );
      await _showWyrmSuccess(
        "Covenant Egg Minted",
        "The Covenant egg was broadcast successfully. Return to GothDAG while Mainnet confirmation and registration complete.",
      );
    } catch (error) {
      final detail = switch (error) {
        FormatException() => error.message,
        PlatformException() => _safeNativeDappError(error),
        KaspaApiException() => error.message,
        _ => error.toString(),
      };
      throw FormatException(
        "Covenant test failed at $diagnosticStage: $detail",
      );
    }
  }

  Future<void> _handleWyrmTransition(
    SessionRequestEvent request,
    String address,
  ) async {
    var diagnosticStage = "origin validation";
    try {
      await _handleWyrmTransitionInner(
        request,
        address,
        (stage) => diagnosticStage = stage,
      );
    } catch (error) {
      final detail = switch (error) {
        FormatException() => error.message,
        PlatformException() => _safeNativeDappError(error),
        KaspaApiException() => error.message,
        _ => error.toString(),
      };
      throw FormatException(
        "Covenant action failed at $diagnosticStage: $detail",
      );
    }
  }

  Future<void> _handleWyrmTransitionInner(
    SessionRequestEvent request,
    String address,
    void Function(String stage) setStage,
  ) async {
    setStage("origin validation");
    _requireGothDagWyrmOrigin(request);
    setStage("active WalletConnect account validation");
    await _requireActiveSessionAddress(address);
    setStage("request parameter validation");
    final params = _paramsMap(request.params);
    if (params.keys.any((key) =>
        key != "from" &&
        key != "action" &&
        key != "cell" &&
        key != "recipient" &&
        key != "name" &&
        key != "specialFeedKind" &&
        key != "specialization")) {
      throw const FormatException("Unknown Covenant Wyrm action field.");
    }
    final action = params["action"]?.toString() ?? "";
    const allowed = {
      "incubate",
      "warm",
      "hatch",
      "feed",
      "transfer",
      "grow",
      "die",
      "name",
      "sleep",
      "wake",
      "specialFeed"
    };
    final from = params["from"] ?? address;
    final rawCell = params["cell"];
    if (from != address || !allowed.contains(action) || rawCell is! Map) {
      throw const FormatException("Invalid Covenant Wyrm action request.");
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException("The session wallet is watch-only.");
    }
    final cell = rawCell.cast<String, Object?>();
    final api = widget.dappApiFactory?.call() ??
        KaspaApi(baseUrl: NetworkSettings.publicKaspaRestUrl);
    setStage("live Covenant cell verification");
    await api.verifyWyrmCell(cell);
    final covenantId = cell["covenantId"]?.toString() ?? "";
    final commitKey = _wyrmCommitKey(covenantId, action);
    final preferences = await SharedPreferences.getInstance();
    String? commitTransactionId = preferences.getString(commitKey);
    Map<String, Object?>? commitReview;

    final isNewCommit = commitTransactionId == null;
    if (commitTransactionId == null) {
      setStage("DAA commit preparation");
      final funding =
          await Future.wait([api.loadUtxos(address), api.loadFeeRate()]);
      final commit = <String, Object?>{
        "sender": address,
        "recipient": address,
        "amountSompi": KaspaApi.wyrmCommitAmountSompi,
        "feeRate": funding[1] as double,
        "utxosJson": funding[0] as String,
        "sendAll": false,
      };
      commitReview = await _security.prepareTransaction(commit);
      setStage("DAA commit approval");
      final commitApproved = await _approveWyrmRequest(
        request,
        "Commit Covenant Wyrm action?",
        "Step 1 of 2 creates a confirmed self-owned action UTXO. Its DAA score is the non-forgeable covenant clock.",
        [
          "Action: $action",
          "Temporary self-output: 1 KAS (returned by step 2, minus fees)",
          "Commit fee: ${formatSompi((commitReview["feeSompi"] as num).toInt())} KAS",
        ],
      );
      if (!commitApproved) {
        await _dapps.respondError(request, "User rejected.", code: 4001);
        return;
      }
      setStage("DAA commit signing");
      final signedCommit = await _security.signTransaction(
          commit, commitReview["reviewHash"] as String);
      commitTransactionId = signedCommit["transactionId"] as String;
      // The node may accept the commit even when the response is lost.
      // Persist its ID first; neither lookup misses nor errors create a replacement.
      setStage("saving DAA commit");
      if (!await preferences.setString(commitKey, commitTransactionId)) {
        throw const FormatException(
            "Could not save the DAA commit. Nothing was sent.");
      }
      setStage("DAA commit broadcast");
      final broadcastId = await api.broadcast(
        signedCommit["submitJson"] as String,
        expectedTransactionId: commitTransactionId,
      );
      if (broadcastId != commitTransactionId) {
        throw const FormatException(
            "Node returned a mismatching Wyrm commit ID.");
      }
      await _recordWyrmActivitySafely(
        wallet: address,
        transactionId: commitTransactionId,
        operationLabel: "Covenant Wyrm Action Commit",
        stateLabel: "${_wyrmActionLabel(action)} · DAA clock commit",
      );
    }

    setStage(
        isNewCommit ? "DAA commit confirmation" : "saved DAA commit recovery");
    final actionUtxosJson = isNewCommit
        ? await api.waitForWyrmCommitOnOwnNode(address, commitTransactionId)
        : await api.loadWyrmCommitOnOwnNode(address, commitTransactionId);
    if (actionUtxosJson == null) {
      throw const FormatException(
        "The saved DAA commit output is not available on the local node. No replacement was sent. Retry the action to check the same commit.",
      );
    }
    final transition = <String, Object?>{
      "sender": address,
      "action": action,
      "cell": cell,
      "recipient": params["recipient"]?.toString() ?? "",
      "name": params["name"]?.toString() ?? "",
      "specialFeedKind": params["specialFeedKind"] ?? 0,
      "specialization": params["specialization"] ?? 0,
      "feeRate": await api.loadFeeRate(),
      "actionUtxosJson": actionUtxosJson,
    };
    setStage("Covenant transition preparation");
    final review = await _security.prepareWyrmTransition(transition);
    setStage("Covenant transition approval");
    final approved = await _approveWyrmRequest(
      request,
      "Apply Covenant Wyrm action?",
      "Step 2 consumes the current Wyrm state and creates its covenant-authorized singleton successor.",
      [
        "Action: $action",
        "Wyrm: #${review["serial"]}",
        "Covenant ID: ${review["covenantId"]}",
        "Confirmed action DAA: ${review["actionDaaScore"]}",
        if (action == "specialFeed")
          "Special feed kind: ${params["specialFeedKind"]}",
        if (action == "grow" &&
            (params["specialization"] as num?)?.toInt() != 0)
          "Chosen specialization: ${params["specialization"]}",
        "Transition fee: ${formatSompi((review["feeSompi"] as num).toInt())} KAS",
      ],
    );
    if (!approved) {
      await _dapps.respondError(request,
          "Transition rejected. The self-output remains ordinary spendable KAS.",
          code: 4001);
      return;
    }
    final approvedCommitId = commitTransactionId;
    setStage("Covenant transition device authorization");
    final signed = await _security.signWyrmTransition(
      transition,
      review["reviewHash"] as String,
      verifyBeforeSigning: () async {
        setStage("DAA commit verification before signing");
        final verifiedActionUtxos =
            await api.loadWyrmCommitOnOwnNode(address, approvedCommitId);
        if (verifiedActionUtxos != actionUtxosJson) {
          throw const FormatException(
            "The saved DAA commit output changed or is no longer available on the local node. Nothing was signed and no replacement was sent. Retry the action to review the same commit again.",
          );
        }
        setStage("Covenant transition signing");
      },
    );
    final transactionId = signed["transactionId"] as String;
    setStage("Toccata wRPC broadcast and own-node verification");
    await api.broadcastKcc20(signed["wrpcJson"] as String,
        expectedTransactionId: transactionId);
    setStage("WalletConnect result delivery");
    await _dapps.respondResult(request, <String, Object?>{
      "commitTransactionId": commitTransactionId,
      "transactionId": transactionId,
      "covenantId": signed["covenantId"],
      "action": action,
      "nextState": signed["nextState"],
      "feeSompi": ((commitReview?["feeSompi"] as num?)?.toInt() ?? 0) +
          (review["feeSompi"] as num).toInt(),
      "cell": <String, Object?>{
        "covenantId": signed["covenantId"],
        "transactionId": transactionId,
        "index": 0,
        "valueSompi": signed["valueSompi"],
        "outputAddress": signed["outputAddress"],
        "scriptPublicKey": signed["scriptPublicKey"],
        "state": signed["nextState"],
      },
    });
    await preferences.remove(commitKey);
    await _recordWyrmActivitySafely(
      wallet: address,
      transactionId: transactionId,
      operationLabel: _wyrmActionLabel(action),
      stateLabel: "Covenant Wyrm #${review["serial"]}",
    );
    await _showWyrmSuccess(
      "Covenant Action Completed",
      "${_wyrmActionLabel(action)} was broadcast successfully. Return to GothDAG while Mainnet confirmation and registration complete.",
    );
  }

  String _wyrmActionLabel(String action) => switch (action) {
        "incubate" => "Covenant Wyrm Incubation Started",
        "warm" => "Covenant Wyrm Warmed",
        "hatch" => "Covenant Wyrm Hatched",
        "feed" => "Covenant Wyrm Fed",
        "transfer" => "Covenant Wyrm Transferred",
        "grow" => "Covenant Wyrm Growth Advanced",
        "die" => "Covenant Wyrm Life Ended",
        "name" => "Covenant Wyrm Named",
        "sleep" => "Covenant Wyrm Put to Sleep",
        "wake" => "Covenant Wyrm Awakened",
        "specialFeed" => "Covenant Wyrm Special Feed Applied",
        _ => "Covenant Wyrm Action",
      };

  Future<void> _handleDappKcc20(
    SessionRequestEvent request,
    String address,
  ) async {
    await _requireActiveSessionAddress(address);
    final params = _paramsMap(request.params);
    if (params.keys.any((key) =>
        key != 'to' &&
        key != 'covenantId' &&
        key != 'amount' &&
        key != 'from')) {
      throw const FormatException('Unknown KCC20 transfer field.');
    }
    final recipient = params['to'];
    final covenantId = params['covenantId']?.toString().toLowerCase();
    final amount = BigInt.tryParse(params['amount']?.toString() ?? '');
    final from = params['from'] ?? address;
    if (recipient is! String ||
        !RegExp(r'^kaspa:[a-z0-9]{61,63}$').hasMatch(recipient) ||
        covenantId == null ||
        !RegExp(r'^[0-9a-f]{64}$').hasMatch(covenantId) ||
        amount == null ||
        amount <= BigInt.zero ||
        amount > BigInt.from(0x7fffffffffffffff) ||
        from != address) {
      throw const FormatException('Invalid KCC20 transfer request.');
    }
    if (!await _security.hasNativeWalletFor(address)) {
      throw const FormatException('The session wallet is watch-only.');
    }
    final api = widget.dappApiFactory?.call() ?? KaspaApi();
    final prefs = await SharedPreferences.getInstance();
    final journalKey =
        'kaspire_pending_kcc20_compound_${address.toLowerCase()}';
    if (prefs.getString(journalKey) != null) {
      throw const FormatException(
          'A signed KCC20 transfer is already saved. Open Send assets and use Continue KCC20 transfer before creating another payment.');
    }
    final preparationContext = await _contextWhenReady();
    if (preparationContext == null || !preparationContext.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    var cancelled = false;
    BuildContext? loadingContext;
    final progress = ValueNotifier('Preparing the requested KCC20 payment…');
    final loading = showDialog<void>(
        context: preparationContext,
        barrierDismissible: false,
        builder: (c) {
          loadingContext = c;
          return PopScope(
              canPop: false,
              child: AlertDialog(
                title: const Text('Preparing KCC20 payment'),
                content: ValueListenableBuilder<String>(
                    valueListenable: progress,
                    builder: (_, value, __) => Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const CircularProgressIndicator(),
                              const SizedBox(height: 16),
                              Text(value)
                            ])),
                actions: [
                  TextButton(
                      onPressed: () {
                        cancelled = true;
                        Navigator.pop(c);
                      },
                      child: const Text('Cancel'))
                ],
              ));
        });
    late DappKcc20Payment payment;
    try {
      await WidgetsBinding.instance.endOfFrame;
      payment = await prepareDappKcc20Payment(
          api: api,
          security: _security,
          sender: address,
          recipient: recipient,
          covenantId: covenantId,
          amount: amount.toInt(),
          isCancelled: () => cancelled || !mounted,
          onProgress: (value) => progress.value = value);
    } on StateError catch (error) {
      throw FormatException(error.message.toString());
    } finally {
      if (loadingContext?.mounted == true && !cancelled)
        Navigator.pop(loadingContext!);
      await loading;
      progress.dispose();
    }
    if (cancelled || !mounted)
      throw const FormatException('User cancelled KCC20 preparation.');
    final transfer = payment.request, review = payment.review;
    final displayAmount = formatRawTokenAmount(amount, payment.decimals);
    final context = await _contextWhenReady();
    if (context == null || !context.mounted) {
      throw const FormatException('Wallet UI is unavailable.');
    }
    final approved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        title: Text('${_dapps.dappName(request.topic)} requests KCC20'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '$displayAmount ${payment.ticker}',
                style:
                    const TextStyle(fontSize: 26, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 14),
              const Text('Recipient',
                  style: TextStyle(color: KasVaultTheme.muted)),
              SelectableText(recipient),
              const SizedBox(height: 12),
              const Text('Validation: KCC20 indexer verified'),
              Text(
                  'Recipient token cell: ${payment.recipientCellStatus == 'reused' ? 'existing cell reused' : 'new cell required'}'),
              Text(
                  'Transactions: ${review['transactionCount']} (including any self-consolidation)'),
              Text('Covenant ID: $covenantId'),
              Text('Template: ${review['templateHash']}'),
              Text(
                  'KAS in token inputs: ${formatSompi((review['lockedKasSompi'] as num).toInt())} KAS'),
              if ((review['lockedKasTopUpSompi'] as num?)?.toInt() != 0)
                Text(
                    'KAS reserve top-up: ${formatSompi((review['lockedKasTopUpSompi'] as num).toInt())} KAS'),
              if ((review['lockedKasReleasedSompi'] as num?)?.toInt() != 0)
                Text(
                    'KAS returned to wallet: ${formatSompi((review['lockedKasReleasedSompi'] as num).toInt())} KAS'),
              Text(
                  'KAS in new token cells: ${formatSompi((review['lockedKasOutputSompi'] as num).toInt())} KAS'),
              Text(
                  'Network fee: ${formatSompi((review['feeSompi'] as num).toInt())} KAS'),
              Text(
                  '${review['covenantInputCount']} covenant input(s) · effective mass ${review['mass']}'),
              Text(
                  'Compute ${review['computeMass']} · storage ${review['storageMass']} · transient ${review['transientMass']} · budget ${review['computeBudget']}'),
              Text('Safe storage target: ${review['storageMassTarget']}'),
              Text('Fee mass: ${review['feeMass']}'),
              if ((review['lockedKasTopUpSompi'] as num?)?.toInt() != 0)
                const Text(
                  'The reserve top-up adds only the KAS needed to keep the new token cells spendable. It is not a network fee.',
                  style: TextStyle(color: Color(0xFFFFC857)),
                ),
              if ((review['lockedKasReleasedSompi'] as num?)?.toInt() != 0)
                Text(
                  'Excess KAS from the consumed token cells returns as normal wallet change.',
                  style: TextStyle(color: KasVaultTheme.mint),
                ),
              const SizedBox(height: 12),
              const Text(
                'Kaspire reconstructs and executes every state locally before sending the transaction to Kaspa mainnet.',
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(buttonLabel('REJECT')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(buttonLabel('VERIFY + SEND')),
          ),
        ],
      ),
    );
    if (approved != true || !context.mounted) {
      await _dapps.respondError(request, 'User rejected.', code: 4001);
      return;
    }
    final signed = await _security.signKcc20Plan(
      transfer,
      review['reviewHash']! as String,
    );
    final operation = <String, Object?>{
      'kind': 'kcc20',
      'sender': address,
      'recipient': recipient,
      'ticker': payment.ticker,
      'amount': amount.toString(),
      'displayAmount': displayAmount,
      'covenantId': covenantId,
      'standard': 'kcc20',
      'intendedRecipient': recipient,
      'paymentPlan': true,
      'dappTopic': request.topic,
      'recipientCellStatus': payment.recipientCellStatus,
    };
    final steps = review['steps'] as List;
    final transactions =
        (signed['transactions'] as List).asMap().entries.map((e) {
      final summary = (((steps[e.key] as Map)['psktRequest']
          as Map)['tradeSummary'] as Map);
      final compound = e.key + 1 < steps.length;
      return {
        ...(e.value as Map),
        'feeSompi': (steps[e.key] as Map)['feeSompi'],
        'operation': {
          ...operation,
          'recipient': compound ? address : recipient,
          'amount': summary['amount'].toString(),
          'displayAmount': formatRawTokenAmount(
              BigInt.parse(summary['amount'].toString()), payment.decimals),
          'compound': compound,
          if (compound) 'operationLabel': 'KCC20 auto-compound'
        }
      };
    }).toList();
    final plan = <String, Object?>{
      'sender': address,
      'operation': operation,
      'reviewHash': signed['reviewHash'],
      'totalFeeSompi': signed['totalFeeSompi'],
      'transactions': transactions,
      'nextStep': 0,
      'createdAt': DateTime.now().millisecondsSinceEpoch
    };
    late Map finalTx;
    try {
      finalTx = await withKcc20PlanLock(address, () async {
        await prefs.reload();
        if (prefs.getString(journalKey) != null) {
          throw StateError('A KCC20 transfer is already saved.');
        }
        final completed = await runKcc20PaymentPlan(
          plan,
          address,
          save: (saved) async {
            if (!await prefs.setString(
              journalKey,
              jsonEncode({'operation': operation, 'signedPlan': saved}),
            )) {
              throw StateError(
                'Could not save KCC20 payment. No new transaction will be sent.',
              );
            }
          },
          accepted: api.kcc20PlanTransactionAccepted,
          broadcast: (bytes, id) async {
            await api.broadcastKcc20(bytes, expectedTransactionId: id);
          },
          record: (tx) => ActivityStore().recordAssetTransfer(
            wallet: address,
            operation: (tx['operation'] as Map).cast<String, Object?>(),
            transactionId: tx['transactionId'] as String,
            timestamp: DateTime.now(),
          ),
          check: () {
            if (!mounted)
              throw StateError(
                'KCC20 payment saved. Continue it from Send assets.',
              );
          },
        );
        if (!await prefs.remove(journalKey)) {
          throw StateError('Could not clear the confirmed KCC20 transfer.');
        }
        return completed;
      });
    } catch (_) {
      throw const FormatException(
        'The KCC20 payment was signed. Its recovery plan is saved when storage is available. Check GothDAG payment status before paying again; use Continue KCC20 transfer in Send assets if needed.',
      );
    }
    final transactionId = finalTx['transactionId'] as String;
    await _dapps.respondResult(request, <String, Object?>{
      'transactionId': transactionId,
      'covenantId': covenantId,
      'ticker': payment.ticker,
      'amount': amount.toString(),
      'feeSompi': review['feeSompi'],
      'mass': review['mass'],
      'validation': 'toccata-node',
    });
  }

  Future<String?> _loadInitialAddress() async {
    if (isAndroidNative) await _security.setInternalNexusUnlocked(false);
    await _security.initializeVault();
    final saved = await _preferences.getAddress();
    if (saved != null) {
      if (!await _security.hasNativeWalletFor(saved)) {
        await _preferences.addWatchWallet(saved);
      }
      final lastActive = await AppSettings.lastBackgroundedAt();
      final minutes = AppSettings.lockMinutes.value;
      // The timer governs this live process, not authentication across a
      // restart/update. Persisted timestamps must never authorize Android.
      _locked = isAndroidNative || isWindowsDesktop ||
          minutes == 0 ||
          lastActive == null ||
          DateTime.now().difference(lastActive) >= Duration(minutes: minutes);
      await _security.setInternalNexusUnlocked(!_locked);
      return saved;
    }
    final nativeAddress = await _security.getNativeAddress();
    if ((isAndroidNative || isWindowsDesktop) && nativeAddress != null) {
      _locked = true;
    }
    if (nativeAddress != null) await _preferences.setAddress(nativeAddress);
    await _security.setInternalNexusUnlocked(nativeAddress != null && !_locked);
    return nativeAddress;
  }

  void _openWallet(String address) async {
    await _preferences.setAddress(address);
    await _security.setInternalNexusUnlocked(!_locked);
    if (!mounted) return;
    setState(() => _address = Future.value(address));
  }

  void _reset() async {
    await _security.setInternalNexusUnlocked(false);
    await _preferences.clearAddress();
    if (mounted) setState(() => _address = Future.value(null));
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<KaspireTheme>(
      valueListenable: AppSettings.theme,
      builder: (context, selectedTheme, _) =>
          ValueListenableBuilder<FiatCurrency>(
        valueListenable: AppSettings.fiatCurrency,
        builder: (context, selectedCurrency, ___) => MaterialApp(
          navigatorKey: _navigatorKey,
          title: 'Kaspire',
          debugShowCheckedModeBanner: false,
          theme: KasVaultTheme.forTheme(selectedTheme),
          builder: (context, child) => Listener(
            behavior: HitTestBehavior.translucent,
            onPointerDown: (_) => _recordActivity(),
            child: DesktopFrame(
                onInteraction: _recordActivity,
                child: Hub21Backdrop(child: child ?? const SizedBox.shrink())),
          ),
          home: FutureBuilder<String?>(
            future: _address,
            builder: (context, snapshot) {
              if (snapshot.connectionState != ConnectionState.done) {
                return const Scaffold(
                  body: Center(child: CircularProgressIndicator()),
                );
              }
              if (snapshot.hasError) {
                return Scaffold(
                    body: Center(
                        child: Padding(
                            padding: const EdgeInsets.all(32),
                            child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Text(
                                      'Could not open your wallet. Your saved wallets have not been changed.',
                                      textAlign: TextAlign.center),
                                  const SizedBox(height: 16),
                                  FilledButton.icon(
                                      onPressed: () => setState(() =>
                                          _address = _loadInitialAddress()),
                                      icon: const Icon(Icons.refresh_rounded),
                                      label: const Text('Retry')),
                                ]))));
              }
              final address = snapshot.data;
              if (genesisZeroLinksSupported) {
                _genesisWallet = _locked ? null : address;
                _scheduleGenesisLink();
              }
              if (address != null && _locked) {
                return WalletUnlockScreen(
                  availableMethods: _security.walletUnlockMethods,
                  authenticateBiometrics: () =>
                      _security.authenticateWalletBiometrics('Unlock Kaspire'),
                  authenticatePin: () =>
                      _security.authenticateWalletPin('Unlock Kaspire'),
                  authenticate: () => _security.authenticate(
                      _navigatorKey.currentContext!, 'Unlock Kaspire'),
                  activateSession: () =>
                      _security.setInternalNexusUnlocked(true),
                  onUnlocked: _didUnlock,
                );
              }
              return address == null
                  ? OnboardingScreen(onConnected: _openWallet)
                  : HomeShell(
                      key: ValueKey('$address-${selectedCurrency.code}'),
                      address: address,
                      onSwitchWallet: _openWallet,
                      onDisconnect: _reset,
                    );
            },
          ),
        ),
      ),
    );
  }
}

class _DappVerification extends StatelessWidget {
  const _DappVerification({required this.context});
  final VerifyContext? context;

  @override
  Widget build(BuildContext context) {
    final verification = this.context;
    final validation = verification?.validation;
    final (icon, color, label) = switch (validation) {
      Validation.VALID => (
          Icons.verified_rounded,
          KasVaultTheme.mint,
          'Domain verified by Reown Verify',
        ),
      Validation.SCAM => (
          Icons.dangerous_rounded,
          const Color(0xFFFF6B6B),
          'Known scam domain',
        ),
      Validation.INVALID => (
          Icons.warning_amber_rounded,
          const Color(0xFFFFB65C),
          'Domain verification failed',
        ),
      _ => (
          Icons.help_outline_rounded,
          const Color(0xFFFFB65C),
          'Domain is not verified',
        ),
    };
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: color, size: 20),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            verification?.origin.isNotEmpty == true
                ? '$label\n${verification!.origin}'
                : label,
            style: TextStyle(color: color, height: 1.3),
          ),
        ),
      ],
    );
  }
}
