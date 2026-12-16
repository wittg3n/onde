import { ErrorState } from "../components/ui/ErrorState";
import { EmptyState } from "../components/ui/EmptyState";
import { isTauri } from "@tauri-apps/api/core";
import { ArrowLeft, ChevronRight, Podcast, Search } from "lucide-react";
import { Link, useParams } from "react-router";
import {
  EpisodeArchive,
  useEpisodeArchive,
} from "../components/podcast/EpisodeArchive";
import { useDirectory } from "../lib/directory";
import {
  Artwork,
  CatalogEpisodeList,
} from "../components/podcast/CatalogMedia";
import { catalogTrack, mediaUrl, useMediaOrigin } from "../lib/episode-media";
import { useLocalCatalog } from "../lib/local-catalog";
import { SubscribeButton } from "../components/podcast/CollectionActions";
import { CatalogEpisodeDetails, EpisodeBack, EpisodeDetailsSkeleton } from "../components/podcast/EpisodeDetails";
import { PodcastBack, PodcastDetailsSkeleton, PodcastOverview } from "../components/podcast/PodcastDetails";

function CatalogStatus({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  if (!error)
    return (
      <p className="empty" role="status">
        Reading the local catalog…
      </p>
    );
  return <ErrorState variant="page" title="Couldn’t open the local catalog" error={error} retry={retry} />;
}

export function LocalCatalogResults({
  query,
  library = false,
}: {
  query: string;
  library?: boolean;
}) {
  const result = useLocalCatalog("search_local_catalog", query);
  const media = useMediaOrigin(
    !!result.data?.podcasts.some((s) => s.artworkId),
  );
  if (!isTauri()) return null;
  const items = result.data;
  return (
    <section>
      <h2>{library ? "Cached podcasts" : "On this device"}</h2>
      {!items ? (
        <CatalogStatus
          error={result.error}
          retry={() => void result.refetch()}
        />
      ) : (
        <>
          {result.isError && <ErrorState title="Couldn’t refresh the local catalog" error={result.error} cached={!!(items.podcasts.length || items.episodes.length)} retry={() => void result.refetch()} busy={result.isFetching} />}
          {!!items.podcasts.length && (
            <ul className="local-records">
              {items.podcasts.map((show) => (
                <li key={show.id}>
                  <Link to={"/podcasts/local/" + show.id}>
                    <Artwork src={mediaUrl(media.data, show.artworkId)} />
                    <span className="row-info">
                      <strong>{show.title}</strong>
                      {show.creator && (
                        <span className="caption">{show.creator}</span>
                      )}
                    </span>
                    <ChevronRight />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {!!items.episodes.length && (
            <CatalogEpisodeList items={items.episodes} />
          )}
          {!result.isError && !items.podcasts.length && !items.episodes.length && (
            <EmptyState variant="compact" icon={library ? <Podcast /> : <Search />}
              title={library ? "Your local catalog is empty" : "No cached matches"}
              description={library ? "Open a podcast to load its available episodes." : "Try a different title or search the directory."} />
          )}
          {library && items.podcasts.length === 60 && (
            <p className="caption">
              Showing the first 60 podcasts. Use search to find others.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function DesktopOnly() {
  return (
    <section>
      <h1>Local catalog</h1>
      <p className="catalog-note">
        Open onde on the desktop to read this catalog.
      </p>
      <Link className="section-link" to="/library">
        <ArrowLeft />
        Library
      </Link>
    </section>
  );
}

export function LocalPodcastPage() {
  const { id = "" } = useParams();
  const { data, isPending, error, refetch } = useLocalCatalog(
    "get_local_podcast",
    id,
  );
  const feedId = data?.podcast.directoryId;
  const feed = useDirectory(
    { kind: "feed", id: feedId ?? "" },
    !!feedId && !data?.podcast.artworkId,
  );
  const archive = useEpisodeArchive(id, !!data);
  const archiveArt = archive.data?.pages.find(
    (page) => page.episodes[0]?.podcastArtworkId,
  )?.episodes[0].podcastArtworkId;
  const artId =
    data?.podcast.artworkId ??
    archiveArt ??
    feed.data?.page.podcasts[0]?.artworkId;
  const media = useMediaOrigin(!!artId);
  const first = archive.data?.pages[0]?.episodes[0] ?? data?.episodes[0];
  const playbackMedia = useMediaOrigin(!!first?.audioId);
  if (!isTauri()) return <DesktopOnly />;
  if (isPending) return <PodcastDetailsSkeleton />;
  if (!data) return <div className="onde-podcast-details"><PodcastBack />{error ? <CatalogStatus error={error} retry={() => void refetch()} /> : <ErrorState variant="page" title="Podcast not found" description="This podcast is not available in the catalog." destination={{ label: "Browse Discover", to: "/discover" }} />}</div>;
  return <div className="onde-podcast-details" key={id}>
    <PodcastBack />
    {error && <ErrorState title="Couldn’t refresh podcast details" error={error} cached retry={() => void refetch()} />}
    {/* Sibling keys must remain distinct, including when the error slot is empty. */}
    <PodcastOverview key={`overview:${id}`}
      title={data.podcast.title} creator={data.podcast.creator} category={data.podcast.category}
      language={data.podcast.language} description={data.podcast.description}
      art={mediaUrl(media.data, artId)}
      latest={first ? catalogTrack(first, playbackMedia.data, artId) : undefined}
      subscription={<SubscribeButton show={{ ...data.podcast, localId: id, artworkId: artId ?? null }} />}
    />
    <EpisodeArchive key={`archive:${id}`} query={archive} initial={data.episodes} artwork={artId} />
  </div>;
}

export function LocalEpisodePage() {
  const { id = "" } = useParams();
  const { data, isPending, error, refetch } = useLocalCatalog(
    "get_local_episode",
    id,
  );
  const directoryId = data?.directoryId;
  const remote = useDirectory(
    { kind: "episode", id: directoryId ?? "" },
    !!directoryId &&
      (!data?.audioId || (!data.artworkId && !data.podcastArtworkId)),
  );
  if (!isTauri()) return <DesktopOnly />;
  if (isPending) return <EpisodeDetailsSkeleton />;
  if (!data) return <div className="onde-episode-details"><EpisodeBack />{error ? <CatalogStatus error={error} retry={() => void refetch()} /> : <ErrorState variant="page" title="Episode not found" description="This episode is not available in the catalog." destination={{ label: "Browse Discover", to: "/discover" }} />}</div>;
  const extra = remote.data?.page.episodes[0];
  return <>{error && <ErrorState title="Couldn’t refresh episode details" error={error} cached retry={() => void refetch()} />}<CatalogEpisodeDetails parentPath={"/podcasts/local/" + encodeURIComponent(data.podcastId)}
    resolvingAudio={!!directoryId && !data.audioId && remote.isPending}
    resolveError={!!directoryId && !data.audioId && (remote.isError || !!remote.data?.warning)}
    retryResolve={() => void remote.refetch()} item={extra ? {
    ...data,
    audioId: extra.audioId ?? data.audioId,
    artworkId: extra.artworkId ?? data.artworkId,
    podcastArtworkId: extra.podcastArtworkId ?? data.podcastArtworkId,
  } : data} /></>;
}
