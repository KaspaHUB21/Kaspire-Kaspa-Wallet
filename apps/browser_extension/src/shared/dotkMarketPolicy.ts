// v1 migration freeze for Kaspire's own dot.k marketplace.
export const dotkMarketWritesPaused = true;
export const dotkMarketPauseTitle = "dot.k trading paused";
export const dotkMarketPauseNotice =
  "At Supertypo’s request, buying, listing and delisting dot.k names " +
  "are temporarily disabled. You can still look up names and listings. " +
  "dot.k will be back soon with a more secure v2.";

export function requireDotkMarketWrites() {
  if (dotkMarketWritesPaused) throw new Error(dotkMarketPauseNotice);
}

export function isDotkMarketWrite(command: string) {
  return ["prepareDotkMarket", "submitDotkMarket", "dotkMarketPublish"].includes(command);
}

export function mergeDotkOffers<T extends { listingTxId: string }>(...sources: T[][]): T[] {
  const listings = new Map<string, T>();
  for (const source of sources) {
    for (const offer of source) {
      if (!listings.has(offer.listingTxId)) listings.set(offer.listingTxId, offer);
    }
  }
  return [...listings.values()];
}
