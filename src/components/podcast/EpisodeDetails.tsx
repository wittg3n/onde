import { ErrorState } from "../ui/ErrorState";
import { EpisodeHeroSkeleton } from "./PodcastSkeletons";
import { EmptyState } from "../ui/EmptyState";
import { useMemo } from "react";
import { ArrowLeft, ArrowUpRight, Check, Clock3, FileText, Headphones, ListPlus, LoaderCircle, Pause, Play } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { backFromDetails, previousParentDelta } from "../../lib/detail-navigation";
import type { Episode } from "../../domain/catalog";
import { catalogTrack, podcastTitle, useMediaOrigin } from "../../lib/episode-media";
import type { DirectoryEpisode } from "../../lib/directory";
import type { LocalEpisode } from "../../lib/local-catalog";
import { durationOf, trackIds, usePlayer } from "../../stores/player";
import { TrackArtwork } from "./CatalogMedia";
import { LikeButton } from "./CollectionActions";
import "../../styles/episode-details.css";

// Treat publisher descriptions as text, never as executable markup.
function showNotes(value?: string) {
  if (!value) return [];
  const template = document.createElement("template");
  template.innerHTML = value;
  template.content.querySelectorAll("script,style,iframe,object,template").forEach(node => node.remove());
  template.content.querySelectorAll("br").forEach(node => node.replaceWith("\n"));
  template.content.querySelectorAll("p,div,li,blockquote,h1,h2,h3,h4,h5,h6,section").forEach(node => {
    node.prepend("\n");
    node.append("\n");
  });
  return (template.content.textContent ?? "").split(/\n+/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function timeLabel(seconds: number) {
  const total = Math.max(0, Math.ceil(seconds / 60));
  if (total < 60) return `${total} min`;
  return `${Math.floor(total / 60)} hr${total % 60 ? ` ${total % 60} min` : ""}`;
}

export function EpisodeBack({ fallback = "/discover" }: { fallback?: string }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return <button type="button" className="ed-back" onClick={() => backFromDetails(navigate, pathname, fallback)}><ArrowLeft aria-hidden="true" /> Back</button>;
}

type DetailsProps = {
  track: Episode;
  parentPath: string;
  description?: string;
  publishedAt?: number | null;
  mediaLoading?: boolean;
  mediaError?: boolean;
  retryMedia?: () => void;
};

export function EpisodeDetails({ track, parentPath, description, publishedAt, mediaLoading, mediaError, retryMedia }: DetailsProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const current = usePlayer(s => s.current === track.id);
  const playing = usePlayer(s => s.current === track.id && s.playing);
  const loading = usePlayer(s => s.current === track.id && s.loading);
  const error = usePlayer(s => s.current === track.id ? s.error : null);
  const queued = usePlayer(s => s.queue.includes(track.id));
  const position = usePlayer(s => trackIds(track).map(id => s.progress[id]).find(value => value !== undefined) ?? 0);
  const duration = usePlayer(s => durationOf(track, s.durations));
  const play = usePlayer(s => s.play);
  const toggle = usePlayer(s => s.toggle);
  const enqueue = usePlayer(s => s.enqueue);
  const validDuration = Number.isFinite(duration) && duration > 0;
  const elapsed = validDuration && Number.isFinite(position) ? Math.min(duration, Math.max(0, position)) : 0;
  const finished = validDuration && elapsed >= duration;
  const resume = elapsed > 0 && !finished;
  const percent = validDuration ? Math.round(elapsed / duration * 100) : 0;
  const date = publishedAt ? new Date(publishedAt * 1000) : null;
  const dateLabel = date && Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
  const show = podcastTitle(track);
  const label = loading ? "Cancel loading" : playing ? "Pause" : error ? "Try again" : resume ? "Resume" : finished ? "Play again" : "Play episode";
  const paragraphs = useMemo(() => showNotes(description), [description]);
  const disabled = !track.playbackUrl && !(current && (playing || loading));
  return <article className="onde-episode-details">
    <EpisodeBack fallback={parentPath} />
    <header className="ed-hero">
      <div className="ed-atmosphere" aria-hidden="true"><TrackArtwork track={track} /></div>
      <TrackArtwork track={track} className="ed-cover" />
      <div className="ed-copy">
        <div className="ed-heading">
          <span className="ed-eyebrow"><Headphones aria-hidden="true" /> Episode</span>
          <h1 dir="auto">{track.title}</h1>
          <Link className="ed-parent" to={parentPath} onClick={event => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const delta = previousParentDelta(pathname, parentPath);
            if (delta === undefined) return;
            event.preventDefault();
            void navigate(delta);
          }}><span dir="auto">{show || "View podcast"}</span><ArrowUpRight aria-hidden="true" /></Link>
          <div className="ed-meta">
            {track.number != null && <span>Episode {track.number}</span>}
            {dateLabel && <span>{dateLabel}</span>}
            {validDuration && <span><Clock3 aria-hidden="true" />{timeLabel(duration)}</span>}
          </div>
        </div>
        <div className="ed-actions">
          <button type="button" className="ed-play" disabled={disabled} onClick={() => current && (playing || loading) ? toggle() : play(track)}>
            {loading ? <LoaderCircle className="ed-spinner" aria-hidden="true" /> : playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}<span>{label}</span>
          </button>
          <LikeButton episode={track} />
          <button type="button" className="ed-secondary" disabled={!track.playbackUrl || queued || current} onClick={() => enqueue(track)}>
            {queued || current ? <Check aria-hidden="true" /> : <ListPlus aria-hidden="true" />}<span>{current ? "Now selected" : queued ? "Queued" : "Add to queue"}</span>
          </button>
        </div>
        {elapsed > 0 && <div className="ed-progress">
          <div><span>{finished ? "Finished" : `${timeLabel(duration - elapsed)} left`}</span><span>{percent}% listened</span></div>
          <progress value={elapsed} max={duration} aria-label="Listening progress" />
        </div>}
        {mediaLoading && !track.playbackUrl && <p className="ed-status" role="status">Preparing audio…</p>}
        {mediaError && !track.playbackUrl && <ErrorState variant="compact" title="Couldn’t prepare audio" description="Onde couldn’t prepare a playable audio source. Try again." retry={retryMedia} busy={mediaLoading} />}
        {!mediaLoading && !mediaError && !track.playbackUrl && <ErrorState variant="compact" severity="warning" title="Audio unavailable" description="The publisher hasn’t provided a playable audio source." />}
        {error && <ErrorState variant="compact" title="Playback interrupted" description={error} retry={() => play(track)} busy={loading} />}
      </div>
    </header>
    <section className="ed-notes" aria-label="About this episode">
      <h2>About this episode</h2>
      {paragraphs.length ? <div className="ed-notes-body">{paragraphs.map((text, i) => <p key={i} dir="auto">{text}</p>)}</div> : <EmptyState variant="inline" icon={<FileText />} title="No episode notes" description="The publisher did not provide a description for this episode." />}
    </section>
  </article>;
}

export function CatalogEpisodeDetails({ item, parentPath, resolvingAudio = false, resolveError = false, retryResolve }: { item: LocalEpisode | DirectoryEpisode; parentPath: string; resolvingAudio?: boolean; resolveError?: boolean; retryResolve?: () => void }) {
  const enabled = !!(item.artworkId || item.podcastArtworkId || item.audioId);
  const media = useMediaOrigin(enabled);
  return <EpisodeDetails track={catalogTrack(item, media.data)} parentPath={parentPath} description={item.description} publishedAt={item.publishedAt}
    mediaLoading={item.audioId ? media.isPending : resolvingAudio} mediaError={item.audioId ? media.isError : resolveError} retryMedia={item.audioId ? () => void media.refetch() : retryResolve} />;
}

export function EpisodeDetailsSkeleton() {
  return <div className="onde-episode-details" aria-busy="true">
    <EpisodeBack />
    <div role="status" aria-label="Loading episode details">
      <EpisodeHeroSkeleton />
    </div>
  </div>;
}
