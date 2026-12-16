import { ErrorState } from "../ui/ErrorState";
import { Pause, Play, ListPlus } from "lucide-react";
import { Button, IconButton } from "../ui/primitives";
import { catalogTrack, useMediaOrigin } from "../../lib/episode-media";
import type { DirectoryEpisode } from "../../lib/directory";
import type { LocalEpisode } from "../../lib/local-catalog";
import type { Episode } from "../../domain/catalog";
import { usePlayer } from "../../stores/player";
import { LikeButton } from "./CollectionActions";

export { Artwork, TrackArtwork } from "./Artwork";
import { TrackArtwork } from "./Artwork";
import { EpisodeRow } from "./EpisodeRow";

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
  return <>{media.isError && items.some(item => !!item.audioId) && <ErrorState variant="compact" title="Couldn’t prepare audio" error={media.error} retry={() => void media.refetch()} busy={media.isFetching} />}<ul className="er-list">{items.map(item => {
    const track = catalogTrack(item, media.data, podcastArtworkId);
    return <EpisodeRow key={track.id} track={track} publishedAt={item.publishedAt} />;
  })}</ul></>;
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
    {media.isError && <ErrorState variant="compact" title="Couldn’t prepare media" error={media.error} retry={() => void media.refetch()} busy={media.isFetching} />}
  </>;
}
