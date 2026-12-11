import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './daemon.ts';

/** One display, as the desktop shell's `list_monitors` returns it (src-tauri/src/displays.rs). */
export interface Display {
  /** Stable id: the OS device name (or the position when the OS has none). */
  id: string;
  name: string;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  primary: boolean;
}

/** The real displays; empty outside the desktop app (a plain browser cannot list them). */
export async function listDisplays(): Promise<Display[]> {
  if (!isTauri()) return [];
  try {
    return await invoke<Display[]>('list_monitors');
  } catch {
    return [];
  }
}

/** The display the companion shows on: the saved one while it is connected, else the main one;
 *  null when nothing can be listed (the main display, by the OS's own choice). */
export function resolveDisplay(saved: string | null, displays: readonly Display[]): string | null {
  if (saved && displays.some((d) => d.id === saved)) return saved;
  return displays.find((d) => d.primary)?.id ?? displays[0]?.id ?? null;
}

export function displayLabel(display: Display, index: number): string {
  return `Display ${index + 1} (${display.width} × ${display.height})${display.primary ? ', main' : ''}`;
}
