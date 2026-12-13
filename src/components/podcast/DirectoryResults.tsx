import { Link } from "react-router";
import { useDirectory, type DirectoryEpisode, type DirectoryPodcast } from "../../lib/directory";
import { Button } from "../ui/primitives";
import { Artwork, CatalogEpisodeList } from "./CatalogMedia";
import { mediaUrl, useMediaOrigin } from "../../lib/episode-media";
import { cover } from "../../mocks/catalog";
import { SubscribeButton } from "./CollectionActions";

export function DirectoryStatus({ result, loading }: { result: ReturnType<typeof useDirectory>; loading: string }) {
  const { data, error } = result;
  if (error || data?.warning) {
    const reason = data?.warning ?? (typeof error === "string" ? error : "Couldn't read the directory.");
    return <div className="catalog-status directory-status">
      <p className="caption" role={data ? "status" : "alert"}>{data && "Showing cached results. "}{reason}</p>
      <Button size="text" className="detail-action" disabled={result.isFetching} onClick={() => void result.refetch()}>
        {result.isFetching ? "Retrying…" : "Try again"}
      </Button>
    </div>;
  }
  return data ? null : <p role="status" className="empty">{loading}</p>;
}

export type ShowCardData = DirectoryPodcast & { preview?: boolean };

export function DirectoryShows({ shows }: { shows: ShowCardData[] }) {
  const media = useMediaOrigin(shows.some(show => !!show.artworkId));
  return <ul className="directory-shows">{shows.map(show => <li className="show-tile" key={show.localId}>
    <Link to={(show.preview ? "/podcasts/" : "/podcasts/local/") + show.localId}>
      <Artwork src={show.preview ? cover(show.localId) : mediaUrl(media.data, show.artworkId)} />
      <span className="row-info"><strong title={show.title}>{show.title}</strong>
        {(show.creator || show.category) && <span className="caption" title={show.creator || show.category}>{show.creator || show.category}</span>}</span>
    </Link><SubscribeButton show={show} compact />
  </li>)}</ul>;
}

export function DirectoryEpisodes({ episodes }: { episodes: DirectoryEpisode[] }) {
  return <CatalogEpisodeList items={episodes} />;
}

export function TrendingShows({ category, language }: { category?: number; language?: string }) {
  const result = useDirectory({ kind: "trending", category, language });
  const shows = result.data?.page.podcasts;
  return <>
    <DirectoryStatus result={result} loading="Loading trending podcasts." />
    {shows && (shows.length ? <DirectoryShows shows={shows} /> :
      <p className="empty">No trending podcasts match these filters.</p>)}
  </>;
}
