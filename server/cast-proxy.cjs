// Casting for Argent's web version. A browser can't find or talk to a Chromecast (Safari has
// no Cast at all, and Chrome's needs https), so the computer that serves the page does it:
// the page asks here, at /cast/, and this drives the device with the desktop app's own
// Cast code (electron/cast.cjs). The computer has to be on the Chromecast's network.
//
// Only someone signed in to Jellyfin may ask: every request carries their access token in a
// header, which is checked with the server. Another website can't send that header here.
//
// Two ways to run it (README, "Casting from a browser"):
//   - inside your own Node web server: createCastProxy({ cast, jellyfin }) returns a
//     function that answers /cast/ requests and returns false for any other;
//   - by itself, behind a web server that passes /cast/ on to it:
//     node server/cast-proxy.cjs http://127.0.0.1:8096 8091

const crypto = require("node:crypto");
const http = require("node:http");

const TOKEN_HEADER = "x-argent-token";
const MAX_BODY = 64 * 1024;
/** How long an events request is held open when nothing happens. */
const HOLD_MS = 25_000;
/** How long a token stays good without asking the server again. */
const TOKEN_MS = 5 * 60_000;

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createCastProxy({ cast, jellyfin, prefix = "/cast", holdMs = HOLD_MS }) {
  // ---- who is asking ----------------------------------------------------------------------

  /** hash of a token → { userId, until } */
  const known = new Map();

  async function userOf(req) {
    const token = req.headers[TOKEN_HEADER];
    if (typeof token !== "string" || !/^[\w-]{16,200}$/.test(token)) throw new Refused(401, "Sign in first");
    const key = crypto.createHash("sha256").update(token).digest("hex");
    const seen = known.get(key);
    if (seen && seen.until > Date.now()) return seen.userId;
    let answer;
    try {
      answer = await fetch(`${jellyfin}/Users/Me`, { headers: { Authorization: `MediaBrowser Token="${token}"` }, signal: AbortSignal.timeout(8000) });
    } catch {
      throw new Refused(502, "The Jellyfin server didn't answer");
    }
    if (!answer.ok) {
      known.delete(key);
      throw new Refused(answer.status >= 500 ? 502 : 401, "Sign in first");
    }
    const userId = String((await answer.json()).Id ?? "");
    if (!userId) throw new Refused(401, "Sign in first");
    if (known.size > 500) known.clear();
    known.set(key, { userId, until: Date.now() + TOKEN_MS });
    return userId;
  }

  // ---- what happened ------------------------------------------------------------------------

  let seq = 0;
  /** The latest events, oldest first. A page asks for those after the last it saw. */
  const log = [];
  const waiting = new Set();
  /** device id → the user who is casting to it: what they watch is told to nobody else. */
  const driver = new Map();

  function push(event, onlyFor) {
    log.push({ seq: ++seq, event, onlyFor });
    if (log.length > 200) log.shift();
    for (const wake of [...waiting]) wake();
  }
  cast.events.on("devices", (devices) => push({ type: "devices", devices }));
  cast.events.on("status", (status) => push({ type: "status", status }));
  cast.events.on("message", (message) => push({ type: "message", message }, driver.get(message.id) ?? ""));

  /** Events after a point, waiting for one if there are none yet. */
  function eventsFor(userId, after, res) {
    return new Promise((resolve) => {
      const since = () => log.filter((e) => e.seq > after && (e.onlyFor === undefined || e.onlyFor === userId)).map((e) => e.event);
      const finish = (events) => {
        waiting.delete(wake);
        clearTimeout(timer);
        resolve({ next: seq, events });
      };
      const wake = () => {
        const events = since();
        if (events.length) finish(events);
      };
      const timer = setTimeout(() => finish([]), holdMs);
      // A first request, or one from before a restart: where things are now.
      if (!(after >= 0) || after > seq) return finish([]);
      waiting.add(wake);
      res.on("close", () => finish([]));
      wake();
    });
  }

  // ---- requests -------------------------------------------------------------------------------

  const check = (ok) => {
    if (!ok) throw new Refused(400, "Invalid request");
  };
  const isAppId = (v) => typeof v === "string" && /^[A-Za-z0-9]{1,32}$/.test(v);

  const actions = {
    scan: () => cast.scan(),
    launch: ({ id, appId }, userId) => {
      check(isAppId(appId));
      driver.set(id, userId);
      return cast.launch(id, appId);
    },
    send: ({ id, namespace, payload, appId }, userId) => {
      check(typeof payload === "string" && typeof namespace === "string" && namespace.startsWith("urn:x-cast:") && !namespace.startsWith("urn:x-cast:com.google.cast."));
      driver.set(id, userId);
      return cast.send(id, namespace, payload, isAppId(appId) ? appId : undefined);
    },
    volume: ({ id, volume }) => {
      check(volume && typeof volume === "object");
      return cast.volume(id, { level: volume.level, muted: volume.muted });
    },
    status: ({ id }) => cast.status(id),
    stop: ({ id }) => cast.stop(id),
  };

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const parts = [];
      let size = 0;
      req.on("data", (part) => {
        size += part.length;
        if (size > MAX_BODY) reject(new Refused(413, "Too much"));
        else parts.push(part);
      });
      req.on("error", reject);
      req.on("end", () => {
        try {
          const body = JSON.parse(Buffer.concat(parts).toString() || "{}");
          check(body && typeof body === "object");
          resolve(body);
        } catch {
          reject(new Refused(400, "Invalid request"));
        }
      });
    });
  }

  async function answer(req, res, url) {
    const name = url.pathname.slice(prefix.length + 1);
    if (req.method === "GET" && name === "events") {
      const userId = await userOf(req);
      return eventsFor(userId, Number(url.searchParams.get("after") ?? -1), res);
    }
    if (req.method !== "POST" || !Object.hasOwn(actions, name)) throw new Refused(404, "Not found");
    const userId = await userOf(req);
    const body = await readBody(req);
    check(name === "scan" || (typeof body.id === "string" && body.id.length > 0 && body.id.length < 200));
    return { result: (await actions[name](body, userId)) ?? null };
  }

  return function handle(req, res) {
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      return false;
    }
    if (!url.pathname.startsWith(`${prefix}/`)) return false;
    const reply = (status, body) => {
      if (res.headersSent || res.destroyed) return;
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };
    answer(req, res, url).then(
      (body) => reply(200, body),
      // Anything else that went wrong is the device's: not found, not answering.
      (e) => reply(e instanceof Refused ? e.status : 502, { error: e?.message || "The device didn't respond" }),
    );
    return true;
  };
}

module.exports = { createCastProxy };

if (require.main === module) {
  const [jellyfin, port = "8091", host = "127.0.0.1"] = process.argv.slice(2);
  if (!/^https?:\/\//.test(jellyfin ?? "")) {
    console.error("Usage: node server/cast-proxy.cjs <Jellyfin address> [port] [address to listen on]");
    process.exit(1);
  }
  const handle = createCastProxy({ cast: require("../electron/cast.cjs"), jellyfin: jellyfin.replace(/\/+$/, "") });
  http
    .createServer((req, res) => handle(req, res) || res.writeHead(404).end())
    .listen(Number(port), host, () => console.log(`Casting for ${jellyfin}, listening on ${host}:${port}`));
}
