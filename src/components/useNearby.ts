import { useEffect, useRef, useState } from "react";

// One observer for lazy artwork and offscreen requests, rather than one per poster.
const activate = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;
export function useNearby<T extends HTMLElement>(enabled = true) {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const target = ref.current;
    if (!target || !enabled || near) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) activate.get(entry.target)?.();
    }, { rootMargin: "400px" });
    activate.set(target, () => setNear(true));
    observer.observe(target);
    return () => {
      observer?.unobserve(target);
      activate.delete(target);
    };
  }, [enabled, near]);
  return { ref, near };
}
