import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Icon, type IconName } from "@/components/Icon";
import { scrollBehavior } from "@/platform/motion";

export interface SettingsNavItem {
  id: string;
  label: string;
  icon: IconName;
  group: string;
  /** A count beside the item (news waiting in that section). */
  badge?: number;
}

const sectionId = (id: string) => `settings-${id}`;

/** The section a link points at (/profile?tab=settings#settings-top-10). */
export function sectionInHash(): string | undefined {
  const hash = decodeURIComponent(window.location.hash.slice(1));
  return hash.startsWith("settings-") ? hash.slice("settings-".length) : undefined;
}

// As wide as the menu beside the settings needs; keep in step with profile.css.
const NARROW = "(max-width: 860px)";
/** Phones and small windows: the menu is a strip, and one section shows at a time. */
export function useNarrowSettings(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(NARROW);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => window.matchMedia(NARROW).matches,
  );
}

/** The one section to show, or null for all of them, one under the other. */
export const ShownSection = createContext<string | null>(null);

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Leaves only the settings that mention every word typed. A section whose title matches keeps
 * all its rows. Returns how many rows are left. The rows are hidden where they stand: they come
 * from a dozen components, and each keeps its state while you search.
 */
export function useSettingsFilter(content: RefObject<HTMLElement | null>, query: string): number {
  const [left, setLeft] = useState(0);
  useLayoutEffect(() => {
    const root = content.current;
    if (!root) return;
    const words = plain(query).split(/\s+/).filter(Boolean);
    const has = (text: string) => words.every((w) => text.includes(w));
    const apply = () => {
      let n = 0;
      for (const section of root.querySelectorAll<HTMLElement>(".settings-section")) {
        const title = plain(section.querySelector(".settings-section__title")?.textContent ?? "");
        const rows = section.querySelectorAll<HTMLElement>(".settings-section__body > *");
        let kept = 0;
        for (const row of rows) {
          const keep = has(title) || has(`${title} ${plain(row.textContent ?? "")}`);
          row.toggleAttribute("data-filtered", !keep);
          if (keep) kept++;
        }
        section.toggleAttribute("data-filtered", !kept);
        n += kept;
      }
      setLeft(n);
    };
    apply();
    if (!words.length) return;
    // A switch can bring rows with it.
    const watch = new MutationObserver(apply);
    watch.observe(root, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [content, query]);
  return left;
}

/** One block of settings: an icon, a title, a line on where it applies, then its rows. */
export function SettingsSection({ id, icon, title, desc, children }: { id: string; icon: IconName; title: string; desc?: ReactNode; children: ReactNode }) {
  const only = useContext(ShownSection);
  return (
    <section id={sectionId(id)} className="settings-section" hidden={only !== null && only !== id} aria-labelledby={`${sectionId(id)}-title`}>
      <header className="settings-section__head">
        <span className="settings-section__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <div className="settings-section__heading">
          <h2 id={`${sectionId(id)}-title`} className="settings-section__title">
            {title}
          </h2>
          {desc && <p className="settings-section__desc">{desc}</p>}
        </div>
      </header>
      <div className="panel settings-section__body">{children}</div>
    </section>
  );
}

/**
 * The menu beside the settings. It follows your scrolling and jumps to a section when picked.
 * With `shown` (phones) it's a strip above the one section showing, and picks which.
 */
export function SettingsNav({ items, shown, onPick }: { items: SettingsNavItem[]; shown: string | null; onPick: (id: string) => void }) {
  const [scrolledTo, setActive] = useState(items[0]?.id ?? "");
  const active = shown ?? scrolledTo;
  const stripRef = useRef<HTMLElement>(null);
  // While a picked section scrolls into view, don't let the sections passed on the way light up.
  const jumping = useRef(0);

  useEffect(() => {
    if (shown !== null) return;
    const els = items.map((i) => document.getElementById(sectionId(i.id))).filter((e): e is HTMLElement => Boolean(e));
    if (!els.length) return;
    const update = () => {
      if (Date.now() < jumping.current) return;
      // The last section whose top has passed a line a little below the header.
      const line = window.innerHeight * 0.3;
      let current = els[0].id;
      for (const el of els) if (el.getBoundingClientRect().top <= line) current = el.id;
      // At the very bottom, the last sections may never reach the line.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = els[els.length - 1].id;
      setActive(current.replace(/^settings-/, ""));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [items, shown]);

  // A link straight to a section scrolls to it. A strip has already picked it.
  const single = shown !== null;
  useEffect(() => {
    const target = sectionInHash();
    if (!target || single) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(sectionId(target));
      if (!el) return;
      jumping.current = Date.now() + 700;
      setActive(target);
      el.scrollIntoView({ block: "start" });
    }, 60);
    return () => window.clearTimeout(t);
    // Only on arriving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the active item visible in the phone strip.
  useEffect(() => {
    const strip = stripRef.current;
    const link = strip?.querySelector<HTMLElement>(`[data-section="${active}"]`);
    if (!strip || !link || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: link.offsetLeft - strip.clientWidth / 2 + link.offsetWidth / 2, behavior: scrollBehavior() });
  }, [active]);

  const go = (id: string) => {
    // Shown (and out of a search) before it's scrolled to.
    flushSync(() => onPick(id));
    const el = document.getElementById(sectionId(id));
    if (!el) return;
    if (single) {
      // The new section starts under the strip, unless the strip hasn't reached the top yet.
      const strip = stripRef.current?.getBoundingClientRect();
      if (strip && el.getBoundingClientRect().top < strip.bottom) el.scrollIntoView({ behavior: "instant", block: "start" });
      return;
    }
    setActive(id);
    jumping.current = Date.now() + 700;
    el.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
  };

  const groups: { name: string; items: SettingsNavItem[] }[] = [];
  for (const item of items) {
    const g = groups.find((x) => x.name === item.group);
    if (g) g.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }

  return (
    <nav ref={stripRef} className="settings__nav" aria-label="Settings sections">
      {groups.map((g) => (
        <div key={g.name} className="settings__group">
          <span className="settings__group-label">{g.name}</span>
          {g.items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-section={item.id}
              className={`settings__link${active === item.id ? " is-active" : ""}`}
              aria-current={active === item.id ? (single ? "true" : "location") : undefined}
              onClick={() => go(item.id)}
            >
              <Icon name={item.icon} size={18} />
              <span>{item.label}</span>
              {item.badge ? (
                <span className="settings__badge" aria-label={`${item.badge} new`}>
                  {item.badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}
