// Reject untrusted quantities before arbitrary-precision parsing/formatting.
final evmUint256Max = (BigInt.one << 256) - BigInt.one;
BigInt evmUint256(BigInt value) {
  if (value < BigInt.zero || value > evmUint256Max) {
    throw const FormatException('L2 integer exceeds uint256. Nothing was signed.');
  }
  return value;
}
BigInt parseEvmHexQuantity(Object? value) {
  if (value is! String || value.length > 66 ||
      !RegExp(r'^(?:0x)?[0-9a-fA-F]{1,64}$').hasMatch(value)) {
    throw const FormatException('Invalid bounded L2 hexadecimal integer.');
  }
  return evmUint256(BigInt.parse(value.replaceFirst(RegExp(r'^0x'), ''), radix: 16));
}
BigInt evmNonce(BigInt value) {
  evmUint256(value);
  // Android JSON/JNI stores nonce as a signed Long; never truncate BigInt.
  if (value > BigInt.parse('9223372036854775807')) {
    throw const FormatException('L2 nonce exceeds the exact Android range.');
  }
  return value;
}

Future<({BigInt value, BigInt gas})> maxEvmTransfer(BigInt balance,
    BigInt gasPrice, Future<BigInt> Function(BigInt value, bool priced) estimate) async {
  evmUint256(balance); evmUint256(gasPrice);
  if (balance <= BigInt.zero) throw StateError('Insufficient balance for amount and network fee.');
  var gas = BigInt.from(21000);
  for (var attempt = 0; attempt < 8; attempt++) {
    final value = balance - gas * gasPrice;
    if (value <= BigInt.zero) throw StateError('Insufficient balance for amount and network fee.');
    final required = evmUint256(await estimate(value, false));
    if (required < BigInt.from(21000) || required > BigInt.from(30000000)) {
      throw StateError('Invalid L2 gas estimate. Nothing was signed.');
    }
    if (required <= gas) {
      final exact = evmUint256(await estimate(value, true));
      if (exact < BigInt.from(21000) || exact > BigInt.from(30000000)) {
        throw StateError('Invalid L2 gas estimate. Nothing was signed.');
      }
      if (exact <= gas) return (value: value, gas: gas);
      gas = exact;
    } else {
      gas = required;
    }
  }
  throw StateError('MAX gas estimate did not stabilize. Enter a smaller amount. Nothing was signed.');
}
