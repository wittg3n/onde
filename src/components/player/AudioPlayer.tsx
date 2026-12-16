import { useRef } from "react";
import { Link } from "react-router";
import { AlertCircle, Ellipsis, Headphones, ListMusic, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { durationOf, usePlayer } from "../../stores/player";
import { episodePath, podcastTitle } from "../../lib/episode-media";
import { TrackArtwork } from "../podcast/CatalogMedia";
import { Button, IconButton, Slider } from "../ui/primitives";
import { EpisodeActionMenu } from "../podcast/EpisodeActionMenu";
import { Skeleton } from "../ui/Skeleton";
import { PlaybackTimeline } from "./PlaybackTimeline";
import { PlayerMarquee } from "./PlayerMarquee";
import "../../styles/player-centered.css";

export function AudioPlayer({ queueOpen, toggleQueue }: { queueOpen: boolean; toggleQueue: () => void }) {
  const s = usePlayer();
  const restoring = !s.ready && !s.collectionError;
  const episode = s.current ? s.tracks[s.current] : null;
  const elapsed = episode ? s.progress[episode.id] ?? 0 : 0;
  const canPause = s.playing || s.loading;
  const lastVolume = useRef(52);

  return <footer className="player bg-player text-player-foreground border-player-border" aria-label="Podcast player">
    <div className="player-episode">
      {episode ? <EpisodeActionMenu track={episode} context="player"
        trigger={<Button className="player-art" aria-label="Episode options">
          <TrackArtwork track={episode} /><span className="player-art-actions"><Ellipsis aria-hidden="true" /></span>
        </Button>} /> : restoring ? <Skeleton className="player-empty-art" /> : <span className="player-empty-art"><Headphones aria-hidden="true" /></span>}
      <div className="row-info">
        <h2>{episode ? (
          <Link className="player-title-link" to={episodePath(episode)} title={episode.title}>
            <PlayerMarquee key={episode.id} text={episode.title} playing={s.playing && !s.loading && !s.error} />
          </Link>
        ) : restoring ? "Restoring playback…" : !s.ready ? "Playback unavailable" : "No episode selected"}</h2>
        <p className={`caption${s.error ? " player-error-copy" : ""}`} role={s.error ? "alert" : "status"}>
          {s.error ? <button type="button" className="player-error-retry" title={s.error + " Click to try again."} aria-label={s.error + " Try again"} onClick={() => { if (episode) s.play(episode); }}><AlertCircle aria-hidden="true" /><span>{s.error} Try again</span></button> : (s.loading ? "Loading audio…" : episode && podcastTitle(episode) && (
            <PlayerMarquee key={episode.id} text={podcastTitle(episode)} playing={s.playing && !s.error} />
          ))}
        </p>
      </div>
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
