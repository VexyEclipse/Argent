// Playing on a Chromecast through Jellyfin's own Cast receiver app. Argent launches the
// receiver on the device and hands it the server address and this user's token; the
// receiver then asks the server for the stream (with its own device profile) and reports
// playback as a session of its own, so resume points and the server dashboard stay right.
// Controls go to the receiver over the Cast channel: it has no websocket, so the server's
// remote-control commands can't reach it.

import { useEffect, useState } from "react";
import type { BaseItem, PublicSystemInfo } from "@/api/types";
import { client, getMe, getPublicInfo } from "@/api/jellyfin";
import { showToast } from "@/components/Toast";
import { logEvent } from "@/features/diagnostics/log";
import type { TogetherState } from "@/features/together/store";
import { castsThroughWeb, loadCastBridge, useCastBridge, type CastBridge, type CastDevice } from "./bridge";
import { addressForTv, needsTvAddress, receiverProblem } from "./logic";

/** Jellyfin's stable receiver, used when the server doesn't name one for the user. */
const DEFAULT_RECEIVER = "F007D354";
export const RECEIVER_NAMESPACE = "urn:x-cast:com.connectsdk";
/** The client name the receiver reports to the server. */
export const RECEIVER_CLIENT = "Chromecast";

let receiverId: Promise<string> | null = null;

/** The receiver app the server's user settings name (Jellyfin 10.9+), else the stable one. */
export function receiverAppId(): Promise<string> {
  receiverId ??= getMe(client())
    .then((me) => (me.Configuration as { CastReceiverId?: string } | undefined)?.CastReceiverId || DEFAULT_RECEIVER)
    .catch(() => DEFAULT_RECEIVER);
  return receiverId;
}

/** The device id the receiver registers with the server (it derives it from its name). */
export function receiverDeviceId(name: string) {
  try {
    return btoa(name.replace(/[^\w\s]/gi, ""));
  } catch {
    return "";
  }
}

const publicInfo = new Map<string, Promise<PublicSystemInfo | null>>();
const serverInfo = () => {
  const c = client();
  if (!publicInfo.has(c.serverUrl))
    publicInfo.set(
      c.serverUrl,
      getPublicInfo(c).catch(() => null),
    );
  return publicInfo.get(c.serverUrl)!;
};

async function bridgeOrThrow(): Promise<CastBridge> {
  const bridge = await loadCastBridge();
  if (!bridge) throw new Error("Casting isn't available here");
  return bridge;
}

/** The server as the TV reaches it: never localhost, which would be the TV itself. */
async function serverAddressForTv(bridge: CastBridge, deviceId: string) {
  const { serverUrl } = client();
  if (!needsTvAddress(serverUrl)) return serverUrl;
  const [info, status] = await Promise.all([serverInfo(), bridge.status(deviceId).catch(() => null)]);
  return addressForTv(serverUrl, {
    castAddress: status?.address,
    localAddress: info?.LocalAddress,
    pageHost: castsThroughWeb ? window.location.hostname : undefined,
  });
}

let watching: { id: string; off: () => void } | null = null;

/**
 * Says so when something goes wrong on device, until another is chosen. Started before
 * anything is sent: a TV can refuse faster than the next page opens.
 */
export function watchCast(bridge: CastBridge, device: Pick<CastDevice, "id" | "name">) {
  if (watching?.id === device.id) return;
  stopWatchingCast();
  const off = bridge.onMessage((m) => {
    if (m.id !== device.id || m.namespace !== RECEIVER_NAMESPACE) return;
    const problem = receiverProblem(device.name, m.data);
    if (!problem) return;
    logEvent("cast", problem, "error");
    showToast(problem);
  });
  watching = { id: device.id, off };
}

export function stopWatchingCast() {
  watching?.off();
  watching = null;
}

export type ReceiverCommand =
  | "Identify"
  | "PlayNow"
  | "Pause"
  | "Unpause"
  | "PlayPause"
  | "Stop"
  | "Seek"
  | "NextTrack"
  | "PreviousTrack"
  | "SetAudioStreamIndex"
  | "SetSubtitleStreamIndex";

/** Sends a command to the receiver on device, with what it needs to reach the server. */
export async function castCommand(device: Pick<CastDevice, "id" | "name">, command: ReceiverCommand, options: Record<string, unknown> = {}) {
  const bridge = await bridgeOrThrow();
  const c = client();
  const [appId, info, serverAddress] = await Promise.all([receiverAppId(), serverInfo(), serverAddressForTv(bridge, device.id)]);
  const message = {
    command,
    options,
    userId: c.userId,
    deviceId: c.deviceId,
    accessToken: c.accessToken,
    serverAddress,
    serverId: info?.Id,
    serverVersion: info?.Version,
    receiverName: device.name,
  };
  await bridge.send(device.id, RECEIVER_NAMESPACE, JSON.stringify(message), appId);
  return serverAddress;
}

/** Starts the receiver on device (its waiting screen shows), or joins it if it's running. */
export async function castConnect(device: Pick<CastDevice, "id" | "name">) {
  const bridge = await bridgeOrThrow();
  watchCast(bridge, device);
  await bridge.launch(device.id, await receiverAppId());
  await castCommand(device, "Identify");
  logEvent("cast", `Connected to ${device.name}`);
}

/** What was last sent to each device, until it plays: when, and the server address it was given. */
const sent = new Map<string, { at: number; address: string; item: string; startTicks: number; server: string; owner: string | null }>();
export function getCastAttempt(id: string) {
  const a = sent.get(id);
  return a && a.owner === client().userId && a.server === client().serverUrl ? a : undefined;
}

/** How Play buttons know device (see TogetherState.target). */
export const castTarget = (device: Pick<CastDevice, "id" | "name">): NonNullable<TogetherState["target"]> => ({
  Id: "",
  DeviceId: receiverDeviceId(device.name),
  DeviceName: device.name,
  Client: RECEIVER_CLIENT,
  CastId: device.id,
});

export interface CastFrom {
  startTicks: number;
  mediaSourceId?: string;
  /** Tracks count within a version, so they need mediaSourceId. */
  audioIndex?: number;
  /** -1 for none. */
  subtitleIndex?: number;
}

/** Plays item on device. */
export async function castPlay(device: Pick<CastDevice, "id" | "name">, item: BaseItem, { startTicks, mediaSourceId, audioIndex, subtitleIndex }: CastFrom) {
  const bridge = await bridgeOrThrow();
  watchCast(bridge, device);
  await bridge.launch(device.id, await receiverAppId());
  logEvent("cast", "Receiver launched. Sending playback request.");
  const address = await castCommand(device, "PlayNow", {
    items: [{ Id: item.Id, ServerId: item.ServerId, Name: item.Name, Type: item.Type, MediaType: item.MediaType ?? "Video", IsFolder: false }],
    startPositionTicks: startTicks,
    ...(mediaSourceId ? { mediaSourceId, audioStreamIndex: audioIndex, subtitleStreamIndex: subtitleIndex } : {}),
  });
  sent.set(device.id, { at: Date.now(), address, item: item.Id, startTicks: startTicks ?? 0, owner: client().userId, server: client().serverUrl });
  logEvent("cast", `Sent ${item.Id} to ${device.name}`);
}

/** Closes the receiver on device. */
export async function castDisconnect(device: Pick<CastDevice, "id" | "name">) {
  sent.delete(device.id);
  stopWatchingCast();
  await (await loadCastBridge())?.stop(device.id);
  logEvent("cast", `Disconnected from ${device.name}`);
}

/** Slow to start: a server that has to convert a film can take this long. */
const STALLED_MS = 30_000;

/**
 * The server address given to a device that was sent something and still isn't playing.
 * Nothing says so when a TV can't reach the server: its receiver just waits.
 */
export function useCastStalled(deviceId: string | undefined, playing: boolean): string | null {
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => {
    setAddress(null);
    if (!deviceId) return;
    if (playing) sent.delete(deviceId);
    const last = getCastAttempt(deviceId);
    if (!last) return;
    const timer = window.setTimeout(() => setAddress(last.address), Math.max(0, last.at + STALLED_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [deviceId, playing]);
  return address;
}

/** Cast devices on the network, kept current while mounted. Empty where Cast isn't available. */
export function useCastDevices(): CastDevice[] {
  const [devices, setDevices] = useState<CastDevice[]>([]);
  const bridge = useCastBridge();
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const scan = () => {
      if (document.hidden || document.documentElement.hasAttribute("data-in-tray")) return;
      bridge
        .scan()
        .then((d) => live && setDevices(d))
        .catch(() => {});
    };
    scan();
    document.addEventListener("visibilitychange", scan);
    // A scan runs for a minute; keep it going while the list is on screen.
    const timer = window.setInterval(scan, 45_000);
    const off = bridge.onDevices((d) => live && setDevices(d));
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", scan);
      off();
    };
  }, [bridge]);
  return devices;
}
