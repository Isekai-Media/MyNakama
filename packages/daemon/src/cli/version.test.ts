import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({ resolve: vi.fn(), execute: vi.fn() }));
vi.mock('./resolve.js', () => ({ resolveSpawn: harness.resolve }));
vi.mock('node:child_process', () => ({ execFile: harness.execute }));
import { readCliVersion, CLI_VERSION_ARGUMENT, CLI_VERSION_TIMEOUT_MS, CLI_VERSION_MAX_BYTES } from './version.js';

beforeEach(() => {
  harness.resolve.mockReset().mockResolvedValue({ command: '/fixture/cli', args: ['--version'], requested: 'fixture-cli' });
  harness.execute.mockReset().mockImplementation((_command, _args, _options, callback) => {
    callback(null, '2.1.287 (Fixture CLI)\n', '');
  });
});

describe('CLI version identity', () => {
  it('resolves the configured command and bounds its version-only execution', async () => {
    expect(await readCliVersion('fixture-cli')).toBe('2.1.287 (Fixture CLI)');
    expect(harness.resolve).toHaveBeenCalledWith('fixture-cli', [CLI_VERSION_ARGUMENT]);
    expect(harness.execute).toHaveBeenCalledWith('/fixture/cli', ['--version'], expect.objectContaining({
      timeout: CLI_VERSION_TIMEOUT_MS, maxBuffer: CLI_VERSION_MAX_BYTES, windowsHide: true,
      encoding: 'utf8', shell: false,
    }), expect.any(Function));
  });

  it('preserves the resolver Windows shim arguments without introducing a shell', async () => {
    harness.resolve.mockResolvedValue({ command: 'fixture-cmd.exe', args: ['/c', 'fixture-cli.cmd', '--version'] });
    await readCliVersion('fixture-cli');
    expect(harness.execute).toHaveBeenCalledWith('fixture-cmd.exe', ['/c', 'fixture-cli.cmd', '--version'], expect.objectContaining({ shell: false }), expect.any(Function));
  });

  it.each(['', '   ', 'please log in', '2.1.287\nUnexpected second line', 'version 2', '\u001b[31m2.1.287'])('treats invalid output as unknown: %j', async output => {
    harness.execute.mockImplementation((_command, _args, _options, callback) => callback(null, output, ''));
    expect(await readCliVersion('fixture-cli')).toBeNull();
  });

  it('treats resolution failure as unknown without executing', async () => {
    harness.resolve.mockRejectedValue(new Error('not found'));
    expect(await readCliVersion('missing')).toBeNull();
    expect(harness.execute).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'maxBuffer exceeded', 'exit 1'])('never proves stdout from a failed command: %s', async message => {
    harness.execute.mockImplementation((_command, _args, _options, callback) => callback(new Error(message), '2.1.287', ''));
    expect(await readCliVersion('fixture-cli')).toBeNull();
  });

  it('treats stderr diagnostics as unknown', async () => {
    harness.execute.mockImplementation((_command, _args, _options, callback) => callback(null, '2.1.287', 'warning: update failed'));
    expect(await readCliVersion('fixture-cli')).toBeNull();
  });
});
