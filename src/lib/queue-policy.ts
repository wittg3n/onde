import type { Episode } from "../domain/catalog";

export const AUTO_QUEUE_SIZE = 10;
export const episodeKeys = (track: Episode) => track.publisher?.directoryId
  ? [...new Set([track.id, `directory:${track.publisher.directoryId}`])]
  : [track.id];

export function sameEpisode(a: Episode | undefined, b: Episode | undefined) {
  return !!a && !!b && episodeKeys(a).some(key => episodeKeys(b).includes(key));
}

export interface QueueData {
  queue: string[];
  autoQueue: string[];
  tracks: Record<string, Episode>;
}

// A normal sequential advance keeps the remaining automatic entries. A direct
// jump (including to a later automatic entry) starts a new automatic sequence.
export function afterSelection(s: QueueData, episode: Episode, forceReset = false) {
  const firstAuto = s.tracks[s.autoQueue[0]];
  const sequential = !forceReset && sameEpisode(firstAuto, episode);
  const queue = s.queue.filter(id => !sameEpisode(s.tracks[id], episode) &&
    (sequential || !s.autoQueue.includes(id)));
  return { queue, autoQueue: sequential ? s.autoQueue.filter(id => queue.includes(id)) : [] };
}

export function appendAutomatic(s: QueueData, current: Episode, candidates: Episode[], excluded: string[]) {
  const tracks = { ...s.tracks };
  const queue = [...s.queue];
  const autoQueue = [...s.autoQueue];
  const seen = new Set([...episodeKeys(current), ...excluded]);
  for (const id of queue) for (const key of episodeKeys(tracks[id])) seen.add(key);
  for (const track of candidates) {
    if (autoQueue.length >= AUTO_QUEUE_SIZE) break;
    if (!track.playbackUrl || episodeKeys(track).some(key => seen.has(key))) continue;
    tracks[track.id] = track;
    queue.push(track.id);
    autoQueue.push(track.id);
    episodeKeys(track).forEach(key => seen.add(key));
  }
  return { queue, autoQueue, tracks };
}
