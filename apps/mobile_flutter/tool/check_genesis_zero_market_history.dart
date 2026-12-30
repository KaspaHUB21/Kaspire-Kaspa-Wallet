import 'dart:io';

import '../lib/src/services/genesis_zero_tn10_source.dart';

Future<void> main() async {
  final source = GenesisZeroTn10Source();
  final first = await source.readMarketPage();
  final nextOffset = first.nextOffset;
  final next = nextOffset == null
      ? null
      : await source.readMarketPage(offset: nextOffset);
  stdout.writeln(
    'Public TN10 market history, partial only: '
    '${first.candidates.length} candidates on first page; '
    '${next?.candidates.length ?? 0} on next page.',
  );
}
