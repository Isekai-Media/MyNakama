/** The words of Settings → More → About that are worked out, not just read. */
import { LOG_DIR_NAME } from '@nakama/contracts/diagnostics';

export const LOG_FOLDER_LABEL = 'Log folder';

/** Where the daemon keeps its log (`<dataDir>/logs`, daemon logFile.ts), in the data folder's own separator. */
export function logFolder(dataDir: string): string {
  if (!dataDir) return '';
  const sep = dataDir.includes('\\') ? '\\' : '/';
  return `${dataDir.replace(/[\\/]+$/, '')}${sep}${LOG_DIR_NAME}`;
}
