import { describe, expect, it } from "vitest";
import { isServerImage } from "./imageRecovery";

describe("isServerImage", () => {
  it("knows the server's pictures, with or without a base path", () => {
    expect(isServerImage("http://192.168.1.10:8096/Items/abc/Images/Primary?tag=1&maxWidth=400")).toBe(true);
    expect(isServerImage("https://media.example.com/jellyfin/Items/abc/Images/Backdrop/0?tag=1")).toBe(true);
    expect(isServerImage("http://192.168.1.10:8096/Users/abc/Images/Primary")).toBe(true);
  });

  it("leaves everything else alone", () => {
    expect(isServerImage("https://image.tmdb.org/t/p/w500/poster.jpg")).toBe(false);
    expect(isServerImage("https://example.com/a.jpg?from=/Items/abc/Images/Primary")).toBe(false);
    expect(isServerImage("data:image/svg+xml;utf8,<svg/>")).toBe(false);
    expect(isServerImage("")).toBe(false);
  });
});
