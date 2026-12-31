// Exercise a disposable server and site so the installed config, sessions and
// proxy endpoints are never touched. Run after npm run build on Windows.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const { gunzipSync } = require("node:zlib");

async function verify(root) {
  const site = path.join(root, "site");
  fs.cpSync("dist", site, { recursive: true, filter: file => !/\.map$|argent\.config\.json$/.test(file) });
  fs.copyFileSync("server/windows.cjs", path.join(root, "server.cjs"));
  const { server, warm } = require(path.join(root, "server.cjs"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const get = (file, coding) => new Promise((resolve, reject) => {
    const headers = coding ? { "Accept-Encoding": coding } : {};
    http.get({ hostname: "127.0.0.1", port: server.address().port, path: "/" + file, headers }, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    }).on("error", reject);
  });
  try {
    const html = fs.readFileSync(path.join(site, "index.html"));
    assert.deepEqual(gunzipSync((await get("", "gzip")).body), html);
    await warm();
    const files = ["index.html", ...new Set(html.toString().match(/assets\/[\w.-]+\.(?:js|css)/g))];
    const wasm = fs.readdirSync(path.join(site, "assets")).filter(name => name.endsWith(".wasm"));
    let raw = 0, gzip = 0;
    for (const file of [...files, "jellyfin-silver.svg", ...wasm.map(name => "assets/" + name)]) {
      const expected = fs.readFileSync(path.join(site, file));
      const plain = await get(file, "identity");
      const encoded = await get(file, "br, gzip");
      assert.equal(encoded.status, 200);
      assert.equal(encoded.headers.vary, "Accept-Encoding");
      assert.equal(encoded.headers["content-encoding"], "gzip");
      assert.equal(encoded.headers["content-type"], plain.headers["content-type"]);
      if (file.endsWith(".wasm")) assert.equal(encoded.headers["content-type"], "application/wasm");
      if (file.startsWith("assets/")) assert.match(encoded.headers["cache-control"], /immutable/);
      assert.deepEqual(plain.body, expected);
      assert.deepEqual(gunzipSync(encoded.body), expected);
      assert.deepEqual((await get(file, "gzip")).body, encoded.body);
      if (files.includes(file)) { raw += plain.body.length; gzip += encoded.body.length; }
    }
    for (const coding of ["gzip;q=0, *;q=1", "identity;q=1, gzip;q=0.2", undefined]) {
      const res = await get("", coding);
      assert.equal(res.headers["content-encoding"], undefined);
      assert.deepEqual(res.body, html);
    }
    assert.equal((await get("assets/missing.js", "gzip")).status, 404);
    fs.writeFileSync(path.join(site, "index.html"), "new version");
    assert.equal(gunzipSync((await get("hub/health", "gzip")).body).toString(), "new version");
    assert.ok(gzip < 280000);
    console.log(JSON.stringify({ entryFiles: files.length, raw, gzip, wasm: wasm.length, passed: true }));
  } finally { await new Promise(resolve => server.close(resolve)); }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "argent-web-check-"));
verify(root).catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => {
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith("argent-web-check-"))
      fs.rmSync(root, { recursive: true, force: true });
  });
