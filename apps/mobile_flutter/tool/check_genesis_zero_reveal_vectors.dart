import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:pointycastle/digests/blake2b.dart';

import '../lib/src/services/genesis_zero_identity.dart';
import '../lib/src/services/genesis_zero_per_mint_reveal.dart';

String hash(Uint8List bytes) =>
    GenesisZeroIdentity.hex(Blake2bDigest(digestSize: 32).process(bytes));

List<GenesisZeroRevealDraw> observations(List<int> slots) => [
  for (final (i, slot) in slots.indexed)
    GenesisZeroRevealDraw(
      slot,
      i + 1,
      hash((ByteData(4)..setUint32(0, i, Endian.little)).buffer.asUint8List()),
    ),
];

void reject(void Function() f) {
  try {
    f();
  } on GenesisZeroRevealPending {
    return;
  }
  throw StateError(
    'A conflicting or incomplete single-counter history was accepted.',
  );
}

void compare(
  Map<int, GenesisZeroRevealedItem> result,
  List<int> slots,
  List expected,
) {
  final actual = [for (final slot in slots) result[slot]?.ordinal];
  if (jsonEncode(actual) != jsonEncode(expected)) {
    throw StateError(
      'Reveal does not match the official vector: $actual vs $expected.',
    );
  }
}

void main(List<String> args) {
  final fixture = jsonDecode(File(args.single).readAsStringSync()) as Map;
  final reveal = (fixture['groups'] as Map? ?? fixture)['perMint'] as Map;
  final laneDraw = (fixture['groups'] as Map? ?? fixture)['lanesDraw'] as Map;
  final collection = hash(utf8.encode('integration vector collection'));
  const second =
      '8e9ee7a6789572ae0e195e29affaeeff44e389d31b5d69f5ce8a833fa4887e36';
  final all = List.generate(8, (i) => i), part = List.generate(5, (i) => i);
  final samples = observations(all);
  compare(
    GenesisZeroPerMintReveal.drawSingle(collection, 8, samples.reversed),
    all,
    reveal['8 of 8'] as List,
  );
  compare(
    GenesisZeroPerMintReveal.drawSingle(second, 1000, observations(part)),
    part,
    reveal['5 of 1000'] as List,
  );
  const lanes = [3, 0, 1, 5, 2, 4];
  compare(
    GenesisZeroPerMintReveal.draw(collection, 6, observations(lanes)),
    lanes,
    laneDraw['6 of 6'] as List,
  );
  reject(
    () => GenesisZeroPerMintReveal.drawSingle(collection, 8, samples.skip(1)),
  );
  reject(
    () => GenesisZeroPerMintReveal.drawSingle(collection, 8, [
      samples[0],
      samples[2],
    ]),
  );
  reject(
    () => GenesisZeroPerMintReveal.drawSingle(collection, 8, [
      samples[0],
      samples[0],
    ]),
  );
  reject(
    () => GenesisZeroPerMintReveal.drawSingle(collection, 8, [
      GenesisZeroRevealDraw(0, 2, samples[0].hash),
      GenesisZeroRevealDraw(1, 1, samples[1].hash),
    ]),
  );
  print(
    'Official reveal vectors: both versions match; omitted, duplicate or reversed single-counter history rejected.',
  );
}
