import '../lib/src/services/ots_tn10_rpc.dart';

Future<void> main() async {
  final node = await OtsTn10Rpc.connect();
  try {
    await node.requireSynced();
    final estimate = (await node.feeEstimate())['estimate'] as Map;
    final normal = estimate['normalBuckets'] as List;
    final rate = (normal.first as Map)['feerate'];
    if (rate is! num || !rate.isFinite || rate <= 0 || rate > 100) {
      throw StateError('The synced TN10 fee estimate has no bounded normal bucket.');
    }
    print('Synced TN10 server: normal relay fee quote $rate sompi/g. Read only.');
  } finally {
    await node.close();
  }
}
