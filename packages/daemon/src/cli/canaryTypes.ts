export type { CanaryStatus } from '@nakama/contracts/cli';

export const CLI_UNPROVEN = 'cli_unproven';
export interface CliSession {
  readonly id: string;
  readonly command: string;
  readonly version: string | null;
}

