import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createSyncedMap } from "@/api/syncedMap";
import { useAuth } from "@/auth/AuthProvider";
import { loadAppConfig } from "@/config/appConfig";
import { seerrAddress } from "./logic";
import { seerrMe } from "./seerr";
import { canCallSeerr, type SeerrTarget } from "./transport";

const settings = createSyncedMap<string>({ prefsId: "argent-requests", field: "settings", storageKey: "argent.requests" });

export interface Seerr {
  /** Where people open Jellyseerr. Empty when only this copy's server knows. */
  address: string;
  /** Who set it up: you in Settings, or whoever runs this copy of Argent. */
  source: "you" | "host";
  /** Set when Argent can ask by itself; otherwise it links to Jellyseerr. */
  target: SeerrTarget | null;
}

/** The Jellyseerr to ask, or null when none is set up. */
export function useSeerr(): Seerr | null {
  const { user } = useAuth();
  const own = settings.use().address ?? "";
  const { data: config } = useQuery({ queryKey: ["app-config"], queryFn: loadAppConfig, staleTime: Infinity });
  const userId = user?.Id ?? "";
  const host = typeof config?.jellyseerrUrl === "string" ? (seerrAddress(config.jellyseerrUrl) ?? "") : "";
  const proxied = config?.jellyseerrProxy === true;
  return useMemo(() => {
    const address = own || host;
    // The server's own connection is to the Jellyseerr its host chose, not to one you typed.
    const through = proxied && !own;
    if (!userId || (!address && !through)) return null;
    return { address, source: own ? "you" : "host", target: canCallSeerr(through) ? { address, userId, proxied: through } : null };
  }, [own, host, proxied, userId]);
}

/** Your own choice of address; empty goes back to the host's, if there is one. */
export function useSetSeerrAddress() {
  const { user } = useAuth();
  return (address: string) => {
    if (!user) return;
    if (address) settings.set(user.Id, "address", address);
    else settings.remove(user.Id, "address");
  };
}

const meKey = (t: SeerrTarget | null) => ["seerr", "me", t?.userId, t?.address, t?.proxied];

/** Your account in Jellyseerr: undefined while asking, null when not signed in. */
export function useSeerrAccount(target: SeerrTarget | null) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: meKey(target),
    queryFn: () => seerrMe(target!, user!),
    enabled: Boolean(target && user),
    staleTime: 10 * 60_000,
    retry: false,
  });
  return { ...me, changed: () => qc.invalidateQueries({ queryKey: ["seerr"] }) };
}
