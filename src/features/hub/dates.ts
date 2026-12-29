export function dayKey(day: Date) {
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
}
export function localDay(value?: string) {
  if (!value) return undefined;
  const day = new Date(value.length === 10 ? value + "T12:00:00" : value);
  return Number.isFinite(day.getTime()) ? dayKey(day) : undefined;
}
export function calendarDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0, 12);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 7 * Math.ceil((offset + last.getDate()) / 7) }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + i, 12));
}
