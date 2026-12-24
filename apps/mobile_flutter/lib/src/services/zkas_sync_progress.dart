/// Display-only local scan information. This never authorizes sending or
/// treats a partial wallet scan as a final balance.
class ZkasSyncProgress {
  int? scanned, tip;
  Duration? _lastMovement, _observedAt;
  bool hasObservedAdvance = false;

  bool get withoutNewPosition =>
      _lastMovement != null &&
      _observedAt != null &&
      _observedAt! - _lastMovement! >= const Duration(seconds: 90);

  Duration? sinceMovement(Duration now) =>
      _lastMovement == null ? null : now - _lastMovement!;

  double? get fraction {
    final position = scanned, head = tip;
    return position == null || head == null ? null : position / head;
  }

  static int? _counter(Object? raw) {
    final value = raw is int
        ? raw
        : raw is String
        ? int.tryParse(raw)
        : null;
    return value != null && value >= 0 ? value : null;
  }

  void observe(Map<String, dynamic> status, Duration now) {
    final position = _counter(status['scanned_blocks']);
    final head = _counter(status['chain_len']);
    if (status['node_connected'] != true ||
        status['synced'] != false ||
        status['loading'] != false ||
        status['missing_history'] != false ||
        status['sync_error'] != false ||
        status['warming'] == true ||
        position == null ||
        head == null ||
        head <= 0 ||
        position > head) {
      reset();
      return;
    }
    if (scanned != position || (_observedAt != null && now < _observedAt!)) {
      hasObservedAdvance = scanned != null && position > scanned!;
      _lastMovement = now;
    }
    scanned = position;
    tip = head;
    _observedAt = now;
  }

  void reset() {
    scanned = null;
    tip = null;
    _lastMovement = null;
    _observedAt = null;
    hasObservedAdvance = false;
  }

  String? get label {
    final position = scanned, head = tip;
    if (position == null || head == null) return null;
    return 'Scan ${_group(position)} / ${_group(head)}';
  }

  static String _group(int value) => formatCounter(value);

  static String formatCounter(int value) => value.toString().replaceAllMapped(
    RegExp(r'\B(?=(\d{3})+(?!\d))'),
    (_) => ',',
  );
}
