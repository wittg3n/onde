import { Check, ChevronRight, CirclePlus, Pause, Play } from "lucide-react";
import { Link } from "react-router";
import type { Podcast, Episode } from "../../domain/catalog";
import { cover } from "../../mocks/catalog";
import { durationOf, usePlayer } from "../../stores/player";
import { Card, IconButton } from "../ui/primitives";
import { episodePath, podcastTitle } from "../../lib/episode-media";
import { TrackArtwork } from "./CatalogMedia";
import { LikeButton } from "./CollectionActions";

export function ContinueListeningCard({ episode }: { episode: Episode }) {
  const { current, playing, progress, durations, play, toggle } = usePlayer();
  const elapsed = progress[episode.id] ?? 0;
  const duration = durationOf(episode, durations);
  const active = episode.id === current && playing;
  return <Card className="continue-card bg-card text-card-foreground">
    <button className="continue-action" aria-label={(active ? "Pause " : "Play ") + episode.title}
      onClick={() => current === episode.id ? toggle() : play(episode.id)}>
      <span className="episode-art"><TrackArtwork track={episode} />
        <span className="cover-play">{active ? <Pause /> : <Play />}</span>
      </span>
      <span className="continue-info">
        <strong>{podcastTitle(episode)}</strong>
        <span className="caption episode-title">{episode.title}</span>
        <progress value={elapsed} max={duration} aria-label={episode.title + " progress"} />
        <span className="caption time-left">{Math.ceil((duration - elapsed) / 60)} min left</span>
      </span>
      <span className="continue-play" aria-hidden="true">{active ? <Pause /> : <Play />}</span>
    </button>
  </Card>;
}

function PodcastCard({ show }: { show: Podcast }) {
  const subscribed = usePlayer(s => s.subscriptions.includes(show.id));
  const subscribe = usePlayer(s => s.subscribe);
  const to = "/podcasts/" + encodeURIComponent(show.id);
  return <Card className="podcast-card">
    <div className="podcast-art">
      <Link to={to} className="podcast-cover" aria-label={"Explore " + show.title}><img src={cover(show.id)} alt="" /></Link>
      <IconButton className="subscribe" variant="control" size="compact" label={(subscribed ? "Unsubscribe from " : "Subscribe to ") + show.title}
        aria-pressed={subscribed} onClick={() => subscribe(show.id)}>{subscribed ? <Check /> : <CirclePlus />}</IconButton>
    </div>
    <h3><Link to={to} className="podcast-title">{show.title}</Link></h3>
    <p className="caption">{show.subtitle ?? show.category}</p>
  </Card>;
}

export function PodcastGrid({ items }: { items: Podcast[] }) {
  return <div className="podcast-grid">{items.map(show => <PodcastCard key={show.id} show={show} />)}</div>;
}

export function EpisodeList({ items }: { items: Episode[] }) {
  return <ul className="episode-list">{items.map(episode => <li key={episode.id}>
    <Link to={episodePath(episode)}>
      <TrackArtwork track={episode} />
      <span className="row-info"><strong>{episode.title}</strong>
        <span className="caption">{[podcastTitle(episode), episode.duration > 0 && Math.ceil(episode.duration / 60) + " min"].filter(Boolean).join(" · ")}</span></span>
      <ChevronRight aria-hidden="true" />
    </Link>
    <LikeButton episode={episode} compact />
  </li>)}</ul>;
}
