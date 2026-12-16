import { ErrorState } from "../components/ui/ErrorState";
import { EmptyState } from "../components/ui/EmptyState";
import { useMemo, useRef, useState } from "react";
import { Clock3, Headphones, Search, X } from "lucide-react";
import { EpisodeRow } from "../components/podcast/EpisodeRow";
import type { Episode } from "../domain/catalog";
import { podcastTitle } from "../lib/episode-media";
import { durationOf, trackIds, usePlayer } from "../stores/player";
import "../styles/history.css";

type Filter = "all" | "in-progress" | "finished";
type Entry = {
  episode: Episode;
  show: string;
  status: "in-progress" | "finished" | "played";
};

const filters: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "in-progress", label: "In progress" },
  { id: "finished", label: "Finished" },
];

function normalize(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase().trim();
}

export function History() {
  const history = usePlayer(s => s.history);
  const tracks = usePlayer(s => s.tracks);
  const progress = usePlayer(s => s.progress);
  const durations = usePlayer(s => s.durations);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);

  const entries = useMemo(() => history.flatMap((id): Entry[] => {
    const episode = tracks[id];
    if (!episode) return [];
    const keys = trackIds(episode);
    const duration = durationOf(episode, durations);
    const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
    const position = keys.map(key => progress[key]).find(value => Number.isFinite(value)) ?? 0;
    const elapsed = Math.max(0, total > 0 ? Math.min(total, position) : position);
    const finished = total > 0 && elapsed >= total;
    return [{ episode, show: podcastTitle(episode),
      status: finished ? "finished" : elapsed > 0 ? "in-progress" : "played" }];
  }), [history, tracks, progress, durations]);

  const counts = { all: entries.length, "in-progress": entries.filter(e => e.status === "in-progress").length, finished: entries.filter(e => e.status === "finished").length };
  const term = normalize(query);
  const visible = entries.filter(entry => (filter === "all" || entry.status === filter) && (!term || normalize(`${entry.episode.title} ${entry.show}`).includes(term)));
  const reset = () => { setQuery(""); setFilter("all"); };

  return (
    <section className="onde-history" aria-labelledby="history-heading">
      <header className="history-header">
        <div>
          <div className="history-eyebrow"><Clock3 aria-hidden="true" /> Listening activity</div>
          <h1 id="history-heading">History</h1>
          <p>Pick up where you left off, or revisit an episode.</p>
        </div>
        {entries.length > 0 && <span className="history-total">{entries.length} {entries.length === 1 ? "episode" : "episodes"}</span>}
      </header>
      {history.length > entries.length && <ErrorState severity={entries.length ? "warning" : "error"} title="Some history entries couldn’t load" description="Reopen Onde to try loading your listening history again." />}
      {entries.length > 0 ? (
        <>
          <div className="history-toolbar">
            <div className="history-filters" role="group" aria-label="Filter listening history">
              {filters.map(item => <button type="button" key={item.id} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}<span>{counts[item.id]}</span></button>)}
            </div>
            <div className="history-search">
              <Search aria-hidden="true" />
              <input ref={search} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search history…" aria-label="Search listening history" />
              {query && <button type="button" aria-label="Clear history search" onClick={() => { setQuery(""); search.current?.focus(); }}><X aria-hidden="true" /></button>}
            </div>
          </div>
          <div className="history-list-heading"><h2>Recently played</h2><span role="status">{visible.length} {visible.length === 1 ? "episode" : "episodes"}</span></div>
          {visible.length ? <ul className="er-list">{visible.map(entry => <EpisodeRow key={entry.episode.id} track={entry.episode} variant="history" />)}</ul> : (
            <EmptyState icon={<Search />} title={term ? "No matching episodes" : "No episodes in this view"}
              description={term ? "Try a different episode or podcast title." : "There are no episodes with this listening status."}
              actions={[{ label: "Show all episodes", onClick: reset }]} />
          )}
        </>
       ) : history.length === 0 ? (
        <EmptyState icon={<Headphones />} title="No listening history yet"
          description="Play an episode and it will appear here, ready to resume."
          actions={[{ label: "Discover podcasts", to: "/discover" }]} />
      ) : null}
    </section>
  );
}
