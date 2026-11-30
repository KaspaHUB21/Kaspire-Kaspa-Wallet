import 'package:flutter_test/flutter_test.dart';
import 'package:kasvault_wallet/src/services/evm_quantities.dart';
import 'package:kasvault_wallet/src/services/evm_api.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'dart:convert';

void main() {
 test('RPC gas price and nonce quantities reject before native prepare', () async {
  var raw='0x1${'0'*64}';
  final api=EvmApi(client:MockClient((request)async=>http.Response(jsonEncode({'result':raw}),200)));
  await expectLater(api.gasPrice(),throwsFormatException);
  raw='0x${'f'*16}';await expectLater(api.nonce('0x${'1'*40}'),throwsFormatException);
  raw='0x1';expect(await api.gasPrice(),BigInt.one);
 });
 test('uint256 and native nonce bounds reject hostile quantities', () {
  expect(parseEvmHexQuantity('0x${'f' * 64}'), evmUint256Max);
  expect(parseEvmHexQuantity('0x0'), BigInt.zero);
  for (final invalid in [null, true, '0x', '-1', '0x1${'0' * 64}', '9' * 65536, '0' * 65536]) {
   expect(() => parseEvmHexQuantity(invalid), throwsFormatException);
  }
  expect(() => evmUint256(evmUint256Max + BigInt.one), throwsFormatException);
  expect(() => evmNonce(BigInt.one << 63), throwsFormatException);
 });
 test('MAX uses unpriced bootstrap and exact priced contract validation', () async {
  final calls = <(BigInt, bool)>[], balance=BigInt.from(1000000),price=BigInt.two;
  final result = await maxEvmTransfer(balance,price,(value,priced) async {
   calls.add((value,priced));
   final allowance = priced ? (balance-value) ~/ price : BigInt.from(30000000);
   if(allowance<BigInt.from(80000))throw StateError('gas required exceeds allowance');
   return BigInt.from(80000);
  });
  expect(result.value,BigInt.from(840000));expect(result.gas,BigInt.from(80000));
  expect(calls.last,(result.value,true));expect(calls.take(calls.length-1).every((c)=>!c.$2),true);
 });
 test('MAX rejects price-dependent reverts, bad gas and failed discovery', () async {
  await expectLater(maxEvmTransfer(BigInt.from(1000000),BigInt.one,(_,priced) async {
   if(priced)throw StateError('reverted');return BigInt.from(80000);
  }), throwsStateError);
  await expectLater(maxEvmTransfer(BigInt.from(1000000),BigInt.one,(_,__) async=>BigInt.from(30000001)),throwsStateError);
  await expectLater(maxEvmTransfer(BigInt.from(21000),BigInt.one,(_,__) async=>BigInt.from(21000)),throwsStateError);
  var gas=BigInt.from(21000);
  await expectLater(maxEvmTransfer(BigInt.from(1000000),BigInt.one,(_,__) async=>gas+=BigInt.one),throwsStateError);
 });
}
