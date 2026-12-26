// Getting a question to Jellyseerr. It sends no CORS headers, so a web page can't call it
// at another address: the desktop and Android apps do the asking themselves, and a web copy
// needs its server to pass requests on at /seerr (the Docker image does when it's given
// JELLYSEERR_URL). Each keeps Jellyseerr's session cookie, which the page never sees.

import { androidApp, onNativeEvent } from "@/platform/android";
import { desktop } from "@/platform/desktop";
import { seerrProblem } from "./logic";

export interface SeerrTarget {
  /** Jellyseerr's address. Not used when the server passes requests on. */
  address: string;
  /** Whose session: each Argent account has its own. */
  userId: string;
  proxied: boolean;
}

export class SeerrError extends Error {
  constructor(
    /** 0 when it couldn't be reached. */
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "SeerrError";
  }
}

interface Answer {
  status: number;
  body: string;
}

/** Whether this copy of Argent can talk to Jellyseerr, or only link to it. */
export const canCallSeerr = (proxied: boolean) => proxied || Boolean(desktop?.seerr || androidApp?.seerr);

let next = 1;
/** The Android app answers with an event carrying the request's number. */
function throughAndroid(request: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const id = `s${next++}`;
    const off = onNativeEvent<{ type: string; requestId: string; ok: boolean; status?: number; body?: string }>((e) => {
      if (e.type !== "seerrReply" || e.requestId !== id) return;
      off();
      if (e.ok) resolve({ status: e.status ?? 0, body: e.body ?? "" });
      else reject(new Error("unreachable"));
    });
    androidApp!.seerr!(id, request);
  });
}

async function send(target: SeerrTarget, method: "GET" | "POST", path: string, body?: string): Promise<Answer> {
  const request = { address: target.address, userId: target.userId, method, path: `/api/v1${path}`, body };
  if (!target.proxied && desktop?.seerr) return desktop.seerr(request);
  if (!target.proxied && androidApp?.seerr) return throughAndroid(JSON.stringify(request));
  const r = await fetch(`${import.meta.env.BASE_URL}seerr${request.path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body,
    credentials: "same-origin",
    signal: AbortSignal.timeout(20_000),
  });
  // A web server without the /seerr rule answers with Argent's own page.
  if (/text\/html/.test(r.headers.get("Content-Type") ?? "") && r.ok) throw new Error("not Jellyseerr");
  return { status: r.status, body: await r.text() };
}

export async function callSeerr<T>(target: SeerrTarget, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<T> {
  let answer: Answer;
  try {
    answer = await send(target, init.method ?? "GET", path, init.body === undefined ? undefined : JSON.stringify(init.body));
  } catch {
    throw new SeerrError(0, "Jellyseerr isn't answering.");
  }
  if (answer.status < 200 || answer.status > 299) throw new SeerrError(answer.status, seerrProblem(answer.status, answer.body));
  try {
    return (answer.body ? JSON.parse(answer.body) : undefined) as T;
  } catch {
    throw new SeerrError(0, "That address isn't Jellyseerr.");
  }
}
