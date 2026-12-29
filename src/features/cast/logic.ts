// The parts of casting that only work things out.

const LOOPBACK = /^(localhost|.*\.localhost|127(\.\d+){3}|\[::1\])$/i;
const isLoopback = (host: string) => LOOPBACK.test(host);
/** Names a home network's own devices answer to. A Chromecast looks names up on the internet. */
const isLocalName = (host: string) => !host.startsWith("[") && (!host.includes(".") || /\.(local|lan|home|internal|home\.arpa)$/i.test(host));

const hostOf = (address: string | undefined) => {
  try {
    return address ? new URL(address).hostname : "";
  } catch {
    return "";
  }
};

/** Whether a TV could make something else of this address, or nothing. */
export function needsTvAddress(serverUrl: string) {
  const host = hostOf(serverUrl);
  return isLoopback(host) || isLocalName(host);
}

/**
 * The server's address as the TV reaches it. "localhost" would be the TV itself, and a name
 * like "mypc" or "mypc.local" means nothing to it.
 */
export function addressForTv(
  serverUrl: string,
  known: {
    /** The address, on the TV's network, of the computer that does the casting. */
    castAddress?: string | null;
    /** What Jellyfin says its address is. It says 127.0.0.1 to whoever asks from the same computer. */
    localAddress?: string;
    /** The page's own host, when the computer serving it does the casting. */
    pageHost?: string;
  },
): string {
  if (!needsTvAddress(serverUrl)) return serverUrl;
  const host = hostOf(serverUrl);
  // Under https the certificate is for the name, so an address in its place would be refused.
  const secure = serverUrl.startsWith("https:");
  if (known.castAddress && (isLoopback(host) || (!secure && host === known.pageHost))) {
    const url = new URL(serverUrl);
    url.hostname = known.castAddress;
    return url.href.replace(/\/+$/, "");
  }
  const said = hostOf(known.localAddress);
  if (said && !isLoopback(said) && !secure) return known.localAddress!.replace(/\/+$/, "");
  return serverUrl;
}

/** What went wrong on the TV, from a message its receiver sent; null for any other message. */
export function receiverProblem(name: string, data: string): string | null {
  let message: { type?: unknown; message?: unknown };
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  switch (message?.type) {
    case "connectionerror":
      return `${name} couldn't reach your Jellyfin server`;
    case "playbackerror":
      if (message.message === "NotAllowed") return "Your account isn't allowed to play this";
      if (message.message === "RateLimitExceeded") return "Your account is playing on too many devices";
      return `${name} can't play this title`;
    case "error":
      return `${name} couldn't do that`;
    default:
      return null;
  }
}
