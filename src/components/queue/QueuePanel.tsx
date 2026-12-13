import { DropdownMenu, Dialog } from "radix-ui";
import { Menu, Play, Pause, ArrowUp, ArrowDown, ListStart, Trash2, PanelRightClose } from "lucide-react";
import { podcastTitle } from "../../lib/episode-media";
import { TrackArtwork } from "../podcast/CatalogMedia";
import { durationOf, usePlayer } from "../../stores/player";
import { Button, MenuItem } from "../ui/primitives";
import { PlaybackTimeline } from "../player/PlaybackTimeline";

function QueueBody({ close, compact }: { close: () => void; compact: boolean }) {
  const { current, tracks, playing, durations, queue, progress, seek, toggle, play, move, remove } = usePlayer();
  const episode = current ? tracks[current] : null;
  return <>
    <header className="queue-heading">{compact ? <Dialog.Title>Queue</Dialog.Title> : <h2>Queue</h2>}
      <Button size="compact" aria-label="Close queue" title="Close queue" onClick={close}><PanelRightClose /></Button></header>
    <h3 className="queue-label">Now playing</h3>
    {episode ? <><button className="now-row" aria-label={playing ? "Pause current episode" : "Resume current episode"} onClick={toggle}>
      <span className="episode-art"><TrackArtwork track={episode} />
        <span className="cover-play">{playing ? <Pause /> : <Play />}</span>
      </span>
      <span className="row-info"><strong>{episode.title}</strong><span className="caption">{podcastTitle(episode)}</span></span>
    </button>
    <PlaybackTimeline elapsed={progress[episode.id] ?? 0} duration={durationOf(episode, durations)} seek={seek} label="Now playing position" /></> :
      <p className="empty">No episode selected.</p>}
    <hr /><h3 className="queue-label">Up next</h3>
    <ol className="queue-list">{queue.map((id, index) => {
      const item = tracks[id];
      return <li key={id}><button className="queue-select" onClick={() => play(id)} aria-label={"Play " + item.title} title={item.title}>
        <TrackArtwork track={item} /><span className="row-info"><strong>{item.title}</strong>
          <span className="caption">{podcastTitle(item)}</span></span></button>
        <DropdownMenu.Root><DropdownMenu.Trigger asChild><Button size="compact" aria-label={"Options for " + item.title}><Menu /></Button></DropdownMenu.Trigger>
          <DropdownMenu.Portal><DropdownMenu.Content className="popover" align="end" sideOffset={4}>
            <MenuItem onSelect={() => play(id)}><Play />Play now</MenuItem>
            <MenuItem disabled={!index} onSelect={() => move(id, -index)}><ListStart />Play next</MenuItem>
            <MenuItem disabled={!index} onSelect={() => move(id, -1)}><ArrowUp />Move up</MenuItem>
            <MenuItem disabled={index === queue.length - 1} onSelect={() => move(id, 1)}><ArrowDown />Move down</MenuItem>
            <MenuItem onSelect={() => remove(id)}><Trash2 />Remove from queue</MenuItem>
          </DropdownMenu.Content></DropdownMenu.Portal></DropdownMenu.Root></li>;
    })}</ol>{!queue.length && <p className="caption empty">Your queue is empty.</p>}
  </>;
}

export function QueuePanel({ open, compact, change }: { open: boolean; compact: boolean; change: (open: boolean) => void }) {
  if (compact) return <Dialog.Root open={open} onOpenChange={change}><Dialog.Portal>
    <Dialog.Overlay className="scrim" /><Dialog.Content id="playback-queue" className="queue queue-sheet" aria-describedby={undefined}
      onCloseAutoFocus={e => { e.preventDefault(); document.getElementById("queue-toggle")?.focus(); }}>
      <QueueBody compact close={() => change(false)} /></Dialog.Content></Dialog.Portal></Dialog.Root>;
  return open && <aside id="playback-queue" className="queue" aria-label="Playback queue"><QueueBody compact={false} close={() => {
    change(false); document.getElementById("queue-toggle")?.focus();
  }} /></aside>;
}
