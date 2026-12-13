import { Ellipsis, Heart, ListPlus, Play, Pause } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Link } from "react-router";
import { catalogTrack, episodePath, podcastTitle, useMediaOrigin } from "../../lib/episode-media";
import type { DirectoryEpisode } from "../../lib/directory";
import type { LocalEpisode } from "../../lib/local-catalog";
import type { Episode } from "../../domain/catalog";
import { trackIds, usePlayer } from "../../stores/player";
import { TrackArtwork } from "./CatalogMedia";
import { Button, IconButton, MenuItem } from "../ui/primitives";

function dateLabel(value: number | null) {
  if (!value) return "";
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  now.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
function NewEpisodeRow({ track, published }: { track: Episode; published: number | null }) {
  const active = usePlayer(s => s.current === track.id && (s.playing || s.loading));
  const play = usePlayer(s => s.play);
  const toggle = usePlayer(s => s.toggle);
  const enqueue = usePlayer(s => s.enqueue);
  const favorite = usePlayer(s => s.favorite);
  const liked = usePlayer(s => trackIds(track).some(id => s.favorites.includes(id)));
  const pending = usePlayer(s => s.pendingActions.includes("like:" + track.id));
  const queued = usePlayer(s => s.current === track.id || s.queue.includes(track.id));
  return <li className="new-episode-row">
    <Link to={episodePath(track)} className="new-episode-link"><TrackArtwork track={track} /><span className="row-info"><strong>{podcastTitle(track) || track.title}</strong><span className="caption" title={track.title}>{track.title}</span></span></Link>
    <span className="new-episode-meta caption">{[track.duration > 0 ? Math.ceil(track.duration / 60) + " min" : "", dateLabel(published)].filter(Boolean).join(" · ")}</span>
    <IconButton className="row-play" label={(active ? "Pause " : "Play ") + track.title} disabled={!track.playbackUrl} onClick={() => active ? toggle() : play(track)}>{active ? <Pause /> : <Play />}</IconButton>
    <DropdownMenu.Root><DropdownMenu.Trigger asChild><Button aria-label={"Options for " + track.title}><Ellipsis /></Button></DropdownMenu.Trigger><DropdownMenu.Portal><DropdownMenu.Content className="popover" align="end" sideOffset={6}>
      <MenuItem disabled={pending} onSelect={() => favorite(track)}><Heart fill={liked ? "currentColor" : "none"} />{liked ? "Unlike episode" : "Like episode"}</MenuItem>
      <MenuItem disabled={queued || !track.playbackUrl} onSelect={() => enqueue(track)}><ListPlus />Add to queue</MenuItem>
    </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root>
  </li>;
}
export function NewEpisodeRows({ items, preview }: { items: (DirectoryEpisode | LocalEpisode)[]; preview: Episode[] }) {
  const media = useMediaOrigin(items.some(e => !!(e.artworkId || e.podcastArtworkId || e.audioId)));
  return <ul className="new-episode-list">{items.map(item => <NewEpisodeRow key={"id" in item ? "local:" + item.id : "directory:" + item.directoryId} track={catalogTrack(item, media.data)} published={item.publishedAt} />)}{preview.map(track => <NewEpisodeRow key={track.id} track={track} published={null} />)}</ul>;
}
