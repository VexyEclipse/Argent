// Serves Argent's web version to devices on the home network, at http://<this-pc>:8090.
// Started at sign-in by "Argent web.vbs" in the Windows Startup folder. The app itself
// is the copy of Argent's dist/ in ./site (%USERPROFILE%\Argent-web, outside AppData so every program sees the same files); site/argent.config.json holds the server address.
//
// Jellyfin is passed through at /jellyfin, so browsers talk to one address and port: a page
// calling another port is a cross-site request, which phone browsers can refuse on a home network.
// Its live connection (a WebSocket at /jellyfin/socket, for remote control and Watch Together)
// is passed through too.
//
// Casting: a phone's browser can't reach a Chromecast, so this PC does it when the page asks at
// /cast/. cast.cjs and cast-proxy.cjs are copies of Argent's electron/cast.cjs and
// server/cast-proxy.cjs; copy them again when those change, then restart this.

const http = require("node:http");
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");

const gzip = require("node:util").promisify(require("node:zlib").gzip);
const PORT = 8090;
const SITE = path.join(__dirname, "site");
const JELLYFIN = { host: "127.0.0.1", port: 8096 };
const PROXY_PREFIX = "/jellyfin";
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".map": "application/json",
};

// Precompress static resources at startup. Keep variants outside the site's
// namespace and revalidate the file identity on every hit, including HTML swaps.
const variants = new Map();
const compressible = /\.(?:html|css|js|svg|wasm)$/i;
function encoded(file, stat) {
  const key = [stat.dev, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size].join(":");
  const cached = variants.get(file);
  if (cached?.key === key) return cached.data;
  const data = fs.promises.readFile(file).then(bytes => gzip(bytes));
  if (variants.size >= 256) variants.delete(variants.keys().next().value);
  variants.set(file, { key, data });
  data.catch(() => { if (variants.get(file)?.data === data) variants.delete(file); });
  return data;
}
async function warm() {
  const dir = path.join(SITE, "assets");
  const files = [path.join(SITE, "index.html"), ...(await fs.promises.readdir(dir)).map(name => path.join(dir,name))];
  for (const file of files) {
    if (!compressible.test(file)) continue;
    try { await encoded(file, await fs.promises.stat(file)); } catch { /* retry on demand */ }
  }
}

function acceptsGzip(header = "") {
  const q = new Map();
  for (const token of header.toLowerCase().split(",")) {
    const [name, weight] = token.trim().split(/\s*;\s*q\s*=\s*/);
    q.set(name, weight == null ? 1 : Number(weight));
  }
  const value = q.get("gzip") ?? q.get("*") ?? 0;
  return value > 0 && value <= 1 && value >= (q.get("identity") ?? 0);
}

async function send(req, res, file, stat) {
  const ext = path.extname(file).toLowerCase();
  // Built assets have hashed names and never change; everything else is checked each time.
  const cache = file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache";
  const headers = { "Content-Type": TYPES[ext] ?? "application/octet-stream", "Cache-Control": cache };
  if (compressible.test(file)) {
    headers.Vary = "Accept-Encoding";
    if (!req.headers.range && acceptsGzip(req.headers["accept-encoding"])) {
      try {
        const bytes = await encoded(file, stat ?? await fs.promises.stat(file));
        if (res.destroyed) return;
        res.writeHead(200, { ...headers, "Content-Encoding": "gzip", "Content-Length": bytes.length });
        return res.end(bytes);
      } catch { /* fall back to the original file */ }
    }
  }
  const stream = fs.createReadStream(file);
  // A file can vanish or be locked between stat and read (a web copy refresh, say).
  // Without this handler the read error would take the whole server down.
  stream.on("error", (err) => {
    log(`read ${file}: ${err.message}`);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.once("open", () => {
    res.writeHead(200, headers);
    stream.pipe(res);
  });
  res.on("close", () => stream.destroy());
}

// Errors go to server.log next to this file: the server runs without a window, so anything
// printed would be lost. One bad request must never stop it, so stray errors are logged, not fatal.
const LOG = path.join(__dirname, "server.log");
function log(message) {
  try {
    fs.appendFileSync(LOG, `${new Date().toISOString()} ${message}\n`);
  } catch {}
}
process.on("uncaughtException", (err) => log(`uncaught: ${err.stack ?? err}`));
process.on("unhandledRejection", (err) => log(`unhandled rejection: ${err?.stack ?? err}`));

function proxy(req, res) {
  const upstream = http.request(
    {
      ...JELLYFIN,
      method: req.method,
      path: req.url.slice(PROXY_PREFIX.length) || "/",
      headers: { ...req.headers, host: `${JELLYFIN.host}:${JELLYFIN.port}`, "x-forwarded-for": req.socket.remoteAddress },
    },
    (up) => {
      // Jellyfin's own redirects point at its root; keep them under /jellyfin.
      if (up.headers.location?.startsWith("/")) up.headers.location = PROXY_PREFIX + up.headers.location;
      try {
        res.writeHead(up.statusCode, up.headers);
      } catch (err) {
        log(`proxy headers ${req.url}: ${err.message}`);
        upstream.destroy();
        return res.destroy();
      }
      up.on("error", () => res.destroy());
      up.pipe(res);
    },
  );
  req.on("error", () => upstream.destroy());
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  // Stop the stream from Jellyfin when the viewer leaves, so a transcode isn't left running.
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

// Without these files (or if they fail to load) everything but casting still works.
let handleCast = () => false;
try {
  const { createCastProxy } = require("./cast-proxy.cjs");
  handleCast = createCastProxy({ cast: require("./cast.cjs"), jellyfin: `http://${JELLYFIN.host}:${JELLYFIN.port}` });
} catch (err) {
  log(`casting is off: ${err.stack ?? err}`);
}

const isProxied = (url) => url === PROXY_PREFIX || url.startsWith(PROXY_PREFIX + "/") || url.startsWith(PROXY_PREFIX + "?");

// WebSockets arrive as "upgrade" requests, which skip the normal handler. Replay the request
// to Jellyfin with its own host and path, then join the two connections byte for byte.
function proxyUpgrade(req, socket, head) {
  if (!isProxied(req.url)) return socket.destroy();
  const upstream = net.connect(JELLYFIN.port, JELLYFIN.host, () => {
    const lines = [`${req.method} ${req.url.slice(PROXY_PREFIX.length) || "/"} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i];
      if (/^(host|x-forwarded-for)$/i.test(name)) continue;
      lines.push(`${name}: ${req.rawHeaders[i + 1]}`);
    }
    lines.push(`Host: ${JELLYFIN.host}:${JELLYFIN.port}`, `X-Forwarded-For: ${req.socket.remoteAddress}`);
    upstream.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  const close = () => {
    socket.destroy();
    upstream.destroy();
  };
  upstream.on("error", close);
  socket.on("error", close);
  upstream.on("close", close);
  socket.on("close", close);
}

const server = http
  .createServer((req, res) => {
    if (isProxied(req.url)) return proxy(req, res);
    if (handleCast(req, res)) return;
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const file = path.join(SITE, pathname);
    if (file !== SITE && !file.startsWith(SITE + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.stat(file, (err, stat) => {
      if (!err && stat.isFile()) return send(req, res, file, stat);
      // Missing files are 404s; any other path is one of Argent's pages, which index.html routes.
      if (path.extname(pathname)) return res.writeHead(404).end();
      send(req, res, path.join(SITE, "index.html"));
    });
  })
  .on("upgrade", proxyUpgrade)
  .on("clientError", (err, socket) => socket.destroy())
  .on("error", (err) => {
    // Most likely the port is taken: another copy is already running. Nothing to serve then.
    log(`server: ${err.message}`);
    process.exit(1);
  });

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    log(`listening on ${PORT}`);
    warm().catch(err => log(`static precompression: ${err.message}`));
  });
}
module.exports = { server, acceptsGzip, warm };
