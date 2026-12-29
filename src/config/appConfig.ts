export interface AppConfig {
  defaultServerUrl: string;
  mediaBar: Record<string, unknown> & { lock?: string[] };
  /** A TMDB API key for everyone's Top 10 films and series (a user's own key wins). */
  tmdbApiKey?: string;
  /** Jellyseerr's address for everyone, as people open it. A user's own address wins. */
  jellyseerrUrl?: string;
  /** The web server passes /seerr/ on to Jellyseerr, so requests can be made from the page. */
  jellyseerrProxy?: boolean;
  /** The web server answers /cast/ (server/cast-proxy.cjs), so a browser can cast through it. */
  castProxy?: boolean;
}

const FALLBACK: AppConfig = { defaultServerUrl: "", mediaBar: {} };

let pending: Promise<AppConfig> | null = null;

/** Deployment config from /argent.config.json (editable after build). */
export function loadAppConfig(): Promise<AppConfig> {
  if (!pending) {
    pending = fetch(`${import.meta.env.BASE_URL}argent.config.json`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : FALLBACK))
      .then((json) => ({ ...FALLBACK, ...json, mediaBar: { ...(json?.mediaBar ?? {}) } }))
      .catch(() => FALLBACK);
  }
  return pending;
}
