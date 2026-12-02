type Row=Record<string,any>;
export function transferNeedsContinuation(result:Row){
 return result.status==='pending'&&(result.requiresReveal===true||Number.isInteger(result.completedSteps)&&Number.isInteger(result.totalSteps)&&result.completedSteps<result.totalSteps);
}
export function transferTitle(result?:Row){
 if(result?.status==='confirmed')return 'Payment confirmed';
 if(result?.status==='reverted')return 'Payment reverted';
 return result&&transferNeedsContinuation(result)?'Continue saved payment':'Confirming payment';
}
