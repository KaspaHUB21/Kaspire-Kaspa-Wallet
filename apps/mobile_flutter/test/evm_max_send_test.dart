import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:kasvault_wallet/src/screens/evm_send_screen.dart';
import 'package:kasvault_wallet/src/services/network_settings.dart';
import 'package:kasvault_wallet/src/services/app_settings.dart';

void main() {
 TestWidgetsFlutterBinding.ensureInitialized();
 for(final network in [KaspaNetwork.igra,KaspaNetwork.kasplex]){
  testWidgets('native MAX screen re-quotes exact contract value on review: $network',(tester) async {
   NetworkSettings.network.value=network;
   tester.view.physicalSize=const Size(1000,1500);tester.view.devicePixelRatio=1;
   addTearDown(() {tester.view.resetPhysicalSize();tester.view.resetDevicePixelRatio();NetworkSettings.network.value=KaspaNetwork.mainnet;});
   const channel=MethodChannel('space.kasvault/security');
   var balance=BigInt.from(1000000),price=BigInt.from(2),signatures=0,posts=0;
   final prepared=<Map>[],estimates=<Map>[];
   TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel,(call) async {
    if(call.method=='getNativeAddress')return 'public-owned-kaspa-address';
    if(call.method=='loadEvmProviderJournal')return '[]';
    if(call.method=='deriveEvmAddress')return jsonEncode({'address':'0x${'1'*40}'});
    if(call.method=='prepareEvmTransaction'){
     final r=jsonDecode((call.arguments as Map)['request']) as Map;prepared.add(r);return jsonEncode({...r,'reviewHash':'a'*64});
    }
    if(call.method=='signEvmTransaction'){signatures++;throw StateError('No signing in this UI fixture');}
    throw StateError('Unexpected native call ${call.method}');
   });
   final client=MockClient((request) async {
    if(request.method!='POST')return http.Response('[]',200);
    final q=jsonDecode(request.body) as Map;
    if(q['method']=='eth_sendRawTransaction'){posts++;throw StateError('No broadcast');}
    if(q['method']=='eth_estimateGas'){
     final tx=(q['params'] as List).first as Map;estimates.add(tx);
     final allowance=tx['gasPrice']==null||BigInt.parse(tx['gasPrice'])==BigInt.zero?BigInt.from(30000000):(balance-BigInt.parse(tx['value']))~/BigInt.parse(tx['gasPrice']);
     if(allowance<BigInt.from(80000))return http.Response(jsonEncode({'id':q['id'],'error':{'message':'gas required exceeds allowance'}}),200);
    }
    final values={'eth_getBalance':'0x${balance.toRadixString(16)}','eth_getTransactionCount':'0x0','eth_gasPrice':'0x${price.toRadixString(16)}','eth_estimateGas':'0x13880'};
    expect(values.containsKey(q['method']),true);
    return http.Response(jsonEncode({'id':q['id'],'result':values[q['method']]}),200);
   });
   try{
    await http.runWithClient(() async {
     await tester.pumpWidget(MaterialApp(home:Scaffold(body:EvmSendScreen(initialToken:null,onDone:(){}))));await tester.pumpAndSettle();
     final inputs=find.byType(TextField);await tester.enterText(inputs.first,'0x${'2'*40}');
     await tester.tap(find.text('Max'));await tester.pumpAndSettle();
     expect(tester.widget<TextField>(inputs.at(1)).controller!.text,'0.00000000000084');
     // The first quote is not a signing promise: fresh funds/fee at Review.
     balance=BigInt.from(1200000);price=BigInt.from(3);
     await tester.tap(find.text(buttonLabel('REVIEW TRANSFER')));
     for(var i=0;i<30&&find.byType(AlertDialog).evaluate().isEmpty;i++){await tester.pump(const Duration(milliseconds:100));}
     expect(find.byType(AlertDialog),findsOneWidget);expect(prepared.single['valueWei'],'960000');expect(prepared.single['gasLimit'],80000);
     expect(estimates.first['gasPrice'],'0x0');expect(estimates.last['gasPrice'],'0x3');expect(BigInt.parse(estimates.last['value']),BigInt.from(960000));
     expect(signatures,0);expect(posts,0);
     await tester.tap(find.text('Cancel'));await tester.pumpAndSettle();
    },()=>client);
   }finally{
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel,null);await tester.pumpWidget(const SizedBox());
   }
  });
 }
}
