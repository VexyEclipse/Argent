import { LeavingContext } from "./Lingers";
import { useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Escape transformed cards and isolated heroes. Only the top layer receives input. */
export function ModalPortal({ children }: { children: ReactNode }) {
  const leaving = useContext(LeavingContext);
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const current = layer.current!;
    const previous = current.previousElementSibling;
    const background = previous instanceof HTMLElement && previous.hasAttribute("data-modal-layer")
      ? previous : document.getElementById("root");
    const trigger = document.activeElement;
    const inert = background?.inert;
    const overflow = document.body.style.overflow;
    if (background) background.inert = true;
    document.body.style.overflow = "hidden";
    return () => {
      if (background) background.inert = !!inert;
      document.body.style.overflow = overflow;
      if (trigger instanceof HTMLElement && trigger.isConnected &&
          (document.activeElement === document.body || current.contains(document.activeElement))) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);
  return createPortal(<div data-modal-layer ref={layer} className="lingers" data-leaving={leaving || undefined}>{children}</div>, document.body);
}
