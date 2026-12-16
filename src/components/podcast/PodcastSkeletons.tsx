import { Skeleton, SkeletonGroup } from "../ui/Skeleton";
import type { EpisodeRowVariant } from "./EpisodeRow";

/** One card template for Discover, Search, Home and any shelf. */
export function PodcastCardsSkeleton({ count = 8, layout = "grid", label = "Loading podcasts…" }: {
  count?: number; layout?: "grid" | "shelf"; label?: string;
}) {
  return <SkeletonGroup label={label} className={layout === "shelf" ? "shelf-scroll onde-skeleton-shelf" : ""}>
    <ul className="directory-shows onde-podcast-grid">
      {Array.from({ length: count }, (_, i) => <li key={i} data-skeleton-item className="show-tile onde-podcast-tile sk-podcast-card">
        <div className="onde-podcast-link">
          <Skeleton className="media-cover onde-podcast-artwork" />
          <div className="row-info onde-podcast-info">
            <div className="sk-card-title"><Skeleton /><Skeleton /></div>
            <div className="sk-card-meta"><Skeleton /></div>
          </div>
        </div>
        <Skeleton className="sk-card-subscribe" />
      </li>)}
    </ul>
  </SkeletonGroup>;
}

export function FeaturedCarouselSkeleton() {
  return (
    <>
      <span className="sr-only" role="status">Loading featured podcasts…</span>
      <div className="featured-carousel onde-skeleton-group home-featured-skeleton" aria-hidden="true">
        <div className="featured-viewport">
          <div className="featured-slide">
            <div className="featured-copy">
              <Skeleton className="home-featured-eyebrow" />
              <Skeleton className="home-featured-title" />
              <div className="home-featured-description"><Skeleton /><Skeleton /></div>
              <Skeleton className="home-featured-creator" />
              <Skeleton className="home-featured-button" />
            </div>
            <div className="featured-cover-link home-featured-cover-frame">
              <Skeleton className="media-cover featured-cover" />
            </div>
          </div>
        </div>
        <div className="featured-footer">
          <div className="home-featured-pagination"><Skeleton /><Skeleton /><Skeleton /><Skeleton /><Skeleton /></div>
        </div>
      </div>
    </>
  );
}

export function ContinueListeningSkeleton({ count }: { count: number }) {
  return (
    <>
      <span className="sr-only" role="status">Loading episodes in progress…</span>
      <div className="continue-grid onde-skeleton-group home-skeleton-continue" aria-hidden="true">
        {Array.from({ length: count }, (_, i) => (
          <article data-skeleton-item className="continue-card onde-resume-card" key={i}>
            <div className="onde-resume-action">
              <Skeleton className="media-cover onde-resume-art" />
              <div className="onde-resume-copy">
                <div className="home-skeleton-resume-title"><Skeleton /><Skeleton /></div>
                <Skeleton className="home-skeleton-resume-show" />
                <div className="onde-resume-progress">
                  <Skeleton className="home-skeleton-resume-progress" />
                  <div className="onde-resume-meta"><Skeleton /><Skeleton /></div>
                </div>
              </div>
              <Skeleton className="onde-resume-control home-skeleton-resume-control" />
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

/** Same grid, artwork, text heights and actions as a real row. No focusable placeholders. */
export function EpisodeRowsSkeleton({ count = 4, showPodcast = true, variant = "standard", className = "" }: { count?: number; showPodcast?: boolean; variant?: EpisodeRowVariant; className?: string }) {
  return <SkeletonGroup className={`er-loading ${className}`} label="Loading episodes…">
    <ul className="er-list" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <li key={i} data-skeleton-item className="er-row er-skeleton" data-variant={variant}>
        <div className="er-main"><Skeleton className="er-artwork" /><span className="er-copy">
          <span className="er-title"><Skeleton className="er-sk-title" /></span>
          {showPodcast && <span className="er-show"><Skeleton className="er-sk-show" /></span>}
          <span className="er-meta"><Skeleton className="er-sk-meta" /></span>
        </span></div>
        <div className="er-actions">{variant !== "compact" && <Skeleton className="er-sk-control like-action" />}<Skeleton className="er-sk-control er-play" /><Skeleton className="er-sk-control er-more" /></div>
      </li>)}
    </ul>
  </SkeletonGroup>;
}

export function PodcastHeroSkeleton() {
  return <>
    <div className="pd-hero pd-skeleton onde-skeleton-group" aria-hidden="true">
      <Skeleton className="pd-cover" />
      <div className="pd-copy">
        <div className="pd-heading sk-detail-heading">
          <Skeleton className="pd-sk-small" /><Skeleton className="pd-sk-title" />
          <Skeleton className="pd-sk-medium" /><Skeleton className="pd-sk-medium" />
        </div>
        <div className="pd-about sk-detail-notes"><Skeleton /><Skeleton /></div>
        <div className="pd-actions"><Skeleton className="pd-sk-button" /><Skeleton className="pd-sk-button" /></div>
      </div>
    </div>
    <div className="pd-archive" aria-hidden="true">
      <div className="pd-episode-toolbar"><Skeleton className="pd-sk-medium" /><Skeleton className="pd-sk-button" /></div>
    </div>
  </>;
}

export function EpisodeHeroSkeleton() {
  return <>
    <div className="ed-hero ed-skeleton onde-skeleton-group" aria-hidden="true">
      <Skeleton className="ed-cover" />
      <div className="ed-copy">
        <div className="ed-heading"><Skeleton className="ed-sk-small" /><Skeleton className="ed-sk-title" /><Skeleton className="ed-sk-title ed-sk-short" /><Skeleton className="ed-sk-medium" /></div>
        <div className="ed-actions"><Skeleton className="ed-sk-button" /><Skeleton className="ed-sk-button" /><Skeleton className="ed-sk-icon" /></div>
      </div>
    </div>
    <div className="ed-notes ed-skeleton" aria-hidden="true"><Skeleton className="ed-sk-medium" /><Skeleton className="ed-sk-line" /><Skeleton className="ed-sk-line" /><Skeleton className="ed-sk-line ed-sk-short" /></div>
  </>;
}

export function NotificationsSkeleton({ count = 3 }: { count?: number }) {
  return <SkeletonGroup label="Loading notifications…">
    <ul className="notification-items">
      {Array.from({ length: count }, (_, i) => <li key={i} data-skeleton-item><div className="notification-row">
        <div className="notification-link"><Skeleton className="media-cover sk-notice-cover" /><div className="notification-copy sk-notice-copy"><Skeleton /><Skeleton /><Skeleton /></div></div>
        <Skeleton className="sk-notice-action" /><Skeleton className="sk-notice-action" />
      </div></li>)}
    </ul>
  </SkeletonGroup>;
}

/** Route-module/collection startup: no invented saved items or controls. */
export function RouteSkeleton({ title }: { title: string }) {
  if (!["Discover", "Library", "Search", "Podcast", "Episode", "History"].includes(title)) return <span className="caption" role="status">Opening page…</span>;
  return <section className="onde-route-skeleton" aria-label={title}>
    <h1>{title}</h1>
    <SkeletonGroup className="sk-route-heading"><Skeleton className="sk-route-subtitle" /><Skeleton className="sk-route-toolbar" /></SkeletonGroup>
    {title === "Discover" || title === "Library" ? <PodcastCardsSkeleton count={8} label={`Opening ${title.toLowerCase()}…`} /> :
      title === "Search" ? <><PodcastCardsSkeleton count={4} label="Opening search…" /><EpisodeRowsSkeleton count={3} /></> :
      title === "Podcast" || title === "Episode" ? <>
        <SkeletonGroup label={`Opening ${title.toLowerCase()}…`} className="sk-route-hero"><Skeleton className="sk-route-art" /><div className="sk-route-copy"><Skeleton /><Skeleton /><Skeleton /></div></SkeletonGroup>
        {title === "Podcast" ? <EpisodeRowsSkeleton count={4} showPodcast={false} /> : <SkeletonGroup className="sk-route-copy"><Skeleton /><Skeleton /><Skeleton /></SkeletonGroup>}
      </> : <EpisodeRowsSkeleton count={5} variant={title === "History" ? "history" : "standard"} />}
  </section>;
}
