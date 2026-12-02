// One bounded portable-file budget, independent of ordinary signing RPCs.
import {backupFileLimit} from '../../vendor/apps/pwa_runtime/src/backupLimits';
export {backupFileLimit,backupCiphertextLimit,backupRpcLimit} from '../../vendor/apps/pwa_runtime/src/backupLimits';
export function requireBackupFile(file:File){if(!file||file.size>backupFileLimit)throw Error('Choose a Kaspire backup of at most 12 MiB.');}
