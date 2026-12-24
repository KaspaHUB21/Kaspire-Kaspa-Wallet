final zkasMainnetAddress = RegExp(r'^zkas:[a-z0-9]{50,100}$');
final zkasHash = RegExp(r'^[a-f0-9]{64}$');
const zkasMaxFeeSompi = 26000000;

BigInt? zkasParseAmount(String text) {
  final value = text.trim();
  if (!RegExp(r'^\d{1,12}(?:[.,]\d{1,8})?$').hasMatch(value)) return null;
  final parts = value.replaceAll(',', '.').split('.');
  final raw =
      BigInt.parse(parts.first) * BigInt.from(100000000) +
      BigInt.parse((parts.length == 2 ? parts.last : '').padRight(8, '0'));
  return raw > BigInt.zero && raw <= BigInt.parse('9223372036854775807')
      ? raw
      : null;
}

String zkasAmount(Object? value) {
  final raw = BigInt.tryParse(value?.toString() ?? '');
  if (raw == null || raw.isNegative) return 'Unavailable';
  final digits = raw.toString().padLeft(9, '0');
  final fractional = digits
      .substring(digits.length - 8)
      .replaceFirst(RegExp(r'0+$'), '');
  final whole = digits.substring(0, digits.length - 8);
  return '$whole${fractional.isEmpty ? '' : '.$fractional'} ZKAS';
}

// The optional warm-up flag describes proof speed, not spend readiness.
bool zkasSendReady(Map<String, dynamic>? status) =>
    status != null &&
    status['synced'] == true &&
    status['node_connected'] == true &&
    status['missing_history'] == false &&
    status['loading'] == false &&
    status['sync_error'] == false &&
    status['spend_ready'] == true &&
    status['broadcastUnknown'] != true &&
    (BigInt.tryParse(status['spendable_sompi']?.toString() ?? '') ??
            BigInt.zero) >
        BigInt.zero;
