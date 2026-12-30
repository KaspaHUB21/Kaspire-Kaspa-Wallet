import 'dart:io';

import 'package:kasvault_wallet/src/services/genesis_zero_chain_readback.dart';

void check(bool result, String label) {
  if (!result) throw StateError(label);
}

void rejects(String label, void Function() test) {
  try {
    test();
  } on FormatException {
    return;
  }
  throw StateError('Accepted: $label');
}

void main() {
  final txid = '11' * 32;
  final block = '22' * 32;
  final parent = '33' * 32;
  Map<String, Object?> header({
    String? hash,
    bool selected = true,
    String daa = '18002',
  }) => {
    'block': {
      'header': {'blueScore': 100, 'daaScore': daa},
      'verboseData': {
        'hash': hash ?? block,
        'selectedParentHash': parent,
        'isChainBlock': selected,
        'isHeaderOnly': false,
        'blueScore': '100',
      },
    },
  };
  GenesisZeroChainAnchor anchor(
    Map<String, Object?> response, [
    Object score = 230,
  ]) => GenesisZeroChainReadback.parseAnchor(
    acceptingBlock: block,
    blockResponse: response,
    sinkResponse: {'blueScore': score},
  );
  final a = anchor(header());
  check(
    a.confirmationTrim == 129 && a.selectedParent == parent,
    'bounded chain anchor',
  );
  final page = <String, Object?>{
    'removedChainBlockHashes': [],
    'addedChainBlockHashes': [block],
    'acceptedTransactionIds': [
      {
        'acceptingBlockHash': block,
        'acceptedTransactionIds': [txid],
      },
    ],
  };
  GenesisZeroAcceptance read(Map<String, Object?> response) =>
      GenesisZeroChainReadback.verifyWindow(
        txid: txid,
        anchor: a,
        response: response,
      );
  final result = read(page);
  check(
    result.transactionId == txid &&
        result.blockHash == block &&
        result.daaScore == BigInt.from(18002),
    'exact node-reported acceptance',
  );
  rejects('non-chain side block', () => anchor(header(selected: false)));
  rejects('foreign header', () => anchor(header(hash: parent)));
  rejects('unstable/recent acceptor', () => anchor(header(), 101));
  rejects('lossy score', () => anchor(header(), 230.0));
  rejects(
    'rollback',
    () => read({
      ...page,
      'removedChainBlockHashes': [block],
    }),
  );
  rejects(
    'tx accepted in a different block',
    () => read({
      ...page,
      'acceptedTransactionIds': [
        {
          'acceptingBlockHash': parent,
          'acceptedTransactionIds': [txid],
        },
      ],
    }),
  );
  rejects(
    'tx is not in the accepted set',
    () => read({
      ...page,
      'acceptedTransactionIds': [
        {
          'acceptingBlockHash': block,
          'acceptedTransactionIds': ['44' * 32],
        },
      ],
    }),
  );
  stdout.writeln(
    'Genesis Zero: selected-chain readback accepted the exact ID and rejected seven conflicting or ambiguous states.',
  );
}
