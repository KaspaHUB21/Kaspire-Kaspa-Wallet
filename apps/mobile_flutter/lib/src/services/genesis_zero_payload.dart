import 'dart:convert';
import 'dart:typed_data';

/// Data decoded from a public Genesis Zero payload, not a quoted trade.
/// A payload alone cannot prove the identity, ownership, or live escrow.
enum GenesisZeroMarketStyle {
  fixed,
  dutch,
  english,
  itemOffer,
  collectionOffer,
}

final class GenesisZeroMarketTerms {
  const GenesisZeroMarketTerms._(
    this.style,
    this.isTicket,
    this.amounts, {
    this.collectionId,
    this.itemSalt,
    this.templateHash,
    this.marketRoot,
    this.buyerKey,
  });

  final GenesisZeroMarketStyle style;
  final bool? isTicket;
  final List<BigInt> amounts;
  final String? collectionId, itemSalt, templateHash, marketRoot, buyerKey;

  /// Indicative Dutch curve value at an explicitly supplied lock time.
  /// The signing route must independently verify a live escrow and its quote.
  BigInt? dutchAmountAt(BigInt lockTime) {
    if (style != GenesisZeroMarketStyle.dutch || lockTime < amounts[3]) {
      return null;
    }
    final value = amounts[0] - amounts[1] * (lockTime - amounts[3]);
    return value > amounts[2] ? value : amounts[2];
  }
}

final class GenesisZeroTokenState {
  const GenesisZeroTokenState._(
    this.owner,
    this.staked,
    this.salt,
    this.templateHash,
    this.program,
    this.slot,
  );
  final String owner, salt, templateHash, program;
  final bool staked;
  final int? slot;
}

final class GenesisZeroMintClaim {
  const GenesisZeroMintClaim._(
    this.isTicket,
    this.commitment,
    this.certificate,
    this.entitlement,
    this.bitmapBytes,
    this.state,
  );
  final bool isTicket;
  final String commitment, certificate;
  final String? entitlement;
  final int bitmapBytes;
  final GenesisZeroTokenState state;
}

final class GenesisZeroPayload {
  const GenesisZeroPayload._(this.tag, this.marketTerms);
  final String tag;
  final GenesisZeroMarketTerms? marketTerms;
  static final _tags = RegExp(r'^genesis0/[a-z0-9-]+(?:/[a-z0-9-]+){0,4}$');
  static final _badHex = RegExp(r'[^0-9a-f]');
  static final _signedMax = (BigInt.one << 63) - BigInt.one;
  static final _minPrice = BigInt.from(100000000);
  static final _minRoyalty = BigInt.from(15000000);
  static final _maxCarry = BigInt.from(2900000000000000000);
  static final _flatFees = BigInt.from(500000000);
  static final _maxCarryDigits = BigInt.from(
    4 * ((1 << 21) - 1) + ((1 << 11) - 1),
  );
  static final _rankedPrefix = [
    ...ascii.encode('genesis0-item-salt'),
    ...List.filled(10, 0),
  ];

  static GenesisZeroPayload? read(String hex) {
    final bytes = _parseHex(hex);
    if (bytes == null || bytes.isEmpty || bytes.first != 0x7b) return null;
    final headLength = _headLength(bytes);
    if (headLength == null) return null;
    final Object? head;
    try {
      head = jsonDecode(utf8.decode(bytes.sublist(0, headLength)));
    } on FormatException {
      return null;
    }
    final tag = head is Map ? head['t'] : null;
    if (tag is! String || !_tags.hasMatch(tag)) return null;
    final exact = ascii.encode('{"t":"$tag"}');
    final exactHead = exact.length == headLength && _at(bytes, 0, exact);
    if (!exactHead) return GenesisZeroPayload._(tag, null);
    final tail = Uint8List.sublistView(bytes, headLength);
    return GenesisZeroPayload._(
      tag,
      tag == 'genesis0/offer/make' ? _offer(tail) : _list(tag, tail),
    );
  }

  /// Parses the canonical plain/gated mint frame. The expected width must be
  /// obtained from the independently authenticated collection, never from the
  /// payload. Certificate, counter and item-output checks are still required.
  static GenesisZeroMintClaim? mintClaim(String hex, int width) {
    if (!_width(width)) return null;
    final b = _parseHex(hex);
    if (b == null) return null;
    for (final ticket in [false, true]) {
      final kind = ticket ? 'ticket' : 'nft';
      for (final gated in [false, true]) {
        final suffix = gated ? '/gated' : '';
        final head = ascii.encode('{"t":"genesis0/$kind/mint$suffix"}');
        if (!_at(b, 0, head)) continue;
        final start = b.length - width;
        final bitmap = start - head.length - (gated ? 96 : 64);
        final allowedBitmapSizes = {
          0,
          for (var k = 1; k <= 16; k++) ((1 << k) + 7) ~/ 8,
        };
        if (gated ? !allowedBitmapSizes.contains(bitmap) : bitmap != 0)
          continue;
        final state = tokenState(_hex(b, start, b.length), width);
        if (state == null) return null;
        final commitmentStart = start - (gated ? 96 : 64);
        return GenesisZeroMintClaim._(
          ticket,
          _hex(b, commitmentStart, commitmentStart + 32),
          _hex(b, start - 32, start),
          gated ? _hex(b, start - 64, start - 32) : null,
          bitmap,
          state,
        );
      }
    }
    return null;
  }

  /// [width] must come from an independently authenticated collection. No
  /// default or width inference. The result is a decoded claim until its
  /// complete script, template, lineage and live outpoint have been verified.
  static GenesisZeroTokenState? tokenState(String hex, int width) {
    if (!_width(width) || hex.length != width * 2) return null;
    final b = _parseHex(hex);
    if (b == null ||
        b[0] != 0x20 ||
        b[33] != 1 ||
        b[34] > 1 ||
        b[35] != 1 ||
        b[36] != 0 ||
        b[37] != 0x20 ||
        b[70] != 0x20)
      return null;
    final slot = _at(b, 38, _rankedPrefix) ? _uint(b, 66, 4).toInt() : null;
    return GenesisZeroTokenState._(
      _hex(b, 1, 33),
      b[34] == 1,
      _hex(b, 38, 70),
      _hex(b, 71, 103),
      _hex(b, 103, b.length),
      slot,
    );
  }

  static GenesisZeroMarketTerms? _list(String tag, Uint8List b) {
    final parts = tag.split('/');
    if (parts.length != 4 ||
        (parts[1] != 'nft' && parts[1] != 'ticket') ||
        parts[2] != 'list')
      return null;
    final (style, discriminator, count) = switch (parts[3]) {
      'fixed' => (GenesisZeroMarketStyle.fixed, 0, 1),
      'declining' => (GenesisZeroMarketStyle.dutch, 1, 4),
      'auction' => (GenesisZeroMarketStyle.english, 2, 3),
      _ => (null, -1, 0),
    };
    if (style == null || b.length != 1 + 8 * count || b[0] != discriminator)
      return null;
    final values = List.generate(count, (i) => _uint(b, 1 + 8 * i, 8));
    if (values.any((x) => x > _signedMax)) return null;
    return GenesisZeroMarketTerms._(
      style,
      parts[1] == 'ticket',
      List.unmodifiable(values),
    );
  }

  /// Canonical carried Direct Offer frame, wire v9. The escrow and its carry
  /// cohort are outside this parser and must be proved before use in a trade.
  static GenesisZeroMarketTerms? _offer(Uint8List b) {
    if (b.length != 441 ||
        !_at(b, 0, const [0x47, 0x5a, 0x4f, 0x42]) ||
        b[4] != 9 ||
        (b[5] != 1 && b[5] != 2) ||
        b[6] > 1 ||
        b[7] != 0 ||
        b[408] != b[5])
      return null;
    final isItem = b[5] == 1;
    final staking = b[6] == 1;
    final width = _uint(b, 8, 4).toInt();
    final royaltyBps = _uint(b, 12, 2).toInt();
    final stakingBps = _uint(b, 14, 2).toInt();
    final stakingMin = _uint(b, 16, 8);
    final creatorMin = _uint(b, 24, 8);
    final carryBase = _uint(b, 192, 8);
    final price = _uint(b, 232, 8);
    final reserve = _uint(b, 240, 8);
    bool zero(int at) => b.sublist(at, at + 32).every((byte) => byte == 0);
    if ((!isItem && !zero(312)) ||
        !_width(width) ||
        royaltyBps > 1000 ||
        stakingBps > 10000 ||
        stakingMin > _signedMax ||
        creatorMin < BigInt.one ||
        creatorMin > _signedMax ||
        (staking
            ? stakingMin == BigInt.zero || zero(160)
            : stakingBps != 0 || stakingMin != BigInt.zero || !zero(160)) ||
        ((royaltyBps == 0) != zero(32)) ||
        const [64, 96, 128, 200, 248, 280, 344, 376].any(zero) ||
        carryBase < BigInt.one ||
        carryBase * BigInt.from(6) + _maxCarryDigits > _maxCarry ||
        price < _minPrice)
      return null;
    final royalty = _bps(price, royaltyBps);
    final stakeShare = staking ? _bps(royalty, stakingBps) : BigInt.zero;
    final toStakers = stakeShare >= stakingMin ? stakeShare : BigInt.zero;
    if (price + reserve + royalty + _flatFees > _signedMax ||
        (royaltyBps != 0 && royalty < _minRoyalty) ||
        (toStakers == BigInt.zero &&
            royalty > BigInt.zero &&
            royalty < creatorMin)) {
      return null;
    }
    return GenesisZeroMarketTerms._(
      isItem
          ? GenesisZeroMarketStyle.itemOffer
          : GenesisZeroMarketStyle.collectionOffer,
      null,
      List.unmodifiable([price, reserve]),
      buyerKey: _hex(b, 248, 280),
      collectionId: _hex(b, 280, 312),
      itemSalt: isItem ? _hex(b, 312, 344) : null,
      templateHash: _hex(b, 344, 376),
      marketRoot: _hex(b, 376, 408),
    );
  }

  static BigInt _bps(BigInt n, int bps) =>
      (n * BigInt.from(bps)) ~/ BigInt.from(10000);
  static bool _width(int n) => n >= 128 && n <= 65472 && n % 64 == 0;
  static String _hex(Uint8List b, int start, int end) => b
      .sublist(start, end)
      .map((v) => v.toRadixString(16).padLeft(2, '0'))
      .join();
  static Uint8List? _parseHex(String hex) {
    if (hex.length.isOdd || hex.length > 500000 || _badHex.hasMatch(hex)) {
      return null;
    }
    return Uint8List.fromList(
      List.generate(
        hex.length ~/ 2,
        (i) => int.parse(hex.substring(i * 2, i * 2 + 2), radix: 16),
      ),
    );
  }

  static BigInt _uint(Uint8List b, int start, int size) {
    var value = BigInt.zero;
    for (var i = start + size - 1; i >= start; i--) {
      value = (value << 8) | BigInt.from(b[i]);
    }
    return value;
  }

  static bool _at(Uint8List bytes, int offset, List<int> prefix) {
    if (offset + prefix.length > bytes.length) return false;
    for (var i = 0; i < prefix.length; i++) {
      if (bytes[offset + i] != prefix[i]) return false;
    }
    return true;
  }

  static int? _headLength(Uint8List b) {
    var quoted = false, escaped = false, depth = 0;
    // Genesis action tags need only a small bounded leading JSON object.
    for (var i = 0; i < b.length && i < 65536; i++) {
      final c = b[i];
      if (quoted) {
        if (escaped) {
          escaped = false;
        } else if (c == 0x5c) {
          escaped = true;
        } else if (c == 0x22) {
          quoted = false;
        }
      } else if (c == 0x22) {
        quoted = true;
      } else if (c == 0x7b || c == 0x5b) {
        if (++depth > 32) return null;
      } else if (c == 0x7d || c == 0x5d) {
        if (--depth == 0) return i + 1;
      }
    }
    return null;
  }
}
