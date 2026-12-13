import { isTauri } from "@tauri-apps/api/core";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Link, useParams } from "react-router";
import { Button } from "../components/ui/primitives";
import {
  EpisodeArchive,
  EpisodeSkeleton,
  useEpisodeArchive,
} from "../components/podcast/EpisodeArchive";
import { useDirectory } from "../lib/directory";
import {
  Artwork,
  CatalogEpisodeList,
  CatalogEpisodeHeader,
} from "../components/podcast/CatalogMedia";
import { mediaUrl, useMediaOrigin } from "../lib/episode-media";
import { useLocalCatalog } from "../lib/local-catalog";
import { SubscribeButton } from "../components/podcast/CollectionActions";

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
  return (
    <div className="catalog-status">
      <p className="empty" role="alert">
        {typeof error === "string" ? error : "Couldn’t read the local catalog."}
      </p>
      <Button size="text" className="detail-action" onClick={retry}>
        Try again
      </Button>
    </div>
  );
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
      {result.isError || !items ? (
        <CatalogStatus
          error={result.error}
          retry={() => void result.refetch()}
        />
      ) : (
        <>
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
          {!items.podcasts.length && !items.episodes.length && (
            <p className="empty">
              {library ? "Your local catalog is empty." : "No cached matches."}
            </p>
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
    archiveArt ??
    data?.podcast.artworkId ??
    feed.data?.page.podcasts[0]?.artworkId;
  const media = useMediaOrigin(!!artId);
  if (!isTauri()) return <DesktopOnly />;
  if (isPending) return <EpisodeSkeleton />;
  if (error)
    return <CatalogStatus error={error} retry={() => void refetch()} />;
  return (
    <>
      <Link to="/library" className="detail-back">
        <ArrowLeft />
        Library
      </Link>
      {data ? (
        <>
          <header className="catalog-detail">
            <Artwork
              src={mediaUrl(media.data, artId)}
              className="detail-cover-art"
            />
            <div>
              <h1>{data.podcast.title}</h1>
              <p className="caption">
                {[
                  data.podcast.creator,
                  data.podcast.category,
                  data.podcast.language,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <SubscribeButton
                show={{
                  ...data.podcast,
                  localId: id,
                  artworkId: artId ?? null,
                }}
              />
            </div>
          </header>
          {data.podcast.description && (
            <p className="catalog-description">{data.podcast.description}</p>
          )}
          <EpisodeArchive
            key={id}
            query={archive}
            initial={data.episodes}
            artwork={artId}
          />
        </>
      ) : (
        <h1>Podcast not found</h1>
      )}
    </>
  );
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
  if (isPending || error)
    return <CatalogStatus error={error} retry={() => void refetch()} />;
  if (!data)
    return (
      <section>
        <Link to="/library" className="detail-back">
          <ArrowLeft />
          Library
        </Link>
        <h1>Episode not found</h1>
      </section>
    );
  const extra = remote.data?.page.episodes[0];
  return (
    <section>
      <Link to={"/podcasts/local/" + data.podcastId} className="detail-back">
        <ArrowLeft />
        {data.podcastTitle}
      </Link>
      <CatalogEpisodeHeader
        item={
          extra
            ? {
                ...data,
                audioId: extra.audioId ?? data.audioId,
                artworkId: extra.artworkId ?? data.artworkId,
                podcastArtworkId:
                  extra.podcastArtworkId ?? data.podcastArtworkId,
              }
            : data
        }
      />
      {data.description && (
        <p className="catalog-description">{data.description}</p>
      )}
    </section>
  );
}
