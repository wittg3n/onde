import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";

export interface LocalPodcast {
  id: string;
  directoryId: string | null;
  artworkId: string | null;
  title: string;
  creator: string;
  description: string;
  category: string;
  language: string;
}

export interface LocalEpisode {
  id: string;
  directoryId: string | null;
  artworkId: string | null;
  podcastArtworkId: string | null;
  audioId: string | null;
  podcastId: string;
  podcastTitle: string;
  title: string;
  description: string;
  durationSeconds: number | null;
  publishedAt: number | null;
}

interface CatalogCommands {
  search_local_catalog: { podcasts: LocalPodcast[]; episodes: LocalEpisode[] };
  get_local_podcast: { podcast: LocalPodcast; episodes: LocalEpisode[] } | null;
  get_local_episode: LocalEpisode | null;
}

export function useLocalCatalog<C extends keyof CatalogCommands>(command: C, value: string, enabled = true) {
  return useQuery({
    queryKey: ["local-catalog", command, value],
    queryFn: () => invoke<CatalogCommands[C]>(command, command === "search_local_catalog" ? { query: value } : { id: value }),
    enabled: isTauri() && enabled,
    networkMode: "always",
    retry: false,
  });
}
