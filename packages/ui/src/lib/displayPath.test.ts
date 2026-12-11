/** A path on screen: under the Nakama folder or the data folder it is said from there, else only its last segment. */
import { describe, expect, it } from 'vitest';
import { DATA_LABEL, HOME_LABEL, NAKAMA_FOLDER_LABEL, PATH_JOIN, displayPath } from './displayPath.ts';

// A home folder built from parts: no real name is ever written here.
const user = ['q', 'u', 'i', 'l', 'l'].join('');
const winHome = ['C:', 'Users', user].join('\\');
const posixHome = ['', 'home', user].join('/');

describe('displayPath, Windows separators', () => {
  const nakamaFolder = `${winHome}\\Documents\\Nakama`;
  const dataDir = `${winHome}\\.nakama`;

  it('a file in the Nakama folder is said from the Nakama folder', () => {
    expect(displayPath(`${nakamaFolder}\\nakama-memory.db`, { nakamaFolder, dataDir })).toBe(`${NAKAMA_FOLDER_LABEL}${PATH_JOIN}nakama-memory.db`);
  });

  it('a file in the data folder is said from the data folder, every folder on the way kept', () => {
    expect(displayPath(`${dataDir}\\knowledge\\nakama-memory.db`, { nakamaFolder, dataDir })).toBe(`${DATA_LABEL}${PATH_JOIN}knowledge${PATH_JOIN}nakama-memory.db`);
  });

  it('the drive letter and folder case do not matter on Windows, and mixed separators are one path', () => {
    expect(displayPath(`c:/users/${user.toUpperCase()}/Documents/NAKAMA/nakama-memory.db`, { nakamaFolder })).toBe(`${NAKAMA_FOLDER_LABEL}${PATH_JOIN}nakama-memory.db`);
  });

  it('the deepest base wins when one base holds the other', () => {
    const inner = `${dataDir}\\knowledge`;
    expect(displayPath(`${inner}\\nakama-memory.db`, { nakamaFolder: inner, dataDir })).toBe(`${NAKAMA_FOLDER_LABEL}${PATH_JOIN}nakama-memory.db`);
  });

  it('the base itself is its label alone', () => {
    expect(displayPath(`${dataDir}\\`, { dataDir })).toBe(DATA_LABEL);
  });

  it('anything else is its last segment only', () => {
    expect(displayPath(`${winHome}\\Elsewhere\\nakama-memory.db`, { nakamaFolder, dataDir })).toBe('nakama-memory.db');
    expect(displayPath(`D:\\Nakama-other\\nakama-memory.db`, { nakamaFolder: 'D:\\Nakama' })).toBe('nakama-memory.db');
  });

  it('a path that climbs out with .. is never said from a base', () => {
    expect(displayPath(`${nakamaFolder}\\..\\..\\secret.db`, { nakamaFolder })).toBe('secret.db');
  });
});

describe('displayPath, POSIX separators', () => {
  const nakamaFolder = `${posixHome}/Documents/Nakama`;
  const dataDir = `${posixHome}/.nakama`;

  it('the Nakama folder and the data folder', () => {
    expect(displayPath(`${nakamaFolder}/nakama-memory.db`, { nakamaFolder, dataDir })).toBe(`${NAKAMA_FOLDER_LABEL}${PATH_JOIN}nakama-memory.db`);
    expect(displayPath(`${dataDir}/knowledge/nakama-memory.db`, { nakamaFolder, dataDir })).toBe(`${DATA_LABEL}${PATH_JOIN}knowledge${PATH_JOIN}nakama-memory.db`);
  });

  it('case matters on POSIX', () => {
    expect(displayPath(`${posixHome}/documents/nakama/nakama-memory.db`, { nakamaFolder })).toBe('nakama-memory.db');
  });
});

describe('displayPath never shows the home folder', () => {
  it('before the bases have loaded, the shown path is the last segment', () => {
    for (const path of [`${winHome}\\Documents\\Nakama\\nakama-memory.db`, `${posixHome}/.nakama/knowledge/nakama-memory.db`]) {
      for (const bases of [{}, { nakamaFolder: null, dataDir: null }, { nakamaFolder: '', dataDir: '' }]) {
        const shown = displayPath(path, bases);
        expect(shown).toBe('nakama-memory.db');
        expect(shown).not.toContain(user);
      }
    }
  });

  // Fix round (review finding 2): a path that is only the home folder has no last segment but the name.
  it('the Windows home folder alone is a generic word', () => {
    expect(displayPath(winHome, {})).toBe(HOME_LABEL);
  });
  it('the Windows home folder with a trailing separator, either one', () => {
    expect(displayPath(`${winHome}\\`, {})).toBe(HOME_LABEL);
    expect(displayPath(`${winHome}/`, {})).toBe(HOME_LABEL);
  });
  it('the POSIX home folder alone, with or without a trailing slash, and the macOS one', () => {
    expect(displayPath(posixHome, {})).toBe(HOME_LABEL);
    expect(displayPath(`${posixHome}/`, {})).toBe(HOME_LABEL);
    expect(displayPath(['', 'Users', user].join('/'), {})).toBe(HOME_LABEL);
  });
  it('a file named after the user directly in the home folder never shows the name', () => {
    for (const path of [`${winHome}\\${user}`, `${posixHome}/${user}.txt`, `${winHome}\\${user.toUpperCase()}-notes.md`]) {
      const shown = displayPath(path, {});
      expect(shown.toLowerCase()).not.toContain(user);
      expect(shown).toBe(HOME_LABEL);
    }
  });
  it('another file directly in the home folder keeps its own name', () => {
    expect(displayPath(`${winHome}\\notes.md`, {})).toBe('notes.md');
  });

  it('an empty path shows nothing', () => {
    expect(displayPath('', {})).toBe('');
  });
});
