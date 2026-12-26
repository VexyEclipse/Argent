import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { plainError } from "@/api/errors";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { showToast } from "@/components/Toast";
import { SettingsSection } from "@/features/profile/SettingsLayout";
import { ConnectSeerr } from "./ConnectSeerr";
import { seerrAddress } from "./logic";
import { disconnectSeerr, seerrVersion } from "./seerr";
import { useSeerr, useSeerrAccount, useSetSeerrAddress } from "./store";
import { canCallSeerr } from "./transport";
import "./requests.css";

/** Settings → Requests: which Jellyseerr to ask, and signing in to it. */
export function RequestSettings() {
  const { user } = useAuth();
  const seerr = useSeerr();
  const target = seerr?.target ?? null;
  const setAddress = useSetSeerrAddress();
  const account = useSeerrAccount(target);
  const version = useQuery({
    queryKey: ["seerr", "version", target?.address, target?.proxied],
    queryFn: () => seerrVersion(target!),
    enabled: Boolean(target),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = seerrAddress(draft);
    if (!address) return setProblem("That isn't a web address. It looks like http://192.168.1.20:5055.");
    setProblem("");
    if (canCallSeerr(false) && user) {
      setChecking(true);
      try {
        await seerrVersion({ address, userId: user.Id, proxied: false });
      } catch (err) {
        setProblem(`${plainError(err)} Check the address, and that Jellyseerr is running.`);
        return;
      } finally {
        setChecking(false);
      }
    }
    setAddress(address);
    setDraft("");
  };

  const signOut = async () => {
    try {
      await disconnectSeerr(target!);
      void account.changed();
    } catch (e) {
      showToast(`Couldn't disconnect. ${plainError(e)}`);
    }
  };

  const hint =
    problem ||
    (!seerr
      ? "The address you open Jellyseerr at, such as http://192.168.1.20:5055."
      : seerr.source === "host"
        ? `Set by whoever runs this copy of Argent${seerr.address ? ` (${seerr.address})` : ""}. Add your own to use it instead.`
        : `${seerr.address}${version.data ? `, version ${version.data}` : ""}`);

  return (
    <SettingsSection
      id="requests"
      icon="plus"
      title="Requests"
      desc="With Jellyseerr (or Seerr) set up, titles marked “Not in library” get a Request button. The address is saved to your account."
    >
      <div className="setting setting--wrap">
        <div className="setting__text">
          <span className="setting__label">Jellyseerr address</span>
          <span className={`setting__hint ${problem ? "setting__hint--warn" : ""}`} aria-live="polite">
            {hint}
          </span>
        </div>
        <form className="tmdb-key" onSubmit={(e) => void save(e)}>
          <input
            className="input tmdb-key__input"
            type="text"
            inputMode="url"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setProblem("");
            }}
            placeholder={seerr?.source === "you" ? "Change address" : "http://"}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label="Jellyseerr address"
          />
          <Button type="submit" variant="secondary" size="sm" disabled={!draft.trim() || checking}>
            {checking ? "Checking…" : "Save"}
          </Button>
          {seerr?.source === "you" && (
            <Button variant="ghost" size="sm" onClick={() => setAddress("")}>
              Remove
            </Button>
          )}
        </form>
      </div>
      {seerr && !target && (
        <div className="setting">
          <div className="setting__text">
            <span className="setting__label">Requests open in Jellyseerr</span>
            <span className="setting__hint">
              A browser can't send them from this page. The desktop and Android apps can, and so can the Docker image when it's given JELLYSEERR_URL.
            </span>
          </div>
        </div>
      )}
      {target && (
        <div className="setting setting--wrap">
          <div className="setting__text">
            <span className="setting__label">Your account</span>
            <span className={`setting__hint ${account.isError ? "setting__hint--warn" : ""}`} aria-live="polite">
              {account.isPending
                ? "Checking…"
                : account.isError
                  ? plainError(account.error)
                  : account.data
                    ? `Connected as ${account.data.displayName || account.data.jellyfinUsername || user?.Name}`
                    : "Connect with your Jellyfin account. Your requests, limits and approvals stay your own."}
            </span>
          </div>
          {account.isError ? (
            <Button variant="secondary" size="sm" onClick={() => void account.refetch()}>
              Try again
            </Button>
          ) : account.data ? (
            <Button variant="secondary" size="sm" onClick={() => void signOut()}>
              Disconnect
            </Button>
          ) : account.isPending ? null : (
            <ConnectSeerr target={target} onDone={() => void account.changed()} />
          )}
        </div>
      )}
    </SettingsSection>
  );
}
