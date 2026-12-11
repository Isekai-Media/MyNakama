import { describe, it, expect, vi, beforeEach } from 'vitest';
import { join } from 'node:path';
import { resolveCodex } from './resolve.js';
const mocks = vi.hoisted(() => ({ which: vi.fn(), access: vi.fn(), realpath: vi.fn(), readdir: vi.fn() }));
vi.mock('which', () => ({ default: mocks.which }));
vi.mock('node:fs/promises', () => ({ access: mocks.access, realpath: mocks.realpath, readdir: mocks.readdir }));
beforeEach(() => { vi.clearAllMocks(); mocks.which.mockResolvedValue(null); mocks.readdir.mockResolvedValue([]); mocks.access.mockRejectedValue(Error('ENOENT')); mocks.realpath.mockImplementation(async p => p); });
describe('Codex executable discovery', () => {
  it('a bare name runs the newest copy that starts, not the PATH-first one', async () => {
    const versions: Record<string, string | null> = { '/npm/codex.exe': 'codex-cli 0.172.0', '/programs/codex.exe': 'codex-cli 0.175.0' };
    expect(await resolveCodex('codex', { candidates: async () => Object.keys(versions), probe: async p => versions[p] ?? null }))
      .toBe('/programs/codex.exe');
  });
  it('an explicit native path is that file', async () => {
    mocks.which.mockResolvedValue('/tools/codex.exe');
    expect(await resolveCodex('/tools/codex.exe')).toBe('/tools/codex.exe');
  });
  it('resolves an explicit npm shim to its native binary without executing the shim', async () => {
    const root = join(process.cwd(), 'fixture-npm');
    mocks.which.mockResolvedValue(join(root, 'codex.cmd'));
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const triple = arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
    const native = join(root, 'node_modules/@openai/codex/node_modules/@openai', `codex-win32-${arch}`, 'vendor', triple, 'bin/codex.exe');
    mocks.access.mockImplementation(async p => { if (p !== native) throw Error('ENOENT'); });
    expect(await resolveCodex(join(root, 'codex.cmd'))).toBe(native);
  });
  it('reports absence when no copy is found anywhere', async () => {
    expect(await resolveCodex('codex', { candidates: async () => [], probe: async () => null })).toBeNull();
    expect(await resolveCodex('/gone/codex.exe')).toBeNull();
  });
});
