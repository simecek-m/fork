// Virtualized long lists: only visible rows are rendered.
import { useCallback, useEffect, useLayoutEffect, useState, type MutableRef } from 'preact/hooks';

export function useVirtual(ref: MutableRef<HTMLElement | null>, count: number, rowH: number, overscan = 8, topPad = 0) {
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    const onScroll = () => setScroll(el.scrollTop);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', onScroll);
    };
  }, [ref.current]);

  const first = Math.max(0, Math.floor((scroll - topPad) / rowH) - overscan);
  const last = Math.min(count, Math.ceil((scroll - topPad + height) / rowH) + overscan);

  /** Scrolls so that the row is visible (`center` = into the middle). */
  const scrollTo = useCallback(
    (i: number, center = false) => {
      const el = ref.current;
      if (!el) return;
      const top = topPad + i * rowH;
      if (center) {
        el.scrollTop = Math.max(0, top - el.clientHeight / 2 + rowH / 2);
      } else if (top < el.scrollTop + topPad) {
        el.scrollTop = top - topPad;
      } else if (top + rowH > el.scrollTop + el.clientHeight) {
        el.scrollTop = top + rowH - el.clientHeight + 8;
      }
    },
    [rowH, topPad],
  );

  return { first, last, scroll, height, scrollTo };
}

export function useRowHeight(): number {
  const read = () => parseInt(getComputedStyle(document.documentElement).getPropertyValue('--row-h')) || 40;
  const [h, setH] = useState(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setH(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-density'] });
    return () => mo.disconnect();
  }, []);
  return h;
}
