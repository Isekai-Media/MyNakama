import { expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { CLI_ADAPTERS } from '@nakama/contracts/cli';
import { CLI_PRESETS, CliPicker, COMPANION_OVERRIDE_HINT } from './CliPicker.tsx';

function elements(node: any): ReactElement<any>[] {
  return Array.isArray(node) ? node.flatMap(elements) : node && typeof node === 'object' ? [node, ...elements(node.props?.children)] : [];
}

it('takes its CLI presets from the companion-CLI registry, so Gemini is `gemini`', () => {
  const named = CLI_PRESETS.filter((p) => p.id !== 'custom');
  expect(named.map((p) => [p.id, p.command])).toEqual(CLI_ADAPTERS.map((a) => [a.id, a.command]));
  expect(CLI_PRESETS.find((p) => p.id === 'gemini')!.command).toBe('gemini');
  expect(CLI_PRESETS.some((p) => p.command === 'agy')).toBe(false);
  expect(CLI_PRESETS.at(-1)!.id).toBe('custom');
});

it('says a companion brain chosen in Settings overrides this command and model', () => {
  expect(COMPANION_OVERRIDE_HINT).toMatch(/Settings/);
  expect(COMPANION_OVERRIDE_HINT).toMatch(/overrides/);
  const tree = elements(CliPicker({ command: 'claude', args: [], onChange: () => undefined }));
  expect(tree.some((n) => n.props?.children === COMPANION_OVERRIDE_HINT)).toBe(true);
});
