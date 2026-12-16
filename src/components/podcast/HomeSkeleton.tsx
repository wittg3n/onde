import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import type { ComponentProps } from "react";
import { FeaturedCarouselSkeleton as HomeFeaturedSkeleton, EpisodeRowsSkeleton } from "./PodcastSkeletons";
import { ShowShelf } from "./ShowShelf";

export { FeaturedCarouselSkeleton as HomeFeaturedSkeleton, ContinueListeningSkeleton as HomeContinueSkeleton } from "./PodcastSkeletons";

export function HomeShelf(props: ComponentProps<typeof ShowShelf>) {
  return <ShowShelf {...props} />;
}

export function HomeEpisodeSkeleton({ count = 4 }: { count?: number }) {
  return <EpisodeRowsSkeleton count={count} />;
}

// Fallback for initial route rendering; real Home queries can run while
// the local library restores. Never invent personal history/subscriptions.
export function HomeStartupSkeleton() {
  return (
    <div className="home-sections">
      <h1 className="sr-only">Home</h1>
      <HomeFeaturedSkeleton />
      <HomeShelf title="Trending podcasts" shows={[]} loading link={{ to: "/discover", label: "See all" }} />
      <section aria-label="New Episodes">
        <div className="section-heading"><h2>New Episodes</h2><Link className="section-link" to="/discover">See all <ChevronRight /></Link></div>
        <HomeEpisodeSkeleton />
      </section>
      <HomeShelf title="Suggested for you" shows={[]} loading />
    </div>
  );
}
