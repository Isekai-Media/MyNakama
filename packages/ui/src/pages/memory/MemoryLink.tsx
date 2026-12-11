import { useHref, useInRouterContext, useLinkClickHandler } from 'react-router-dom';
import { TextLink } from '@nakama/kit';
import { MEMORY_PATH, MEMORY_SECTION_LABEL } from './label.ts';

export const MEMORY_LINK_TEXT = `Open ${MEMORY_SECTION_LABEL}: everything said, saved`;

/** Inside the app's router: the link moves in place. */
function RoutedLink() {
  const href = useHref(MEMORY_PATH);
  const onClick = useLinkClickHandler<HTMLAnchorElement>(MEMORY_PATH);
  return <TextLink href={href} onClick={onClick}>{MEMORY_LINK_TEXT}</TextLink>;
}

/** The one way from the Streamer section into Memory. Its address is a constant, never anything from a line. */
export function MemoryLink() {
  return useInRouterContext() ? <RoutedLink /> : <TextLink href={MEMORY_PATH}>{MEMORY_LINK_TEXT}</TextLink>;
}
