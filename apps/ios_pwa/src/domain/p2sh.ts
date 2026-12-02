import {p2shIntro,p2shSeparate,p2shRecovery,p2shExposure,p2shAccept,p2shHdRequired} from '../../generated/vendor/apps/browser_extension/src/shared/p2sh';
export {p2shIntro,p2shSeparate,p2shRecovery,p2shExposure,p2shAccept,p2shHdRequired};
export const p2shRetirement='Signing reveals input public keys and permanently retires those addresses. All currently available account outputs are spent together.';
export const p2shPending='The signed payment is safely saved. Kaspire checks it automatically before submitting the same bytes. Do not create another payment. Input keys are already retired.';
export const p2shPreserved='Saved addresses and signed payments remain preserved. Refresh before trying again.';
export function p2shError(error:unknown){const text=error instanceof Error?error.message:String(error);if(/Request rejected|auth.*cancel|Authorization was cancelled/i.test(text))return 'Authorization was cancelled. No new payment was submitted.';if(/requires a root mnemonic wallet|seed-based HD wallet/.test(text))return p2shHdRequired;return text.replace(/^(?:Bad state: |PlatformException\([^,]*, |java\.lang\.IllegalStateException: |Invalid transaction request: )+/,'');}
// iOS decimal keyboards use a locale comma; amounts remain exact strings.
export function p2shDecimal(value:string){return value.trim().replace(',','.');}
