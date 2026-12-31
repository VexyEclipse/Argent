// Cast from a browser, by way of the computer that serves the page: server/cast-proxy.cjs
// there finds the devices and talks to them. News comes from a request it holds open until
// something happens, asked only while something on the page is listening.

import { client } from "@/api/jellyfin";
import type { CastBridge, CastDevice, CastMessage, CastStatus } from "./bridge";

export type WebCastEvent = { type: "devices"; devices: CastDevice[] } | { type: "message"; message: CastMessage } | { type: "status"; status: CastStatus };

const RETRY_MS = 3000;

async function ask<T>(path: string, init: RequestInit): Promise<T> {
  const r = await fetch(`${import.meta.env.BASE_URL}cast/${path}`, {
    ...init,
    headers: { "X-Argent-Token": client().accessToken ?? "", ...(init.body ? { "Content-Type": "application/json" } : {}) },
    cache: "no-store",
  });
  // A web server without the /cast rule answers with Argent's own page.
  if (!/json/.test(r.headers.get("Content-Type") ?? "")) throw new Error("This web server can't cast");
  const body = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(body.error || "The device didn't respond");
  return body;
}

export function fromWeb(): CastBridge {
  const listeners = new Set<(e: WebCastEvent) => void>();
  let asking: AbortController | null = null;
  /** Settles once events are being followed, so none that a request causes is missed. */
  let following: Promise<void> = Promise.resolve();

  async function listen(stop: AbortController, started: () => void) {
    let after = -1;
    let delay = RETRY_MS;
    while (!stop.signal.aborted) {
      try {
        const { next, events } = await ask<{ next: number; events: WebCastEvent[] }>(`events?after=${after}`, { signal: stop.signal });
        delay = RETRY_MS;
        after = next;
        if (!stop.signal.aborted) for (const e of events) listeners.forEach((fn) => fn(e));
      } catch {
        // The phone slept, or the computer is off: asked again until nobody listens.
        started();
        if (!stop.signal.aborted) await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(30_000, delay * 2);
      }
      started();
    }
  }

  function on(fn: (e: WebCastEvent) => void) {
    listeners.add(fn);
    if (!asking) {
      const stop = new AbortController();
      asking = stop;
      following = new Promise((started) => void listen(stop, started));
    }
    return () => {
      listeners.delete(fn);
      if (listeners.size) return;
      asking?.abort();
      asking = null;
    };
  }

  async function act<T>(name: string, body: Record<string, unknown> = {}) {
    await following;
    return (await ask<{ result: T }>(name, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) })).result;
  }

  return {
    scan: () => act("scan"),
    launch: (id, appId) => act("launch", { id, appId }),
    send: (id, namespace, payload, appId) => act("send", { id, namespace, payload, appId }),
    volume: (id, volume) => act("volume", { id, volume }),
    status: (id) => act("status", { id }),
    stop: (id) => act("stop", { id }),
    onDevices: (fn) => on((e) => e.type === "devices" && fn(e.devices)),
    onMessage: (fn) => on((e) => e.type === "message" && fn(e.message)),
    onStatus: (fn) => on((e) => e.type === "status" && fn(e.status)),
  };
}
