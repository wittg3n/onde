import { catalogTrack, useMediaOrigin } from "../../lib/episode-media";
import type { DirectoryEpisode } from "../../lib/directory";
import type { LocalEpisode } from "../../lib/local-catalog";
import type { Episode } from "../../domain/catalog";
import { ErrorState } from "../ui/ErrorState";
import { EpisodeRow } from "./EpisodeRow";

export function NewEpisodeRows({ items, preview }: { items: (DirectoryEpisode | LocalEpisode)[]; preview: Episode[] }) {
  const media = useMediaOrigin(items.some(e => !!(e.artworkId || e.podcastArtworkId || e.audioId)));
  return <>{media.isError && items.some(item => !!item.audioId) && <ErrorState variant="compact" title="Couldn’t prepare audio" error={media.error} retry={() => void media.refetch()} busy={media.isFetching} />}<ul className="er-list">{items.map(item => <EpisodeRow key={"id" in item ? "local:" + item.id : "directory:" + item.directoryId} track={catalogTrack(item, media.data)} publishedAt={item.publishedAt} />)}{preview.map(track => <EpisodeRow key={track.id} track={track} publishedAt={null} />)}</ul></>;
}
