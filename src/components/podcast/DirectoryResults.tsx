import { ErrorState } from "../ui/ErrorState";
import { PodcastCardsSkeleton } from "./PodcastSkeletons";
import { EmptyState } from "../ui/EmptyState";
import { Link } from "react-router";
import { useDirectory, type DirectoryEpisode, type DirectoryPodcast } from "../../lib/directory";
import { Artwork, CatalogEpisodeList } from "./CatalogMedia";
import { mediaUrl, useMediaOrigin } from "../../lib/episode-media";
import { cover } from "../../mocks/catalog";
import { SubscribeButton } from "./CollectionActions";
import "../../styles/podcast-cards.css";

export function DirectoryStatus({ result, loading }: { result: ReturnType<typeof useDirectory>; loading: string }) {
  const { data, error } = result;
  if (error || data?.warning) {
    const cached = !!(data?.page.podcasts.length || data?.page.episodes.length || data?.page.categories.length);
    return <ErrorState title={cached ? "Couldn’t refresh the directory" : "Couldn’t load the directory"} error={data?.warning ?? error} cached={cached} busy={result.isFetching} retry={() => void result.refetch()} />;
  }
  return data ? null : <p role="status" className="empty">{loading}</p>;
}

export type ShowCardData = DirectoryPodcast & { preview?: boolean };

export function DirectoryShows({ shows }: { shows: ShowCardData[] }) {
  const media = useMediaOrigin(shows.some(show => !show.preview && !!show.artworkId));
  return (
    <ul className="directory-shows onde-podcast-grid">
      {shows.map(show => {
        const path = (show.preview ? "/podcasts/" : "/podcasts/local/") + encodeURIComponent(show.localId);
        const creator = show.creator || show.category;
        return (
          <li className="show-tile onde-podcast-tile" key={show.localId}>
            <Link to={path} className="onde-podcast-link">
              <Artwork
                className="onde-podcast-artwork"
                src={show.preview ? cover(show.localId) : mediaUrl(media.data, show.artworkId)}
              />
              <span className="row-info onde-podcast-info">
                <strong className="onde-podcast-title" dir="auto" title={show.title}>{show.title}</strong>
                <span className="caption onde-podcast-creator" dir="auto" title={creator || undefined}>{creator || "Podcast"}</span>
              </span>
            </Link>
            <SubscribeButton show={show} compact />
          </li>
        );
      })}
    </ul>
  );
}

export function DirectoryEpisodes({ episodes }: { episodes: DirectoryEpisode[] }) {
  return <CatalogEpisodeList items={episodes} />;
}

export function TrendingShows({ category, language }: { category?: number; language?: string }) {
  const result = useDirectory({ kind: "trending", category, language });
  const shows = result.data?.page.podcasts;
  return <>
    {(result.isError || result.data?.warning) && <DirectoryStatus result={result} loading="Loading trending podcasts." />}
    {result.isPending && !result.isError && !shows?.length && <PodcastCardsSkeleton />}
    {shows && (shows.length ? <DirectoryShows shows={shows} /> :
      !result.isFetching && !result.isError && !result.data?.warning && <EmptyState variant="compact" title="No matching podcasts" description="Try another topic or language." />)}
  </>;
}
