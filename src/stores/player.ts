import { create } from "zustand";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { DirectoryPodcast } from "../lib/directory";
import { readCollections, savePreview, writeActivity } from "../lib/listening";
import { episodeById } from "../mocks/catalog";
import type { Episode } from "../domain/catalog";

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
  history: string[];
  previousIds: string[];
  subscriptions: string[];
  favorites: string[];
  followedShows: DirectoryPodcast[];
  ready: boolean;
  collectionError: string | null;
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
let pendingSeek: number | null = null;
let restoring: Promise<void> | undefined;
let checkpoint: { id: string; time: number; at: number } | undefined;

function collectionFailure(error: unknown) {
  usePlayer.setState({ collectionError: typeof error === "string" ? error : "Couldn't save or load your listening activity. Try again." });
}

export function restoreListening() {
  if (!restoring && !usePlayer.getState().ready) {
    usePlayer.setState({ collectionError: null });
    restoring = readCollections().then(data => usePlayer.setState({ ...data, ready: true }))
      .catch(collectionFailure).finally(() => { restoring = undefined; });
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
  if (!current || !history.includes(current)) return;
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
  } catch (error) { collectionFailure(error); }
  finally { usePlayer.setState(s => ({ pendingActions: s.pendingActions.filter(id => id !== key) })); }
}

function playMedia() {
  if (!audio) return;
  const request = ++playRequest;
  usePlayer.setState({ loading: true, error: null });
  void audio.play().catch(() => {
    if (request === playRequest) usePlayer.setState({
      playing: false, loading: false, error: "Couldn’t play this audio. Try again.",
    });
  });
}

function recordPosition() {
  const { current, progress } = usePlayer.getState();
  if (!current || !audio || audio.readyState < 1 || audio.currentSrc !== audio.src || pendingSeek !== null) return;
  const time = audio.currentTime;
  if (Number.isFinite(time) && progress[current] !== time) {
    usePlayer.setState({ progress: { ...progress, [current]: time } });
  }
}

export const usePlayer = create<PlaybackState>((set, get) => ({
  tracks: { ...episodeById },
  current: null, durations: {}, playing: false, loading: false, error: null,
  progress: {}, volume: 58, queue: [], history: [], previousIds: [], subscriptions: [], favorites: [],
  followedShows: [], ready: false, collectionError: null, pendingActions: [],
  play: selection => {
    const episode = typeof selection === "string" ? get().tracks[selection] : selection;
    if (!episode?.playbackUrl || !audio) return;
    const id = episode.id;
    const s = get();
    if (s.tracks[id] !== episode) set({ tracks: { ...s.tracks, [id]: episode } });
    if (id !== s.current || audio.getAttribute("src") !== episode.playbackUrl) {
      recordPosition();
      storePosition(true);
      audio.pause();
      pendingSeek = trackIds(episode).map(key => get().progress[key]).find(time => time !== undefined) ?? 0;
      audio.src = episode.playbackUrl;
      set({ current: id, playing: false,
        previousIds: s.current && s.current !== id ? [...s.previousIds, s.current] : s.previousIds,
        queue: s.queue.filter(item => item !== id) });
    } else if (audio.error) {
      pendingSeek = s.progress[id] ?? 0;
      audio.load();
    } else if (audio.ended) {
      audio.currentTime = 0;
    }
    playMedia();
  },
  toggle: () => {
    const s = get();
    if (!audio || !s.current) return;
    if (!audio.paused || s.loading) {
      playRequest++;
      audio.pause();
      set({ loading: false });
    } else s.play(s.current);
  },
  seek: seconds => {
    const { current, tracks, durations } = get();
    if (!audio || !current || !Number.isFinite(seconds)) return;
    const time = Math.max(0, Math.min(durationOf(tracks[current], durations) || seconds, seconds));
    if (audio.readyState < 1) { pendingSeek = time; return; }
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
    const s = get();
    const id = s.previousIds.at(-1);
    if (!id || !s.current) { s.seek(0); return; }
    s.play(id);
    set({ previousIds: s.previousIds.slice(0, -1), queue: [s.current, ...get().queue.filter(item => item !== s.current)] });
  },
  next: () => {
    const id = get().queue[0];
    if (id) get().play(id);
    else { audio?.pause(); set({ playing: false, loading: false }); }
  },
  enqueue: selection => set(s => {
    const episode = typeof selection === "string" ? s.tracks[selection] : selection;
    if (!episode?.playbackUrl || episode.id === s.current || s.queue.includes(episode.id)) return {};
    return { tracks: { ...s.tracks, [episode.id]: episode }, queue: [...s.queue, episode.id] };
  }),
  move: (id, offset) => set(s => {
    const from = s.queue.indexOf(id);
    if (from < 0) return {};
    const queue = s.queue.filter(item => item !== id);
    queue.splice(Math.max(0, Math.min(from + offset, queue.length)), 0, id);
    return { queue };
  }),
  remove: id => set(s => ({ queue: s.queue.filter(item => item !== id) })),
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

// The shell owns the element. Screens only issue commands against this store.
export function bindAudioElement(element: HTMLAudioElement | null) {
  if (!element) return;
  audio = element;
  element.volume = usePlayer.getState().volume / 100;
  const events = new AbortController();
  const options = { signal: events.signal };
  element.addEventListener("loadedmetadata", () => {
    const { current, tracks, durations } = usePlayer.getState();
    if (!current || element.currentSrc !== element.src) return;
    const duration = Number.isFinite(element.duration) ? element.duration : durationOf(tracks[current], durations);
    usePlayer.setState({ durations: { ...durations, [current]: duration } });
    if (pendingSeek !== null) {
      if (pendingSeek > 0 && pendingSeek < duration) element.currentTime = pendingSeek;
      pendingSeek = null;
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
    if (!current || element.paused || element.currentSrc !== element.src) return;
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
    if (element.error) usePlayer.setState({ playing: false, loading: false, error: "The episode audio is unavailable." });
  }, options);
  return () => {
    flush();
    playRequest++;
    events.abort();
    element.pause();
    audio = null;
  };
}
