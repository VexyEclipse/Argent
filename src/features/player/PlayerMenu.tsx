import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Icon } from "@/components/Icon";

/**
 * A panel over the player: focus starts on its current choice (else its first button), and a
 * press anywhere else closes it. Set up once per panel: the player renders several times a
 * second while it plays, and focus must stay where the viewer moved it.
 */
export function useMenuPanel(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const root = ref.current;
    const buttons = [...(root?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])].filter((b) => b.getClientRects().length > 0);
    (root?.querySelector<HTMLElement>("[aria-checked='true'][role='radio']") ?? buttons[0])?.focus();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest(".pc__menu-trigger")) close.current();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [ref]);
}

export interface MenuOption<T> {
  value: T;
  label: string;
  detail?: string;
}

interface Props<T> {
  title: string;
  options: MenuOption<T>[];
  value: T;
  onChange: (value: T) => void;
  onClose: () => void;
  footer?: ReactNode;
  className?: string;
}

export function PlayerMenu<T extends string | number>({ title, options, value, onChange, onClose, footer, className = "" }: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuPanel(ref, onClose);

  return (
    <div className={`pmenu ${className}`} ref={ref} role="dialog" aria-label={title} data-nav-trap>
      <div className="pmenu__title">{title}</div>
      <div className="pmenu__list" role="radiogroup" aria-label={title}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            role="radio"
            aria-checked={o.value === value}
            className={`pmenu__item ${o.value === value ? "is-active" : ""}`}
            onClick={() => onChange(o.value)}
          >
            <span className="pmenu__check">{o.value === value && <Icon name="check" size={16} />}</span>
            <span className="pmenu__label">
              {o.label}
              {o.detail && <span className="pmenu__detail">{o.detail}</span>}
            </span>
          </button>
        ))}
      </div>
      {footer && <div className="pmenu__footer">{footer}</div>}
    </div>
  );
}
