import 'dart:convert';
import 'dart:io';

import '../lib/src/services/genesis_zero_payload.dart';
import '../lib/src/services/genesis_zero_tn10_source.dart';

void check(bool pass, String label) {
  if (!pass) throw StateError(label);
}

String hexAscii(String text) =>
    ascii.encode(text).map((b) => b.toRadixString(16).padLeft(2, '0')).join();

Future<void> main(List<String> args) async {
  final groups =
      (jsonDecode(File(args.single).readAsStringSync()) as Map)['groups']
          as Map;
  final lists = groups['list'] as Map;
  for (final entry in lists.entries) {
    final row = entry.value as Map;
    final payload = row['payload'] as String;
    final terms = GenesisZeroPayload.read(payload)?.marketTerms;
    check(
      terms != null &&
          terms.style.index == row['style'] &&
          terms.amounts.map((x) => x.toString()).join(',') ==
              (row['terms'] as List).join(','),
      'market term vector ' + entry.key.toString(),
    );
    check(
      GenesisZeroPayload.read(payload + '00')?.marketTerms == null,
      'wrong listing frame length',
    );
  }
  final dutch = GenesisZeroPayload.read(lists['dutch']['payload'] as String)!
      .marketTerms!;
  check(
    dutch.dutchAmountAt(dutch.amounts[3] - BigInt.one) == null,
    'pre-anchor quote',
  );
  check(
    dutch.dutchAmountAt(dutch.amounts[3] + BigInt.from(882)) ==
        BigInt.from(490200098),
    'Dutch interpolation',
  );
  check(
    dutch.dutchAmountAt(dutch.amounts[3] + BigInt.from(39900)) ==
        BigInt.from(100000000),
    'Dutch price floor',
  );
  for (final row in (groups['offer'] as Map).values.cast<Map>()) {
    final hex = row['payload'] as String;
    final offer = GenesisZeroPayload.read(hex)?.marketTerms;
    final isItem = row['scope'] == 'ITEM';
    check(
      offer?.style ==
          (isItem
              ? GenesisZeroMarketStyle.itemOffer
              : GenesisZeroMarketStyle.collectionOffer),
      'offer scope',
    );
    check(
      offer!.amounts.first == BigInt.from(isItem ? 500000000 : 300000000) &&
          offer.amounts.last == BigInt.from(7050025) &&
          (offer.itemSalt != null) == isItem,
      'offer amounts and salt',
    );
    final wire = 2 * (27 + 4);
    check(
      GenesisZeroPayload.read(hex.replaceRange(wire, wire + 2, '08'))
              ?.marketTerms ==
          null,
      'unsupported offer wire version',
    );
  }
  for (final row in (groups['tokenAndMint'] as Map).values.cast<Map>()) {
    final state = row['state'] as String;
    final width = state.length ~/ 2;
    final decoded = GenesisZeroPayload.tokenState(state, width);
    check(decoded?.salt == row['salt'], 'ranked token state');
    check(
      GenesisZeroPayload.tokenState(state, width + 64) == null,
      'token width must be independently supplied',
    );
    final certificate = row['certificate'] as String;
    final commitment = '12' * 32;
    final prefix = hexAscii('{"t":"genesis0/nft/mint"}');
    final plain = GenesisZeroPayload.mintClaim(
      prefix + commitment + certificate + state,
      width,
    );
    check(
      plain?.state.slot == decoded?.slot &&
          plain?.certificate == certificate &&
          plain?.bitmapBytes == 0,
      'ordinary mint frame',
    );
    final gated = hexAscii('{"t":"genesis0/ticket/mint/gated"}');
    final claim = GenesisZeroPayload.mintClaim(
      gated + '1234' + commitment + commitment + certificate + state,
      width,
    );
    check(
      claim?.isTicket == true &&
          claim?.bitmapBytes == 2 &&
          claim?.entitlement == commitment,
      'gated mint frame',
    );
    check(
      GenesisZeroPayload.mintClaim(
            gated + '123456' + commitment + commitment + certificate + state,
            width,
          ) ==
          null,
      'invalid bitmap length',
    );
  }
  final txid = 'a' * 64;
  final covenantId = 'c' * 64;
  final sample = {
    'transaction_id': txid,
    'is_accepted': true,
    'payload': lists['fixed']['payload'],
    'outputs': [
      {
        'index': 0,
        'covenant_id': covenantId,
        'covenant_authorizing_input': 0,
        'amount': '123000000',
      },
    ],
  };
  final client = GenesisZeroTn10Source(
    read: (uri) async {
      check(
        uri == Uri.https('api-tn10.kaspa.org', '/transactions/$txid'),
        'explicit TN10 source',
      );
      return sample;
    },
  );
  final observed = await client.lookup(txid);
  check(
    observed.accepted &&
        observed.covenantOutputs.single.covenantId == covenantId,
    'accepted observation',
  );
  sample['is_accepted'] = false;
  check(
    !(await client.lookup(txid)).accepted,
    'acceptance is not inferred from the payload',
  );
  sample['transaction_id'] = 'b' * 64;
  var refused = false;
  try {
    await client.lookup(txid);
  } on FormatException {
    refused = true;
  }
  check(refused, 'a mismatched public transaction response must be refused');
  stdout.writeln(
    'Genesis Zero: fixed, Dutch, English, wire-9 offers, ranked states, '
    'mint frames and TN10 observation fixtures passed.',
  );
}
