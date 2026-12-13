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

export interface Regional {
  country: string;
  podcasts: DirectoryPodcast[];
  warning: string | null;
}

export function useRegionalPodcasts() {
  return useQuery({
    queryKey: ["regional-podcasts", "english"],
    queryFn: () => invoke<Regional>("get_regional_podcasts"),
    enabled: isTauri(), networkMode: "always", staleTime: 30 * 60_000, retry: false,
  });
}

export interface EnglishCatalog { localIds: string[]; directoryIds: string[] }
export function useHomeEnglishCatalog(sources: readonly unknown[]) {
  return useQuery({
    queryKey: ["home-english-catalog", ...sources],
    queryFn: () => invoke<EnglishCatalog>("get_home_english_catalog"),
    enabled: isTauri(), networkMode: "always", retry: false, staleTime: 0,
    placeholderData: previous => previous,
  });
}
