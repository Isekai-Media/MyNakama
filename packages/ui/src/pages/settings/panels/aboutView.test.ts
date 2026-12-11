/** Settings → More → About names where the daemon's log lives (the twinned log cards): the data folder's `logs`. */
import { expect, it } from 'vitest';
import { LOG_FOLDER_LABEL, logFolder } from './aboutView.ts';

it('the log folder is the data folder\u2019s logs, in its own separator', () => {
  expect(logFolder('C:\\Users\\someone\\.nakama')).toBe('C:\\Users\\someone\\.nakama\\logs');
  expect(logFolder('C:\\Users\\someone\\.nakama\\')).toBe('C:\\Users\\someone\\.nakama\\logs');
  expect(logFolder('/home/someone/.nakama')).toBe('/home/someone/.nakama/logs');
  expect(logFolder('')).toBe('');
  expect(LOG_FOLDER_LABEL).toBe('Log folder');
});
