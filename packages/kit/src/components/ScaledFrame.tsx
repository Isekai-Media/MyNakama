/** A page's own size, in CSS pixels (a browser source's width and height). */
export interface FramePage { width: number; height: number }

/** The room a page of `page` pixels takes when scaled to `width`, keeping its shape, and the scale it is drawn at. */
export function fitPage(page: FramePage, width: number): { room: FramePage; scale: number } {
  const scale = page.width > 0 ? width / page.width : 1;
  return { room: { width, height: Math.round(page.height * scale) }, scale };
}

/**
 * A live page shown at its own pixels and scaled down to a width: a stream overlay's preview, laid out exactly as the
 * OBS browser source of that size lays it out, then drawn smaller. Any size fits (a 16:9 stage, a full screen of any
 * shape) and keeps its shape. It is read only: it never takes the pointer, so nothing in the page can be pressed.
 */
export function ScaledFrame({ src, title, page, width }: { src: string; title: string; page: FramePage; width: number }) {
  const { room, scale } = fitPage(page, width);
  return (
    <span data-scaled-frame="" className="relative block shrink-0 overflow-hidden" style={{ width: room.width, height: room.height }}>
      <iframe
        src={src}
        title={title}
        width={page.width}
        height={page.height}
        className="absolute top-0 left-0 origin-top-left pointer-events-none border-0"
        style={{ width: page.width, height: page.height, transform: `scale(${scale})` }}
      />
    </span>
  );
}
