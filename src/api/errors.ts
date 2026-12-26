// What to tell someone when a request fails. The technical version (method, path and
// status) stays in the error's own message, for the log and the diagnostics report.

import { ApiError } from "./client";

/** Browsers' words for a request that got no answer at all: Chrome, Safari, Firefox. */
const NO_ANSWER = /failed to fetch|load failed|networkerror|network ?error|offline/i;

/** An error in plain words, as a sentence or two that can follow "Couldn't do it." */
export function plainError(error: unknown, otherwise = "Something went wrong."): string {
  if (error instanceof ApiError && error.status >= 400) {
    if (error.status === 401) return "Your sign-in has ended. Sign in again.";
    if (error.status === 403) return "Your account isn't allowed to do that.";
    if (error.status === 404) return "It isn't on the server any more.";
    if (error.status >= 500) return `The server ran into a problem (error ${error.status}). Trying again often helps.`;
    return `The server refused the request (error ${error.status}).`;
  }
  if (error instanceof TypeError && NO_ANSWER.test(error.message)) return "The server didn't answer. Check that it's on and that this device can reach it.";
  return (error instanceof Error && error.message) || otherwise;
}
