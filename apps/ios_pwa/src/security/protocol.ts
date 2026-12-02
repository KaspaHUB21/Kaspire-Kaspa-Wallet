import {backupFileLimit,backupRpcLimit} from './backup-limits';
export const walletMethods=[
 'describeTrestly','prepareTrestly','signTrestly',
 'status','unlock','lock','contextChanged','listWallets','beginCreate','finishCreate','cancelCreate','importWallet','importPrivateKey','createWatch',
 'selectWallet','renameWallet','deleteWallet','deriveAddresses','registerHdAddresses','publicKey','deriveEvmAddress','mnemonicWordStatus',
 'store.read','store.write','store.delete','authorizeOperation','authorizeOperationBiometric','changePassword',
 'biometricStatus','enableBiometric','disableBiometric','unlockBiometric','exportEncryptedBackup','restoreEncryptedBackup','exportPrivateKey','exportPrivateKeys','exportRecoveryPhrase','exportRecoveryBackup',
 'prepareTransaction','signTransaction','prepareEvmTransaction','signEvmTransaction','prepareInscription','prepareReveal','signReveal',
 'preparePskt','signPskt','signPersonalMessage','prepareKcc20Transfer','signKcc20Transfer','prepareKcc20Plan','signKcc20Plan',
 'prepareDotkMarket','signDotkMarket','deriveDotkDeed','describeDotkMarket','prepareNftMarket','prepareKronTransfer',
 'preparePolicyTransaction','signPolicyTransaction','describeCovenantVault','prepareCovenantVault','signCovenantVault',
 'loadCovenantVaults','saveCovenantVaults','validateVaultRecord','exportVaultRecovery','importVaultRecovery',
 'hiddenKasState','deriveHiddenKas','issueHiddenKas','observeHiddenKas','prepareHiddenKas','signHiddenKas','confirmHiddenKas',
 'savedSignedOperations','checkSavedPayment','resumeSavedPayment','prepareKaspacomMarket','prepareKaspacomCommit','prepareKaspacomReveal','prepareKaspacomPskt','continueKaspacomListing',
 'setInternalNexusUnlocked','signInternalNexusChallenge'
] as const;
export type WalletMethod=typeof walletMethods[number];
export type Network='mainnet'|'testnet-10'|'kasplex'|'igra';
export type RpcRequest={version:1;id:number;method:string;args:Record<string,unknown>};
export type Approval={id:string;operation:string;title:string;review:Record<string,unknown>;hash:string;authentication?:'session'};
// Web Crypto may reject with an OperationError whose message is empty.
// A failed RPC must still carry a non-empty error, never look like success.
export function rpcErrorMessage(error:unknown):string{
 return error instanceof Error&&error.message?error.message:'The operation failed safely.';
}
export function validateRpc(value:unknown):RpcRequest{
 if(!value||typeof value!=='object')throw Error('Invalid wallet request.');
 const input=value as RpcRequest;if(input.version!==1||!Number.isSafeInteger(input.id)||input.id<1||typeof input.method!=='string'||!input.args||Array.isArray(input.args)||typeof input.args!=='object')throw Error('Invalid wallet request.');
 const restore=input.method==='wallet.restoreEncryptedBackup';
 if(restore&&(typeof input.args.backup!=='string'||new TextEncoder().encode(input.args.backup).length>backupFileLimit))throw Error('Backup is too large.');
 const raw=JSON.stringify(input);if(new TextEncoder().encode(raw).length>(restore?backupRpcLimit:1_100_000))throw Error('Wallet request is too large.');
 if(input.method.startsWith('wallet.')&&!walletMethods.includes(input.method.slice(7) as WalletMethod))throw Error('Unregistered wallet operation.');
 return input;
}
