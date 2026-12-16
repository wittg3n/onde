import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";
import type { Episode } from "../domain/catalog";
import { cover, showById } from "../mocks/catalog";
import type { DirectoryEpisode } from "./directory";
import type { LocalEpisode } from "./local-catalog";

let originRequest: Promise<string> | undefined;

/** The native origin is immutable for this process. Share the in-flight IPC. */
export function getMediaOrigin(): Promise<string> {
  if (!originRequest) {
    originRequest = invoke<string>("get_media_origin").catch(error => {
      originRequest = undefined;
      throw error;
    });
  }
  return originRequest;
}

export function useMediaOrigin(enabled: boolean) {
  return useQuery({
    queryKey: ["publisher-media-origin"], queryFn: getMediaOrigin,
    enabled: enabled && isTauri(), networkMode: "always", staleTime: Infinity, retry: 1,
  });
}

export function mediaUrl(origin?: string, id?: string | null) {
  return origin && id && /^[1-9]\d*$/.test(id) ? origin + id : undefined;
}

export function catalogTrack(item: LocalEpisode | DirectoryEpisode, origin?: string, podcastArtworkId?: string | null): Episode {
  const localId = "id" in item ? item.id : item.localId;
  const podcast = "podcastId" in item ? item.podcastId : item.podcastLocalId ?? item.podcastDirectoryId;
  return {
    id: localId ? "local:" + localId : "directory:" + item.directoryId,
    title: item.title, show: podcast, duration: item.durationSeconds ?? 0,
    playbackUrl: mediaUrl(origin, item.audioId),
    publisher: {
      directoryId: item.directoryId,
      podcastTitle: item.podcastTitle,
      episodePath: localId ? "/episodes/local/" + localId : "/episodes/directory/" + item.directoryId,
      artwork: mediaUrl(origin, item.artworkId), podcastArtwork: mediaUrl(origin, item.podcastArtworkId ?? podcastArtworkId),
    },
  };
}

export const episodePath = (episode: Episode) => episode.publisher?.episodePath ?? "/episodes/" + encodeURIComponent(episode.id);
export const podcastTitle = (episode: Episode) => episode.publisher?.podcastTitle ?? showById[episode.show]?.title ?? "";
export const episodeArt = (episode: Episode) => episode.publisher ? episode.publisher.artwork : cover(episode.cover ?? episode.show);
