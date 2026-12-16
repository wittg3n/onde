import { ErrorState } from "../components/ui/ErrorState";
import { isTauri } from "@tauri-apps/api/core";
import {
  Navigate,
  useParams,
} from "react-router";
import {
  DirectoryStatus,
} from "../components/podcast/DirectoryResults";
import { useDirectory } from "../lib/directory";
import { PodcastBack, PodcastDetailsSkeleton } from "../components/podcast/PodcastDetails";
import { CatalogEpisodeDetails, EpisodeBack, EpisodeDetailsSkeleton } from "../components/podcast/EpisodeDetails";

export { DirectoryDiscover } from "./Discover";

export { DirectorySearchResults as DirectorySearch } from "./SearchResults";

export function DirectoryDetail({ episode = false }: { episode?: boolean }) {
  const { id = "" } = useParams();
  const result = useDirectory({ kind: episode ? "episode" : "feed", id });
  const item = result.data?.page.episodes[0];
  const localId = episode
    ? item?.localId
    : result.data?.page.podcasts[0]?.localId;
  if (localId)
    return (
      <Navigate
        replace
        to={(episode ? "/episodes/local/" : "/podcasts/local/") + localId}
      />
    );
  if (!episode) {
    if (isTauri() && result.isPending) return <PodcastDetailsSkeleton />;
    if (isTauri() && result.isSuccess && !result.data?.warning) return <div className="onde-podcast-details"><PodcastBack /><ErrorState variant="page" title="Podcast not found" description="This podcast is not available in the directory." destination={{ label: "Browse Discover", to: "/discover" }} /></div>;
    return <div className="onde-podcast-details"><PodcastBack /><ErrorState variant="page" title={isTauri() ? "Couldn’t open podcast" : "Desktop app required"} error={result.error ?? result.data?.warning} description={isTauri() ? undefined : "Open Onde on the desktop to browse the directory."} retry={isTauri() ? () => void result.refetch() : undefined} busy={result.isFetching} /></div>;
  }
  if (isTauri() && result.isPending) return <EpisodeDetailsSkeleton />;
  if (item) return <>
    <CatalogEpisodeDetails item={item} parentPath={item.podcastLocalId ? "/podcasts/local/" + encodeURIComponent(item.podcastLocalId) : "/podcasts/directory/" + encodeURIComponent(item.podcastDirectoryId)} />
    {result.data?.warning && <DirectoryStatus result={result} loading="Reading the directory." />}
  </>;
  if (isTauri() && result.isSuccess && !result.data?.warning) return <div className="onde-episode-details"><EpisodeBack /><ErrorState variant="page" title="Episode not found" description="This episode is not available in the directory." destination={{ label: "Browse Discover", to: "/discover" }} /></div>;
  return <div className="onde-episode-details"><EpisodeBack /><ErrorState variant="page" title={isTauri() ? "Couldn’t open episode" : "Desktop app required"} error={result.error ?? result.data?.warning} description={isTauri() ? undefined : "Open Onde on the desktop to browse the directory."} retry={isTauri() ? () => void result.refetch() : undefined} busy={result.isFetching} /></div>;
}

export function DirectoryEpisodePage() {
  return <DirectoryDetail episode />;
}
