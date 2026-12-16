import { ErrorState } from "../components/ui/ErrorState";
import { EmptyState } from "../components/ui/EmptyState";
import { useMemo, useRef, useState } from "react";
import {
  ArrowUpDown, Check, ChevronDown, ChevronRight, Clock3, Heart,
  Podcast, Search, X,
} from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { DropdownMenu } from "radix-ui";
import { Link } from "react-router";
import { DirectoryShows, type ShowCardData } from "../components/podcast/DirectoryResults";
import { EpisodeRow } from "../components/podcast/EpisodeRow";
import { podcastTitle } from "../lib/episode-media";
import { showById } from "../mocks/catalog";
import { trackIds, usePlayer } from "../stores/player";
import "../styles/library.css";

type View = "podcasts" | "liked";
type Sort = "saved" | "title";
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const normalize = (text: string) => text.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim();
const sortOptions: { value: Sort; label: string }[] = [
  { value: "saved", label: "Recently added" },
  { value: "title", label: "Title A–Z" },
];

function LibrarySort({ value, onChange }: { value: Sort; onChange: (value: Sort) => void }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="library-sort" aria-label={`Sort by ${sortOptions.find(option => option.value === value)?.label}`}>
        <ArrowUpDown aria-hidden="true" />
        <span>{sortOptions.find(option => option.value === value)?.label}</span>
        <ChevronDown className="library-sort-chevron" aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="library-sort-menu" align="end" sideOffset={7} collisionPadding={12}>
          <DropdownMenu.Label className="library-sort-label">Sort by</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={value} onValueChange={next => {
            if (next === "saved" || next === "title") onChange(next);
          }}>
            {sortOptions.map(option => (
              <DropdownMenu.RadioItem key={option.value} value={option.value} className="library-sort-item">
                <span>{option.label}</span>
                <DropdownMenu.ItemIndicator><Check aria-hidden="true" /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function Library() {
  const subscriptions = usePlayer(s => s.subscriptions);
  const followedShows = usePlayer(s => s.followedShows);
  const favorites = usePlayer(s => s.favorites);
  const tracks = usePlayer(s => s.tracks);
  const [view, setView] = useState<View>(() => !subscriptions.length && favorites.length ? "liked" : "podcasts");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("saved");
  const search = useRef<HTMLInputElement>(null);
  const native = isTauri();

  // Store order is newest saved first. Do not mix the technical catalog cache
  // into the listener's explicitly saved collection.
  const savedShows = useMemo(() => {
    const byId = new Map(followedShows.map(show => [show.localId, show]));
    const result: ShowCardData[] = [];
    for (const id of new Set(subscriptions)) {
      if (native) {
        const show = byId.get(id);
        if (show) result.push(show);
      } else {
        const show = showById[id];
        if (show) result.push({ ...show, localId: id, artworkId: null, preview: true });
      }
    }
    return result;
  }, [subscriptions, followedShows, native]);
  const liked = useMemo(() => {
    const seen = new Set<string>();
    return favorites.flatMap(id => {
      const episode = tracks[id];
      if (!episode) return [];
      const keys = trackIds(episode);
      if (keys.some(key => seen.has(key))) return [];
      keys.forEach(key => seen.add(key));
      return [episode];
    });
  }, [favorites, tracks]);

  const term = normalize(query);
  const matches = (text: string) => !term || normalize(text).includes(term);
  const shows = savedShows.filter(show => matches(`${show.title} ${show.creator} ${show.category}`));
  const episodes = liked.filter(episode => matches(`${episode.title} ${podcastTitle(episode)}`));
  if (sort === "title") {
    shows.sort((a, b) => collator.compare(a.title, b.title));
    episodes.sort((a, b) => collator.compare(a.title, b.title));
  }
  const total = view === "podcasts" ? savedShows.length : liked.length;
  const visible = view === "podcasts" ? shows.length : episodes.length;
  const missingShows = Math.max(0, new Set(subscriptions).size - savedShows.length);
  const missingEpisodes = favorites.filter(id => !tracks[id]).length;
  const missing = view === "podcasts" ? missingShows : missingEpisodes;
  const itemName = view === "podcasts" ? "podcast" : "episode";
  const count = (n: number) => `${n} ${itemName}${n === 1 ? "" : "s"}`;
  const choices = [
    { id: "podcasts" as const, label: "Podcasts", icon: Podcast, count: savedShows.length },
    { id: "liked" as const, label: "Liked episodes", icon: Heart, count: liked.length },
  ];

  return (
    <div className="onde-library">
      <header className="library-header">
        <div className="library-heading-copy">
          <h1>Library</h1>
          <p>All the podcasts and episodes you’ve saved.</p>
        </div>
        <Link className="library-history" to="/history">
          <Clock3 aria-hidden="true" /><span>History</span><ChevronRight aria-hidden="true" />
        </Link>
      </header>
      <div className="library-toolbar">
        <div className="library-views" role="group" aria-label="Library collection">
          {choices.map(({ id, label, icon: Icon, count }) => (
            <button type="button" key={id} aria-pressed={id === view} onClick={() => { if (view !== id) { setView(id); setQuery(""); } }}>
              <Icon aria-hidden="true" /><span>{label}</span><span className="library-view-count">{count}</span>
            </button>
          ))}
        </div>
        {total > 0 && <div className="library-tools">
          <div className="library-search">
            <Search aria-hidden="true" />
            <input ref={search} type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={`Search saved ${itemName}s`} placeholder="Search library…" />
            {query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); search.current?.focus(); }}><X aria-hidden="true" /></button>}
          </div>
          <LibrarySort value={sort} onChange={setSort} />
        </div>}
      </div>
      <section className="library-collection" aria-labelledby="library-collection-title">
        <div className="library-results-heading">
          <h2 id="library-collection-title">{view === "podcasts" ? "Subscriptions" : "Liked episodes"}</h2>
          <span role="status">{term ? `${visible} of ${count(total)}` : count(total)}</span>
        </div>
        {missing > 0 && <ErrorState variant={visible > 0 ? "inline" : "page"} severity={visible > 0 ? "warning" : "error"} title="Some saved items couldn’t load" description="Your saved selections are still recorded. Reopen Onde to try loading them again." />}
        {visible > 0 ? (view === "podcasts" ? <DirectoryShows shows={shows} /> : <ul className="er-list">{episodes.map(episode => <EpisodeRow key={episode.id} track={episode} />)}</ul>) : (
          missing > 0 ? null : <EmptyState heading="h3" icon={term ? <Search /> : view === "podcasts" ? <Podcast /> : <Heart />}
            title={term ? "No matching results" : view === "podcasts" ? "Follow your first podcast" : "Keep the episodes you love"}
            description={term ? "Try a different title or podcast name." : view === "podcasts" ? "Subscribe to a show to find its new episodes here." : "Tap the heart on an episode to save it here for later."}
            actions={term ? [{ label: "Clear search", onClick: () => { setQuery(""); search.current?.focus(); } }] : [{ label: "Discover podcasts", to: "/discover" }]} />
        )}
      </section>
    </div>
  );
}
