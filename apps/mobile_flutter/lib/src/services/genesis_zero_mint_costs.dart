/// Public terms of a verified open collection. A counter and network fee are
/// selected later, so this is deliberately not a wallet debit quote.
final class GenesisZeroMintTerms {
  const GenesisZeroMintTerms(this.creator, this.protocol, this.nftFunding);

  final int creator, protocol, nftFunding;
  int get subtotal => creator + protocol + nftFunding;

  static GenesisZeroMintTerms? decode(Object? raw) {
    if (raw is! Map) return null;
    final creator = _amount(raw['creatorSompi']);
    final protocol = _amount(raw['protocolSompi']);
    final funding = _amount(raw['nftFundingSompi']);
    if (creator == null ||
        protocol == null ||
        protocol <= 0 ||
        funding == null ||
        funding <= 0)
      return null;
    return GenesisZeroMintTerms(creator, protocol, funding);
  }
}

/// Exact disclosure for the standard bound-lane mint envelope, after both
/// the planner's amounts and the full transaction have been verified.
final class GenesisZeroMintCosts {
  const GenesisZeroMintCosts._({
    required this.terms,
    required this.fee,
    required this.counterContribution,
    required this.change,
    required this.payer,
    required this.creatorReturnsToPayer,
  });

  final GenesisZeroMintTerms terms;
  final int fee, counterContribution, change, payer;
  final bool creatorReturnsToPayer;

  int get total => payer - change;
  int get spendableDecrease =>
      total - (creatorReturnsToPayer ? terms.creator : 0);

  List<String> get outputRoles => [
    'Mint counter',
    'NFT funding',
    'Protocol fee · Maker',
    'Protocol fee · Holders pool',
    if (terms.creator > 0) 'Creator mint price',
    if (change > 0) 'Change to your wallet',
  ];

  factory GenesisZeroMintCosts.fromTransaction(
    Map transaction, {
    required String ownerKey,
    required int fee,
    required int? creatorPrice,
  }) {
    const makerScript =
        '00002053e555570ea507b9472b6632f7f7106286e7c4884979f801b5372d8a955f8b0eac';
    const failure = FormatException(
      'Kaspire could not verify the exact mint costs. No transaction was sent.',
    );
    final inputs = transaction['inputs'], outputs = transaction['outputs'];
    if (creatorPrice == null ||
        creatorPrice < 0 ||
        fee <= 0 ||
        inputs is! List ||
        inputs.length != 2 ||
        outputs is! List) {
      throw failure;
    }
    final baseCount = creatorPrice > 0 ? 5 : 4;
    if (outputs.length < baseCount ||
        outputs.length > baseCount + 1 ||
        outputs.any((row) => row is! Map))
      throw failure;
    final counter = (inputs[0] as Map)['utxo'] as Map;
    final payer = (inputs[1] as Map)['utxo'] as Map;
    final walletScript = '000020${ownerKey}ac', cid = counter['covenantId'];
    bool sameCovenant(int i) {
      final covenant = outputs[i]['covenant'];
      return covenant is Map &&
          covenant['covenantId'] == cid &&
          covenant['authorizingInput'] == 0;
    }

    if (cid == null ||
        payer['covenantId'] != null ||
        payer['scriptPublicKey'] != walletScript ||
        !sameCovenant(0) ||
        !sameCovenant(1) ||
        outputs.skip(2).any((o) => o['covenant'] != null) ||
        outputs[2]['scriptPublicKey'] != makerScript ||
        !RegExp(r'^0000aa20[0-9a-f]{64}87$')
            .hasMatch(outputs[3]['scriptPublicKey'].toString()))
      throw failure;
    int amount(Object? raw) => _amount(raw) ?? (throw failure);
    int value(int i) => amount(outputs[i]['value']);
    final contribution = amount(counter['amount']) - value(0);
    final payerAmount = amount(payer['amount']);
    final hasChange = outputs.length > baseCount;
    final change = hasChange ? value(baseCount) : 0;
    if ((creatorPrice > 0 && value(4) != creatorPrice) ||
        (hasChange &&
            (change <= 0 ||
                outputs[baseCount]['scriptPublicKey'] != walletScript)) ||
        value(1) <= 0 ||
        value(2) <= 0 ||
        value(3) <= 0 ||
        payerAmount <= change)
      throw failure;
    final costs = GenesisZeroMintCosts._(
      terms: GenesisZeroMintTerms(creatorPrice, value(2) + value(3), value(1)),
      fee: fee,
      counterContribution: contribution,
      change: change,
      payer: payerAmount,
      creatorReturnsToPayer:
          creatorPrice > 0 && outputs[4]['scriptPublicKey'] == walletScript,
    );
    // Use wide arithmetic for the cross-check, even for malformed drafts.
    final debits = [
      creatorPrice,
      value(2),
      value(3),
      value(1),
      fee,
    ].fold(BigInt.zero, (sum, n) => sum + BigInt.from(n));
    if (BigInt.from(costs.total) != debits - BigInt.from(contribution) ||
        costs.spendableDecrease < 0)
      throw failure;
    return costs;
  }
}

int? _amount(Object? value) {
  if (value is! String && value is! int) return null;
  final n = int.tryParse('$value');
  // More than the protocol's total supply, small enough to safely sum in int.
  return n != null && n >= 0 && n <= 3000000000000000000 ? n : null;
}

String genesisZeroTkas(int sompi) {
  final absolute = sompi.abs();
  final whole = absolute ~/ 100000000;
  final fraction = (absolute % 100000000)
      .toString()
      .padLeft(8, '0')
      .replaceFirst(RegExp(r'0+$'), '');
  return "${sompi < 0 ? '−' : ''}$whole${fraction.isEmpty ? '' : '.$fraction'} tKAS";
}
