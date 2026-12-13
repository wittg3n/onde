import { EpisodeList, PodcastGrid } from "../components/podcast/Cards";
import { podcasts } from "../mocks/catalog";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { usePlayer } from "../stores/player";
import { LocalCatalogResults } from "./LocalCatalog";
import { DirectoryShows } from "../components/podcast/DirectoryResults";
import { isTauri } from "@tauri-apps/api/core";

export function Library() {
  const subscriptions = usePlayer(s => s.subscriptions);
  const favorites = usePlayer(s => s.favorites);
  const followedShows = usePlayer(s => s.followedShows);
  const tracks = usePlayer(s => s.tracks);
  const history = usePlayer(s => s.history);
  const liked = favorites.map(id => tracks[id]).filter(Boolean);
  const recent = history.map(id => tracks[id]).filter(Boolean).slice(0, 3);
  return <>
    <div className="section-heading"><h1>Library</h1></div>
    <dl className="listening-counts">{[
      ["Episodes played", history.length], ["Subscriptions", subscriptions.length], ["Liked episodes", favorites.length],
    ].map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
    <section><h2>Subscriptions</h2>{subscriptions.length ? (isTauri() ? <DirectoryShows shows={followedShows} /> : <PodcastGrid items={podcasts.filter(p => subscriptions.includes(p.id))} />) :
      <p className="empty">Subscribe to a podcast to see it here.</p>}</section>
    <section><h2>Liked episodes</h2>{liked.length ? <EpisodeList items={liked} /> :
      <p className="empty">Tap the heart on an episode to keep it here.</p>}</section>
    <section><div className="section-heading"><h2>Recently played</h2><Link className="section-link" to="/history">See all <ChevronRight /></Link></div>
      {recent.length ? <EpisodeList items={recent} /> : <p className="empty">Episodes you play will appear here.</p>}</section>
    <LocalCatalogResults library query="" />
  </>;
}

export function History() {
  const history = usePlayer(s => s.history);
  const tracks = usePlayer(s => s.tracks);
  const items = history.map(id => tracks[id]).filter(Boolean);
  return <section><div className="section-heading"><h1>History</h1></div>
    {items.length ? <EpisodeList items={items} /> :
      <p className="empty">Your listening history is empty.</p>}</section>;
}
