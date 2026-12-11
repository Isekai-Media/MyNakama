import { useEffect } from 'react';
import { handOver } from './bootScreen.ts';

/** Rendered beside the app: its effect runs after the app's first commit, and hands the window over from the logo. */
export function BootHandOver() {
  useEffect(() => { handOver(document); }, []);
  return null;
}
