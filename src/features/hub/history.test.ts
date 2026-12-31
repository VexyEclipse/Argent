import { afterEach, expect, it, vi } from "vitest";
import { readSessions, saveSessions } from "./history";

vi.mock("@/auth/AuthProvider", () => ({}));
afterEach(() => vi.unstubAllGlobals());

it("recovers a playback checkpoint without double counting and retires it only on a successful save", () => {
  const values = new Map([
    ["sessions", '[{"at":7,"seconds":10},{"at":5,"seconds":120}]'],
    ["sessions.playing", '{"at":7,"seconds":30}'],
  ]);
  const setItem = vi.fn((k: string, value: string) => values.set(k, value));
  vi.stubGlobal("localStorage", { getItem: values.get.bind(values), setItem, removeItem: values.delete.bind(values) });
  const rows = readSessions("sessions");
  expect(rows.map(r => r.seconds)).toEqual([30, 120]);
  setItem.mockImplementationOnce(() => { throw Error("quota"); });
  expect(saveSessions("sessions", rows)).toBe(false);
  expect(readSessions("sessions")).toEqual(rows);
  expect(saveSessions("sessions", rows)).toBe(true);
  expect(values.has("sessions.playing")).toBe(false);
  expect(readSessions("sessions")).toEqual(rows);
});
