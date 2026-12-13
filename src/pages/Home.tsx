import { ChevronRight } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ContinueListeningCard } from "../components/podcast/Cards";
import { DirectoryStatus, type ShowCardData } from "../components/podcast/DirectoryResults";
import { ShowShelf } from "../components/podcast/ShowShelf";
import { useDirectory, type DirectoryPodcast } from "../lib/directory";
import { useRegionalPodcasts, useSubscriptionEpisodes, useHomeEnglishCatalog } from "../lib/home-feed";
import { splitFeatured, homeOrder } from "../lib/home-layout";
import { waitForActivityWrites } from "../lib/listening";
import { podcasts, episodes } from "../mocks/catalog";
import { FeaturedCarousel } from "../components/podcast/FeaturedCarousel";
import { NewEpisodeRows } from "../components/podcast/NewEpisodeRows";
import { durationOf, usePlayer } from "../stores/player";

type EnglishIds = { local: Set<string>; directory: Set<string> };
const preview: ShowCardData[] = podcasts.map(show => ({ ...show, localId: show.id, artworkId: null, preview: true }));

function ContinueListening({ desktop, english }: { desktop: boolean; english: EnglishIds }) {
  const history = usePlayer(s => s.history);
  const tracks = usePlayer(s => s.tracks);
  const progress = usePlayer(s => s.progress);
  const durations = usePlayer(s => s.durations);
  const continuing = history.map(id => tracks[id]).filter(episode => episode &&
    (!desktop || (episode.id.startsWith("local:") ? english.local.has(episode.show) : english.directory.has(episode.show))) &&
    (progress[episode.id] ?? 0) > 0 && (progress[episode.id] ?? 0) < durationOf(episode, durations)).slice(0, 4);
  return continuing.length > 0 && <section><div className="section-heading"><h2>Continue Listening</h2>
    <Link className="section-link" to="/history">See all <ChevronRight /></Link></div>
    <div className="continue-grid">{continuing.map(episode => <ContinueListeningCard key={episode.id} episode={episode} />)}</div></section>;
}

function Retry({ message, retry }: { message: string; retry: () => void }) {
  return <div className="catalog-status"><p className="caption" role="status">{message}</p>
    <button className="section-link" onClick={retry}>Try again</button></div>;
}

export function Home() {
  const desktop = isTauri();
  const ids = usePlayer(s => s.subscriptions);
  const followedShows = usePlayer(s => s.followedShows);
  const favorites = usePlayer(s => s.favorites);
  const history = usePlayer(s => s.history);
  const trending = useDirectory({ kind: "trending", language: "en" });
  const recent = useDirectory({ kind: "recentEnglish" });
  const regional = useRegionalPodcasts();
  const releases = useSubscriptionEpisodes(ids);
  const languageIndex = useHomeEnglishCatalog([
    trending.dataUpdatedAt, recent.dataUpdatedAt, regional.dataUpdatedAt,
    releases.dataUpdatedAt, ids, history,
  ]);
  const english: EnglishIds = {
    local: new Set(languageIndex.data?.localIds ?? []),
    directory: new Set(languageIndex.data?.directoryIds ?? []),
  };
  const suggested = useQuery({
    queryKey: ["suggested-podcasts", ids, favorites, history, trending.dataUpdatedAt, regional.dataUpdatedAt, recent.dataUpdatedAt, releases.dataUpdatedAt],
    queryFn: async () => { await waitForActivityWrites(); return invoke<DirectoryPodcast[]>("get_suggested_podcasts"); }, enabled: desktop,
    networkMode: "always", retry: false,
  });
  const knownEnglish = (shows: DirectoryPodcast[]) => shows.filter(show => english.local.has(show.localId));
  const trendingShows = desktop ? knownEnglish(trending.data?.page.podcasts ?? []) : preview;
  const { featured, trending: trendingRest } = splitFeatured(trendingShows);
  const featuredIds = new Set(featured.map(show => show.localId));
  const subscribed = desktop ? knownEnglish(followedShows) : preview.filter(p => ids.includes(p.localId));
  const hasActivity = ids.length > 0 || history.length > 0 || favorites.length > 0;
  const hasEnglishSubscriptions = subscribed.length > 0;
  const publicEpisodes = (recent.data?.page.episodes ?? []).filter(e => e.podcastLocalId
    ? english.local.has(e.podcastLocalId) : english.directory.has(e.podcastDirectoryId));
  const subscriptionEpisodes = (releases.data ?? []).filter(e => english.local.has(e.podcastId));
  const previewReleases = hasEnglishSubscriptions ? episodes.filter(e => ids.includes(e.show)) : episodes;
  const episodeItems = hasEnglishSubscriptions ? subscriptionEpisodes : publicEpisodes;
  const episodeTitle = hasEnglishSubscriptions ? "New from Your Shows" : "New Episodes";
  const episodeLoading = desktop && (languageIndex.isPending || (hasEnglishSubscriptions ? releases.isPending : recent.isPending));
  const episodeError = desktop && (hasEnglishSubscriptions ? releases.isError : recent.isError);
  const region = regional.data?.country;
  const regionName = region && new Intl.DisplayNames(undefined, { type: "region" }).of(region);
  const chartTitle = regionName ? "Popular in " + regionName : "Popular in your country";
  const regionalError = regional.data?.warning ?? (regional.isError ?
    (typeof regional.error === "string" ? regional.error : "Couldn't load the regional chart.") : null);
  const regionalShows = desktop ? knownEnglish(regional.data?.podcasts ?? []) : [];
  // Recommendations are the only Home shelf allowed to include learned non-English languages.
  const suggestedShows = (desktop ? suggested.data ?? [] : preview.filter(p => !ids.includes(p.localId)).slice().reverse())
    .filter(show => !featuredIds.has(show.localId));

  const sections = {
    continue: <ContinueListening key="continuing" desktop={desktop} english={english} />,
    new: (episodeItems.length > 0 || (!desktop && previewReleases.length > 0) || episodeLoading || episodeError) &&
      <section key="episodes" aria-label={episodeTitle}>
        <div className="section-heading"><h2>{episodeTitle}</h2><Link className="section-link" to={hasEnglishSubscriptions ? "/library" : "/discover"}>See all <ChevronRight /></Link></div>
        {episodeLoading && <p className="caption" role="status">Loading episodes…</p>}
        {episodeError && <Retry message="Couldn't load new episodes." retry={() => { void (hasEnglishSubscriptions ? releases.refetch() : recent.refetch()); }} />}
        <NewEpisodeRows items={desktop ? episodeItems.slice(0, 4) : []} preview={desktop ? [] : previewReleases.slice(0, 4)} />
      </section>,
    suggested: (suggestedShows.length > 0 || (desktop && (suggested.isPending || suggested.isError))) &&
      <ShowShelf key="suggested" title="Suggested for you" shows={suggestedShows} loading={desktop && suggested.isPending}
        status={suggested.isError && <Retry message="Couldn't load suggestions." retry={() => void suggested.refetch()} />} />,
    trending: (trendingRest.length > 0 || (desktop && (trending.isPending || languageIndex.isPending || trending.isError || trending.data?.warning))) &&
      <ShowShelf key="trending" title="Trending podcasts" shows={trendingRest} link={{to: "/discover", label: "See all"}}
        loading={desktop && (trending.isPending || languageIndex.isPending)}
        status={desktop && (trending.isError || trending.data?.warning) && <DirectoryStatus result={trending} loading="Loading trending podcasts." />} />,
    regional: desktop && (regionalShows.length > 0 || regional.isPending || !!regionalError) &&
      <ShowShelf key="regional" title={chartTitle} shows={regionalShows} loading={regional.isPending || languageIndex.isPending}
        status={regionalError && <Retry message={regionalError} retry={() => void regional.refetch()} />} />,
    subscriptions: subscribed.length > 0 &&
      <ShowShelf key="subscriptions" title="Subscribed podcasts" shows={subscribed.slice(0, 12)} link={{to: "/library", label: "Library"}} />,
  };
  const order = homeOrder(hasActivity);
  return <div className="home-sections">
    <h1 className="sr-only">Home</h1>
    <FeaturedCarousel shows={featured} loading={desktop && (trending.isPending || languageIndex.isPending)} />
    {desktop && languageIndex.isError && <Retry message="Couldn't verify podcast languages." retry={() => void languageIndex.refetch()} />}
    {order.map(key => sections[key])}
  </div>;
}
