import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PlaybackReporter } from "./reporter";

const api = vi.hoisted(() => ({
  reportPlaybackStart: vi.fn(), reportPlaybackStopped: vi.fn(), reportPlaybackProgress: vi.fn(),
  stopEncoding: vi.fn(), pingPlayback: vi.fn(),
}));
vi.mock("@/api/jellyfin", () => api);
const session = { itemId: "one", mediaSourceId: "source", playSessionId: "a", method: "Transcode" as const };
const reporter = () => new PlaybackReporter(() => ({ positionSeconds: 42, paused: false, volume: 1, muted: false, playbackRate: 1 }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  for (const fn of Object.values(api)) fn.mockReset().mockResolvedValue(undefined);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it("does not restore the progress timer after an immediate Back", async () => {
  let release!: () => void;
  api.reportPlaybackStart.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
  const r = reporter();
  const start = r.start(session);
  await r.stop();
  release();
  await start;
  expect(vi.getTimerCount()).toBe(0);
  expect(api.stopEncoding).toHaveBeenCalledExactlyOnceWith("a");
});

it("stops encoding independently and bounds the wait for a lost report", async () => {
  api.reportPlaybackStopped.mockReturnValueOnce(new Promise(() => {}));
  const r = reporter();
  await r.start(session);
  const stop = r.stop();
  expect(api.stopEncoding).toHaveBeenCalledExactlyOnceWith("a");
  await vi.advanceTimersByTimeAsync(1200);
  await stop;
  await r.stop();
  expect(api.stopEncoding).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("ignores an obsolete restart during a rapid quality change", async () => {
  const r = reporter();
  await r.start(session);
  const b = r.start({ ...session, playSessionId: "b" });
  await r.start({ ...session, playSessionId: "c" });
  await b;
  await r.stop();
  expect(api.reportPlaybackStart.mock.calls.map(([body]) => body.PlaySessionId)).toEqual(["a", "c"]);
  expect(api.stopEncoding.mock.calls).toEqual([["a"], ["c"]]);
  expect(vi.getTimerCount()).toBe(0);
});

it("survives rejected reports without tearing down Direct Play", async () => {
  api.reportPlaybackStart.mockRejectedValueOnce(Error("offline"));
  api.reportPlaybackStopped.mockRejectedValueOnce(Error("offline"));
  const r = reporter();
  await r.start({ ...session, method: "DirectPlay" });
  await r.stop();
  expect(api.stopEncoding).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
