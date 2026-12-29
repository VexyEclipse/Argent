export type Inventory = Record<string, number[]>;

export function readInventory(value: unknown): Inventory | undefined {
  if (!value || typeof value !== "object") return;
  const out: Inventory = {};
  for (const [season, nums] of Object.entries(value))
    if (/^\d+$/.test(season) && Array.isArray(nums)) out[season] = nums.filter((n) => Number.isSafeInteger(n) && n >= 0);
  return out;
}
export function unionInventory(a?: Inventory, b?: Inventory) {
  const out: Inventory = {};
  for (const k of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
    out[k] = Array.from(new Set([...(a?.[k] ?? []), ...(b?.[k] ?? [])])).sort((x, y) => x - y);
  }
  return out;
}
export function gaps(now?: Inventory, prior?: Inventory) {
  const lost: string[] = [],
    possible: string[] = [];
  let known = 0,
    held = 0;
  for (const [s, nums] of Object.entries(unionInventory(now, prior))) {
    const have = new Set(now?.[s]);
    held += have.size;
    known += nums.length;
    const label = (n: number) => "S" + s + " E" + String(n).padStart(2, "0");
    for (const n of nums) if (!have.has(n)) lost.push(label(n));
    // Specials and the edges of an absolute-numbered season need an authoritative list.
    for (let i = 1; s !== "0" && i < nums.length; i++) {
      const start = nums[i - 1] + 1,
        end = nums[i] - 1;
      if (end < start || end - start > 500) continue;
      known += end - start + 1;
      possible.push(label(start) + (end > start ? "–" + end : ""));
    }
  }
  return { lost, possible, percent: known ? Math.floor((100 * held) / known) : undefined };
}
export function inventoryLabel(e: { inventory?: Inventory; prior?: Inventory }) {
  const { lost, possible, percent } = gaps(e.inventory, e.prior);
  return [
    lost.length && "Missing " + lost.join(", "),
    possible.length && "Check " + possible.join(", "),
    percent !== undefined && percent + "% of known episodes",
  ]
    .filter(Boolean)
    .join(" · ");
}
