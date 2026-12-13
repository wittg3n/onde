import { invoke, isTauri } from "@tauri-apps/api/core";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { usePlayer } from "../stores/player";
import { subscriptionEpisodesKey } from "./home-feed";
import type { LocalEpisode } from "./local-catalog";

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
  const results = await Promise.allSettled(ids.map(async id => {
    const added = await invoke<number>("refresh_subscription", { id, force });
    if (added > 0) {
      await Promise.all([
        client.invalidateQueries({ queryKey: inboxKey }),
        client.invalidateQueries({ queryKey: ["local-catalog", "get_local_podcast", id] }),
        client.invalidateQueries({ queryKey: ["episode-archive", id] }),
      ]);
    }
  }));
  // A first RSS refresh can cache existing episodes without creating notices.
  // Refresh Home even when the native command reports zero new notifications.
  if (results.some(r => r.status === "fulfilled")) {
    await client.invalidateQueries({ queryKey: subscriptionEpisodesKey });
  }
  return results.filter(r => r.status === "rejected").length;
}

export function useReleaseChecks(monitor = false) {
  const ids = usePlayer(s => s.subscriptions);
  const client = useQueryClient();
  const queryKey = ["release-checks", ids];
  const result = useQuery({
    queryKey, queryFn: () => check(client, ids, false), enabled: monitor && isTauri() && ids.length > 0,
    staleTime: 60_000, refetchInterval: monitor ? interval : false, refetchIntervalInBackground: true,
    networkMode: "always", refetchOnWindowFocus: true, retry: false,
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
