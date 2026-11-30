import 'dart:io';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('encrypted vault opening files round-trip atomically; plaintext file keys never enter Dart', () {
    const base = 'android/app/src/main/kotlin/space/kasvault/wallet';
    final activity = File('$base/MainActivity.kt').readAsStringSync();
    expect(activity, contains('put("vaultOpeningFiles", loadVaultOpeningFiles())'));
    expect(activity, contains('restoredOpeningFiles?.let { put(walletKey(id, "vault_opening_files"), it.toString()) }'));
    expect(activity.indexOf('validateVaultOpeningFiles(incoming)'), lessThan(activity.indexOf('storeWallet(secret, address, restoredHd)')));
    final bridge = File('lib/src/services/native_security.dart').readAsStringSync();
    expect(bridge, contains("'openingToken': openingToken"));
    expect(bridge, isNot(contains('openingSecret')));
    expect(activity, contains('val opening = vaultOpenings.take('));
    expect(activity, contains('if (!internalNexusUnlocked) { vaultOpeningEpoch++; vaultOpenings.clear() }'));
  });
  test('Android duplicate restore preserves addresses and preflights recovery conflicts', () {
    // Source-boundary regression; the native compile/JUnit gate runs separately.
    final activity = File('android/app/src/main/kotlin/space/kasvault/wallet/MainActivity.kt').readAsStringSync();
    final restore = activity.substring(activity.indexOf('val restoredEvm ='), activity.indexOf('clearRestorePickerState()', activity.indexOf('val restoredEvm =')));
    expect(restore.indexOf('mergeEvmRecovery'), lessThan(restore.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(activity, contains('EvmRecoveryMerge.merge'));
    expect(activity.indexOf('extractPwaEvmRecovery(envelope, address, from)'), lessThan(activity.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(restore.indexOf('Conflicting covenant vault recovery'), lessThan(restore.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(restore.indexOf('verifiedHdCatalogue'), lessThan(restore.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(restore, isNot(contains('registerHdAddresses(it.toString())')));
    final store = activity.substring(activity.indexOf('private fun storeWallet'), activity.indexOf('private fun decryptSecretBytes'));
    expect(store, contains('prefs.getString(walletKey(id, "addresses"), null) ?: JSONArray()'));
    final register = activity.substring(activity.indexOf('private fun registerHdAddresses'), activity.indexOf('private fun deleteWallet'));
    expect(register, contains('check(preferences().edit().putString'));
    expect(activity, contains('HdAddressCatalog.merge'));
    expect(restore.indexOf('hiddenKasStore.prepareRestore'), lessThan(restore.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(restore.indexOf('verifySavedHiddenKas'), lessThan(restore.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(restore.indexOf('Conflicting PWA recovery'), lessThan(restore.indexOf('storeWallet(secret, address, restoredHd)')));
    expect(restore, isNot(contains('hiddenKasStore.restore(')));
    expect(restore, isNot(contains('saveEvmProviderJournal(')));
    expect(restore, isNot(contains('saveCovenantVaults(')));
    expect(store, contains('WalletRestoreWrite.commit'));
    expect(store.split('editor.commit()').length, 2);
    expect(activity, contains('loadPwaRecovery()?.let { put("pwaRecovery", it) }'));
    expect(restore, contains(r'"wallet.$id.kip22_kas"'));
  });
  test('native journals every L2 signature before releasing bytes, not just dApp calls', () {
    final activity = File('android/app/src/main/kotlin/space/kasvault/wallet/MainActivity.kt').readAsStringSync();
    final signer = activity.substring(activity.indexOf('"signEvmTransaction" ->'), activity.indexOf('"loadEvmProviderJournal" ->'));
    final save = signer.indexOf('saveEvmProviderJournal(journal)');
    expect(save, greaterThan(0));
    expect(save, lessThan(signer.indexOf('result.success(signed.toString())')));
    expect(signer.substring(signer.indexOf('val signed = parseCore')), isNot(contains('if (binding != null)')));
  });
  test('Android backup KDF uses mutable password and key buffers', () {
    const base = 'android/app/src/main/kotlin/space/kasvault/wallet';
    final activity = File('$base/MainActivity.kt').readAsStringSync();
    final bridge = File('$base/SecureCore.kt').readAsStringSync();
    final start = activity.indexOf('private fun argon2BackupKey');
    final end = activity.indexOf('private fun readBackup', start);
    final kdf = activity.substring(start, end);
    expect(kdf, isNot(contains('String(password)')));
    expect(kdf, isNot(contains('saltHex')));
    expect(kdf, contains('CharBuffer.wrap(password)'));
    expect(kdf, contains('encoded.array().fill(0)'));
    expect(kdf, contains('passwordBytes?.fill(0)'));
    expect(bridge, contains('deriveBackupKeyBytes(password: ByteArray, salt: ByteArray, version: Int): ByteArray'));
    expect(bridge, isNot(contains('deriveBackupKey(password: String')));
    expect(activity, isNot(contains('argon2BackupKey(password.text.toString()')));
    final native = File('../../crates/kaspa_secure_core/src/android.rs').readAsStringSync();
    final function = native.substring(native.indexOf('fn Java_space_kasvault_wallet_SecureCore_deriveBackupKeyBytes'), native.indexOf('fn Java_space_kasvault_wallet_SecureCore_prepareTransaction'));
    expect(function, contains('Zeroizing::new(env.convert_byte_array(&password)'));
    expect(function, contains('set_byte_array_region(&password'));
    expect(function, contains('byte_array_from_slice(key.as_slice())'));
    expect(function, isNot(contains('password: JString')));
    expect(function, isNot(contains('hex::encode')));
  });
}
