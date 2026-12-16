import { ErrorState } from "../components/ui/ErrorState";
import { Skeleton } from "../components/ui/Skeleton";
import { PodcastCardsSkeleton } from "../components/podcast/PodcastSkeletons";
import { EmptyState } from "../components/ui/EmptyState";
import { EpisodeRowsSkeleton } from "../components/podcast/EpisodeRow";
import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, Search } from "lucide-react";
import { useLocation, useSearchParams } from "react-router";
import {
  DirectoryShows,
  type ShowCardData,
} from "../components/podcast/DirectoryResults";
import { ShowShelf } from "../components/podcast/ShowShelf";
import {
  PodcastEpisodeList,
  type PodcastEpisodeItem,
} from "../components/podcast/PodcastDetails";
import { useDirectory, type DirectoryEpisode } from "../lib/directory";
import { useLocalCatalog, type LocalEpisode } from "../lib/local-catalog";
import { catalogTrack, useMediaOrigin } from "../lib/episode-media";
import { episodes, podcasts } from "../mocks/catalog";
import "../styles/search-results.css";

const MODES = [
  { id: "all", label: "All" },
  { id: "podcasts", label: "Podcasts" },
  { id: "episodes", label: "Episodes" },
  { id: "creator", label: "Creators" },
] as const;
type Mode = (typeof MODES)[number]["id"];
type SourceEpisode = DirectoryEpisode | LocalEpisode;
const SHOW_PREVIEW_COUNT = 8;
const EPISODE_PREVIEW_COUNT = 4;

function useSearchView() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const query = params.get("q")?.trim() ?? "";
  const mode =
    MODES.find((item) => item.id === params.get("type"))?.id ?? "all";
  function change(next: Mode) {
    const value = new URLSearchParams(params);
    if (next === "all") value.delete("type");
    else value.set("type", next);
    setParams(value, { replace: true, state });
  }
  return { query, mode, change };
}

function SearchFrame({
  query,
  mode,
  change,
  children,
}: {
  query: string;
  mode: Mode;
  change: (mode: Mode) => void;
  children: ReactNode;
}) {
  return (
    <div className="onde-search-results">
      <header className="srch-header">
        <h1>Search</h1>
        {query ? (
          <p>
            Results for{" "}
            <bdi dir="auto" title={query}>
              “{query}”
            </bdi>
          </p>
        ) : (
          <p>Find a podcast, an episode or a creator.</p>
        )}
      </header>
      <div className="srch-toolbar">
        <div
          className="srch-modes"
          role="group"
          aria-label="Search result type"
        >
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={mode === item.id}
              onClick={() => change(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {children}
    </div>
  );
}

function focusSearch() {
  const input = document.getElementById("catalog-search");
  if (input instanceof HTMLInputElement) {
    input.focus();
    input.select();
  }
}

function SearchEmpty({
  initial = false,
  hint,
}: {
  initial?: boolean;
  hint?: string;
}) {
  return (
    <EmptyState icon={<Search />}
      title={initial ? "What are you listening to next?" : "No matching results"}
      description={hint ?? (initial ? "Use the search bar above to find something to listen to." : "Try a different title, topic or spelling.")}
      actions={[
        { label: initial ? "Start searching" : "Edit search", onClick: focusSearch },
        ...(initial ? [{ label: "Browse Discover", to: "/discover", secondary: true }] : []),
      ]} />
  );
}

function SearchNotice({ message, error, retry, fetching, cached = false }: { message: string; error?: unknown; retry: () => void; fetching: boolean; cached?: boolean }) {
  return <ErrorState title={message} error={error} cached={cached} retry={retry} busy={fetching} />;
}

function EpisodeSkeleton() {
  return <EpisodeRowsSkeleton count={EPISODE_PREVIEW_COUNT} />;
}

function ResultHeading({
  title,
  count,
  loading,
  action,
}: {
  title: string;
  count?: number;
  loading?: boolean;
  action?: () => void;
}) {
  return (
    <div className="srch-section-heading">
      <div>
        <h2>{title}</h2>
        {count !== undefined && (
          <span className="srch-count" aria-label={`${count} results returned`}>
            {count}
          </span>
        )}
      </div>
      {loading ? (
        <Skeleton className="sk-count sk-count-short" />
      ) : (
        action && (
          <button className="srch-text-action" type="button" onClick={action}>
            See all <ChevronRight aria-hidden="true" />
          </button>
        )
      )}
    </div>
  );
}

function Results({
  mode,
  change,
  shows,
  items,
  showLoading = false,
  episodeLoading = false,
  showNotice,
  episodeNotice,
  episodeHint,
  showFailed = false,
  episodeFailed = false,
}: {
  mode: Mode;
  change: (mode: Mode) => void;
  shows: ShowCardData[];
  items: PodcastEpisodeItem[];
  showLoading?: boolean;
  episodeLoading?: boolean;
  showNotice?: ReactNode;
  episodeNotice?: ReactNode;
  episodeHint?: string;
  showFailed?: boolean;
  episodeFailed?: boolean;
}) {
  const all = mode === "all";
  const wantsShows = all || mode === "podcasts";
  const wantsEpisodes = all || mode === "episodes" || mode === "creator";
  const busy = (wantsShows && showLoading) || (wantsEpisodes && episodeLoading);
  const any =
    (wantsShows && shows.length > 0) || (wantsEpisodes && items.length > 0);
  const failed = (wantsShows && showFailed) || (wantsEpisodes && episodeFailed);
  const notices =
    (wantsShows && showNotice) || (wantsEpisodes && episodeNotice);
  if (!busy && !any && !failed && !notices)
    return (
      <SearchEmpty
        hint={
          mode === "episodes" && episodeHint !== "Preview catalog"
            ? "No matching episodes in your local catalog. Try a different term or open a podcast to load its episodes."
            : mode === "creator"
              ? "No episodes found for this creator. Try another name."
              : undefined
        }
      />
    );
  return (
    <div className="srch-results" aria-busy={busy}>
      {busy && (
        <span className="sr-only" role="status">
          Searching…
        </span>
      )}
      {wantsShows &&
        (!all || showLoading || shows.length > 0 || showNotice) &&
        (all && shows.length > 0 ? (
          <ShowShelf
            title="Podcasts"
            shows={shows.slice(0, SHOW_PREVIEW_COUNT)}
            status={showNotice}
            headingMeta={
              <span
                className="srch-count"
                aria-label={`${shows.length} results returned`}
              >
                {shows.length}
              </span>
            }
            action={
              <button
                className="srch-text-action"
                type="button"
                onClick={() => change("podcasts")}
              >
                See all <ChevronRight aria-hidden="true" />
              </button>
            }
          />
        ) : (
          <section
            className={`srch-section${all ? " show-shelf" : ""}`}
            aria-label="Podcast results"
          >
            <ResultHeading
              title="Podcasts"
              count={!showLoading ? shows.length : undefined}
              loading={showLoading}
            />
            {showNotice}
            {showLoading && !shows.length ? (
              <PodcastCardsSkeleton count={SHOW_PREVIEW_COUNT} layout={all ? "shelf" : "grid"} />
            ) : shows.length > 0 ? (
              <DirectoryShows shows={shows} />
            ) : (
              !showFailed &&
              !showNotice && <EmptyState variant="compact" icon={<Search />} title="No matching podcasts" actions={[{ label: "Edit search", onClick: focusSearch }]} />
            )}
          </section>
        ))}
      {wantsEpisodes &&
        (!all || episodeLoading || items.length > 0 || episodeNotice) && (
          <section
            className="srch-section srch-episodes"
            aria-label="Episode results"
          >
            <ResultHeading
              title={mode === "creator" ? "Episodes by creator" : "Episodes"}
              count={!episodeLoading ? items.length : undefined}
              loading={episodeLoading}
              action={
                all && items.length > EPISODE_PREVIEW_COUNT
                  ? () => change("episodes")
                  : undefined
              }
            />
            {episodeHint && <p className="srch-source-note">{episodeHint}</p>}
            {episodeNotice}
            {episodeLoading && !items.length ? (
              <EpisodeSkeleton />
            ) : items.length > 0 ? (
              <PodcastEpisodeList
                items={all ? items.slice(0, EPISODE_PREVIEW_COUNT) : items}
                showPodcast
              />
            ) : (
              !episodeFailed &&
              !episodeNotice && (
                <EmptyState variant="compact" icon={<Search />} title="No matching episodes" actions={[{ label: "Edit search", onClick: focusSearch }]} />
              )
            )}
          </section>
        )}
    </div>
  );
}

function mergeShows(remote: ShowCardData[], local: ShowCardData[]) {
  const merged = new Map<string, ShowCardData>();
  for (const show of [...remote, ...local])
    if (!merged.has(show.localId)) merged.set(show.localId, show);
  return Array.from(merged.values());
}

function NativeResults({
  query,
  mode,
  change,
}: {
  query: string;
  mode: Mode;
  change: (mode: Mode) => void;
}) {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timeout = window.setTimeout(() => setSettled(query), 250);
    return () => window.clearTimeout(timeout);
  }, [query]);
  const ready = !!query && query === settled;
  const creator = mode === "creator";
  const remoteEnabled = ready && mode !== "episodes";
  const localEnabled = ready && !creator;
  const remote = useDirectory(
    { kind: creator ? "creator" : "search", query: settled },
    remoteEnabled,
  );
  const local = useLocalCatalog("search_local_catalog", settled, localEnabled);
  const remoteData = remoteEnabled ? remote.data : undefined;
  const localData = localEnabled ? local.data : undefined;
  const localShows = (localData?.podcasts ?? []).map((show) => ({
    ...show,
    localId: show.id,
  }));
  const shows = creator
    ? []
    : mergeShows(remoteData?.page.podcasts ?? [], localShows);
  const source: SourceEpisode[] = creator
    ? (remoteData?.page.episodes ?? [])
    : (localData?.episodes ?? []);
  const media = useMediaOrigin(
    source.some(
      (item) => !!(item.artworkId || item.podcastArtworkId || item.audioId),
    ),
  );
  const items = Array.from(
    new Map(
      source.map((item) => {
        const track = catalogTrack(item, media.data);
        return [track.id, { track, publishedAt: item.publishedAt }] as const;
      }),
    ).values(),
  );
  // During a refresh, keep the already-returned results instead of replacing them with skeletons.
  const remoteLoading = remoteEnabled && remote.isPending && !remote.isError;
  const localLoading = localEnabled && local.isPending && !local.isError;
  const remoteProblem =
    remoteEnabled && (remote.isError || !!remoteData?.warning);
  const localProblem = localEnabled && local.isError;
  const hasRemoteResults = !!(
    remoteData?.page.podcasts.length || remoteData?.page.episodes.length
  );
  const remoteNotice = remoteProblem ? (
    <SearchNotice
      message={
        hasRemoteResults
          ? "Couldn’t refresh the directory"
          : "Couldn't search the online directory."
      }
      error={remoteData?.warning ?? remote.error}
      cached={hasRemoteResults}
      fetching={remote.isFetching}
      retry={() => void remote.refetch()}
    />
  ) : undefined;
  const localNotice = localProblem ? (
    <SearchNotice
      message={
        localData
          ? "Couldn't refresh results on this device."
          : "Couldn't search the local catalog."
      }
      error={local.error}
      cached={!!localData}
      fetching={local.isFetching}
      retry={() => void local.refetch()}
    />
  ) : undefined;
  const audioNotice = media.isError && source.some(item => !!item.audioId) ? <ErrorState variant="compact" title="Couldn’t prepare audio" error={media.error} retry={() => void media.refetch()} busy={media.isFetching} /> : null;
  return (
    <Results
      mode={mode}
      change={change}
      shows={shows}
      items={items}
      showLoading={!ready || remoteLoading || localLoading}
      episodeLoading={!ready || (creator ? remoteLoading : localLoading)}
      showNotice={
        mode === "podcasts" ? (
          remoteNotice || localNotice ? (
            <>
              {remoteNotice}
              {localNotice}
            </>
          ) : undefined
        ) : (
          remoteNotice
        )
      }
      episodeNotice={((creator ? remoteNotice : localNotice) || audioNotice) ? <>{creator ? remoteNotice : localNotice}{audioNotice}</> : undefined}
      showFailed={(remoteProblem || localProblem) && !shows.length}
      episodeFailed={(creator ? remoteProblem : localProblem) && !items.length}
      episodeHint={
        creator
          ? "Matches from the online creator search."
          : "Matches from the catalog on this device."
      }
    />
  );
}

export function DirectorySearchResults() {
  const view = useSearchView();
  return (
    <SearchFrame {...view}>
      {view.query ? <NativeResults {...view} /> : <SearchEmpty initial />}
    </SearchFrame>
  );
}

const previewShows: ShowCardData[] = podcasts.map((show) => ({
  ...show,
  localId: show.id,
  artworkId: null,
  preview: true,
}));
export function PreviewSearchResults() {
  const view = useSearchView();
  const term = view.query.toLocaleLowerCase();
  const creator = view.mode === "creator";
  const shows = term
    ? previewShows.filter((show) =>
        (creator
          ? [show.creator]
          : [show.title, show.creator, show.category]
        ).some((field) => field.toLocaleLowerCase().includes(term)),
      )
    : [];
  const ids = new Set(shows.map((show) => show.localId));
  const items = term
    ? episodes
        .filter(
          (track) =>
            ids.has(track.show) ||
            (!creator && track.title.toLocaleLowerCase().includes(term)),
        )
        .map((track) => ({ track }))
    : [];
  return (
    <SearchFrame {...view}>
      {term ? (
        <Results
          mode={view.mode}
          change={view.change}
          shows={shows}
          items={items}
          episodeHint="Preview catalog"
        />
      ) : (
        <SearchEmpty initial />
      )}
    </SearchFrame>
  );
}
