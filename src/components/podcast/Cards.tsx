import { LoaderCircle, Pause, Play } from "lucide-react";
import type { Podcast, Episode } from "../../domain/catalog";
import { durationOf, usePlayer } from "../../stores/player";
import { Card } from "../ui/primitives";
import { podcastTitle } from "../../lib/episode-media";
import { TrackArtwork } from "./CatalogMedia";
import { EpisodeRow } from "./EpisodeRow";
import { DirectoryShows } from "./DirectoryResults";
import "../../styles/continue-listening.css";

export function ContinueListeningCard({ episode }: { episode: Episode }) {
  const elapsed = usePlayer(s => s.progress[episode.id] ?? 0);
  const duration = usePlayer(s => durationOf(episode, s.durations));
  const current = usePlayer(s => s.current === episode.id);
  const playing = usePlayer(s => s.current === episode.id && s.playing);
  const loading = usePlayer(s => s.current === episode.id && s.loading);
  const play = usePlayer(s => s.play);
  const toggle = usePlayer(s => s.toggle);
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const position = Math.max(0, Math.min(total, Number.isFinite(elapsed) ? elapsed : 0));
  const percent = total > 0 ? Math.min(100, Math.floor(position / total * 100)) : 0;
  const remaining = Math.ceil((total - position) / 60);
  const timeLabel = total > 0 ? `${remaining} min left` : "Duration unavailable";
  const active = playing || loading;
  const available = !!episode.playbackUrl || active;
  const action = loading ? "Cancel loading" : playing ? "Pause" : "Resume";
  const showTitle = podcastTitle(episode);

  return (
    <Card className="continue-card onde-resume-card" data-playing={active}>
      <button
        type="button"
        className="onde-resume-action"
        aria-label={`${action}: ${episode.title}${showTitle ? `, ${showTitle}` : ""}. ${timeLabel}`}
        disabled={!available}
        onClick={() => current ? toggle() : play(episode.id)}
      >
        <TrackArtwork track={episode} className="onde-resume-art" />
        <span className="onde-resume-copy">
          <strong className="onde-resume-title" dir="auto" title={episode.title}>
            {episode.title}
          </strong>
          {showTitle && <span className="onde-resume-show" dir="auto" title={showTitle}>{showTitle}</span>}
          <span className="onde-resume-progress">
            {total > 0 && <progress value={position} max={total} aria-label="Listening progress" />}
            <span className="onde-resume-meta">
              <span>{available ? timeLabel : "Audio unavailable"}</span>
              {total > 0 && <span>{percent}%</span>}
            </span>
          </span>
        </span>
        <span className="onde-resume-control" aria-hidden="true">
          {loading ? <LoaderCircle className="onde-resume-spinner" /> : playing ? <Pause /> : <Play />}
        </span>
      </button>
    </Card>
  );
}

// Use the same card for the browser preview and the native directory.
export function PodcastGrid({ items }: { items: Podcast[] }) {
  return <DirectoryShows shows={items.map(show => ({
    ...show, localId: show.id, artworkId: null, preview: true,
  }))} />;
}

export function EpisodeList({ items }: { items: Episode[] }) {
  return <ul className="er-list">{items.map(episode => <EpisodeRow key={episode.id} track={episode} />)}</ul>;
}
