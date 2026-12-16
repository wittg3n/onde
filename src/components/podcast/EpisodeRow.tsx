import { Ellipsis, LoaderCircle, Pause, Play } from "lucide-react";
import { Link } from "react-router";
import type { Episode } from "../../domain/catalog";
import { episodePath, podcastTitle } from "../../lib/episode-media";
import { sameEpisode } from "../../lib/queue-policy";
import { durationOf, trackIds, usePlayer } from "../../stores/player";
import { TrackArtwork } from "./Artwork";
import { LikeButton } from "./CollectionActions";
import { Button } from "../ui/primitives";
import { EpisodeActionMenu, type QueuePosition } from "./EpisodeActionMenu";
import "../../styles/episode-rows.css";

export type EpisodeRowVariant = "standard" | "history" | "compact";
type Props = {
  track: Episode;
  publishedAt?: number | null;
  showPodcast?: boolean;
  variant?: EpisodeRowVariant;
  queuePosition?: QueuePosition;
  nowPlaying?: boolean;
  onOpenDetails?: () => void;
};

function timeLabel(seconds: number) {
  if (seconds < 60) return "< 1 min";
  const minutes = Math.ceil(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours}h${rest ? ` ${rest}m` : ""}` : `${minutes} min`;
}

function dateLabel(value?: number | null) {
  if (!value) return "";
  const date = new Date(value * 1000);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date();
  const year = now.getFullYear();
  if (date.toDateString() === now.toDateString()) return "Today";
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: date.getFullYear() !== year ? "numeric" : undefined });
}

/** Shared row; only compact queue entries change the primary click from details to playback. */
export function EpisodeRow({ track, publishedAt, showPodcast = true, variant = "standard", queuePosition, nowPlaying = false, onOpenDetails }: Props) {
  const current = usePlayer(s => sameEpisode(s.current ? s.tracks[s.current] : undefined, track));
  const playing = usePlayer(s => s.playing && sameEpisode(s.current ? s.tracks[s.current] : undefined, track));
  const loading = usePlayer(s => s.loading && sameEpisode(s.current ? s.tracks[s.current] : undefined, track));
  const failed = usePlayer(s => sameEpisode(s.current ? s.tracks[s.current] : undefined, track) && !!s.error);
  const duration = usePlayer(s => durationOf(track, s.durations));
  const position = usePlayer(s => trackIds(track).map(id => s.progress[id]).find(value => Number.isFinite(value)) ?? 0);
  const { play, toggle } = usePlayer.getState();
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const elapsed = Math.max(0, total ? Math.min(total, position) : position);
  const finished = total > 0 && elapsed >= total;
  const started = elapsed > 0 && !finished;
  const active = playing || loading;
  const ready = usePlayer(s => s.ready);
  const available = !!track.playbackUrl || active;
  const action = loading ? "Cancel loading" : playing ? "Pause" : failed ? "Try again" : started ? "Resume" : "Play";
  const onPlay = () => current && active ? toggle() : play(track);
  const show = showPodcast ? podcastTitle(track) : "";
  const status = !available ? "Audio unavailable" : failed ? "Playback interrupted" : finished ? "Finished" : started ? total ? `${timeLabel(total - elapsed)} left` : `${timeLabel(elapsed)} played` : variant === "history" ? "Played" : "";
  const meta = [dateLabel(publishedAt), total > 0 ? timeLabel(total) : "", status, queuePosition && !queuePosition.automatic ? "Added to queue" : ""].filter(Boolean).join(" · ");
  const percent = total > 0 ? Math.min(100, Math.floor(elapsed / total * 100)) : 0;
  const content = <>
    <TrackArtwork track={track} className="er-artwork" />
    <span className="er-copy">
      <strong className="er-title" dir="auto" title={track.title}>{track.title}</strong>
      {show && <span className="er-show" dir="auto" title={show}>{show}</span>}
      <span className="er-meta" title={meta}>{meta || "Episode"}</span>
      {started && total > 0 && !nowPlaying && <span className="er-progress"><progress max={total} value={elapsed} aria-label={`Listening progress for ${track.title}`} /><span>{percent}%</span></span>}
    </span>
  </>;
  return <li className="er-row" data-variant={variant} data-playing={active} data-current={current} data-playback-error={failed}>
    {queuePosition || nowPlaying ? <button className="er-main" type="button" disabled={!ready || !available} aria-label={`${action}: ${track.title}`} onClick={onPlay}>{content}</button> : <Link className="er-main" to={episodePath(track)}>{content}</Link>}
    <div className="er-actions">
      {variant !== "compact" && <LikeButton episode={track} compact />}
      <Button className="er-play" size="compact" aria-label={`${action}: ${track.title}`} title={action} disabled={!ready || !available} onClick={onPlay}>
        {loading ? <LoaderCircle className="er-spinner" /> : playing ? <Pause /> : <Play />}
      </Button>
      <EpisodeActionMenu track={track} context={queuePosition || nowPlaying ? "queue" : "row"} queuePosition={queuePosition} onOpenDetails={onOpenDetails}
        trigger={<Button size="compact" className="er-more" aria-label={`Options for ${track.title}`}><Ellipsis aria-hidden="true" /></Button>} />
    </div>
  </li>;
}

export { EpisodeRowsSkeleton } from "./PodcastSkeletons";
