import { PodcastHeroSkeleton } from "./PodcastSkeletons";
import { ArrowLeft, ChevronDown, Headphones, LoaderCircle, Pause, Play, Search, X } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { backFromDetails } from "../../lib/detail-navigation";
import type { Episode } from "../../domain/catalog";
import { durationOf, trackIds, usePlayer } from "../../stores/player";
import { Artwork } from "./Artwork";
import { EpisodeRow, EpisodeRowsSkeleton } from "./EpisodeRow";
import "../../styles/podcast-details.css";

export function PodcastBack() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return <button type="button" className="pd-back" onClick={() => backFromDetails(navigate, pathname)}><ArrowLeft /> Back</button>;
}

export function podcastDescription(value?: string) {
  if (!value) return "";
  const template = document.createElement("template");
  template.innerHTML = value;
  template.content.querySelectorAll("script,style").forEach(node => node.remove());
  return (template.content.textContent ?? "").replace(/\s+/g, " ").trim();
}

function languageName(code?: string) {
  if (!code) return "";
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code.replace(/_/g, "-")) ?? code; }
  catch { return code; }
}

export function PodcastOverview({ title, creator, category, language, description, art, subscription, latest }: {
  title: string; creator?: string; category?: string; language?: string; description?: string; art?: string;
  subscription: ReactNode; latest?: Episode;
}) {
  const [expanded, setExpanded] = useState(false);
  const descriptionId = useId();
  const text = useMemo(() => podcastDescription(description), [description]);
  const long = text.length > 220;
  const summary = long && !expanded ? text.slice(0, 220).replace(/\s+\S*$/, "").trimEnd() + "…" : text;
  return <header className="pd-hero" data-podcast-overview="true">
    <div className="pd-atmosphere" aria-hidden="true"><Artwork src={art} /></div>
    <Artwork src={art} className="pd-cover" />
    <div className="pd-copy">
      <div className="pd-heading">
      <span className="pd-eyebrow"><Headphones /> Podcast</span>
      <h1 dir="auto">{title}</h1>
      {creator && <p className="pd-creator" dir="auto">{creator}</p>}
      {(category || language) && <p className="pd-meta" dir="auto">{[category, languageName(language)].filter(Boolean).join(" · ")}</p>}
      </div>
      {text && <div className="pd-about"><p id={descriptionId} dir="auto">{summary}</p>{long && <button className="pd-more" type="button" aria-controls={descriptionId} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? "Show less" : "Read more"}<ChevronDown /></button>}</div>}
      <div className="pd-actions">{latest && <PodcastPlay track={latest} />}{subscription}</div>
    </div>
  </header>;
}

function PodcastPlay({ track }: { track: Episode }) {
  const current = usePlayer(s => s.current === track.id);
  const playing = usePlayer(s => s.current === track.id && s.playing);
  const loading = usePlayer(s => s.current === track.id && s.loading);
  const position = usePlayer(s => trackIds(track).map(id => s.progress[id]).find(value => value !== undefined) ?? 0);
  const total = usePlayer(s => durationOf(track, s.durations));
  const play = usePlayer(s => s.play);
  const toggle = usePlayer(s => s.toggle);
  const resume = position > 0 && (total <= 0 || position < total);
  const label = loading ? "Cancel loading" : playing ? "Pause" : resume ? "Resume" : "Play latest";
  return <button type="button" className="pd-main-play" data-active={playing || loading} disabled={!track.playbackUrl && !(current && (playing || loading))} aria-label={`${label}: ${track.title}`} title={`${label}: ${track.title}`} onClick={() => current && (playing || loading) ? toggle() : play(track)}>
    {loading ? <LoaderCircle className="pd-spinner" /> : playing ? <Pause /> : <Play />}<span>{label}</span>
  </button>;
}

export type PodcastEpisodeItem = { track: Episode; publishedAt?: number | null };

export function PodcastEpisodeList({ items, showPodcast = false }: { items: PodcastEpisodeItem[]; showPodcast?: boolean }) {
  return <ul className="er-list">{items.map(item => <EpisodeRow key={item.track.id} track={item.track} publishedAt={item.publishedAt} showPodcast={showPodcast} />)}</ul>;
}

export function PodcastEpisodeSearch({ value, change, count }: { value: string; change: (value: string) => void; count: number }) {
  return <div className="pd-episode-toolbar"><div className="pd-episode-heading"><h2>Episodes</h2><span>{count} loaded</span></div>
    <div className="pd-search"><Search /><input type="search" value={value} onChange={event => change(event.target.value)} aria-label="Search loaded episodes" placeholder="Search episodes" />{value && <button type="button" aria-label="Clear episode search" onClick={() => change("")}><X /></button>}</div>
  </div>;
}

export function PodcastRowsSkeleton({ count = 5 }: { count?: number }) {
  return <EpisodeRowsSkeleton count={count} showPodcast={false} className="pd-loading-rows" />;
}

export function PodcastDetailsSkeleton() {
  return <div className="onde-podcast-details" aria-busy="true" aria-label="Loading podcast details">
    <PodcastBack />
    <PodcastHeroSkeleton />
    <PodcastRowsSkeleton />
  </div>;
}
