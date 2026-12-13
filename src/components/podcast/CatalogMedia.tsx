import { useState } from "react";
import { Pause, Play, Podcast, ListPlus } from "lucide-react";
import { Link } from "react-router";
import { Button, IconButton } from "../ui/primitives";
import { catalogTrack, episodeArt, episodePath, useMediaOrigin } from "../../lib/episode-media";
import type { DirectoryEpisode } from "../../lib/directory";
import type { LocalEpisode } from "../../lib/local-catalog";
import type { Episode } from "../../domain/catalog";
import { usePlayer } from "../../stores/player";
import { LikeButton } from "./CollectionActions";

export function Artwork({ src, fallback, className = "" }: { src?: string; fallback?: string; className?: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const url = [src, fallback].find(candidate => candidate && !failed.includes(candidate));
  return <span aria-hidden="true" className={"media-cover " + className}>
    {url ? <img alt="" src={url} loading="lazy" decoding="async" onError={() => setFailed(old => [...old, url])} /> : <Podcast />}
  </span>;
}

export function TrackArtwork({ track, className }: { track: Episode; className?: string }) {
  return <Artwork src={episodeArt(track)} fallback={track.publisher?.podcastArtwork} className={className} />;
}

function PlayButton({ track, compact }: { track: Episode; compact?: boolean }) {
  const active = usePlayer(s => s.current === track.id && (s.playing || s.loading));
  const play = usePlayer(s => s.play);
  const toggle = usePlayer(s => s.toggle);
  const title = active ? "Pause" : "Play";
  const onClick = () => active ? toggle() : play(track);
  const icon = active ? <Pause /> : <Play />;
  return compact ? <IconButton label={title + " " + track.title} onClick={onClick} disabled={!track.playbackUrl}>{icon}</IconButton> :
    <Button size="text" variant="control" className="detail-action" onClick={onClick} disabled={!track.playbackUrl}>{icon}{title}</Button>;
}

type CatalogEpisode = LocalEpisode | DirectoryEpisode;

export function CatalogEpisodeList({ items, podcastArtworkId }: { items: CatalogEpisode[]; podcastArtworkId?: string | null }) {
  const media = useMediaOrigin(!!podcastArtworkId || items.some(e => !!(e.artworkId || e.podcastArtworkId || e.audioId)));
  return <ul className="local-records catalog-episodes">{items.map(item => {
    const track = catalogTrack(item, media.data, podcastArtworkId);
    return <li key={track.id}><Link to={episodePath(track)}><TrackArtwork track={track} />
      <span className="row-info"><strong>{track.title}</strong>
        <span className="caption">{[item.podcastTitle, track.duration > 0 && Math.ceil(track.duration / 60) + " min"].filter(Boolean).join(" · ")}</span></span>
    </Link><LikeButton episode={track} compact />{item.audioId && <PlayButton track={track} compact />}</li>;
  })}</ul>;
}

export function CatalogEpisodeHeader({ item }: { item: CatalogEpisode }) {
  const media = useMediaOrigin(!!(item.artworkId || item.podcastArtworkId || item.audioId));
  const track = catalogTrack(item, media.data);
  const queued = usePlayer(s => s.current === track.id || s.queue.includes(track.id));
  const enqueue = usePlayer(s => s.enqueue);
  return <>
    <header className="catalog-detail"><TrackArtwork track={track} className="detail-cover-art" />
      <div><h1>{item.title}</h1>
        {track.duration > 0 && <p className="caption">{Math.ceil(track.duration / 60)} min</p>}
        <div className="detail-actions"><PlayButton track={track} />
          <LikeButton episode={track} />
          {item.audioId && <Button size="text" className="detail-action" disabled={!track.playbackUrl || queued} onClick={() => enqueue(track)}>
            <ListPlus />Add to queue</Button>}
        </div></div>
    </header>
    {!item.audioId && <p className="catalog-note">No audio file is available for this episode.</p>}
    {media.isError && <div className="catalog-status"><p role="alert" className="caption">Couldn’t open the local media service.</p>
      <Button size="text" className="detail-action" onClick={() => void media.refetch()}>Try again</Button></div>}
  </>;
}
