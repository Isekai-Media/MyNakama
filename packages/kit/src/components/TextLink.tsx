import type { MouseEventHandler, ReactNode } from 'react';

/**
 * A link inside text. By default it moves to another screen of the app: the screen hands it the address and, when the
 * app routes in place, the click handler that does it; that address is always the app's own, never one from data.
 * `external` makes it a link out of the app (a help page, a platform's own page): a new tab, no referrer; the screen's
 * click handler may open it in the person's browser instead. Its address is a fixed one the app knows, never data.
 */
export function TextLink({ href, onClick, external = false, title, children }: {
  href: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  external?: boolean;
  /** The tooltip: what the link opens, or why the control it stands in for is not here. */
  title?: string;
  children: ReactNode;
}) {
  return (
    <a
      data-kit="text-link"
      href={href}
      onClick={onClick}
      title={title}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer' : undefined}
      className="inline-block text-body text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded-control"
    >
      {children}
    </a>
  );
}
