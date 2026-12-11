/** Types for check-ui.mjs, so the ui's tests can call the same rules the script runs. */
export interface Offence {
  line: number;
  what: string;
  rule: string;
}
export interface Problem extends Offence {
  file: string;
}
/** A file under packages/ui/src: its path there, and its source. */
export interface UiFile {
  rel: string;
  source: string;
}
export type FileKind = 'shell' | 'screen' | 'helper' | 'style';
export const SHELL: string[];
export const EXEMPT: Readonly<Record<string, string>>;
export const KIT_OWNED: string[];
export function checkSource(source: string, kind?: 'shell' | 'screen' | 'helper'): Offence[];
export function checkStyle(source: string): Offence[];
export function checkAdapter(source: string): Offence[];
export function checkShellColours(input: { dark: string; conf: Record<string, string>; html: string }): Problem[];
export function isCheckedFile(path: string): boolean;
export function kindOf(rel: string): FileKind;
export function offences(rel: string, source: string): Offence[];
export function checkFiles(files: readonly UiFile[], exempt?: Readonly<Record<string, string>>): Problem[];
export function uiFiles(): UiFile[];
export function checkUi(files?: readonly UiFile[]): Problem[];
export function format(problem: Problem): string;
