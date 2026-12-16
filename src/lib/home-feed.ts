import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";
import type { LocalEpisode } from "./local-catalog";
import type { DirectoryPodcast } from "./directory";

export const subscriptionEpisodesKey = ["home-subscription-episodes"] as const;
export function useSubscriptionEpisodes(ids: string[]) {
  return useQuery({
    queryKey: [...subscriptionEpisodesKey, ids],
    queryFn: () => invoke<LocalEpisode[]>("get_subscription_episodes"),
    enabled: isTauri() && ids.length > 0,
    networkMode: "always", retry: false, staleTime: 60_000,
  });
}

interface EnglishChart { podcasts: DirectoryPodcast[]; warning: string | null }
export function useHomeEnglishChart() {
  return useQuery({
    queryKey: ["home-charthaus", "en", "v1"],
    queryFn: () => invoke<EnglishChart>("get_home_english_chart"),
    enabled: isTauri(), networkMode: "always", retry: false,
    // Rust can return a cached chart after a failed refresh. Keep it visible,
    // but allow reconnect/focus to retry instead of treating it as fresh.
    staleTime: query => query.state.data?.warning ? 0 : 60 * 60_000,
    refetchOnReconnect: true,
    refetchInterval: query => query.state.data?.warning || query.state.status === "error"
      ? 5 * 60_000 : false,
  });
}
export function useHomeChartEpisodes(chartUpdatedAt: number, enabled: boolean) {
  return useQuery({
    queryKey: ["home-charthaus-episodes", chartUpdatedAt],
    queryFn: () => invoke<{ episodes: LocalEpisode[]; excludedIds: string[] }>("get_home_chart_episodes"),
    enabled: isTauri() && enabled && chartUpdatedAt > 0,
    networkMode: "always", retry: false, staleTime: 60 * 60_000,
  });
}

export interface Regional {
  country: string;
  language: string;
  podcasts: DirectoryPodcast[];
  source: string;
  warning: string | null;
}
export function useRegionalSuggestions() {
  return useQuery({
    queryKey: ["home-regional-suggestions", "v1"],
    queryFn: () => invoke<Regional>("get_regional_podcasts"),
    enabled: isTauri(), networkMode: "always", staleTime: 30 * 60_000, retry: false,
    refetchOnWindowFocus: true,
  });
}

export interface EnglishCatalog { localIds: string[]; directoryIds: string[] }
export function useHomeEnglishCatalog(sources: readonly unknown[], enabled = true) {
  return useQuery({
    queryKey: ["home-english-catalog", "v2", ...sources],
    queryFn: () => invoke<EnglishCatalog>("get_home_english_catalog"),
    enabled: isTauri() && enabled, networkMode: "always", retry: false, staleTime: 0,
  });
}
