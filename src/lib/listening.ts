import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Episode } from "../domain/catalog";
import { episodeById, showById } from "../mocks/catalog";
import type { DirectoryEpisode, DirectoryPodcast } from "./directory";
import type { LocalEpisode } from "./local-catalog";
import { catalogTrack, getMediaOrigin } from "./episode-media";

interface Activity {
  episode: LocalEpisode | DirectoryEpisode;
  played: number | null;
  liked: number | null;
  position: number;
  duration: number;
}

interface Collections {
  history: string[];
  favorites: string[];
  subscriptions: string[];
  progress: Record<string, number>;
  durations: Record<string, number>;
}

const previewKey = "onde-preview-collections-v1";

export async function readCollections() {
  const tracks: Record<string, Episode> = { ...episodeById };
  const saved: Collections = {
    history: [],
    favorites: [],
    subscriptions: [],
    progress: {},
    durations: {},
  };
  let followedShows: DirectoryPodcast[] = [];
  if (isTauri()) {
    const dataRequest = invoke<{
      activity: Activity[];
      subscriptions: DirectoryPodcast[];
    }>("get_listening_state");
    // Start the local listener while SQLite is loading. Neither operation
    // fetches the actual audio. Catch the speculative promise even if no
    // stored track needs media or the database read fails.
    const originResult = getMediaOrigin().then(
      value => ({ ok: true as const, value }),
      error => ({ ok: false as const, error }),
    );
    const data = await dataRequest;
    const needsMedia = data.activity.some(
      ({ episode }) =>
        episode.artworkId || episode.podcastArtworkId || episode.audioId,
    );
    let origin: string | undefined;
    if (needsMedia) {
      const result = await originResult;
      if (!result.ok) throw result.error;
      origin = result.value;
    }
    const rows = data.activity.map((row) => {
      const track = catalogTrack(row.episode, origin);
      tracks[track.id] = track;
      saved.progress[track.id] = row.position;
      if (row.duration > 0) saved.durations[track.id] = row.duration;
      return { id: track.id, played: row.played, liked: row.liked };
    });
    const ordered = (key: "played" | "liked") =>
      rows
        .filter((row) => row[key] !== null)
        .sort((a, b) => b[key]! - a[key]!)
        .map((row) => row.id);
    saved.history = ordered("played");
    saved.favorites = ordered("liked");
    followedShows = data.subscriptions;
    saved.subscriptions = followedShows.map((show) => show.localId);
  } else {
    const raw = localStorage.getItem(previewKey);
    if (raw) {
      const value = JSON.parse(raw);
      for (const key of ["history", "favorites", "subscriptions"] as const) {
        const catalog = key === "subscriptions" ? showById : tracks;
        if (Array.isArray(value[key]))
          saved[key] = value[key].filter(
            (id: unknown) =>
              typeof id === "string" && Object.hasOwn(catalog, id),
          );
      }
      for (const key of ["progress", "durations"] as const) {
        for (const [id, seconds] of Object.entries(value[key] ?? {})) {
          if (
            Object.hasOwn(tracks, id) &&
            typeof seconds === "number" &&
            Number.isFinite(seconds) &&
            seconds >= 0
          )
            saved[key][id] = seconds;
        }
      }
    }
  }
  return { ...saved, tracks, followedShows };
}

export function savePreview({
  history,
  favorites,
  subscriptions,
  progress,
  durations,
}: Collections) {
  localStorage.setItem(
    previewKey,
    JSON.stringify({ history, favorites, subscriptions, progress, durations }),
  );
}

type Change =
  | { kind: "play" }
  | { kind: "like"; value: boolean }
  | { kind: "progress"; position: number; duration: number };
// Preserve the playback event order even when SQLite or the WebView bridge is busy.
let pending = Promise.resolve();
export function writeActivity(key: string, change: Change) {
  const operation = pending.then(() =>
    invoke<void>("update_episode_activity", { key, change }),
  );
  pending = operation.catch(() => {});
  return operation;
}

// Home recommendations read committed local playback activity.
export function waitForActivityWrites() { return pending; }
