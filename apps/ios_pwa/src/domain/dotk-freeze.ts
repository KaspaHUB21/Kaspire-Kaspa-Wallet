export const dotkWritesPaused = true;
export const dotkFreezeTitle = 'dot.k trading paused';
export const dotkFreezeNotice =
  'At Supertypo’s request, buying, listing and delisting dot.k names ' +
  'are temporarily disabled. You can still look up names and listings. ' +
  'dot.k will be back soon with a more secure v2.';

export function guardDotkFreeze(method: string, operation?: unknown) {
  if (!dotkWritesPaused) return;
  if (['market.dotk.operation','market.dotk.publish','wallet.prepareDotkMarket','wallet.signDotkMarket'].includes(method) ||
      ['wallet.authorizeOperation','wallet.authorizeOperationBiometric','wallet.authorizeSessionTransaction'].includes(method) &&
      operation === 'signDotkMarket') throw Error(dotkFreezeNotice);
}
