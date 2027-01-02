import { useLayoutEffect, useRef } from "react";

/** Keep deep-linked and restored selections visible without scrolling the page. */
export function useActiveStrip<T extends HTMLElement>(selection: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const updateEdges = () => {
      strip.toggleAttribute("data-before", strip.scrollLeft > 2);
      strip.toggleAttribute("data-after", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
    };
    const reveal = () => {
      const active = strip.querySelector<HTMLElement>(".is-active");
      if (active && strip.scrollWidth > strip.clientWidth) {
        const outer = strip.getBoundingClientRect();
        const item = active.getBoundingClientRect();
        if (item.left < outer.left + 12 || item.right > outer.right - 12) {
          strip.scrollLeft += item.left - outer.left + (item.width - outer.width) / 2;
        }
      }
      updateEdges();
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    for (const child of strip.children) observer.observe(child);
    strip.addEventListener("scroll", updateEdges);
    reveal();
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", updateEdges);
    };
  }, [selection]);
  return ref;
}
