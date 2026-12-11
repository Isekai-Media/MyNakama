import type { ReactNode } from 'react';
import { PageHeader } from './PageHeader.tsx';

/**
 * A screen's frame: its one page header, then its blocks at the page rhythm (the page's padding, a gutter between
 * blocks). Every screen is exactly one Page, so no screen sets its own padding, and none has two headers or none.
 * The blocks are the screen's own: a banner, a grid of cards. `aside` is the header's right side.
 */
export function Page({ title, subtitle, aside, children }: {
  title: string;
  subtitle?: string;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div data-kit="page" className="flex flex-col gap-gutter p-4 lg:p-8 min-w-0">
      <PageHeader title={title} subtitle={subtitle} aside={aside} />
      {children}
    </div>
  );
}
