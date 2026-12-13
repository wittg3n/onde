import { useRef } from "react";
import { Link } from "react-router";
import { DropdownMenu } from "radix-ui";
import { Ellipsis, Headphones, Heart, ListMusic, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { durationOf, trackIds, usePlayer } from "../../stores/player";
import { episodePath, podcastTitle } from "../../lib/episode-media";
import { TrackArtwork } from "../podcast/CatalogMedia";
import { Button, IconButton, MenuItem, Slider } from "../ui/primitives";
import { PlaybackTimeline } from "./PlaybackTimeline";

export function AudioPlayer({ queueOpen, toggleQueue }: { queueOpen: boolean; toggleQueue: () => void }) {
  const s = usePlayer();
  const episode = s.current ? s.tracks[s.current] : null;
  const elapsed = episode ? s.progress[episode.id] ?? 0 : 0;
  const liked = !!episode && trackIds(episode).some(id => s.favorites.includes(id));
  const canPause = s.playing || s.loading;
  const lastVolume = useRef(52);

  return <footer className="player bg-player text-player-foreground border-player-border" aria-label="Podcast player">
    <div className="player-episode">
      {episode ? <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild><Button className="player-art" aria-label="Episode options" title="Episode options">
          <TrackArtwork track={episode} /><span className="player-art-actions"><Ellipsis /></span>
        </Button></DropdownMenu.Trigger>
        <DropdownMenu.Portal><DropdownMenu.Content className="popover" align="start" side="top" sideOffset={6}>
          <DropdownMenu.Label className="menu-heading">{episode.title}</DropdownMenu.Label>
          <MenuItem disabled={s.pendingActions.includes("like:" + episode.id)} onSelect={() => s.favorite(episode)}><Heart fill={liked ? "currentColor" : "none"} />{liked ? "Unlike episode" : "Like episode"}</MenuItem>
          <MenuItem onSelect={s.previous}><SkipBack />Previous episode</MenuItem>
          <MenuItem disabled={!s.queue.length} onSelect={s.next}><SkipForward />Next episode</MenuItem>
        </DropdownMenu.Content></DropdownMenu.Portal>
      </DropdownMenu.Root> : <span className="player-empty-art"><Headphones aria-hidden="true" /></span>}
      <div className="row-info"><h2>{episode ? <Link to={episodePath(episode)} title={episode.title}>{episode.title}</Link> : "No episode selected"}</h2>
        <p className="caption" role="status">{s.error ?? (s.loading ? "Loading audio…" : episode && podcastTitle(episode))}</p></div>
    </div>
    <PlaybackTimeline elapsed={elapsed} duration={episode ? durationOf(episode, s.durations) : 0} seek={s.seek} label="Playback position" />
    <div className="transport-buttons">
      <IconButton disabled={!episode} label="Skip back 15 seconds" onClick={() => s.seek(elapsed - 15)}><RotateCcw /><small>15</small></IconButton>
      <IconButton disabled={!episode} label="Previous episode" onClick={s.previous}><SkipBack /></IconButton>
      <IconButton disabled={!episode} label={canPause ? "Pause playback" : "Resume playback"} className="main-play" variant="control" onClick={s.toggle}>{canPause ? <Pause /> : <Play />}</IconButton>
      <IconButton disabled={!s.queue.length} label="Next episode" onClick={s.next}><SkipForward /></IconButton>
      <IconButton disabled={!episode} label="Skip forward 30 seconds" onClick={() => s.seek(elapsed + 30)}><RotateCw /><small>30</small></IconButton>
    </div>
    <div className="volume"><IconButton label={s.volume ? "Mute volume" : "Unmute volume"} onClick={() => {
      if (s.volume) { lastVolume.current = s.volume; s.setVolume(0); } else s.setVolume(lastVolume.current);
    }}>{s.volume ? <Volume2 /> : <VolumeX />}</IconButton>
      <Slider label="Volume" value={s.volume} max={100} change={s.setVolume} describe={s.volume + "%"} />
      <IconButton id="queue-toggle" className={queueOpen ? "queue-is-open" : ""} label={queueOpen ? "Hide queue" : "Show queue"}
        aria-expanded={queueOpen} aria-controls={queueOpen ? "playback-queue" : undefined} onClick={toggleQueue}><ListMusic /></IconButton>
    </div>
  </footer>;
}
