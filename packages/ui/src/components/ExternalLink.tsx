import type { MouseEvent, ReactNode } from 'react';
import { TextLink } from '@nakama/kit';
import { isTauri } from '../lib/daemon.ts';
import { openExternal } from '../lib/openLink.ts';

/**
 * A link to somewhere outside Nakama (streamer.bot, help, a platform's own page): the kit's external TextLink, always
 * a real link in a new tab with no referrer. In the desktop app a click opens the user's default browser instead (the
 * webview would otherwise do nothing with it); that opener is the shell's, which the kit cannot import.
 */
export function ExternalLink({ href, title, children }: { href: string; title?: string; children: ReactNode }) {
  const onClick = (e: Pick<MouseEvent, 'preventDefault'>) => {
    if (!isTauri()) return;
    e.preventDefault();
    void openExternal(href);
  };
  return <TextLink href={href} external title={title} onClick={onClick}>{children}</TextLink>;
}
