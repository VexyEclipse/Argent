import { collectTracks } from "./tracks";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import { useVaultMeta } from "@/features/vault/store";

// Drop the previous subscription when a language chip is removed. The shared
// request then keeps running only while another shelf or Health needs it.
export function useTracks(enabled: boolean) {
  const { account } = useAuth();
  const { checkedAt } = useVaultMeta();
  return useQuery({
    queryKey: ["tracks", account?.serverUrl, account?.userId, enabled ? checkedAt : null],
    queryFn: ({ signal }) => collectTracks(signal),
    enabled: enabled && !!account,
    staleTime: 600_000,
    retry: false,
  });
}
