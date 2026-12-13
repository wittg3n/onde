import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";

export type DirectoryRequest =
  | { kind: "search" | "creator"; query: string }
  | { kind: "feed" | "episode" | "episodes"; id: string }
  | { kind: "trending"; category?: number; language?: string }
  | { kind: "recent" | "recentEnglish" | "categories" };

export interface DirectoryPodcast {
  localId: string;
  artworkId: string | null;
  title: string;
  creator: string;
  category: string;
}

export interface DirectoryEpisode {
  directoryId: string;
  artworkId: string | null;
  podcastArtworkId: string | null;
  audioId: string | null;
  localId: string | null;
  podcastDirectoryId: string;
  podcastLocalId: string | null;
  title: string;
  podcastTitle: string;
  description: string;
  durationSeconds: number | null;
  publishedAt: number | null;
}

interface DirectoryResult {
  page: { podcasts: DirectoryPodcast[]; episodes: DirectoryEpisode[]; categories: { id: number; name: string }[] };
  fetchedAt: number;
  warning: string | null;
}

export function useDirectory(request: DirectoryRequest, enabled = true) {
  return useQuery({
    queryKey: ["directory", request],
    queryFn: () => invoke<DirectoryResult>("query_directory", { request }),
    enabled: isTauri() && enabled,
    // The native command can serve SQLite while the device is offline.
    networkMode: "always",
    retry: false,
    staleTime: query => query.state.data?.warning ? 0 : 60000,
  });
}
