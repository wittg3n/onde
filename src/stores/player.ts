import { playbackError } from "../lib/error-policy";
import { create } from "zustand";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { DirectoryPodcast } from "../lib/directory";
import { readCollections, savePreview, waitForActivityWrites, writeActivity } from "../lib/listening";
import { episodeById } from "../mocks/catalog";
import type { Episode } from "../domain/catalog";
import { fetchAutomaticQueue } from "../lib/automatic-queue";
import { markStartup, RESTORED_QUEUE_DELAY_MS } from "../lib/startup";
import { AUTO_QUEUE_SIZE, afterSelection, appendAutomatic, episodeKeys, sameEpisode } from "../lib/queue-policy";

interface PlaybackState {
  tracks: Record<string, Episode>;
  current: string | null;
  durations: Record<string, number>;
  playing: boolean;
  loading: boolean;
  error: string | null;
  progress: Record<string, number>;
  volume: number;
  queue: string[];
  autoQueue: string[];
  queueExcluded: string[];
  queueLoading: boolean;
  queueError: string | null;
  refreshQueue: () => void;
  history: string[];
  previousIds: string[];
  subscriptions: string[];
  favorites: string[];
  followedShows: DirectoryPodcast[];
  ready: boolean;
  collectionError: string | null;
  collectionOperation: "restore" | "subscribe" | "like" | "activity" | null;
  pendingActions: string[];
  play: (episode: string | Episode) => void;
  toggle: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  previous: () => void;
  next: () => void;
  enqueue: (episode: string | Episode) => void;
  move: (id: string, offset: number) => void;
  remove: (id: string) => void;
  subscribe: (id: string, show?: DirectoryPodcast) => void;
  favorite: (episode: string | Episode) => void;
}

export function durationOf(episode: Episode, durations: Record<string, number>) {
  return durations[episode.id] ?? episode.duration;
}

let audio: HTMLAudioElement | null = null;
let playRequest = 0;
let queueRequest = 0;
let waitingForQueue = false;
let closingPlayback = false;
let restoredQueueTimer: ReturnType<typeof setTimeout> | undefined;

function clearRestoredQueueTimer() {
  if (restoredQueueTimer !== undefined) clearTimeout(restoredQueueTimer);
  restoredQueueTimer = undefined;
}

// Opening the queue or resuming playback promotes deferred work immediately.
export function ensureRestoredQueue() {
  if (restoredQueueTimer !== undefined) refreshAutomaticQueue();
}

function scheduleRestoredQueue() {
  clearRestoredQueueTimer();
  if (closingPlayback) return;
  restoredQueueTimer = setTimeout(ensureRestoredQueue, RESTORED_QUEUE_DELAY_MS);
  usePlayer.setState({ queueLoading: true, queueError: null });
}

// No timer/polling: build once on selection and refill only after a queue change.
function refreshAutomaticQueue() {
  clearRestoredQueueTimer();
  if (closingPlayback) return;
  const s = usePlayer.getState();
  const current = s.current ? s.tracks[s.current] : undefined;
  if (!current) return;
  const count = AUTO_QUEUE_SIZE - s.autoQueue.length;
  const request = ++queueRequest;
  if (count <= 0) {
    usePlayer.setState({ queueLoading: false, queueError: null });
    return;
  }
  const excluded = [...new Set([...s.queueExcluded, ...s.queue.flatMap(id => episodeKeys(s.tracks[id])), ...episodeKeys(current)])];
  usePlayer.setState({ queueLoading: true, queueError: null });
  // Coalesce synchronous selection/reorder updates (e.g. Previous).
  void Promise.resolve().then(() => request === queueRequest
    ? fetchAutomaticQueue(current, excluded, count) : null).then(result => {
    if (!result) return;
    const { tracks, warning } = result;
    if (request !== queueRequest || usePlayer.getState().current !== current.id) return;
    usePlayer.setState(state => ({ ...appendAutomatic(state, current, tracks, state.queueExcluded), queueLoading: false, queueError: warning }));
    if (waitingForQueue) {
      waitingForQueue = false;
      if (audio?.ended && usePlayer.getState().queue.length) usePlayer.getState().next();
    }
  }).catch((error: unknown) => {
    if (request !== queueRequest || usePlayer.getState().current !== current.id) return;
    waitingForQueue = false;
    usePlayer.setState({ queueLoading: false, queueError: typeof error === "string" ? error : "Couldn't load upcoming episodes. Try again." });
  });
}
let pendingSeek: number | null = null;
let restoring: Promise<void> | undefined;
let checkpoint: { id: string; time: number; at: number } | undefined;

function collectionFailure(error: unknown, operation: PlaybackState["collectionOperation"] = "activity") {
  usePlayer.setState({ collectionOperation: operation, collectionError: typeof error === "string" ? error : "Couldn’t save or load listening activity." });
}

export function restoreListening() {
  if (!restoring && !usePlayer.getState().ready) {
    markStartup("local-restore-start");
    usePlayer.setState({ collectionError: null });
    restoring = readCollections().then(data => {
      // `played` in SQLite is a monotonic sequence, not a timestamp. History
      // is already sorted by that sequence, so the first entry is the exact
      // last successfully played episode, not the last liked or opened item.
      const last = data.history[0];
      const current = last && data.tracks[last] ? last : null;
      if (current) checkpoint = { id: current, time: data.progress[current] ?? 0, at: Date.now() };
      // Deliberately do not assign audio.src, call play(), or write a play
      // event here. The fresh media origin is resolved by readCollections().
      usePlayer.setState({ ...data, current, ready: true, playing: false, loading: false, error: null });
      markStartup("local-restored");
      if (current) scheduleRestoredQueue();
    })
      .catch(error => collectionFailure(error, "restore")).finally(() => { restoring = undefined; });
  }
  return restoring;
}

export function trackIds(episode: Episode) {
  const directory = episode.publisher?.directoryId;
  return directory ? [episode.id, "directory:" + directory] : [episode.id];
}

function previewCheckpoint() {
  try { savePreview(usePlayer.getState()); } catch (error) { collectionFailure(error); }
}

function storePosition(force = false) {
  const { current, tracks, history, progress, durations } = usePlayer.getState();
  if (!current || !tracks[current] || !history.includes(current)) return;
  const time = progress[current] ?? 0;
  const at = Date.now();
  if (checkpoint?.id === current && (time === checkpoint.time || (!force && at - checkpoint.at < 5000))) return;
  checkpoint = { id: current, time, at };
  if (!isTauri()) { previewCheckpoint(); return; }
  void writeActivity(current, { kind: "progress", position: time, duration: durationOf(tracks[current], durations) })
    .catch(error => { checkpoint = undefined; collectionFailure(error); });
}

async function changeCollection(key: string, action: () => Promise<void>) {
  const state = usePlayer.getState();
  if (!state.ready || state.pendingActions.includes(key)) return;
  usePlayer.setState(s => ({ pendingActions: [...s.pendingActions, key], collectionError: null }));
  try {
    await action();
    if (!isTauri()) previewCheckpoint();
  } catch (error) { collectionFailure(error, key.startsWith("show:") ? "subscribe" : "like"); }
  finally { usePlayer.setState(s => ({ pendingActions: s.pendingActions.filter(id => id !== key) })); }
}

function playMedia() {
  if (!audio) return;
  const request = ++playRequest;
  usePlayer.setState({ loading: true, error: null });
  void audio.play().catch((failure: unknown) => {
    if (request === playRequest) usePlayer.setState({
      playing: false, loading: false, error: playbackError(audio?.error?.code, failure instanceof Error ? failure.name : undefined, !navigator.onLine),
    });
  });
}

function recordPosition() {
  const { current, tracks, progress } = usePlayer.getState();
  if (!current || !audio || audio.readyState < 1 || audio.currentSrc !== audio.src ||
      audio.getAttribute("src") !== tracks[current]?.playbackUrl || pendingSeek !== null) return;
  const time = audio.currentTime;
  if (Number.isFinite(time) && progress[current] !== time) {
    usePlayer.setState({ progress: { ...progress, [current]: time } });
  }
}

export const usePlayer = create<PlaybackState>((set, get) => ({
  tracks: { ...episodeById },
  current: null, durations: {}, playing: false, loading: false, error: null,
  progress: {}, volume: 58, queue: [], autoQueue: [], queueExcluded: [], queueLoading: false, queueError: null, refreshQueue: refreshAutomaticQueue, history: [], previousIds: [], subscriptions: [], favorites: [],
  followedShows: [], ready: false, collectionError: null, collectionOperation: null, pendingActions: [],
  play: selection => {
    const episode = typeof selection === "string" ? get().tracks[selection] : selection;
    if (closingPlayback || !get().ready || !episode || !audio) return;
    if (!episode.playbackUrl) {
      if (episode.id === get().current) set({ error: "Audio source unavailable or unsupported." });
      return;
    }
    const id = episode.id;
    const s = get();
    waitingForQueue = false;
    if (s.tracks[id] !== episode) set({ tracks: { ...s.tracks, [id]: episode } });
    if (id !== s.current || audio.getAttribute("src") !== episode.playbackUrl) {
      recordPosition();
      storePosition(true);
      audio.pause();
      pendingSeek = trackIds(episode).map(key => get().progress[key]).find(time => time !== undefined) ?? 0;
      audio.src = episode.playbackUrl;
      const changed = id !== s.current;
      if (changed) queueRequest++;
      set({ current: id, playing: false,
        previousIds: changed && s.current ? [...s.previousIds, s.current] : s.previousIds,
        ...(changed ? {
          ...afterSelection(s, episode),
          queueExcluded: s.current && s.tracks[s.current]?.show === episode.show ? s.queueExcluded : [],
          queueError: null, queueLoading: false,
        } : {}) });
      if (changed) refreshAutomaticQueue();
    } else if (audio.error) {
      pendingSeek = s.progress[id] ?? 0;
      audio.load();
    } else if (audio.ended) {
      audio.currentTime = 0;
    }
    ensureRestoredQueue();
    playMedia();
  },
  toggle: () => {
    const s = get();
    if (closingPlayback || !audio || !s.current) return;
    waitingForQueue = false;
    if (!audio.paused || s.loading) {
      playRequest++;
      audio.pause();
      set({ loading: false });
    } else s.play(s.current);
  },
  seek: seconds => {
    const { current, tracks, durations } = get();
    if (closingPlayback || !audio || !current || !Number.isFinite(seconds)) return;
    const time = Math.max(0, Math.min(durationOf(tracks[current], durations) || seconds, seconds));
    if (audio.readyState < 1 || pendingSeek !== null || audio.getAttribute("src") !== tracks[current]?.playbackUrl || audio.currentSrc !== audio.src) {
      // Allow seeking on a restored, paused episode before any audio is loaded.
      pendingSeek = time;
      set(state => ({ progress: { ...state.progress, [current]: time } }));
      storePosition(true);
      return;
    }
    audio.currentTime = time;
    recordPosition();
    storePosition(true);
  },
  setVolume: value => {
    if (!Number.isFinite(value)) return;
    const volume = Math.max(0, Math.min(100, value));
    if (audio) audio.volume = volume / 100;
    set({ volume });
  },
  previous: () => {
    if (closingPlayback) return;
    const s = get();
    const id = s.previousIds.at(-1);
    if (!id || !s.current) { s.seek(0); return; }
    s.play(id);
    const state = get();
    const prior = s.tracks[s.current];
    const duplicates = state.queue.filter(item => sameEpisode(state.tracks[item], prior));
    set({ previousIds: s.previousIds.slice(0, -1),
      queue: [s.current, ...state.queue.filter(item => !duplicates.includes(item))],
      autoQueue: state.autoQueue.filter(item => !duplicates.includes(item)) });
    refreshAutomaticQueue();
  },
  next: () => {
    if (closingPlayback) return;
    const id = get().queue[0];
    if (id) get().play(id);
    else {
      waitingForQueue = get().queueLoading && !!audio?.ended;
      audio?.pause();
      set({ playing: false, loading: false });
    }
  },
  enqueue: selection => {
    const s = get();
    const episode = typeof selection === "string" ? s.tracks[selection] : selection;
    if (!episode?.playbackUrl || sameEpisode(s.current ? s.tracks[s.current] : undefined, episode)) return;
    const existing = s.queue.find(id => sameEpisode(s.tracks[id], episode));
    if (existing && !s.autoQueue.includes(existing)) return;
    const queue = s.queue.filter(id => id !== existing);
    const autoQueue = s.autoQueue.filter(id => id !== existing);
    const boundary = queue.findIndex(id => autoQueue.includes(id));
    queue.splice(boundary < 0 ? queue.length : boundary, 0, episode.id);
    set({ tracks: { ...s.tracks, [episode.id]: episode }, queue, autoQueue });
    if (existing || s.queueLoading) refreshAutomaticQueue();
  },
  move: (id, offset) => {
    const s = get();
    const from = s.queue.indexOf(id);
    if (from < 0 || !Number.isInteger(offset)) return;
    const to = Math.max(0, Math.min(from + offset, s.queue.length - 1));
    if (from === to) return;
    const queue = s.queue.filter(item => item !== id);
    queue.splice(to, 0, id);
    // Explicit moves become manual choices and survive channel changes.
    const autoQueue = s.autoQueue.filter(item => item !== id);
    set({ queue, autoQueue });
    if (s.autoQueue.includes(id)) refreshAutomaticQueue();
  },
  remove: id => {
    const s = get();
    if (!s.queue.includes(id)) return;
    const auto = s.autoQueue.includes(id);
    set({ queue: s.queue.filter(item => item !== id), autoQueue: s.autoQueue.filter(item => item !== id),
      queueExcluded: [...new Set([...s.queueExcluded, ...episodeKeys(s.tracks[id])])] });
    if (auto) refreshAutomaticQueue();
  },
  subscribe: (id, show) => void changeCollection("show:" + id, async () => {
    const value = !get().subscriptions.includes(id);
    if (isTauri()) await invoke("set_subscription", { id, value });
    set(s => ({ subscriptions: value ? [id, ...s.subscriptions] : s.subscriptions.filter(key => key !== id),
      followedShows: value && show ? [show, ...s.followedShows] : s.followedShows.filter(item => item.localId !== id) }));
  }),
  favorite: selection => {
    const episode = typeof selection === "string" ? get().tracks[selection] : selection;
    if (!episode) return;
    const ids = trackIds(episode);
    void changeCollection("like:" + episode.id, async () => {
      const value = !get().favorites.some(id => ids.includes(id));
      if (isTauri()) await writeActivity(episode.id, { kind: "like", value });
      set(s => ({ tracks: { ...s.tracks, [episode.id]: !episode.playbackUrl && s.tracks[episode.id]?.playbackUrl ? s.tracks[episode.id] : episode },
        favorites: [...(value ? [episode.id] : []), ...s.favorites.filter(id => !ids.includes(id))] }));
    });
  },
}));

// Called on a normal native close, before the window is destroyed. Pause
// first so no new playback activity is written while the IPC queue drains.
export async function preparePlaybackClose() {
  closingPlayback = true;
  clearRestoredQueueTimer();
  waitingForQueue = false;
  playRequest++;
  queueRequest++;
  audio?.pause();
  recordPosition();
  storePosition(true);
  usePlayer.setState({ playing: false, loading: false, queueLoading: false });
  await waitForActivityWrites();
}

export function cancelPlaybackClose() {
  closingPlayback = false;
  refreshAutomaticQueue();
}

// The shell owns the element. Screens only issue commands against this store.
export function bindAudioElement(element: HTMLAudioElement | null) {
  if (!element) return;
  audio = element;
  element.volume = usePlayer.getState().volume / 100;
  const events = new AbortController();
  const options = { signal: events.signal };
  element.addEventListener("loadedmetadata", () => {
    const { current, tracks, durations } = usePlayer.getState();
    if (!current || element.currentSrc !== element.src || element.getAttribute("src") !== tracks[current]?.playbackUrl) return;
    const duration = Number.isFinite(element.duration) ? element.duration : durationOf(tracks[current], durations);
    usePlayer.setState({ durations: { ...durations, [current]: duration } });
    if (pendingSeek !== null) {
      // A completed episode starts over only when the user presses Play.
      // Do not change its saved progress merely by restoring the player.
      const target = Number.isFinite(pendingSeek) && pendingSeek > 0 && pendingSeek < duration ? pendingSeek : 0;
      element.currentTime = target;
      pendingSeek = null;
      usePlayer.setState(state => ({ progress: { ...state.progress, [current]: target } }));
    }
  }, options);
  element.addEventListener("durationchange", () => {
    const { current, durations } = usePlayer.getState();
    if (current && element.currentSrc === element.src && Number.isFinite(element.duration) && element.duration > 0 && durations[current] !== element.duration) {
      usePlayer.setState({ durations: { ...durations, [current]: element.duration } });
    }
  }, options);
  element.addEventListener("playing", () => {
    const { current, history, tracks } = usePlayer.getState();
    if (closingPlayback || !current || element.paused || element.currentSrc !== element.src || element.getAttribute("src") !== tracks[current]?.playbackUrl) return;
    const ids = trackIds(tracks[current]);
    usePlayer.setState({ playing: true, loading: false, error: null,
      history: [current, ...history.filter(id => !ids.includes(id))] });
    if (isTauri()) void writeActivity(current, { kind: "play" }).catch(collectionFailure);
    else previewCheckpoint();
  }, options);
  element.addEventListener("timeupdate", () => { recordPosition(); storePosition(); }, options);
  const flush = () => { recordPosition(); storePosition(true); };
  window.addEventListener("pagehide", flush, options);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); }, options);
  element.addEventListener("pause", () => {
    if (element.paused) { flush(); usePlayer.setState({ playing: false }); }
  }, options);
  element.addEventListener("ended", () => {
    if (element.ended) { flush(); usePlayer.getState().next(); }
  }, options);
  element.addEventListener("error", () => {
    if (element.error) usePlayer.setState({ playing: false, loading: false, error: playbackError(element.error.code, undefined, !navigator.onLine) });
  }, options);
  return () => {
    flush();
    playRequest++;
    queueRequest++;
    waitingForQueue = false;
    usePlayer.setState({ queueLoading: false });
    events.abort();
    element.pause();
    audio = null;
  };
}
