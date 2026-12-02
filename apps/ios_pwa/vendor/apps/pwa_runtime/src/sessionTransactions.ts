// Transaction-only reuse of an already decrypted session. Never a password,
// reusable signature grant, export capability or persisted preference.
export const sessionTransactionOperations=new Set([
 'signTransaction','signEvmTransaction','signKcc20Transfer','signKcc20Plan',
 'signReveal','signPskt','signTrestly','signDotkMarket','signCovenantVault',
 'signPolicyTransaction','signHiddenKas'
]);
export class UnlockedSession{
 private touched=0;private minutes=15;
 unlocked(now=Date.now()){this.touched=now;}
 clear(){this.touched=0;}
 expired(now=Date.now()){return !this.touched||now<this.touched||this.minutes>0&&now-this.touched>=this.minutes*60000;}
 touch(now=Date.now()){if(this.expired(now))return false;this.touched=now;return true;}
 configure(minutes:unknown){if(typeof minutes!=='number'||!Number.isInteger(minutes)||minutes<0||minutes>1440)throw Error('Invalid automatic lock time.');this.minutes=minutes;}
}
export function requireSessionReview(operation:string,binding:string,review:{operation:string;wallet:string;epoch:number;at:number}|undefined,wallet:string,epoch:number,now=Date.now()){
 if(!sessionTransactionOperations.has(operation)||!/^[0-9a-f]{64}$/.test(binding)||!review||review.operation!==operation||review.wallet!==wallet||review.epoch!==epoch||now<review.at||now-review.at>300000)throw Error('Session approval requires this wallet’s current exact transaction review.');
}
