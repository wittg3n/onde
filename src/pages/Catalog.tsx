import { ErrorState } from "../components/ui/ErrorState";
import { EmptyState } from "../components/ui/EmptyState";
import { Headphones, Search } from "lucide-react";
import { useState } from "react";
import { PodcastBack, PodcastOverview, PodcastEpisodeList, PodcastEpisodeSearch } from "../components/podcast/PodcastDetails";
import { SubscribeButton } from "../components/podcast/CollectionActions";
import { useParams } from "react-router";
import { cover, episodes, episodeById, showById } from "../mocks/catalog";
import { EpisodeDetails, EpisodeBack } from "../components/podcast/EpisodeDetails";

export function UnavailablePage({ title = "Page not found" }: { title?: string }) {
  return <ErrorState variant="page" title={title} description="This page may have moved or is no longer available." destination={{ to: "/", label: "Back to Home" }} />;
}

export { PreviewDiscover as Discover } from "./Discover";

export { PreviewSearchResults as SearchPage } from "./SearchResults";

export function PodcastDetail() {
  const { podcastId = "" } = useParams();
  const [query, setQuery] = useState("");
  if (!Object.hasOwn(showById, podcastId)) return <div className="onde-podcast-details"><PodcastBack /><ErrorState variant="page" title="Podcast not found" description="This podcast is not available in the catalog." destination={{ label: "Browse Discover", to: "/discover" }} /></div>;
  const show = showById[podcastId];
  const items = episodes.filter(episode => episode.show === podcastId);
  const visible = items.filter(episode => episode.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <div className="onde-podcast-details">
    <PodcastBack />
    <PodcastOverview key={podcastId} title={show.title} creator={show.creator} category={show.category}
      description={show.subtitle} art={cover(show.id)} latest={items[0]}
      subscription={<SubscribeButton show={{ ...show, localId: show.id, artworkId: null }} />} />
    <section className="pd-archive" aria-label="Episodes">
      <PodcastEpisodeSearch value={query} change={setQuery} count={items.length} />
      {visible.length ? <PodcastEpisodeList items={visible.map(track => ({ track }))} /> : <EmptyState variant="compact" icon={query.trim() ? <Search /> : <Headphones />}
        title={query.trim() ? "No matching episodes" : "No episodes available"}
        description={query.trim() ? "Try another episode title." : "There are no episodes in this archive."}
        actions={query.trim() ? [{ label: "Clear search", onClick: () => setQuery("") }] : []} />}
    </section>
  </div>;
}

export function EpisodeDetail() {
  const { episodeId = "" } = useParams();
  if (!Object.hasOwn(episodeById, episodeId)) return <div className="onde-episode-details"><EpisodeBack /><ErrorState variant="page" title="Episode not found" description="This episode is not available in the catalog." destination={{ label: "Browse Discover", to: "/discover" }} /></div>;
  const episode = episodeById[episodeId];
  return <EpisodeDetails key={episodeId} track={episode} parentPath={"/podcasts/" + encodeURIComponent(episode.show)} />;
}
