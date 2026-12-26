import { describe, expect, it } from "vitest";
import { ApiError } from "./client";
import { plainError } from "./errors";

describe("plainError", () => {
  it("never shows the request itself", () => {
    for (const status of [400, 401, 403, 404, 500, 503]) {
      const text = plainError(new ApiError(status, `GET /Items/abc failed: ${status} Whatever`));
      expect(text).not.toMatch(/GET|\/Items/);
      expect(text).toMatch(/\.$/);
    }
  });

  it("says when nothing answered, in any browser's words", () => {
    for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])
      expect(plainError(new TypeError(message))).toMatch(/^The server didn't answer/);
  });

  it("keeps messages that were written to be read", () => {
    expect(plainError(new Error("This title has no video files."))).toBe("This title has no video files.");
    expect(plainError(new ApiError(200, "nas isn't a Jellyfin server"))).toBe("nas isn't a Jellyfin server");
    expect(plainError(undefined, "Couldn't save.")).toBe("Couldn't save.");
  });
});
