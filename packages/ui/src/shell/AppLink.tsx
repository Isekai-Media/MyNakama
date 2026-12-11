import type { ReactNode } from 'react';
import { useHref, useLinkClickHandler } from 'react-router-dom';
import { TextLink } from '@nakama/kit';

/** A link to another screen of the app, moving in place: the kit's TextLink with the router's address and press.
 *  The address is always one of the app's own routes, never one from data. */
export function AppLink({ to, children }: { to: string; children: ReactNode }) {
  const href = useHref(to);
  const onClick = useLinkClickHandler<HTMLAnchorElement>(to);
  return <TextLink href={href} onClick={onClick}>{children}</TextLink>;
}
