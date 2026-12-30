import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/genesis_zero_market_clock.dart';

void main() {
  Map<String, Object?> peer(String id, {bool synced = true}) => {
    'p2pId': id,
    'isSynced': synced,
  };
  Map<String, Object?> dag(Object score, {String network = 'testnet-10'}) => {
    'network': network,
    'virtualDaaScore': score,
  };
  GenesisZeroMarketTime quote(
    Object first,
    Object second, {
    String id = 'node-0002',
  }) => GenesisZeroMarketTime.decode(
    peer('node-0001'),
    dag(first),
    peer(id),
    dag(second),
  );

  test('uses the lower DAA of two independent synced TN10 peers', () {
    final clock = quote('50122', 50133);
    expect(clock.lowDaa, 50122);
    expect(clock.difference, 11);
    expect(clock.toDraftInput(), {'primaryDaa': '50122', 'peerDaa': '50133'});
  });

  test('refuses identical peers, invalid scores or another network', () {
    expect(() => quote(50110, 50120, id: 'node-0001'), throwsFormatException);
    expect(() => quote(50100, 50701), throwsFormatException);
    expect(() => quote(50100, 50100.0), throwsFormatException);
    expect(() => quote(50100, '050111'), throwsFormatException);
    expect(() => quote(500000000000, 500000000000), throwsFormatException);
    expect(
      () => GenesisZeroMarketTime.decode(
        peer('node-0001', synced: false),
        dag(50110),
        peer('node-0002'),
        dag(50120),
      ),
      throwsFormatException,
    );
    expect(
      () => GenesisZeroMarketTime.decode(
        peer('node-0001'),
        dag(50110),
        peer('node-0002'),
        dag(50120, network: 'mainnet'),
      ),
      throwsFormatException,
    );
  });

  test('rechecks the same peers and rejects rolled back or aged quotes', () {
    final start = quote(50100, 50105);
    expect(start.stillHolds(quote(50700, 50701), lockTime: 50085), isTrue);
    expect(start.stillHolds(quote(50701, 50710), lockTime: 50085), isFalse);
    expect(start.stillHolds(quote(50090, 50105), lockTime: 50085), isFalse);
    expect(
      start.stillHolds(quote(50110, 50130, id: 'node-0009'), lockTime: 50085),
      isFalse,
    );
    expect(start.stillHolds(quote(50110, 50130), lockTime: 50100), isFalse);
  });
}
