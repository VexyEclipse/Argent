// Jellyseerr, for the page: it sends no CORS headers, so the page can't call it itself.
// Each Argent account has its own cookie jar for it, and the page never sees the cookie.
// Only the few pages Argent uses can be asked for.

const { session } = require("electron");

const PAGES =
  /^\/api\/v1\/(?:status|search|request|auth\/(?:me|logout|jellyfin|jellyfin\/quickconnect\/(?:initiate|check|authenticate))|(?:movie|tv)\/\d{1,10})(?:\?[^#\s]{0,600})?$/;
const TIMEOUT_MS = 20_000;
/** A series' page with a long cast runs to a few hundred kB. */
const LONGEST = 8 * 1024 * 1024;

function isRequest(r) {
  if (!r || typeof r.address !== "string" || typeof r.path !== "string" || !PAGES.test(r.path)) return false;
  if (r.method !== "GET" && r.method !== "POST") return false;
  if (typeof r.userId !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(r.userId)) return false;
  if (r.body !== undefined && (typeof r.body !== "string" || r.body.length > 20_000)) return false;
  try {
    const url = new URL(r.address);
    return /^https?:$/.test(url.protocol) && !url.username && !url.search && !url.hash;
  } catch {
    return false;
  }
}

/** { status, body } as Jellyseerr answered. Throws when it can't be reached. */
async function call(request) {
  if (!isRequest(request)) throw new Error("Invalid request");
  const jar = session.fromPartition(`persist:seerr-${request.userId.toLowerCase()}`);
  const answer = await jar.fetch(`${request.address.replace(/\/+$/, "")}${request.path}`, {
    method: request.method,
    headers: { Accept: "application/json", ...(request.body !== undefined && { "Content-Type": "application/json" }) },
    body: request.body,
    credentials: "include",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await answer.text();
  if (body.length > LONGEST) throw new Error("Too long an answer");
  return { status: answer.status, body };
}

module.exports = { call, isRequest };
