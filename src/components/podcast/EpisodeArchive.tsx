import { classifyError } from "../../lib/error-policy";
import { ErrorState } from "../ui/ErrorState";
import { EmptyState } from "../ui/EmptyState";
import { Headphones, LoaderCircle, Search } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useInfiniteQuery } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LocalEpisode } from "../../lib/local-catalog";
import { Button } from "../ui/primitives";
import { catalogTrack, useMediaOrigin } from "../../lib/episode-media";
import { PodcastEpisodeSearch } from "./PodcastDetails";
import { EpisodeRow, EpisodeRowsSkeleton } from "./EpisodeRow";

interface Page {
  episodes: LocalEpisode[];
  nextCursor: string | null;
}

export function useEpisodeArchive(id: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["episode-archive", id],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => invoke<Page>("get_podcast_episode_page", { id, cursor: pageParam }),
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: enabled && isTauri(),
    networkMode: "always",
    staleTime: 300_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

const EpisodeBatch = memo(function EpisodeBatch({ items, origin, artwork }: { items: LocalEpisode[]; origin?: string; artwork?: string | null }) {
  const tracks = useMemo(() => items.map(item => ({ track: catalogTrack(item, origin, artwork), publishedAt: item.publishedAt })), [items, origin, artwork]);
  // Render all loaded rows in normal flow. Do not estimate the height of off-screen pages.
  return <>{tracks.map(({ track, publishedAt }) => (
    <EpisodeRow key={track.id} track={track} publishedAt={publishedAt} showPodcast={false} />
  ))}</>;
});

export function EpisodeArchive({ query, initial, artwork }: { query: ReturnType<typeof useEpisodeArchive>; initial: LocalEpisode[]; artwork?: string | null }) {
  const { data, isFetching, isFetchingNextPage, isError, error, hasNextPage, fetchNextPage, refetch } = query;
  const sentinel = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase();
  const batches = useMemo(() => {
    const seen = new Set<string>();
    const pages = data?.pages.map(page => page.episodes) ?? [initial];
    return pages.map(episodes => {
      const unique = episodes.filter(item => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      return unique.length === episodes.length ? episodes : unique;
    }).filter(batch => batch.length);
  }, [data, initial]);

  const needsAudio = batches.some(batch => batch.some(item => !!item.audioId));
  const media = useMediaOrigin(needsAudio || !!artwork || batches.some(batch => batch.some(item => !!(item.artworkId || item.podcastArtworkId))));
  const visible = useMemo(() => term ? batches.map(batch => batch.filter(item => item.title.toLocaleLowerCase().includes(term))).filter(batch => batch.length) : batches, [batches, term]);
  const loaded = batches.reduce((n, batch) => n + batch.length, 0);
  const matches = visible.reduce((n, batch) => n + batch.length, 0);

  const more = useCallback(async () => {
    if (busy.current || isFetching) return;
    busy.current = true;
    try {
      if (isError && classifyError(error) === "stale-cursor") await refetch();
      else if (hasNextPage) await fetchNextPage({ cancelRefetch: false });
      else if (isError) await refetch();
    } finally { busy.current = false; }
  }, [isFetching, hasNextPage, isError, error, fetchNextPage, refetch]);

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasNextPage || isFetching || isError || term) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void more();
    }, { root: target.closest("main"), rootMargin: "0px 0px 280px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [more, hasNextPage, isFetching, isError, data, term]);

  return <section className="episode-archive pd-archive" aria-label="Episode archive">
    <PodcastEpisodeSearch value={search} change={setSearch} count={loaded} />
    {term && <p className="pd-search-note" role="status">{matches} {matches === 1 ? "match" : "matches"} in loaded episodes.{hasNextPage ? " Load more to search further." : ""}</p>}
    {term && !matches && (loaded > 0 || !isFetching) && !isError && <EmptyState variant="compact" icon={<Search />} title="No matching episodes"
      description={hasNextPage ? "No matches among loaded episodes. Load more to search further." : "Try another episode title."}
      actions={[{ label: "Clear search", onClick: () => setSearch("") }]} />}
    {needsAudio && media.isError && <ErrorState variant="compact" title="Couldn’t prepare audio" error={media.error} retry={() => void media.refetch()} busy={media.isFetching} />}
    {!!visible.length && <ul className="er-list pd-episode-list">
      {visible.map(items => <EpisodeBatch key={items[0].id} items={items} origin={media.data} artwork={artwork} />)}
    </ul>}
    {isFetching && !loaded && <EpisodeRowsSkeleton count={5} showPodcast={false} className="pd-loading-rows" />}
    <div ref={sentinel} className="archive-sentinel" aria-hidden="true" />
    {isError ? <ErrorState title={loaded ? "Couldn’t load more episodes" : "Couldn’t load the archive"} error={error} cached={loaded > 0} busy={isFetching} retry={() => void more()} /> :
      (hasNextPage || (isFetching && loaded > 0)) ? (
        <div className="pd-pagination-footer" aria-busy={isFetching}>
          <Button size="text" className="detail-action pd-pagination-button" disabled={isFetching} onClick={() => void more()}>
            <span className="pd-pagination-icon" aria-hidden="true">{isFetching && <LoaderCircle className="pd-spinner" />}</span>
            <span>{isFetchingNextPage ? "Loading more episodes…" : isFetching ? "Refreshing episodes…" : term ? "Load more to search" : "Load more episodes"}</span>
          </Button>
          <span className="sr-only" role="status">{isFetching ? "Loading episodes" : ""}</span>
        </div>
      ) : data && !isFetching && !term && (loaded ? (
        <div className="pd-pagination-footer"><p className="caption">All available episodes loaded</p></div>
      ) : <EmptyState variant="compact" icon={<Headphones />} title="No episodes available" description="This podcast has no episodes in its available archive." />)}
  </section>;
}
