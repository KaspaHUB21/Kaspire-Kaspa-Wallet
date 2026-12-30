import 'genesis_zero_tn10_source.dart';

/// Traverses the exact output spent by each bid. The reader only supplies
/// hints; every full prefix is rebuilt by the pinned covenant compiler. A
/// checkout is possible only when the exact head and cohort are live.
final class GenesisZeroAuctionHistory<T> {
  const GenesisZeroAuctionHistory({
    required this.authenticate,
    required this.probe,
    required this.spender,
    required this.read,
    required this.check,
    required this.progress,
  });
  final Future<Map> Function(List<Map<String, Object?>> follows) authenticate;
  final Future<T?> Function(Map head) probe;
  final Future<String?> Function(Map head) spender;
  final Future<Map<String, Object?>> Function(String id) read;
  final void Function() check;
  final void Function(int verifiedBids) progress;

  static const maxBids = 16;

  Future<GenesisZeroAuctionTip<T>> resolve(String root) async {
    if (!GenesisZeroTn10Source.validId(root))
      throw const FormatException('Invalid TN10 listing ID.');
    final visited = <String>{root};
    final follow = <Map<String, Object?>>[];
    final timer = Stopwatch()..start();
    var expected = root;
    while (true) {
      check();
      if (timer.elapsed > const Duration(seconds: 60)) {
        throw const FormatException(
          'Auction history took too long to check. Refresh and try again.',
        );
      }
      final head = await authenticate(List.unmodifiable(follow));
      check();
      final bids = head['bids'];
      if (head['txid'] != expected ||
          head['kind'] != (follow.isEmpty ? 'english' : 'english-bid') ||
          bids is! List ||
          bids.length != follow.length) {
        throw const FormatException(
          'The transaction is not an authenticated English auction step.',
        );
      }
      progress(follow.length);
      final live = await probe(head);
      check();
      if (live != null) {
        return GenesisZeroAuctionTip(
          Map.unmodifiable(head),
          List.unmodifiable(follow),
          live,
        );
      }
      if (follow.length >= maxBids) {
        throw const FormatException(
          'This auction exceeds the safe bid-history limit for this test build.',
        );
      }
      final id = await spender(head);
      check();
      if (id == null) {
        throw const FormatException(
          'The node no longer sees this escrow, and its next spend is not indexed yet. Refresh and try again.',
        );
      }
      if (!GenesisZeroTn10Source.validId(id) || !visited.add(id)) {
        throw const FormatException(
          'The TN10 auction history contains a duplicate or invalid step.',
        );
      }
      final next = await read(id);
      check();
      if (next['transaction_id'] != id || !_spendsHead(next, expected)) {
        throw const FormatException(
          'The indexed bid does not spend the previous auction output.',
        );
      }
      final payload = next['payload'];
      if (payload is! String || !payload.startsWith(_bidHead)) {
        throw const FormatException(
          'The auction escrow was spent outside the bid chain. Bidding and settlement are unavailable.',
        );
      }
      follow.add(Map.unmodifiable(next));
      expected = id;
    }
  }

  // Canonical {"t":"genesis0/listing/bid/auction"} is supplied by the pinned
  // protocol in the app. No generic explorer payload can qualify a spender.
  static const _bidHead =
      '7b2274223a2267656e65736973302f6c697374696e672f6269642f61756374696f6e227d';

  static bool _spendsHead(Map next, String head) {
    final inputs = next['inputs'];
    if (inputs is! List || inputs.isEmpty || inputs.first is! Map) return false;
    final first = inputs.first as Map, index = first['previous_outpoint_index'];
    return first['previous_outpoint_hash'] == head &&
        (index == 0 || index == '0');
  }
}

final class GenesisZeroAuctionTip<T> {
  const GenesisZeroAuctionTip(this.head, this.follow, this.live);
  final Map head;
  final List<Map<String, Object?>> follow;
  final T live;
}
