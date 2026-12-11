/** Parent variables a persona CLI needs to locate its runtime, login and local files.
 * Everything else requires the streamer's explicit cli.env opt-in. */
export const PERSONA_ENV_ALLOWLIST = [
  'PATH', 'Path', // Executable lookup (Windows commonly uses Path).
  'PATHEXT', // Windows executable extensions.
  'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'windir', // Windows runtime/system directory.
  'COMSPEC', 'ComSpec', // Windows command processor for CLI shims.
  'HOME', 'USERPROFILE', // Unix/Windows home for stored CLI login.
  'HOMEDRIVE', 'HOMEPATH', // Windows home when USERPROFILE is unavailable.
  'APPDATA', 'LOCALAPPDATA', // Windows CLI configuration and cache locations.
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', // Unix CLI configuration and stored login.
  'XDG_CACHE_HOME', 'XDG_STATE_HOME', // Unix CLI cache and state locations.
  'TEMP', 'TMP', 'TMPDIR', // Windows/Unix temporary storage.
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', // Locale selection and text encoding.
  'TERM', 'COLORTERM', // PTY capabilities and color rendering.
  'TZ', // Local time formatting.
] as const;

const allowedNames = new Set<string>(PERSONA_ENV_ALLOWLIST);

export function buildPersonaEnv(
  parentEnv: NodeJS.ProcessEnv,
  cliEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const inherited = Object.fromEntries(
    Object.entries(parentEnv).filter(([name, value]) => allowedNames.has(name) && value !== undefined),
  );
  // Windows env names are case-insensitive: an explicit PATH must also replace Path.
  if (process.platform === 'win32') {
    const explicitNames = new Set(Object.keys(cliEnv).map((name) => name.toUpperCase()));
    for (const name of Object.keys(inherited)) {
      if (explicitNames.has(name.toUpperCase())) delete inherited[name];
    }
  }
  return { ...inherited, ...cliEnv };
}
