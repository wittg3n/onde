import { ErrorState } from "../ui/ErrorState";
import { EmptyState } from "../ui/EmptyState";
import { Dialog } from "radix-ui";
import { Headphones, ListMusic, PanelRightClose } from "lucide-react";
import { EpisodeRow, EpisodeRowsSkeleton } from "../podcast/EpisodeRow";
import { durationOf, restoreListening, usePlayer } from "../../stores/player";
import { Button } from "../ui/primitives";
import { PlaybackTimeline } from "../player/PlaybackTimeline";

function QueueBody({ close, compact }: { close: () => void; compact: boolean }) {
  const { current, tracks, durations, queue, autoQueue, queueLoading, queueError, refreshQueue, progress, seek, ready, collectionError } = usePlayer();
  const episode = current ? tracks[current] : null;
  return <>
    <header className="queue-heading">{compact ? <Dialog.Title>Queue</Dialog.Title> : <h2>Queue</h2>}
      <Button size="compact" aria-label="Close queue" title="Close queue" onClick={close}><PanelRightClose /></Button></header>
    {!ready ? (collectionError ? <ErrorState variant="compact" title="Couldn’t restore playback" error={collectionError} retry={() => void restoreListening()} /> : <>
      <h3 className="queue-label">Now playing</h3><EpisodeRowsSkeleton variant="compact" count={1} />
      <h3 className="queue-label">Up next</h3><EpisodeRowsSkeleton variant="compact" count={3} />
    </>) : <>
    <h3 className="queue-label">Now playing</h3>
    {episode ? <><ul className="er-list"><EpisodeRow track={episode} variant="compact" nowPlaying onOpenDetails={compact ? close : undefined} /></ul>
    <PlaybackTimeline elapsed={progress[episode.id] ?? 0} duration={durationOf(episode, durations)} seek={seek} label="Now playing position" /></> :
      <EmptyState variant="inline" icon={<Headphones />} title="Nothing playing" />}
    <hr /><h3 className="queue-label">Up next {queue.length > 0 && <span className="caption">· {queue.length}</span>}</h3>
    <ol className="er-list">{queue.map((id, index) => {
      const item = tracks[id];
      return item ? <EpisodeRow key={id} track={item} variant="compact" onOpenDetails={compact ? close : undefined} queuePosition={{ index, count: queue.length, automatic: autoQueue.includes(id) }} /> : null;
    })}</ol>
    {queueLoading && (queue.length ? <p className="caption empty" role="status">Loading upcoming episodes…</p> : <EpisodeRowsSkeleton variant="compact" count={3} />)}
    {queueError && <ErrorState variant="compact" title="Couldn’t load upcoming episodes" error={queueError} severity={queue.length > 0 ? "warning" : "error"} retry={refreshQueue} busy={queueLoading} />}
    {!queue.length && !queueLoading && !queueError && <EmptyState variant="compact" icon={<ListMusic />}
      title={episode ? "You’re at the end of the queue" : "Your queue is empty"}
      description={episode ? "Add another episode to keep listening." : "Play an episode or add one to the queue to get started."}
      actions={episode ? [] : [{ label: "Discover podcasts", to: "/discover", onClick: compact ? close : undefined }]} />}
    </>}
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
