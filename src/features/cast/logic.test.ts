import { describe, expect, it } from "vitest";
import { addressForTv, needsTvAddress, receiverProblem } from "./logic";

describe("addressForTv", () => {
  it("keeps an address the TV can use", () => {
    expect(needsTvAddress("http://192.168.1.20:8096")).toBe(false);
    expect(needsTvAddress("https://media.example.com")).toBe(false);
    expect(addressForTv("http://192.168.1.20:8090/jellyfin", { castAddress: "192.168.1.5" })).toBe("http://192.168.1.20:8090/jellyfin");
  });

  it("gives the casting computer's address for localhost, which would be the TV itself", () => {
    // Jellyfin answers 127.0.0.1 to whoever asks from the same computer.
    const known = { castAddress: "192.168.1.20", localAddress: "http://127.0.0.1:8096" };
    expect(addressForTv("http://localhost:8096", known)).toBe("http://192.168.1.20:8096");
    expect(addressForTv("http://127.0.0.1:8096/base", known)).toBe("http://192.168.1.20:8096/base");
    expect(addressForTv("http://[::1]:8096", known)).toBe("http://192.168.1.20:8096");
  });

  it("falls back to what Jellyfin says, unless that's localhost too", () => {
    expect(addressForTv("http://localhost:8096", { localAddress: "http://192.168.1.20:8096/" })).toBe("http://192.168.1.20:8096");
    expect(addressForTv("http://localhost:8096", { localAddress: "http://127.0.0.1:8096" })).toBe("http://localhost:8096");
    expect(addressForTv("http://localhost:8096", {})).toBe("http://localhost:8096");
  });

  it("replaces a name only this network knows", () => {
    expect(needsTvAddress("http://mypc:8096")).toBe(true);
    expect(needsTvAddress("http://mypc.local:8096")).toBe(true);
    // The page's own host is the computer casting; another name might be another computer.
    expect(addressForTv("http://mypc:8090/jellyfin", { castAddress: "192.168.1.20", pageHost: "mypc" })).toBe("http://192.168.1.20:8090/jellyfin");
    expect(addressForTv("http://nas.local:8096", { castAddress: "192.168.1.20", pageHost: "mypc", localAddress: "http://192.168.1.30:8096" })).toBe(
      "http://192.168.1.30:8096",
    );
  });

  it("leaves an https name alone: its certificate is for the name", () => {
    expect(addressForTv("https://mypc.local", { castAddress: "192.168.1.20", pageHost: "mypc.local", localAddress: "http://192.168.1.20:8096" })).toBe("https://mypc.local");
  });
});

describe("receiverProblem", () => {
  it("says what went wrong on the TV", () => {
    expect(receiverProblem("Den", '{"type":"connectionerror","message":""}')).toBe("Den couldn't reach your Jellyfin server");
    expect(receiverProblem("Den", '{"type":"playbackerror","message":"NoCompatibleStream"}')).toBe("Den can't play this title");
    expect(receiverProblem("Den", '{"type":"playbackerror","message":"NotAllowed"}')).toBe("Your account isn't allowed to play this");
  });

  it("ignores everything else", () => {
    expect(receiverProblem("Den", '{"type":"playbackprogress","data":{}}')).toBeNull();
    expect(receiverProblem("Den", "null")).toBeNull();
    expect(receiverProblem("Den", "not json")).toBeNull();
  });
});
