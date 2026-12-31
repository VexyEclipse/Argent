import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { prepareVault, warmVaultStorage } from "@/features/vault/storage";
import { finishSaves } from "@/api/pending";
import { ApiError, JellyfinClient } from "@/api/client";
import { getMe, getPublicInfo, logout, setClient } from "@/api/jellyfin";
import type { AuthenticationResult, User } from "@/api/types";

export interface Account {
  serverUrl: string;
  serverId: string;
  serverName: string;
  userId: string;
  userName: string;
  accessToken: string;
  primaryImageTag?: string;
}

/** "offline": the server can't be reached, but this account has downloads to watch. */
type Status = "loading" | "signedOut" | "signedIn" | "offline";

/** Why the sign-in screen is up when you didn't ask for it. */
export interface SignInProblem {
  kind: "unreachable" | "expired";
  account: Account;
}

interface AuthState {
  status: Status;
  problem: SignInProblem | null;
  user: User | null;
  account: Account | null;
  accounts: Account[];
  isAdmin: boolean;
  completeSignIn: (serverUrl: string, serverName: string, result: AuthenticationResult) => Promise<void>;
  switchAccount: (account: Account) => Promise<void>;
  signOut: (opts?: { forget?: boolean }) => Promise<void>;
  addAccount: () => void;
  refreshUser: () => Promise<void>;
  /** Offline: try the server again. */
  reconnect: () => Promise<void>;
}

const ACCOUNTS_KEY = "argent.accounts";
const ACTIVE_KEY = "argent.activeAccount";
// Overlap database startup with module evaluation and the first loading frame.
try { if (localStorage.getItem(ACTIVE_KEY)) warmVaultStorage(); } catch { /* private browsing */ }

function loadAccounts(): Account[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAccounts(accounts: Account[]) {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    /* ignore */
  }
}

function accountKey(a: Pick<Account, "serverId" | "userId">) {
  return `${a.serverId}:${a.userId}`;
}

// The last user record seen for each account, so offline mode knows who you are.
const userKey = (a: Pick<Account, "serverId" | "userId">) => `argent.user.${accountKey(a)}`;

function rememberUser(a: Pick<Account, "serverId" | "userId">, user: User) {
  try {
    localStorage.setItem(
      userKey(a),
      JSON.stringify({ Id: user.Id, Name: user.Name, ServerId: user.ServerId, PrimaryImageTag: user.PrimaryImageTag, Configuration: user.Configuration }),
    );
  } catch {
    /* ignore */
  }
}

function rememberedUser(a: Account): User {
  try {
    const u = JSON.parse(localStorage.getItem(userKey(a)) || "null");
    if (u?.Id) return u;
  } catch {
    /* ignore */
  }
  return { Id: a.userId, Name: a.userName, ServerId: a.serverId };
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children, hasOfflineContent }: { children: ReactNode; hasOfflineContent?: (account: Account) => boolean }) {
  const queryClient = useQueryClient();
  const [accounts, setAccounts] = useState<Account[]>(loadAccounts);
  const [account, setAccount] = useState<Account | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [problem, setProblem] = useState<SignInProblem | null>(null);

  const persist = useCallback((next: Account[]) => {
    setAccounts(next);
    saveAccounts(next);
  }, []);

  const activate = useCallback(
    async (target: Account): Promise<boolean> => {
      const c = new JellyfinClient(target.serverUrl, target.accessToken, target.userId);
      setProblem(null);
      const inventory = prepareVault(c);
      try {
        const [me] = await Promise.all([getMe(c), inventory]);
        setClient(c);
        queryClient.clear();
        setAccount(target);
        setUser(me);
        setStatus("signedIn");
        rememberUser(target, me);
        try {
          localStorage.setItem(ACTIVE_KEY, accountKey(target));
        } catch {
          /* ignore */
        }
        return true;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          // Token revoked server-side: forget it.
          persist(loadAccounts().filter((a) => accountKey(a) !== accountKey(target)));
          setProblem({ kind: "expired", account: target });
        } else if ((!(error instanceof ApiError) || [408, 502, 503, 504].includes(error.status)) && hasOfflineContent?.(target)) {
          // Unreachable (no network, server down) with downloads to watch: offline mode.
          await inventory;
          setClient(c);
          setAccount(target);
          setUser(rememberedUser(target));
          setStatus("offline");
          return true;
        } else setProblem({ kind: "unreachable", account: target });
        return false;
      }
    },
    [persist, queryClient],
  );

  // Restore the last active account on boot.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const saved = loadAccounts();
      let activeKey: string | null = null;
      try {
        activeKey = localStorage.getItem(ACTIVE_KEY);
      } catch {
        /* ignore */
      }
      const target = saved.find((a) => accountKey(a) === activeKey) ?? null;
      if (target && (await activate(target))) return;
      if (!cancelled) setStatus("signedOut");
    })();
    return () => {
      cancelled = true;
    };
    // Boot once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any 401 from the API means the session ended elsewhere.
  useEffect(() => {
    const onUnauthorized = (event: Event) => {
      const source = (event as CustomEvent).detail;
      if (source && (source.userId !== account?.userId || source.serverUrl !== account?.serverUrl)) return;
      if (status !== "signedIn") return;
      if (account) setProblem({ kind: "expired", account });
      setStatus("signedOut");
      setUser(null);
      setAccount(null);
      setClient(null);
    };
    window.addEventListener("argent:unauthorized", onUnauthorized);
    return () => window.removeEventListener("argent:unauthorized", onUnauthorized);
  }, [status, account]);

  const completeSignIn = useCallback(
    async (serverUrl: string, serverName: string, result: AuthenticationResult) => {
      const next: Account = {
        serverUrl,
        serverId: result.ServerId,
        serverName,
        userId: result.User.Id,
        userName: result.User.Name,
        accessToken: result.AccessToken,
        primaryImageTag: result.User.PrimaryImageTag,
      };
      const others = loadAccounts().filter((a) => accountKey(a) !== accountKey(next));
      persist([next, ...others]);
      setProblem(null);
      const c = new JellyfinClient(serverUrl, result.AccessToken, result.User.Id);
      await prepareVault(c);
      setClient(c);
      queryClient.clear();
      setAccount(next);
      setUser(result.User);
      setStatus("signedIn");
      rememberUser(next, result.User);
      try {
        localStorage.setItem(ACTIVE_KEY, accountKey(next));
      } catch {
        /* ignore */
      }
    },
    [persist, queryClient],
  );

  const switchAccount = useCallback(
    async (target: Account) => {
      setStatus("loading");
      await finishSaves();
      if (!(await activate(target))) setStatus("signedOut");
    },
    [activate],
  );

  const signOut = useCallback(
    async ({ forget = true }: { forget?: boolean } = {}) => {
      if (account) {
        try {
          await finishSaves();
          await logout(new JellyfinClient(account.serverUrl, account.accessToken, account.userId));
        } catch {
          /* server may be unreachable; still sign out locally */
        }
        if (forget) persist(loadAccounts().filter((a) => accountKey(a) !== accountKey(account)));
      }
      try {
        localStorage.removeItem(ACTIVE_KEY);
      } catch {
        /* ignore */
      }
      setClient(null);
      queryClient.clear();
      setUser(null);
      setAccount(null);
      setProblem(null);
      setStatus("signedOut");
    },
    [account, persist, queryClient],
  );

  const addAccount = useCallback(() => {
    // Leave the current token saved; just show the sign-in screen.
    try {
      localStorage.removeItem(ACTIVE_KEY);
    } catch {
      /* ignore */
    }
    setClient(null);
    queryClient.clear();
    setUser(null);
    setAccount(null);
    setProblem(null);
    setStatus("signedOut");
  }, [queryClient]);

  const reconnect = useCallback(async () => {
    if (account && !(await activate(account))) {
      setClient(null);
      setAccount(null);
      setUser(null);
      setStatus("signedOut");
    }
  }, [account, activate]);

  const refreshUser = useCallback(async () => {
    if (!account) return;
    const c = new JellyfinClient(account.serverUrl, account.accessToken, account.userId);
    setUser(await getMe(c));
  }, [account]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      problem,
      user,
      account,
      accounts,
      isAdmin: Boolean(user?.Policy?.IsAdministrator),
      completeSignIn,
      switchAccount,
      signOut,
      addAccount,
      refreshUser,
      reconnect,
    }),
    [status, problem, user, account, accounts, completeSignIn, switchAccount, signOut, addAccount, refreshUser, reconnect],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

/** Validate a server URL by reading its public info. */
export async function probeServer(url: string, signal?: AbortSignal) {
  const c = new JellyfinClient(url);
  const info = await getPublicInfo(c, signal);
  // Something else answered: a router's page, another web server.
  if (!info?.Id) throw new ApiError(200, `${c.serverUrl} isn't a Jellyfin server`);
  return { client: c, info };
}
