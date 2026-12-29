import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { getItems, updateUserData } from "@/api/jellyfin";
import { findDownload, saveOfflineProgress, selectAccount, syncOfflineProgress } from "./store";

vi.mock("@/api/jellyfin", async (importOriginal) => {
  const api = await importOriginal<typeof import("@/api/jellyfin")>();
  const user = { userId: "me" };
  return { ...api, client: () => user, getItems: vi.fn(), updateUserData: vi.fn() };
});
const account = { serverId: "a", userId: "me" };
const server = (position: number, date?: string) => ({
  Items: [{ Id: "f", Name: "Name", Type: "Movie", UserData: { PlaybackPositionTicks: position, LastPlayedDate: date } }],
  TotalRecordCount: 1,
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("navigator", { onLine: true });
  const data: Record<string, string> = {
    "argent.downloads.a-me": JSON.stringify([
      { id: "f", item: { Name: "Name", RunTimeTicks: 1000 }, state: "done", segments: [], position: 10, lastPlayed: "2026-03-01", dirty: true, played: false },
    ]),
  };
  vi.stubGlobal("localStorage", { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => (data[k] = v) });
  selectAccount(account);
});
afterEach(() => {
  selectAccount(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
describe("offline progress", () => {
  it("reads a newer session before sending an older one", async () => {
    vi.mocked(getItems).mockResolvedValue(server(80, "2026-03-02") as Awaited<ReturnType<typeof getItems>>);
    await syncOfflineProgress();
    expect(updateUserData).not.toHaveBeenCalled();
    expect(findDownload("f")).toMatchObject({ position: 80, dirty: false });
  });
  it("holds an ambiguous checkpoint for a choice", async () => {
    vi.mocked(getItems).mockResolvedValue(server(80) as Awaited<ReturnType<typeof getItems>>);
    await syncOfflineProgress();
    expect(updateUserData).not.toHaveBeenCalled();
    expect(findDownload("f")).toMatchObject({ position: 10, dirty: true, conflict: { position: 80 } });
  });
  it("does not clear progress edited during a slow write", async () => {
    vi.mocked(getItems).mockResolvedValue(server(10, "2025-01-01") as Awaited<ReturnType<typeof getItems>>);
    vi.mocked(updateUserData).mockImplementationOnce(async () => {
      saveOfflineProgress("f", 500);
      return {};
    });
    saveOfflineProgress("f", 200);
    await syncOfflineProgress();
    expect(findDownload("f")).toMatchObject({ position: 500, dirty: true });
    await vi.advanceTimersByTimeAsync(300);
    expect(vi.mocked(updateUserData).mock.calls.map((c) => c[1].PlaybackPositionTicks)).toEqual([200, 500]);
    expect(findDownload("f")?.dirty).toBe(false);
  });
  it("ignores an obsolete response after switching accounts", async () => {
    vi.mocked(getItems).mockImplementationOnce(async () => {
      selectAccount(null);
      return server(80, "2026-03-02") as Awaited<ReturnType<typeof getItems>>;
    });
    await syncOfflineProgress();
    expect(updateUserData).not.toHaveBeenCalled();
    selectAccount(account);
    expect(findDownload("f")?.position).toBe(10);
  });
  it("keeps local changes when the server is down", async () => {
    vi.mocked(getItems).mockRejectedValue(new Error("Unavailable"));
    await syncOfflineProgress();
    expect(findDownload("f")?.dirty).toBe(true);
  });
});
