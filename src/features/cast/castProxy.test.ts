// server/cast-proxy.cjs over real HTTP, with a made-up Jellyfin and Cast engine.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error Node's own modules have no types in this project.
import { createServer } from "node:http";
// @ts-expect-error Node's own modules have no types in this project.
import { EventEmitter } from "node:events";
// @ts-expect-error Plain Node, without types.
import { createCastProxy } from "../../../server/cast-proxy.cjs";

const ANNA = "a".repeat(32);
const BEN = "b".repeat(32);
const cast = {
  events: new EventEmitter(),
  scan: vi.fn(() => [{ id: "tv", name: "Den", model: "Chromecast" }]),
  launch: vi.fn(async (id: string, appId: string) => ({ id, connected: true, appId })),
  send: vi.fn(async () => {}),
  volume: vi.fn(async () => {}),
  status: vi.fn(async (): Promise<unknown> => ({ id: "tv" })),
  stop: vi.fn(async () => {}),
};
let checks = 0;
const listen = (server: { listen: Function; address: () => { port: number } }) =>
  new Promise<string>((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
const jellyfin = createServer((req: { headers: Record<string, string> }, res: { writeHead: Function; end: Function }) => {
  checks++;
  const token = /Token="([^"]+)"/.exec(req.headers.authorization ?? "")?.[1];
  const id = token === ANNA ? "anna" : token === BEN ? "ben" : null;
  res.writeHead(id ? 200 : 401, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ Id: id }));
});
let web: { listen: Function; address: () => { port: number }; close: () => void };
let base = "";

const post = (name: string, body: unknown, token: string | null = ANNA) =>
  fetch(`${base}/cast/${name}`, { method: "POST", headers: token ? { "X-Argent-Token": token } : {}, body: JSON.stringify(body) });
const events = async (after: number, token = ANNA) => (await fetch(`${base}/cast/events?after=${after}`, { headers: { "X-Argent-Token": token } })).json();

beforeAll(async () => {
  const handle = createCastProxy({ cast, jellyfin: await listen(jellyfin), holdMs: 300 });
  web = createServer((req: unknown, res: { writeHead: Function }) => handle(req, res) || res.writeHead(404).end());
  base = await listen(web);
});
afterAll(() => {
  web.close();
  jellyfin.close();
});
beforeEach(() => vi.clearAllMocks());

describe("cast proxy", () => {
  it("answers only someone signed in to Jellyfin", async () => {
    expect((await post("scan", {}, null)).status).toBe(401);
    expect((await post("scan", {}, "c".repeat(32))).status).toBe(401);
    expect(cast.scan).not.toHaveBeenCalled();
    const r = await post("scan", {});
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ result: [{ id: "tv", name: "Den", model: "Chromecast" }] });
  });

  it("asks the server about a token once", async () => {
    await post("scan", {});
    const before = checks;
    await post("scan", {});
    expect(checks).toBe(before);
  });

  it("passes on what the desktop app would, and nothing else", async () => {
    expect((await post("launch", { id: "tv", appId: "F007D354" })).status).toBe(200);
    expect(cast.launch).toHaveBeenCalledWith("tv", "F007D354");
    expect((await post("send", { id: "tv", namespace: "urn:x-cast:com.connectsdk", payload: "{}", appId: "F007D354" })).status).toBe(200);
    expect((await post("send", { id: "tv", namespace: "urn:x-cast:com.google.cast.receiver", payload: "{}" })).status).toBe(400);
    expect((await post("launch", { id: "tv", appId: "../x" })).status).toBe(400);
    expect((await post("launch", { appId: "F007D354" })).status).toBe(400);
    expect((await post("toString", { id: "tv" })).status).toBe(404);
    expect((await fetch(`${base}/other`)).status).toBe(404);
    expect(cast.send).toHaveBeenCalledTimes(1);
    expect(cast.launch).toHaveBeenCalledTimes(1);
  });

  it("says why a device didn't do it", async () => {
    cast.status.mockRejectedValueOnce(new Error("That device isn't on the network"));
    const r = await post("status", { id: "tv" });
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "That device isn't on the network" });
  });

  it("holds an events request until something happens", async () => {
    const { next } = await events(-1);
    const held = events(next);
    await new Promise((r) => setTimeout(r, 50));
    cast.events.emit("devices", [{ id: "tv", name: "Den", model: "" }]);
    expect(await held).toEqual({ next: next + 1, events: [{ type: "devices", devices: [{ id: "tv", name: "Den", model: "" }] }] });
    // Nothing happened: an empty answer, and the page asks again.
    expect(await events(next + 1)).toEqual({ next: next + 1, events: [] });
  });

  it("starts over with a page from before a restart", async () => {
    const { next } = await events(-1);
    expect(await events(next + 500)).toEqual({ next, events: [] });
  });

  it("tells what someone watches to nobody else", async () => {
    await post("launch", { id: "tv", appId: "F007D354" }, ANNA);
    const { next } = await events(-1);
    cast.events.emit("message", { id: "tv", namespace: "urn:x-cast:com.connectsdk", data: "{}" });
    expect((await events(next, ANNA)).events).toHaveLength(1);
    expect((await events(next, BEN)).events).toHaveLength(0);
  });
});
