// The bridge between the web app and the desktop shell. The page gets a small, fixed
// API on window.argentDesktop and never touches Electron or Node directly.

const { contextBridge, ipcRenderer } = require("electron");

ipcRenderer.on("app:background", (_event, hidden) => {
  document.documentElement?.toggleAttribute("data-in-tray", Boolean(hidden));
  document.dispatchEvent(new Event("visibilitychange"));
});

function subscribe(channel, fn) {
  const handler = (_event, value) => fn(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("argentDesktop", {
  /** { version, settings, update } */
  getInfo: () => ipcRenderer.invoke("app:info"),
  setSetting: (key, value) => ipcRenderer.invoke("settings:set", key, value),
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  /** Closes and reopens Argent (for settings read at startup). */
  relaunch: () => ipcRenderer.invoke("app:relaunch"),
  onUpdateStatus: (fn) => subscribe("update:status", fn),
  /** Brings the window forward (e.g. when a notification is clicked). */
  showWindow: () => ipcRenderer.invoke("app:show"),
  /** Saves a file from the server through the Save dialog. */
  download: (url) => ipcRenderer.invoke("download", url),
  /** What's playing, for the tray; null when playback ends. */
  setNowPlaying: (info) => ipcRenderer.send("now-playing", info),
  /** "toggle" | "pause" | "next" | "previous", from the tray menu and window. */
  onPlayerCommand: (fn) => subscribe("player:command", fn),
  /** Plays in mpv; resolves with the result when mpv closes. */
  playExternal: (request) => ipcRenderer.invoke("mpv:play", request),
  /** mpv's position, pause and track changes while it plays. */
  onExternalState: (fn) => subscribe("mpv:state", fn),
  /** Remote control, tray and Stop for mpv. */
  controlExternal: (command) => ipcRenderer.send("mpv:control", command),
  /** Lets the viewer pick mpv.exe; resolves to the app info. */
  chooseMpv: () => ipcRenderer.invoke("mpv:choose"),
  /** Shows a file (or opens a folder) of the server's in File Explorer: "shown" | "folder" | "missing" | "invalid". */
  showInFolder: (path) => ipcRenderer.invoke("file:show", path),
  /** Asks Jellyseerr; resolves to { status, body }, and rejects when it can't be reached. */
  seerr: (request) => ipcRenderer.invoke("seerr", request),
  /** Chromecast: looks for devices for a minute; resolves with those known so far. */
  castScan: () => ipcRenderer.invoke("cast:scan"),
  /** Starts (or joins) a receiver app on a device. */
  castLaunch: (id, appId) => ipcRenderer.invoke("cast:launch", id, appId),
  /** Sends a JSON string to the receiver app on a namespace. */
  castSend: (id, namespace, payload, appId) => ipcRenderer.invoke("cast:send", id, namespace, payload, appId),
  castVolume: (id, volume) => ipcRenderer.invoke("cast:volume", id, volume),
  castStatus: (id) => ipcRenderer.invoke("cast:status", id),
  castStop: (id) => ipcRenderer.invoke("cast:stop", id),
  onCastDevices: (fn) => subscribe("cast:devices", fn),
  onCastMessage: (fn) => subscribe("cast:message", fn),
  onCastStatus: (fn) => subscribe("cast:status", fn),
});
