import { invoke, isTauri } from "@tauri-apps/api/core";
import { useInfiniteQuery } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import type { LocalEpisode } from "../../lib/local-catalog";
import { Button } from "../ui/primitives";
import { CatalogEpisodeList } from "./CatalogMedia";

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

export function EpisodeSkeleton({ more = false }: { more?: boolean }) {
  return <div className="episode-skeleton" role="status" aria-label={more ? "Loading more episodes" : "Loading episodes"}>
    {Array.from({ length: more ? 2 : 5 }, (_, i) =>
      <div className="skeleton-row" aria-hidden="true" key={i}>
        <span className="skeleton-cover" /><span className="skeleton-lines"><i /><i /></span>
      </div>)}
  </div>;
}

const EpisodeBatch = memo(function EpisodeBatch({ items, artwork }: { items: LocalEpisode[]; artwork?: string | null }) {
  return <div className="episode-batch" style={{ containIntrinsicBlockSize: "auto " + (items.length * 4) + "rem" }}>
    <CatalogEpisodeList items={items} podcastArtworkId={artwork} />
  </div>;
});

export function EpisodeArchive({ query, initial, artwork }: { query: ReturnType<typeof useEpisodeArchive>; initial: LocalEpisode[]; artwork?: string | null }) {
  const { data, isFetching, isError, error, hasNextPage, fetchNextPage, refetch } = query;
  const sentinel = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const batches = useMemo(() => {
    if (!data) return initial.length ? [initial] : [];
    const seen = new Set<string>();
    return data.pages.map(page => {
      const unique = page.episodes.filter(item => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      return unique.length === page.episodes.length ? page.episodes : unique;
    }).filter(batch => batch.length);
  }, [data, initial]);

  const more = useCallback(async () => {
    if (busy.current || isFetching) return;
    busy.current = true;
    try {
      if (hasNextPage) await fetchNextPage({ cancelRefetch: false });
      else if (isError) await refetch();
    } finally { busy.current = false; }
  }, [isFetching, hasNextPage, isError, fetchNextPage, refetch]);

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasNextPage || isFetching || isError) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void more();
    }, { root: target.closest("main"), rootMargin: "0px 0px 280px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [more, hasNextPage, isFetching, isError, data]);

  return <section className="episode-archive" aria-label="Episode archive"><h2>Episodes</h2>
    {batches.map(items => <EpisodeBatch key={items[0].id} items={items} artwork={artwork} />)}
    <div ref={sentinel} className="archive-sentinel" />
    {isFetching && <EpisodeSkeleton more={batches.length > 0} />}
    {isError ? <div className="archive-footer">
      <p className="caption" role="alert">{typeof error === "string" ? error : "Couldn't load the next episodes."}</p>
      <Button size="text" variant="control" className="detail-action" onClick={() => void more()}>Retry loading episodes</Button>
    </div> : hasNextPage && !isFetching ?
      <div className="archive-footer"><Button size="text" className="detail-action" onClick={() => void more()}>Load more episodes</Button></div> :
      data && !isFetching && <p className="archive-end caption">{batches.length ? "All available episodes loaded" : "No episodes available."}</p>}
  </section>;
}
