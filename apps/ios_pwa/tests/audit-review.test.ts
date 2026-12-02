import test from 'node:test';import assert from 'node:assert/strict';
import {evmCallDetails} from '../src/domain/evm-review';
import {validateRpc} from '../src/security/protocol';
import {backupFileLimit} from '../src/security/backup-limits';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {CoreReview} from '../src/components/operation-review';
test('EVM review distinguishes native, ERC20 recipient, unlimited approval and unknown call without assuming decimals',()=>{
 assert.equal(evmCallDetails({data:'0x'}).Action,'Native transfer');
 const to='22'.repeat(20),prefix='0'.repeat(24)+to;
 const transfer=evmCallDetails({to:'0x'+'33'.repeat(20),data:'0xa9059cbb'+prefix+'0'.repeat(63)+'1'});
 assert.equal(transfer['Token recipient'],'0x'+to);assert.equal(transfer['Amount (raw token units)'],'1');
 const approve=evmCallDetails({data:'0x095ea7b3'+prefix+'f'.repeat(64)});assert.match(approve.Warning,/UNLIMITED/);assert.equal(approve.Spender,'0x'+to);
 assert.match(evmCallDetails({data:'0x12345678'}).Action,/Unknown/);
 assert.match(evmCallDetails({data:'0xa9059cbb'+'f'.repeat(128)}).Action,/Unknown/);
});
test('only restore has the bounded portable-backup RPC lane; ordinary signing limits are unchanged',()=>{
 const backup='x'.repeat(1_700_000);
 assert.equal(validateRpc({version:1,id:1,method:'wallet.restoreEncryptedBackup',args:{backup,password:'fixture'}}).args.backup,backup);
 assert.throws(()=>validateRpc({version:1,id:1,method:'wallet.preparePskt',args:{request:backup}}),/too large/);
 assert.throws(()=>validateRpc({version:1,id:1,method:'wallet.restoreEncryptedBackup',args:{backup:'x'.repeat(backupFileLimit+1)}}),/too large/);
 assert.throws(()=>validateRpc({version:1,id:1,method:'wallet.restoreEncryptedBackup',args:{backup:{}}}),/too large/);
});
test('PSKT financial effects and bound/unbound outputs are rendered outside collapsed technical JSON',()=>{
 const html=renderToStaticMarkup(createElement(CoreReview,{review:{sender:'kaspa:fixture',profile:'generic-pskt-v2',walletInputSompi:200000000,walletOutputSompi:50000000,walletNetSompi:-150000000,finalFeeKnown:false,fundingDeficitSompi:1,inputs:[{index:0,selected:true,sighashLabel:'SINGLE|ANYONECANPAY'}],outputs:[{index:0,amountSompi:100000000,address:'kaspa:recipient',signatureBound:true},{index:1,amountSompi:1,address:'kaspa:other',signatureBound:false}]}}));
 const visible=html.split('<details')[0];
 for(const text of ['Wallet net change','-1.5 KAS','Outputs','kaspa:recipient','UNBOUND','SINGLE|ANYONECANPAY','Unknown'])assert(visible.includes(text),text);
});
test('EVM approval shows its actual spender and unlimited allowance even with zero native value',()=>{
 const html=renderToStaticMarkup(createElement(CoreReview,{review:{tokenSymbol:'iKAS',displayAmount:'0',valueWei:'0',chainId:38833,gasLimit:65000,gasPriceWei:'1',to:'0x'+'33'.repeat(20),data:'0x095ea7b3'+'0'.repeat(24)+'22'.repeat(20)+'f'.repeat(64)}}));
 const visible=html.split('<details')[0];for(const text of ['UNLIMITED','Spender','0x'+'22'.repeat(20),'ERC20 approval','Native value','zero'])assert(visible.includes(text),text);
});
