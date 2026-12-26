import { useState } from "react";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { plainError } from "@/api/errors";
import { connectSeerr, connectWithPassword, NeedsPassword } from "./seerr";
import type { SeerrTarget } from "./transport";

/**
 * Signs you in to Jellyseerr. One press where Quick Connect is on; with your Jellyfin
 * password, sent to Jellyseerr and not kept, where it isn't.
 */
export function ConnectSeerr({ target, onDone }: { target: SeerrTarget; onDone: () => void }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");

  const run = async (sign: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    try {
      await sign();
      onDone();
    } catch (e) {
      if (e instanceof NeedsPassword) setAsking(true);
      else setProblem(plainError(e));
    } finally {
      setPassword("");
      setBusy(false);
    }
  };

  return (
    <div className="seerr-connect">
      {asking ? (
        <form
          className="seerr-connect__form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => connectWithPassword(target, user!.Name, password));
          }}
        >
          <label className="seerr-connect__label" htmlFor="seerr-password">
            Jellyfin password for {user?.Name}
          </label>
          <input
            id="seerr-password"
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            autoFocus
          />
          <Button type="submit" variant="secondary" disabled={busy}>
            {busy ? "Connecting…" : "Sign in"}
          </Button>
          <p className="seerr-connect__hint">Quick Connect isn't available, so Jellyseerr needs your password once. Argent doesn't keep it.</p>
        </form>
      ) : (
        <Button variant="secondary" icon="link" onClick={() => void run(() => connectSeerr(target))} disabled={busy}>
          {busy ? "Connecting…" : "Connect to Jellyseerr"}
        </Button>
      )}
      {problem && (
        <p className="seerr-connect__problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
