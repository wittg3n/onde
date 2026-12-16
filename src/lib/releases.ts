import { invoke, isTauri } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { usePlayer } from "../stores/player";
import { subscriptionEpisodesKey } from "./home-feed";
import type { LocalEpisode } from "./local-catalog";
import { mapInBatches, RELEASE_SYNC_CONCURRENCY } from "./startup";

interface Notice { episode: LocalEpisode; unread: boolean }
const inboxKey = ["release-inbox"] as const;
const interval = 15 * 60 * 1000;

export function useInbox() {
  const ids = usePlayer(s => s.subscriptions);
  return useQuery({
    queryKey: [...inboxKey, ids], queryFn: () => invoke<Notice[]>("get_release_notifications"),
    enabled: isTauri() && ids.length > 0, networkMode: "always", retry: false,
  });
}

async function check(client: QueryClient, ids: string[], force: boolean) {
  const results = await mapInBatches(ids, RELEASE_SYNC_CONCURRENCY, async id => ({
    id, added: await invoke<number>("refresh_subscription", { id, force }),
  }));
  const updated = results.flatMap(result => result.status === "fulfilled" && result.value.added > 0 ? [result.value.id] : []);
  // One invalidation per affected query, not one inbox refetch per publisher.
  await Promise.all([
    ...(updated.length ? [client.invalidateQueries({ queryKey: inboxKey })] : []),
    ...updated.flatMap(id => [
      client.invalidateQueries({ queryKey: ["local-catalog", "get_local_podcast", id] }),
      client.invalidateQueries({ queryKey: ["episode-archive", id] }),
    ]),
    ...(results.some(r => r.status === "fulfilled") ? [client.invalidateQueries({ queryKey: subscriptionEpisodesKey })] : []),
  ]);
  return results.filter(r => r.status === "rejected").length;
}

export function useReleaseChecks(monitor = false) {
  const ids = usePlayer(s => s.subscriptions);
  const client = useQueryClient();
  const queryKey = ["release-checks", ids];
  const result = useQuery({
    queryKey, queryFn: () => check(client, ids, false), enabled: monitor && isTauri() && ids.length > 0,
    staleTime: 60_000, refetchInterval: monitor ? interval : false, refetchIntervalInBackground: true,
    networkMode: "always", refetchOnWindowFocus: false, retry: false,
  });
  return { checking: result.isFetching, failed: result.data ?? 0,
    refresh: () => client.fetchQuery({ queryKey, queryFn: () => check(client, ids, true), staleTime: 0, networkMode: "always" }) };
}

export function useMarkNotices() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, read }: { ids: string[]; read: boolean }) => invoke<void>("mark_release_notifications", { ids, read }),
    onSuccess: (_, {ids, read}) => {
      const selected = new Set(ids);
      client.setQueriesData<Notice[]>({ queryKey: inboxKey }, old => old?.map(n => selected.has(n.episode.id) ? { ...n, unread: !read } : n));
      void client.invalidateQueries({ queryKey: inboxKey });
    },
  });
}
