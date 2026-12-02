declare global { interface Window { KaspireWalletLaunch?: boolean } }

// The classic compatibility script runs before this module. Only the installed,
// supported app can fetch the wallet entry or start the wallet worker.
if (window.KaspireWalletLaunch === true) void import('./wallet-entry');

export {};
