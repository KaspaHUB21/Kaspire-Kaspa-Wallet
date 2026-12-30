import 'dart:convert';

import '../kaspa_address.dart';
import 'encrypted_store.dart';
import 'genesis_zero_tn10_source.dart';

/// Persistent, wallet-scoped locators, not ownership or signing authority.
final class GenesisZeroGalleryReceipts {
  GenesisZeroGalleryReceipts(String wallet)
    : _key = 'genesis_zero_tn10_gallery_v1_${kaspaOwnerIdFromAddress(wallet)}';
  final String _key;
  static const _store = KeystoreEncryptedStore();

  Future<Map<String, String?>> load() async {
    final old = await _store.read(_key);
    if (old == null) return {};
    if (old.length > 20000)
      throw const FormatException('Invalid Genesis Zero receipt list.');
    final rows = jsonDecode(old);
    if (rows is! Map || rows.length > 100)
      throw const FormatException('Invalid Genesis Zero receipts.');
    return {
      for (final e in rows.entries)
        if (e.key is String && GenesisZeroTn10Source.validId(e.key as String))
          e.key as String:
              e.value is String &&
                  GenesisZeroTn10Source.validId(e.value as String)
              ? e.value as String
              : null,
    };
  }

  Future<void> put(String tx, String? bind) async {
    if (!GenesisZeroTn10Source.validId(tx)) return;
    final current = await load();
    current.remove(tx);
    current[tx] = bind;
    while (current.length > 100) {
      current.remove(current.keys.first);
    }
    await _store.write(_key, jsonEncode(current));
  }
}
