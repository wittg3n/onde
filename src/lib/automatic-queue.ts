import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Episode } from "../domain/catalog";
import type { LocalEpisode } from "./local-catalog";
import { catalogTrack, getMediaOrigin } from "./episode-media";
import { episodes } from "../mocks/catalog";

export async function fetchAutomaticQueue(current: Episode, excluded: string[], count: number): Promise<{ tracks: Episode[]; warning: string | null }> {
  if (!isTauri()) {
    const ordered = episodes.filter(ep => ep.show === current.show).sort((a,b) => (b.number ?? 0) - (a.number ?? 0));
    const index = ordered.findIndex(ep => ep.id === current.id);
    return { tracks: index < 0 ? [] : ordered.slice(index + 1).filter(ep => !excluded.includes(ep.id) && ep.playbackUrl).slice(0, count), warning: null };
  }
  const result = await invoke<{ episodes: LocalEpisode[]; warning: string | null }>("get_queue_successors", { key: current.id, excluded, count });
  if (!result.episodes.length) return { tracks: [], warning: result.warning };
  const origin = await getMediaOrigin();
  return { tracks: result.episodes.map(ep => catalogTrack(ep, origin)), warning: result.warning };
}
