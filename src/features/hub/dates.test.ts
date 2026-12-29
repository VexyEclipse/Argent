import { expect, it } from "vitest";
import { calendarDays, dayKey, localDay } from "./dates";

it("keeps catalogue dates on the supplied day and converts timed events to local days", () => {
  expect(localDay("2028-02-29")).toBe("2028-02-29");
  const local = new Date(2028, 1, 29, 0, 10);
  expect(localDay(local.toISOString())).toBe(dayKey(local));
  expect(localDay("undated")).toBeUndefined();
  expect(localDay()).toBeUndefined();
});
it("lays out complete Monday to Sunday weeks including leap days and year boundaries", () => {
  for (let year = 2025; year <= 2028; year++)
    for (let month = 0; month < 12; month++) {
      const days = calendarDays(new Date(year, month, 17));
      expect(days[0].getDay()).toBe(1);
      expect(days.length % 7).toBe(0);
      expect(days[days.length - 1].getDay()).toBe(0);
      expect(new Set(days.map(dayKey)).size).toBe(days.length);
      expect(days.filter((d) => d.getMonth() === month)).toHaveLength(new Date(year, month + 1, 0).getDate());
    }
});
