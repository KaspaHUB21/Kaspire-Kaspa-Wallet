/// Pinned TN10 metadata. Unknown families are not mapped by symbol.
final class DagDexToken {
  const DagDexToken(this.id, this.ticker, this.decimals);
  final String id, ticker;
  final int decimals;
  int get unit => decimals == 6 ? 1000000 : 100000000;
  String display(int raw) {
    final fraction = '${raw % unit}'
        .padLeft(decimals, '0')
        .replaceFirst(RegExp(r'0+$'), '');
    final whole = '${raw ~/ unit}';
    return fraction.isEmpty ? whole : '$whole.$fraction';
  }
}

final class DagDexRoute {
  const DagDexRoute(
    this.token,
    this.pool,
    this.lp,
    this.feeBps,
    this.composable,
  );
  final DagDexToken token;
  final String pool, lp;
  final int feeBps;
  final bool composable;
  String get actor => composable ? 'PoolV3' : 'PoolV2';
  static const routes = [
    DagDexRoute(
      DagDexToken(
        '4f3a587717fd24650daa901e860790dc889c4a23aef16579a836f79979f25ca3',
        'DAGT',
        8,
      ),
      '10bd16949290ce1cd1aea0dfa8670239d54c7e8e97c7f0b431caa69bf7904c44',
      'e336c8e579493b67275d558aa3609656738095f63419e02efbc8722106233464',
      100,
      true,
    ),
    DagDexRoute(
      DagDexToken(
        '8a75bea7cd9c6f840ff8bebe1aeaabdb782f4d83a26c0cbc1c83f9c78ab9affc',
        'TUSD',
        6,
      ),
      'b5ba0a62b98b520d49b6e493933bd286267f5a84dbea94358c53b61181fd5968',
      '67a7d325a4564ab3363df7786eaeee85f3e839749693eaf570ce1f8ebd9f09ee',
      25,
      false,
    ),
    DagDexRoute(
      DagDexToken(
        '4c30937758f7f7125eb85b825852e4d3d1f21fb48cc87b1e330325e6f094c3c9',
        'APSAK',
        8,
      ),
      '6862bf960ef334879946274a1a07eff25dcaa62cf44c1f335b4a554e947e22ca',
      '9ce6dbdd10c7b1777e1d0c5cd1dd4eb266348bdff5b52fba894bcbb32fec308d',
      100,
      false,
    ),
    DagDexRoute(
      DagDexToken(
        'f98a4a718b579c954d177554956d2456b59d972f83a2d17e7e12d77fbf7f5833',
        'TN10',
        8,
      ),
      'f652beb7c3e3e943fafe07de6825c21ea1f2abe8d67dd683a27a227409ece908',
      '96835f0ca6c3aaf212d2bab8e51195f212e5f7b0669c1d269d2bd18a355d1bfd',
      100,
      false,
    ),
    DagDexRoute(
      DagDexToken(
        'f775d1c8c3646284dcce31ac2f65e12a749c61598be3ddcc93209d4950bb4693',
        'BULL',
        8,
      ),
      '5bf72b828fabdbc2d73dcd3bcd7674d78fadc19c64a346980359a026503f6610',
      '2e7c6c708fab8ced976e36cb6bd22503cfb835ba009a25189648e09aa103e200',
      100,
      false,
    ),
    DagDexRoute(
      DagDexToken(
        '918a62ec2d2f4296efbad51ebae85fcf9b1479aaef4664f1a071f7abd01a7db0',
        'MAXI',
        8,
      ),
      '4da9ed6c3426ea419eefe5e6cf7478f46e0107d13aebba8f4644767ac04bfa3b',
      '76bedae42b3d94c51d69c2903d06ae749e067dfd29584dd9c9a135832d0d3cf9',
      100,
      false,
    ),
    DagDexRoute(
      DagDexToken(
        'a1d9fd1347128011ad0036b077949d63274d5d3b8ac8351776c30c945ef2c2fb',
        'kUSDT',
        6,
      ),
      '7028f4aec720c9580457a443741a9d23564a10e991bf55b631fa5fc81502d40f',
      'cd93a71a4dd811696688bc5e5af2f32190ef35a4e43a341d7c2e62aaa864d7b9',
      25,
      false,
    ),
  ];
  static final Map<String, DagDexRoute> byToken = {
    for (final r in routes) r.token.id: r,
  };
  static final Map<String, DagDexToken> knownTokens = {
    for (final r in routes) r.token.id: r.token,
    '2dc235ce3c3d2621cf22f876cc8977d9ff8d0c597f95941bdf6bffe32482ce85':
        DagDexToken(
          '2dc235ce3c3d2621cf22f876cc8977d9ff8d0c597f95941bdf6bffe32482ce85',
          'TUSD-OLD',
          6,
        ),
    '68e7bcd32646580ed68a0c9f1c32845fbd9a9e32925d16e2553071e277f46067':
        DagDexToken(
          '68e7bcd32646580ed68a0c9f1c32845fbd9a9e32925d16e2553071e277f46067',
          'DAGT-OLD',
          8,
        ),
    '41da6718d9055689fb6addf29c901949f3518c4e28155f968be3635dba5d7b30':
        DagDexToken(
          '41da6718d9055689fb6addf29c901949f3518c4e28155f968be3635dba5d7b30',
          'KSD-OLD',
          8,
        ),
    'ac10300bd9b7c6e437cbfa624fa8eba4250227ca880c21aa43e19c2ce981e38f':
        DagDexToken(
          'ac10300bd9b7c6e437cbfa624fa8eba4250227ca880c21aa43e19c2ce981e38f',
          'APSAK-OLD',
          8,
        ),
    'de749ed45612c7e75134361605319a0ff94b0a3e7c6cb998a8c3271b61ae5706':
        DagDexToken(
          'de749ed45612c7e75134361605319a0ff94b0a3e7c6cb998a8c3271b61ae5706',
          'TN10-OLD',
          8,
        ),
    'daa9e3c9bf9aaaf08de5f1bad70103fda574b662ca07231f1f20d1ca0caa8f39':
        DagDexToken(
          'daa9e3c9bf9aaaf08de5f1bad70103fda574b662ca07231f1f20d1ca0caa8f39',
          'BULL-OLD',
          8,
        ),
    '0be1540f1340c0edecdf65898079aa088db576d37e277df03fc71f2c7b80d1e6':
        DagDexToken(
          '0be1540f1340c0edecdf65898079aa088db576d37e277df03fc71f2c7b80d1e6',
          'MAXI-OLD',
          8,
        ),
  };
}

// PoolV2 redeem code matched byte-for-byte (after state normalization)
// against public TN10 spends for TUSD, APSAK, TN10, BULL, MAXI, kUSDT.
const dagDexPoolV2Program =
    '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';
