import { ErrorState } from "../components/ui/ErrorState";
import { EmptyState } from "../components/ui/EmptyState";
import { ChevronRight, Compass } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Link } from "react-router";
import { useEffect, useState } from "react";
import { markStartup } from "../lib/startup";
import { ContinueListeningCard } from "../components/podcast/Cards";
import type { ShowCardData } from "../components/podcast/DirectoryResults";
import { HomeContinueSkeleton, HomeEpisodeSkeleton, HomeFeaturedSkeleton, HomeShelf } from "../components/podcast/HomeSkeleton";
import type { DirectoryPodcast } from "../lib/directory";
import { useHomeEnglishChart, useHomeChartEpisodes, useRegionalSuggestions, useSubscriptionEpisodes, useHomeEnglishCatalog } from "../lib/home-feed";
import { splitFeatured, homeOrder } from "../lib/home-layout";
import { podcasts, episodes } from "../mocks/catalog";
import { FeaturedCarousel } from "../components/podcast/FeaturedCarousel";
import { NewEpisodeRows } from "../components/podcast/NewEpisodeRows";
import { durationOf, usePlayer } from "../stores/player";

type EnglishIds = { local: Set<string>; directory: Set<string> };
const preview: ShowCardData[] = podcasts.map(show => ({ ...show, localId: show.id, artworkId: null, preview: true }));

function ContinueListening({ desktop, english, languagePending }: { desktop: boolean; english: EnglishIds; languagePending: boolean }) {
  const history = usePlayer(s => s.history);
  const tracks = usePlayer(s => s.tracks);
  const progress = usePlayer(s => s.progress);
  const durations = usePlayer(s => s.durations);
  const candidates = history.map(id => tracks[id]).filter(episode => episode &&
    (progress[episode.id] ?? 0) > 0 && (progress[episode.id] ?? 0) < durationOf(episode, durations));
  const continuing = candidates.filter(episode =>
    !desktop || (episode.id.startsWith("local:") ? english.local.has(episode.show) : english.directory.has(episode.show))).slice(0, 4);
  const loading = desktop && languagePending && candidates.length > 0 && !continuing.length;
  if (!continuing.length && !loading) return null;
  return <section><div className="section-heading"><h2>Continue Listening</h2>
    <Link className="section-link" to="/history">See all <ChevronRight /></Link></div>
    {loading ? <HomeContinueSkeleton count={Math.min(candidates.length, 4)} /> :
      <div className="continue-grid">{continuing.map(episode => <ContinueListeningCard key={episode.id} episode={episode} />)}</div>}
  </section>;
}

function Retry({ message, retry, error, cached = false, busy = false }: { message: string; retry: () => void; error?: unknown; cached?: boolean; busy?: boolean }) {
  return <ErrorState title={message} error={error} cached={cached} busy={busy} retry={retry} />;
}

export function Home() {
  const desktop = isTauri();
  const [linkFailed, setLinkFailed] = useState(false);
  const ready = usePlayer(s => s.ready);
  const restoreError = usePlayer(s => s.collectionError);
  const restoring = !ready && !restoreError;
  const ids = usePlayer(s => s.subscriptions);
  const followedShows = usePlayer(s => s.followedShows);
  const favorites = usePlayer(s => s.favorites);
  const history = usePlayer(s => s.history);
  const chart = useHomeEnglishChart();
  const suggested = useRegionalSuggestions();
  const releases = useSubscriptionEpisodes(ids);
  // Keep the existing publisher-language verification for the English chart,
  // even when subscription episodes are displayed instead of public episodes.
  const recent = useHomeChartEpisodes(chart.dataUpdatedAt, !!chart.data?.podcasts.length);
  const needsLanguage = desktop && ready && (ids.length > 0 || history.length > 0);
  const languageIndex = useHomeEnglishCatalog([
    chart.dataUpdatedAt, recent.dataUpdatedAt, suggested.dataUpdatedAt,
    releases.dataUpdatedAt, ids, history,
  ], needsLanguage);
  useEffect(() => { if (chart.isSuccess) markStartup("chart-ready"); }, [chart.isSuccess]);
  useEffect(() => { if (suggested.isSuccess) markStartup("suggestions-ready"); }, [suggested.isSuccess]);
  const english: EnglishIds = {
    local: new Set(languageIndex.data?.localIds ?? []),
    directory: new Set(languageIndex.data?.directoryIds ?? []),
  };
  const knownEnglish = (shows: DirectoryPodcast[]) => shows.filter(show => english.local.has(show.localId));
  // The chart command already verifies its own source. Do not unmount the
  // carousel whenever a separate local/region query is refreshed.
  const excludedChartIds = new Set(recent.data?.excludedIds ?? []);
  const trendingShows = desktop ? (chart.data?.podcasts ?? []).filter(show => !excludedChartIds.has(show.localId)) : preview;
  const { featured, trending: trendingRest } = splitFeatured(trendingShows);
  const featuredIds = new Set(featured.map(show => show.localId));
  const subscribed = desktop ? knownEnglish(followedShows) : preview.filter(p => ids.includes(p.localId));
  const hasActivity = ids.length > 0 || history.length > 0 || favorites.length > 0;
  const hasEnglishSubscriptions = subscribed.length > 0;
  const publicEpisodes = (recent.data?.episodes ?? []).filter(e => !excludedChartIds.has(e.podcastId));
  const subscriptionEpisodes = (releases.data ?? []).filter(e => english.local.has(e.podcastId));
  const previewReleases = hasEnglishSubscriptions ? episodes.filter(e => ids.includes(e.show)) : episodes;
  // The subscription branch cannot be selected until local language metadata is ready.
  // Don't briefly display public episodes in place of unresolved subscriptions.
  const languagePending = needsLanguage && languageIndex.isPending && !languageIndex.isError;
  const subscriptionsPending = restoring || (languagePending && ids.length > 0);
  const episodeItems = subscriptionsPending ? [] : hasEnglishSubscriptions ? subscriptionEpisodes : publicEpisodes;
  const episodeTitle = hasEnglishSubscriptions ? "New from Your Shows" : "New Episodes";
  const episodeLoading = restoring || (desktop && (subscriptionsPending || (hasEnglishSubscriptions
    ? releases.isPending
    : chart.isPending || (!!chart.data?.podcasts.length && chart.dataUpdatedAt > 0 && recent.isPending))));
  const episodeError = desktop && !subscriptionsPending && (hasEnglishSubscriptions ? releases.isError : chart.isError || recent.isError);
  // Suggested is the only shelf whose language follows the detected country.
  const suggestedShows = (desktop ? suggested.data?.podcasts ?? [] : preview.filter(p => !ids.includes(p.localId)).slice().reverse())
    .filter(show => !featuredIds.has(show.localId));
  const regionalError: unknown = suggested.error;
  const noRegionalMatches = typeof regionalError === "string" && regionalError === "No podcasts matching your detected country's language were found.";
  const retryEpisodes = () => { if (hasEnglishSubscriptions) void releases.refetch(); else if (chart.isError || !chart.data?.podcasts.length) void chart.refetch(); else void recent.refetch(); };

  const sections = {
    continue: ready && <ContinueListening key="continuing" desktop={desktop} english={english} languagePending={languagePending} />,
    new: (episodeItems.length > 0 || (!desktop && previewReleases.length > 0) || episodeLoading || episodeError) &&
      <section key="episodes" aria-label={episodeTitle}>
        <div className="section-heading"><h2>{episodeTitle}</h2><Link className="section-link" to={hasEnglishSubscriptions ? "/library" : "/discover"}>See all <ChevronRight /></Link></div>
        {episodeError && <Retry message="Couldn’t load new episodes" error={hasEnglishSubscriptions ? releases.error : chart.error ?? recent.error} cached={episodeItems.length > 0} busy={hasEnglishSubscriptions ? releases.isFetching : chart.isFetching || recent.isFetching} retry={retryEpisodes} />}
        {episodeLoading && !episodeItems.length ? <HomeEpisodeSkeleton /> :
          <NewEpisodeRows items={desktop ? episodeItems.slice(0, 4) : []} preview={desktop ? [] : previewReleases.slice(0, 4)} />}
      </section>,
    suggested: (suggestedShows.length > 0 || (desktop && (suggested.isPending || (suggested.isError && !noRegionalMatches) || !!suggested.data?.warning))) &&
      <HomeShelf key="suggested" title="Suggested for you" shows={suggestedShows} loading={desktop && suggested.isPending}
        status={((suggested.isError && !noRegionalMatches) || suggested.data?.warning) && <Retry message="Couldn’t refresh suggestions" error={suggested.data?.warning ?? suggested.error} cached={suggestedShows.length > 0} busy={suggested.isFetching} retry={() => void suggested.refetch()} />} />,
    trending: (trendingRest.length > 0 || (desktop && (chart.isPending))) &&
      <HomeShelf key="trending" title="Trending podcasts" shows={trendingRest} link={{to: "/discover", label: "See all"}}
        loading={desktop && (chart.isPending)} />,
    subscriptions: (subscribed.length > 0 || (subscriptionsPending && followedShows.length > 0)) &&
      <HomeShelf key="subscriptions" title="Subscribed podcasts" shows={subscribed.slice(0, 12)}
        loading={subscriptionsPending} skeletonCount={Math.min(followedShows.length, 12)} link={{to: "/library", label: "Library"}} />,
  };
  const order = homeOrder(hasActivity);
  return <div className="home-sections">
    <h1 className="sr-only">Home</h1>
    {desktop && chart.isPending && !featured.length ? <HomeFeaturedSkeleton /> :
      featured.length > 0 ? <FeaturedCarousel shows={featured} /> : desktop && chart.isSuccess && !chart.isFetching && !chart.data?.warning ?
        <EmptyState variant="compact" icon={<Compass />} title="No featured podcasts right now"
          description="You can still explore podcasts by topic and language." actions={[{ label: "Browse Discover", to: "/discover" }]} /> : null}
    {desktop && (chart.isError || chart.data?.warning) && <Retry message="Couldn't refresh featured podcasts" error={chart.error ?? chart.data?.warning} cached={featured.length > 0} busy={chart.isFetching} retry={() => void chart.refetch()} />}
    {desktop && trendingShows.length > 0 && <p className="caption" style={{ textAlign: "right", marginBlock: "4px 8px" }}>
      Data: <a className="section-link" href="https://chart.haus/" onClick={event => { event.preventDefault(); setLinkFailed(false); void openUrl("https://chart.haus/").catch(() => setLinkFailed(true)); }}>Charthaus, chart.haus</a>
    </p>}
    {linkFailed && <ErrorState variant="compact" title="Couldn’t open the website" description="Try opening the link again, or visit chart.haus in your browser." dismiss={() => setLinkFailed(false)} />}
    {needsLanguage && languageIndex.isError && <Retry message="Couldn’t verify podcast languages" error={languageIndex.error} busy={languageIndex.isFetching} retry={() => void languageIndex.refetch()} />}
    {order.map(key => sections[key])}
  </div>;
}
