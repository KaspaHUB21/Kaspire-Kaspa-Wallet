import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter/material.dart';
import 'package:local_auth/local_auth.dart';

import 'app_settings.dart';
import 'network_settings.dart';
import '../theme.dart';

import 'package:http/http.dart' as http;

import 'krc721_reads.dart';
import 'security_channel.dart';
import '../platform.dart';

class NativeSecurity {
  Future<String?> zkasSwapJournalRead(String walletAddress) =>
      _channel.invokeMethod<String>('zkasSwapJournalRead', {
        'walletAddress': walletAddress,
      });

  Future<void> zkasSwapJournalWrite(String walletAddress, String value) =>
      _channel.invokeMethod<void>('zkasSwapJournalWrite', {
        'walletAddress': walletAddress,
        'value': value,
      });

  Future<String?> zkasAddress(String walletAddress) => _channel
      .invokeMethod<String>('zkasIdentity', {'walletAddress': walletAddress});

  Future<Map<String, dynamic>> zkasRead(
    String walletAddress, {
    bool open = false,
  }) async => (jsonDecode(
    (await _channel.invokeMethod<String>(open ? 'zkasOpen' : 'zkasStatus', {
      'walletAddress': walletAddress,
    }))!,
  ) as Map<String, dynamic>);

  Future<Map<String, dynamic>> zkasPrepare(
    String walletAddress,
    String recipient,
    String amount, {
    int? depositDeadline,
  }) async => (jsonDecode(
    (await _channel.invokeMethod<String>('zkasPrepare', {
      'walletAddress': walletAddress,
      'recipient': recipient,
      'amount': amount,
      if (depositDeadline != null) 'depositDeadline': depositDeadline,
    }))!,
  ) as Map<String, dynamic>);

  Future<void> zkasRecheckHistory(String walletAddress) =>
      _channel.invokeMethod<void>('zkasRecheckHistory', {
        'walletAddress': walletAddress,
      });

  Future<bool> zkasPayoutAccepted(
    String walletAddress,
    String txid,
    String recipient,
    int amount,
  ) async =>
      (await _channel.invokeMethod<String>('zkasPayoutAccepted', {
        'walletAddress': walletAddress,
        'txid': txid,
        'recipient': recipient,
        'amount': '$amount',
      })) ==
      'true';

  Future<Map<String, dynamic>> zkasSubmit(
    String walletAddress,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signZkasPayment',
      binding: reviewHash,
      fresh: true,
    );
    return jsonDecode(
      (await _channel.invokeMethod<String>('zkasSubmit', {
        'walletAddress': walletAddress,
        'reviewHash': reviewHash,
        'authorizationToken': token,
      }))!,
    ) as Map<String, dynamic>;
  }

  Future<String?> zkasBackground(String walletAddress, [String? choice]) =>
      _channel.invokeMethod<String>('zkasBackground', {
        'walletAddress': walletAddress,
        if (choice != null) 'choice': choice,
      });

  Future<bool?> zkasBatteryOptimized() =>
      _channel.invokeMethod<bool>('zkasBatteryOptimized');

  Future<bool> zkasOpenBatterySettings() async =>
      await _channel.invokeMethod<bool>('zkasOpenBatterySettings') ?? false;

  Future<void> zkasLeave({bool transientPause = false}) =>
      _channel.invokeMethod<void>('zkasLeave', {
        'transientPause': transientPause,
      });

  Future<Map<String, Object?>> hiddenKasState() async => (jsonDecode(
    (await _channel.invokeMethod<String>('hiddenKasState'))!,
  ) as Map).cast<String, Object?>();
  Future<List<Map<String, Object?>>> deriveHiddenKas(
    int branch,
    int start,
    int count,
  ) async => (jsonDecode(
    (await _channel.invokeMethod<String>('deriveHiddenKas', {
      'branch': branch,
      'start': start,
      'count': count,
    }))!,
  ) as List).map((e) => (e as Map).cast<String, Object?>()).toList();
  Future<Map<String, Object?>> issueHiddenKas(int branch) async => (jsonDecode(
    (await _channel.invokeMethod<String>('issueHiddenKas', {
      'branch': branch,
    }))!,
  ) as Map).cast<String, Object?>();
  Future<Map<String, Object?>> observeHiddenKas(
    List<Map<String, Object?>> used,
  ) async => (jsonDecode(
    (await _channel.invokeMethod<String>('observeHiddenKas', {
      'used': jsonEncode(used),
    }))!,
  ) as Map).cast<String, Object?>();
  Future<Map<String, Object?>> prepareHiddenKas(
    Map<String, Object?> request,
  ) async => (jsonDecode(
    (await _channel.invokeMethod<String>('prepareHiddenKas', {
      'request': jsonEncode(request),
    }))!,
  ) as Map).cast<String, Object?>();
  Future<Map<String, Object?>> signHiddenKas(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signHiddenKas',
      binding: reviewHash,
      fresh: true,
    );
    final raw = await _channel.invokeMethod<String>('signHiddenKas', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<void> confirmHiddenKas(String transactionId) => _channel
      .invokeMethod<void>('confirmHiddenKas', {'transactionId': transactionId});
  static bool internalNexusUnlocked = false;
  Future<void> setInternalNexusUnlocked(bool enabled) async {
    internalNexusUnlocked = enabled;
    await _channel.invokeMethod<void>('setInternalNexusUnlocked', {
      'enabled': enabled,
    });
  }

  Future<void> lockWindowsSession() async {
    if (isWindowsDesktop) {
      await _channel.invokeMethod<void>('lockWindowsSession');
    }
  }

  static const _channel = SecurityChannel();
  final LocalAuthentication _auth = LocalAuthentication();

  /// Lock-screen shortcuts use the same native checks without a second chooser.
  /// No PIN or biometric material crosses into Flutter.
  Future<({bool biometrics, bool pin})> walletUnlockMethods() async =>
      (biometrics: await _hasBiometrics(), pin: await hasPin());

  Future<bool> authenticateWalletPin(String reason) async {
    if (!await hasPin()) return false;
    return await _channel.invokeMethod<bool>('verifyPin', {'reason': reason}) ??
        false;
  }

  Future<bool> authenticateWalletBiometrics(String reason) async {
    try {
      if (!await _hasBiometrics()) return false;
      return await _auth.authenticate(
        localizedReason: reason,
        options: const AuthenticationOptions(
          biometricOnly: true,
          stickyAuth: true,
          useErrorDialogs: true,
        ),
      );
    } on PlatformException {
      return false;
    }
  }

  Future<bool> authenticate(BuildContext context, String reason) async {
    if (isWindowsDesktop) {
      return await _channel.invokeMethod<bool>('verifyPin', {
            'reason': reason,
            'sessionMinutes': AppSettings.lockMinutes.value,
          }) ??
          false;
    }
    final pinAvailable = await hasPin();
    final biometricsAvailable = await _hasBiometrics();
    if (pinAvailable && !biometricsAvailable) {
      return await _channel.invokeMethod<bool>('verifyPin', {
            'reason': reason,
          }) ??
          false;
    }
    if (pinAvailable && biometricsAvailable && context.mounted) {
      final usePin = await showModalBottomSheet<bool>(
        context: context,
        showDragHandle: true,
        builder: (context) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(reason, style: Theme.of(context).textTheme.titleMedium),
                const SizedBox(height: 18),
                FilledButton.icon(
                  onPressed: () => Navigator.pop(context, false),
                  icon: const Icon(Icons.fingerprint_rounded),
                  label: Text(buttonLabel('USE BIOMETRICS')),
                ),
                const SizedBox(height: 10),
                OutlinedButton.icon(
                  onPressed: () => Navigator.pop(context, true),
                  icon: const Icon(Icons.pin_rounded),
                  label: Text(buttonLabel('USE KASPIRE PIN')),
                ),
              ],
            ),
          ),
        ),
      );
      if (usePin == null) return false;
      if (usePin) {
        return await _channel.invokeMethod<bool>('verifyPin', {
              'reason': reason,
            }) ??
            false;
      }
    }
    try {
      if (!await _auth.isDeviceSupported()) return false;
      final authenticated = await _auth.authenticate(
        localizedReason: reason,
        options: AuthenticationOptions(
          biometricOnly: pinAvailable && biometricsAvailable,
          stickyAuth: true,
          useErrorDialogs: true,
        ),
      );
      if (authenticated || !pinAvailable) return authenticated;
      return await _channel.invokeMethod<bool>('verifyPin', {
            'reason': reason,
          }) ??
          false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> _hasBiometrics() async {
    try {
      if (!await _auth.canCheckBiometrics) return false;
      return (await _auth.getAvailableBiometrics()).isNotEmpty;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> refreshWindowsUnlock() async =>
      !isWindowsDesktop ||
      await _channel.invokeMethod<bool>('refreshWindowsUnlock', {
            'sessionMinutes': AppSettings.lockMinutes.value,
          }) ==
          true;

  Future<bool> isHardwareBacked() async {
    try {
      return await _channel.invokeMethod<bool>('isHardwareBacked') ?? false;
    } on PlatformException {
      return false;
    }
  }

  Future<bool> verifyUpdateManifest({
    required String payload,
    required String signature,
  }) async =>
      await _channel.invokeMethod<bool>(
        isWindowsDesktop
            ? 'verifyDesktopUpdateManifest'
            : 'verifyUpdateManifest',
        {'payload': payload, 'signature': signature},
      ) ??
      false;

  Future<void> initializeVault() =>
      _channel.invokeMethod<void>('initializeVault');

  Future<bool> hasNativeWallet() async =>
      await _channel.invokeMethod<bool>('hasNativeWallet') ?? false;

  Future<bool> hasNativeWalletFor(String address) async =>
      await _channel.invokeMethod<bool>('hasNativeWallet', {
        'address': NetworkSettings.storageAddress(address),
      }) ??
      false;

  Future<String?> getNativeAddress() =>
      _channel.invokeMethod<String>('getNativeAddress');

  Future<Map<String, Object?>> deriveDotkDeed(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('deriveDotkDeed', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw ?? '{}') as Map).cast<String, Object?>();
  }

  Future<String> getEvmAddress() async {
    final raw = await _channel.invokeMethod<String>('deriveEvmAddress');
    final decoded = jsonDecode(raw ?? '{}') as Map;
    final address = decoded['address']?.toString() ?? '';
    if (!RegExp(r'^0x[0-9a-fA-F]{40}$').hasMatch(address)) {
      throw StateError('Native EVM address derivation failed.');
    }
    return address;
  }

  Future<Map<String, Object?>> prepareEvmTransaction(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareEvmTransaction', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw ?? '{}') as Map).cast<String, Object?>();
  }

  Future<List<Map<String, Object?>>> loadEvmProviderJournal() async {
    // Windows keeps its existing native protocol; this delivery targets Android.
    if (isWindowsDesktop) return const [];
    final raw = await _channel.invokeMethod<String>('loadEvmProviderJournal');
    return (jsonDecode(raw ?? '[]') as List)
        .map((v) => (v as Map).cast<String, Object?>())
        .toList();
  }

  Future<void> completeEvmProviderPayment(String hash, Map receipt) =>
      _channel.invokeMethod<void>('completeEvmProviderPayment', {
        'hash': hash,
        'receipt': jsonEncode(receipt),
      });

  Future<Map<String, Object?>> authorizedEvmProviderPayment(
    String hash,
    Map<String, Object?> savedRequest,
  ) async {
    final prepared = await prepareEvmTransaction(savedRequest);
    final reviewHash = '${prepared['reviewHash']}';
    final token = await _authorizeOperation(
      operation: 'signEvmTransaction',
      binding: reviewHash,
      fresh: true,
    );
    final raw = await _channel.invokeMethod<String>(
      'authorizedEvmProviderPayment',
      {'hash': hash, 'reviewHash': reviewHash, 'authorizationToken': token},
    );
    return (jsonDecode(raw ?? '{}') as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signEvmTransaction(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signEvmTransaction',
      binding: reviewHash,
    );
    final raw = await _channel.invokeMethod<String>('signEvmTransaction', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw ?? '{}') as Map).cast<String, Object?>();
  }

  Future<String> createWallet() async {
    final address = await _channel.invokeMethod<String>('createWallet');
    if (address == null) throw StateError('Native wallet creation failed');
    return address;
  }

  Future<String> importWallet() async {
    final address = await _channel.invokeMethod<String>('importWallet');
    if (address == null) throw StateError('Native wallet import failed');
    return address;
  }

  Future<String> importPrivateKey() async {
    final address = await _channel.invokeMethod<String>('importPrivateKey');
    if (address == null) throw StateError('Native private-key import failed');
    return address;
  }

  Future<String> _authorizeOperation({
    required String operation,
    required String binding,
    bool fresh = false,
    bool kaspacomReview = false,
  }) async {
    final token = await _channel.invokeMethod<String>(
      kaspacomReview ? 'authorizeKaspacomOperation' : 'authorizeOperation',
      {
        'operation': operation,
        'binding': binding,
        'sessionMinutes': fresh ? 0 : AppSettings.lockMinutes.value,
        'dialogColors': [
          KasVaultTheme.panel.toARGB32().toSigned(32),
          KasVaultTheme.detailText.toARGB32().toSigned(32),
          KasVaultTheme.mint.toARGB32().toSigned(32),
        ],
      },
    );
    if (token == null) throw StateError('Authorization cancelled.');
    return token;
  }

  Future<void> exportPrivateKey(String address) async {
    address = NetworkSettings.storageAddress(address);
    final token = await _authorizeOperation(
      operation: 'exportPrivateKey',
      binding: address,
      fresh: true,
    );
    await _channel.invokeMethod<void>('exportPrivateKey', {
      'address': address,
      'authorizationToken': token,
    });
  }

  Future<void> exportPrivateKeys(String address) async {
    address = NetworkSettings.storageAddress(address);
    final token = await _authorizeOperation(
      operation: 'exportPrivateKey',
      binding: address,
      fresh: true,
    );
    await _channel.invokeMethod<void>('exportPrivateKeys', {
      'address': address,
      'authorizationToken': token,
    });
  }

  Future<void> exportRecoveryPhrase() async {
    final binding = await getNativeAddress() ?? '';
    final token = await _authorizeOperation(
      operation: 'exportRecoveryPhrase',
      binding: binding,
      fresh: true,
    );
    await _channel.invokeMethod<void>('exportRecoveryPhrase', {
      'authorizationToken': token,
    });
  }

  Future<String?> exportEncryptedBackup() async {
    final binding = await getNativeAddress() ?? '';
    final token = await _authorizeOperation(
      operation: 'exportEncryptedBackup',
      binding: binding,
    );
    return _channel.invokeMethod<String>('exportEncryptedBackup', {
      'authorizationToken': token,
    });
  }

  Future<String?> restoreEncryptedBackup() =>
      _channel.invokeMethod<String>('restoreEncryptedBackup');

  Future<void> deleteWallet() async {
    NativeWalletInfo? active;
    for (final wallet in await listWallets()) {
      if (wallet.active) {
        active = wallet;
        break;
      }
    }
    if (active == null) throw StateError('No active wallet.');
    await deleteWalletById(active.id);
  }

  Future<List<NativeWalletInfo>> listWallets() async {
    final raw = await _channel.invokeMethod<String>('listWallets');
    return (jsonDecode(raw ?? '[]') as List)
        .whereType<Map>()
        .map((item) => NativeWalletInfo.fromJson(item.cast<String, Object?>()))
        .toList();
  }

  Future<void> selectWallet(String walletId) =>
      _channel.invokeMethod<void>('selectWallet', {'walletId': walletId});

  Future<void> renameWallet(String walletId, String name) => _channel
      .invokeMethod<void>('renameWallet', {'walletId': walletId, 'name': name});

  Future<List<NativeHdAddress>> deriveAddresses({
    required int coinType,
    int account = 0,
    required int change,
    required int start,
    int count = 20,
  }) async {
    final raw = await _channel.invokeMethod<String>('deriveAddresses', {
      'coinType': coinType,
      'account': account,
      'change': change,
      'start': start,
      'count': count,
    });
    return (jsonDecode(raw ?? '[]') as List)
        .whereType<Map>()
        .map((item) => NativeHdAddress.fromJson(item.cast<String, Object?>()))
        .toList();
  }

  Future<void> registerHdAddresses(
    List<NativeHdAddress> addresses, {
    bool allowRemoval = false,
  }) => _channel.invokeMethod<void>('registerHdAddresses', {
    'allowRemoval': allowRemoval,
    'addresses': jsonEncode(addresses.map((item) => item.toJson()).toList()),
  });

  Future<void> deleteWalletById(String walletId) async {
    final token = await _authorizeOperation(
      operation: 'deleteWallet',
      binding: walletId,
    );
    await _channel.invokeMethod<void>('deleteWallet', {
      'walletId': walletId,
      'authorizationToken': token,
    });
  }

  Future<bool> hasPin() async =>
      await _channel.invokeMethod<bool>('hasPin') ?? false;

  Future<bool> configurePin() async =>
      await _channel.invokeMethod<bool>('configurePin') ?? false;

  Future<void> removePin() => _channel.invokeMethod<void>('removePin');

  Future<String> signPersonalMessage(String address, String message) async {
    final token = await _authorizeOperation(
      operation: 'signPersonalMessage',
      binding: '$address\u0000$message',
    );
    final raw = await _channel.invokeMethod<String>('signPersonalMessage', {
      'address': address,
      'message': message,
      'authorizationToken': token,
    });
    final result = (jsonDecode(raw!) as Map).cast<String, Object?>();
    return result['signature']! as String;
  }

  Future<String> signInternalNexusChallenge(
    String address,
    String message,
  ) async {
    if (!internalNexusUnlocked) throw StateError('Unlock Kaspire first.');
    final token = isWindowsDesktop
        ? await _authorizeOperation(
            operation: 'signInternalNexusChallenge',
            binding: '$address\u0000$message',
          )
        : null;
    final raw = await _channel.invokeMethod<String>(
      'signInternalNexusChallenge',
      {
        'address': address,
        'message': message,
        if (token != null) 'authorizationToken': token,
      },
    );
    return (jsonDecode(raw!) as Map)['signature'] as String;
  }

  Future<String> publicKey(String address) async {
    final raw = await _channel.invokeMethod<String>('publicKey', {
      'address': address,
    });
    final result = (jsonDecode(raw!) as Map).cast<String, Object?>();
    return result['publicKey']! as String;
  }

  Future<Map<String, Object?>> prepareTransaction(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareTransaction', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  /// First-party review only. Android independently checks that this payment
  /// funds the commit rebuilt from the exact listing inscription.
  Future<Map<String, Object?>> prepareKaspacomCommit(
    Map<String, Object?> request,
    Map<String, Object?> operation,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareKaspacomCommit', {
      'request': jsonEncode(request),
      'operation': jsonEncode(operation),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signTransaction(
    Map<String, Object?> request,
    String reviewHash, {
    bool kaspacomReview = false,
  }) async {
    final token = await _authorizeOperation(
      operation: 'signTransaction',
      binding: reviewHash,
      kaspacomReview: kaspacomReview,
    );
    final raw = await _channel.invokeMethod<String>('signTransaction', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareWyrmGenesis(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>("prepareWyrmGenesis", {
      "request": jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareCovenantVault(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareCovenantVault', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> describeCovenantVault(
    Map<String, Object?> terms,
  ) async {
    final raw = await _channel.invokeMethod<String>('describeCovenantVault', {
      'terms': jsonEncode(terms),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signCovenantVault(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    String? openingToken;
    final terms = request['terms'] as Map;
    if (isAndroidNative &&
        request['action'] == 'release' &&
        terms['openingHash'] != null) {
      openingToken = await _channel.invokeMethod<String>('unlockVaultOpening', {
        'request': jsonEncode(request),
        'reviewHash': reviewHash,
        'dialogColors': _vaultDialogColors,
      });
      if (openingToken == null) {
        throw StateError('Vault opening cancelled. Nothing was signed.');
      }
    }
    try {
      final token = await _authorizeOperation(
        operation: 'signCovenantVault',
        binding: reviewHash,
      );
      final raw = await _channel.invokeMethod<String>('signCovenantVault', {
        'request': jsonEncode(request),
        'reviewHash': reviewHash,
        'authorizationToken': token,
        if (openingToken != null) 'openingToken': openingToken,
      });
      return (jsonDecode(raw!) as Map).cast<String, Object?>();
    } finally {
      if (openingToken != null) {
        try {
          await _channel.invokeMethod<void>('discardVaultOpening', {
            'openingToken': openingToken,
          });
        } catch (_) {
          // Never hide a completed signature/checkpoint behind cleanup failure.
          // Native one-use consumption, timed expiry and lock cleanup remain.
        }
      }
    }
  }

  Future<Map<String, Object?>> protectVaultTerms(
    Map<String, Object?> terms,
  ) async {
    final raw = await _channel.invokeMethod<String>('protectVaultTerms', {
      'terms': jsonEncode(terms),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> validateVaultRecord(
    Map<String, Object?> record,
  ) async {
    final raw = await _channel.invokeMethod<String>('validateVaultRecord', {
      'record': jsonEncode(record),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<List<Map<String, Object?>>> loadCovenantVaults() async {
    final raw = await _channel.invokeMethod<String>('loadCovenantVaults');
    return (jsonDecode(raw ?? '[]') as List)
        .map((e) => (e as Map).cast<String, Object?>())
        .toList();
  }

  Future<void> saveCovenantVaults(List<Map<String, Object?>> catalog) =>
      _channel.invokeMethod<void>('saveCovenantVaults', {
        'catalog': jsonEncode(catalog),
      });

  List<int> get _vaultDialogColors => [
    KasVaultTheme.panel,
    KasVaultTheme.detailText,
    KasVaultTheme.mint,
  ].map((c) => c.toARGB32().toSigned(32)).toList();

  Future<String?> exportVaultRecovery(Map<String, Object?> record) =>
      _channel.invokeMethod<String>('exportVaultRecovery', {
        'record': jsonEncode(record),
        'dialogColors': _vaultDialogColors,
      });

  Future<Map<String, Object?>?> importVaultRecovery() async {
    final raw = await _channel.invokeMethod<String>('importVaultRecovery', {
      'dialogColors': _vaultDialogColors,
    });
    return raw == null
        ? null
        : (jsonDecode(raw) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signWyrmGenesis(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: "signWyrmGenesis",
      binding: reviewHash,
    );
    final raw = await _channel.invokeMethod<String>("signWyrmGenesis", {
      "request": jsonEncode(request),
      "reviewHash": reviewHash,
      "authorizationToken": token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareWyrmTransition(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>("prepareWyrmTransition", {
      "request": jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signWyrmTransition(
    Map<String, Object?> request,
    String reviewHash, {
    required Future<void> Function() verifyBeforeSigning,
  }) async {
    final token = await _authorizeOperation(
      operation: "signWyrmTransition",
      binding: reviewHash,
    );
    await verifyBeforeSigning();
    final raw = await _channel.invokeMethod<String>("signWyrmTransition", {
      "request": jsonEncode(request),
      "reviewHash": reviewHash,
      "authorizationToken": token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareKcc20Transfer(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareKcc20Transfer', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> describeDotkMarket(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('describeDotkMarket', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareKaspacomMarket(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareKaspacomMarket', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareNftMarket(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareNftMarket', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareDotkMarket(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareDotkMarket', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signDotkMarket(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signDotkMarket',
      binding: reviewHash,
    );
    final raw = await _channel.invokeMethod<String>('signDotkMarket', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signKcc20Transfer(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signKcc20Transfer',
      binding: reviewHash,
    );
    final raw = await _channel.invokeMethod<String>('signKcc20Transfer', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareInscription(
    Map<String, Object?> request,
  ) async {
    if (['krc721', 'krc721-list'].contains(request['kind'])) {
      final client = http.Client();
      try {
        await requireOfficialNftOwner(
          client,
          request['sender']! as String,
          request['ticker']! as String,
          request['tokenId'].toString(),
        );
      } finally {
        client.close();
      }
    }
    final raw = await _channel.invokeMethod<String>('prepareInscription', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareReveal(
    Map<String, Object?> request, {
    bool kaspacomReview = false,
  }) async {
    final raw = await _channel.invokeMethod<String>(
      kaspacomReview ? 'prepareKaspacomReveal' : 'prepareReveal',
      {'request': jsonEncode(request)},
    );
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signReveal(
    Map<String, Object?> request,
    String reviewHash, {
    bool kaspacomReview = false,
  }) async {
    final token = await _authorizeOperation(
      operation: 'signReveal',
      binding: reviewHash,
      kaspacomReview: kaspacomReview,
    );
    final raw = await _channel.invokeMethod<String>('signReveal', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> scanTangemKaspa() async {
    final raw = await _channel.invokeMethod<String>('scanTangemKaspa');
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> getTangemDiagnostic() async {
    final raw = await _channel.invokeMethod<String>('getTangemDiagnostic');
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<void> clearTangemDiagnostic() async {
    await _channel.invokeMethod<void>('clearTangemDiagnostic');
  }

  Future<void> cancelTangemSession() async {
    await _channel.invokeMethod<void>('cancelTangemSession');
  }

  Future<List<String>> signTangemHashes(
    List<String> hashes,
    String address,
  ) async {
    final raw = await _channel.invokeMethod<String>('signTangemHashes', {
      'hashes': hashes,
      'address': address,
    });
    return (jsonDecode(raw!) as List).cast<String>();
  }

  Future<Map<String, Object?>> prepareTangemCommit(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareTangemCommit', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> finalizeTangemCommit(
    Map<String, Object?> request,
    String reviewHash,
    List<String> signatures,
  ) async {
    final raw = await _channel.invokeMethod<String>('finalizeTangemCommit', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'signatures': jsonEncode(signatures),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareTangemReveal(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareTangemReveal', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> finalizeTangemReveal(
    Map<String, Object?> request,
    String reviewHash,
    List<String> signatures,
  ) async {
    final raw = await _channel.invokeMethod<String>('finalizeTangemReveal', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'signatures': jsonEncode(signatures),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> preparePolicyTransaction(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>(
      'preparePolicyTransaction',
      {'request': jsonEncode(request)},
    );
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signPolicyTransaction(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signPolicyTransaction',
      binding: reviewHash,
    );
    final raw = await _channel.invokeMethod<String>('signPolicyTransaction', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> preparePskt(
    Map<String, Object?> request, {
    bool kaspacomReview = false,
  }) async {
    final raw = await _channel.invokeMethod<String>(
      kaspacomReview ? 'prepareKaspacomPskt' : 'preparePskt',
      {'request': jsonEncode(request)},
    );
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> describeTrestly(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('describeTrestly', {
      'request': jsonEncode(request),
    });
    return _trestlyResult(raw);
  }

  Future<Map<String, Object?>> prepareTrestly(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareTrestly', {
      'request': jsonEncode(request),
    });
    return _trestlyResult(raw);
  }

  Map<String, Object?> _trestlyResult(String? raw) {
    final result = (jsonDecode(raw!) as Map).cast<String, Object?>();
    if (result['profile'] != 'trestly-mainnet-v2') {
      throw StateError(
        'Native swap component version mismatch. Update Kaspire before swapping.',
      );
    }
    return result;
  }

  Future<Map<String, Object?>> signTrestly(
    Map<String, Object?> request,
    String hash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signTrestly',
      binding: hash,
    );
    final raw = await _channel.invokeMethod<String>('signTrestly', {
      'request': jsonEncode(request),
      'reviewHash': hash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareKronTransfer(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareKronTransfer', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> prepareKcc20Plan(
    Map<String, Object?> request,
  ) async {
    final raw = await _channel.invokeMethod<String>('prepareKcc20Plan', {
      'request': jsonEncode(request),
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signKcc20Plan(
    Map<String, Object?> request,
    String reviewHash,
  ) async {
    final token = await _authorizeOperation(
      operation: 'signKcc20Plan',
      binding: reviewHash,
    );
    final raw = await _channel.invokeMethod<String>('signKcc20Plan', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }

  Future<Map<String, Object?>> signPskt(
    Map<String, Object?> request,
    String reviewHash, {
    bool kaspacomReview = false,
  }) async {
    final token = await _authorizeOperation(
      operation: 'signPskt',
      binding: reviewHash,
      kaspacomReview: kaspacomReview,
    );
    return _signApprovedPskt(request, reviewHash, token);
  }

  Future<Map<String, Object?>> signPsktGuarded(
    Map<String, Object?> request,
    String reviewHash, {
    required bool Function() stillCurrent,
  }) async {
    if (!stillCurrent()) throw StateError('The selected wallet or network changed.');
    final token = await _authorizeOperation(
      operation: 'signPskt', binding: reviewHash, fresh: true,
    );
    if (!stillCurrent()) throw StateError('The selected wallet or network changed.');
    return _signApprovedPskt(request, reviewHash, token);
  }

  Future<Map<String, Object?>> _signApprovedPskt(
    Map<String, Object?> request,
    String reviewHash,
    String token,
  ) async {
    final raw = await _channel.invokeMethod<String>('signPskt', {
      'request': jsonEncode(request),
      'reviewHash': reviewHash,
      'authorizationToken': token,
    });
    return (jsonDecode(raw!) as Map).cast<String, Object?>();
  }
}

class NativeWalletInfo {
  const NativeWalletInfo({
    required this.id,
    required this.address,
    required this.name,
    required this.kind,
    required this.active,
    required this.addresses,
  });
  factory NativeWalletInfo.fromJson(Map<String, Object?> json) =>
      NativeWalletInfo(
        id: json['id']!.toString(),
        address: json['address']!.toString(),
        name: json['name']?.toString() ?? 'Wallet',
        kind: json['kind']?.toString() ?? 'native',
        active: json['active'] == true,
        addresses: (json['addresses'] as List? ?? const [])
            .whereType<Map>()
            .map(
              (item) => NativeHdAddress.fromJson(item.cast<String, Object?>()),
            )
            .toList(),
      );
  final String id;
  final String address;
  final String name;
  final String kind;
  final bool active;
  final List<NativeHdAddress> addresses;
}

class NativeHdAddress {
  const NativeHdAddress({
    required this.address,
    required this.derivationPath,
    required this.coinType,
    required this.account,
    required this.change,
    required this.index,
    this.used = false,
    this.explicit = false,
    this.receiveRotation = false,
  });

  factory NativeHdAddress.fromJson(Map<String, Object?> json) =>
      NativeHdAddress(
        address: json['address']!.toString(),
        derivationPath: json['derivationPath']!.toString(),
        coinType: (json['coinType'] as num).toInt(),
        account: (json['account'] as num?)?.toInt() ?? 0,
        change: (json['change'] as num).toInt(),
        index: (json['index'] as num).toInt(),
        used: json['used'] == true,
        explicit: json['explicit'] == true,
        receiveRotation: json['receiveRotation'] == true,
      );

  final String address;
  final String derivationPath;
  final int coinType;
  final int account;
  final int change;
  final int index;
  final bool used;
  final bool explicit;
  final bool receiveRotation;

  NativeHdAddress copyWith({
    bool? used,
    bool? explicit,
    bool? receiveRotation,
  }) => NativeHdAddress(
    address: address,
    derivationPath: derivationPath,
    coinType: coinType,
    account: account,
    change: change,
    index: index,
    used: used ?? this.used,
    explicit: explicit ?? this.explicit,
    receiveRotation: receiveRotation ?? this.receiveRotation,
  );

  Map<String, Object?> toJson() => {
    'address': address,
    'derivationPath': derivationPath,
    'coinType': coinType,
    'account': account,
    'change': change,
    'index': index,
    'used': used,
    'explicit': explicit,
    'receiveRotation': receiveRotation,
  };
}
