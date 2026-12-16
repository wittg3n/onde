import type { ReactElement } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, Heart, ListPlus, ListStart, Play, SkipBack, SkipForward, Trash2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Link } from "react-router";
import type { Episode } from "../../domain/catalog";
import { episodePath, podcastTitle } from "../../lib/episode-media";
import { sameEpisode } from "../../lib/queue-policy";
import { trackIds, usePlayer } from "../../stores/player";
import { TrackArtwork } from "./Artwork";
import "../../styles/episode-action-menu.css";

export type QueuePosition = { index: number; count: number; automatic: boolean };

type Props = {
  track: Episode;
  trigger: ReactElement;
  context?: "row" | "queue" | "player";
  queuePosition?: QueuePosition;
  onOpenDetails?: () => void;
};

/** A single action menu for episode lists, the playback queue and the player. */
export function EpisodeActionMenu({ track, trigger, context = "row", queuePosition, onOpenDetails }: Props) {
  const liked = usePlayer(s => trackIds(track).some(id => s.favorites.includes(id)));
  const ready = usePlayer(s => s.ready);
  const pending = usePlayer(s => !s.ready || s.pendingActions.includes("like:" + track.id));
  const current = usePlayer(s => sameEpisode(s.current ? s.tracks[s.current] : undefined, track));
  const queueId = usePlayer(s => s.queue.find(id => sameEpisode(s.tracks[id], track)));
  const automatic = usePlayer(s => !!queueId && s.autoQueue.includes(queueId));
  const queueCount = usePlayer(s => s.queue.length);
  const show = podcastTitle(track);
  const { favorite, enqueue, play, move, remove, previous, next } = usePlayer.getState();
  const id = queueId ?? track.id;
  const inManualQueue = !!queueId && !automatic;
  const canEnqueue = ready && !current && !!track.playbackUrl && !inManualQueue;
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="episode-action-menu" side={context === "player" ? "top" : "bottom"} align={context === "player" ? "start" : "end"} sideOffset={8} collisionPadding={12} aria-label="Episode actions">
          <DropdownMenu.Label className="eam-heading">
            <TrackArtwork track={track} className="eam-artwork" />
            <span className="eam-copy">
              <strong dir="auto" title={track.title}>{track.title}</strong>
              {show && <span dir="auto" title={show}>{show}</span>}
            </span>
          </DropdownMenu.Label>
          <DropdownMenu.Separator className="eam-divider" />
          <DropdownMenu.Group>
            <DropdownMenu.Item className="eam-item" asChild>
              <Link to={episodePath(track)} onClick={onOpenDetails}><ArrowUpRight aria-hidden="true" /><span>Episode details</span></Link>
            </DropdownMenu.Item>
            <DropdownMenu.Item className="eam-item" data-selected={liked} disabled={pending} onSelect={() => favorite(track)}>
              <Heart aria-hidden="true" fill={liked ? "currentColor" : "none"} /><span>{liked ? "Unlike episode" : "Like episode"}</span>
            </DropdownMenu.Item>
            {context === "row" && <DropdownMenu.Item className="eam-item" disabled={!canEnqueue} onSelect={() => enqueue(track)}>
              {inManualQueue ? <Check aria-hidden="true" /> : <ListPlus aria-hidden="true" />}
              <span>{current ? "Now playing" : inManualQueue ? "Already in queue" : automatic ? "Keep in queue" : "Add to queue"}</span>
            </DropdownMenu.Item>}
          </DropdownMenu.Group>
          {context === "player" && <>
            <DropdownMenu.Separator className="eam-divider" />
            <DropdownMenu.Group aria-label="Playback">
              <DropdownMenu.Item className="eam-item" onSelect={previous}><SkipBack aria-hidden="true" /><span>Previous episode</span></DropdownMenu.Item>
              <DropdownMenu.Item className="eam-item" disabled={!queueCount} onSelect={next}><SkipForward aria-hidden="true" /><span>Next episode</span></DropdownMenu.Item>
            </DropdownMenu.Group>
          </>}
          {queuePosition && <>
            <DropdownMenu.Separator className="eam-divider" />
            <DropdownMenu.Group aria-label="Queue controls">
              <DropdownMenu.Item className="eam-item" disabled={!track.playbackUrl} onSelect={() => play(track)}><Play aria-hidden="true" /><span>Play now</span></DropdownMenu.Item>
              <DropdownMenu.Item className="eam-item" disabled={queuePosition.index === 0} onSelect={() => move(id, -queuePosition.index)}><ListStart aria-hidden="true" /><span>Play next</span></DropdownMenu.Item>
              <DropdownMenu.Item className="eam-item" disabled={queuePosition.index === 0} onSelect={() => move(id, -1)}><ArrowUp aria-hidden="true" /><span>Move up</span></DropdownMenu.Item>
              <DropdownMenu.Item className="eam-item" disabled={queuePosition.index === queuePosition.count - 1} onSelect={() => move(id, 1)}><ArrowDown aria-hidden="true" /><span>Move down</span></DropdownMenu.Item>
            </DropdownMenu.Group>
            <DropdownMenu.Separator className="eam-divider" />
            <DropdownMenu.Item className="eam-item eam-remove" onSelect={() => remove(id)}><Trash2 aria-hidden="true" /><span>Remove from queue</span></DropdownMenu.Item>
          </>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
