import { ErrorState } from "../ui/ErrorState";
import { NotificationsSkeleton } from "../podcast/PodcastSkeletons";
import { EmptyState } from "../ui/EmptyState";
import { isTauri } from "@tauri-apps/api/core";
import { Bell, Check, Circle, Pause, Play } from "lucide-react";
import { Link } from "react-router";
import { AnimatedPopover, AnimatedPopoverItem } from "../ui/AnimatedPopover";
import { Artwork } from "../podcast/CatalogMedia";
import { IconButton } from "../ui/primitives";
import { catalogTrack, mediaUrl, useMediaOrigin } from "../../lib/episode-media";
import { useInbox, useMarkNotices, useReleaseChecks } from "../../lib/releases";
import { restoreListening, usePlayer } from "../../stores/player";

type Props = { open: boolean; onOpenChange: (open: boolean) => void };

export function NotificationsPopover({ open, onOpenChange }: Props) {
  const inbox = useInbox();
  const unread = inbox.data?.filter(n => n.unread).length ?? 0;
  const label = unread ? `Notifications, ${unread} unread` : "Notifications";
  return (
    <AnimatedPopover open={open} onOpenChange={onOpenChange} label="Notifications" className="notifications-popover"
      trigger={<button type="button" className="button button-ghost header-bell header-popover-trigger" aria-label={label}>
        <Bell aria-hidden="true" />
        {unread > 0 && <span className="unread-dot" aria-hidden="true" />}
      </button>}
    >
      <NotificationContent close={() => onOpenChange(false)} />
    </AnimatedPopover>
  );
}

function NotificationContent({ close }: { close: () => void }) {
  const ready = usePlayer(s => s.ready);
  const restoreError = usePlayer(s => s.collectionError);
  const following = usePlayer(s => s.subscriptions);
  const inbox = useInbox();
  const checks = useReleaseChecks();
  const mark = useMarkNotices();
  const play = usePlayer(s => s.play);
  const toggle = usePlayer(s => s.toggle);
  const current = usePlayer(s => s.current);
  const playing = usePlayer(s => s.playing || s.loading);
  const all = inbox.data ?? [];
  const live = isTauri() && following.length > 0;
  const loading = (!ready && !restoreError) || (live && inbox.isPending);
  const media = useMediaOrigin(all.some(n => !!(n.episode.artworkId || n.episode.podcastArtworkId || n.episode.audioId)));

  function markRead(id: string, isUnread: boolean) {
    if (isUnread) mark.mutate({ ids: [id], read: true });
  }

  return <>
    <div className="header-popover-heading">
      <h2>Notifications</h2>
    </div>
    <div className="header-popover-scroll">
      {!all.length && !inbox.isError && (loading || checks.checking) && <NotificationsSkeleton />}
      {!ready && restoreError && <ErrorState variant="compact" title="Couldn’t restore subscriptions" error={restoreError} retry={() => void restoreListening()} />}
      {inbox.isError && <ErrorState variant="compact" title="Couldn’t load notifications" error={inbox.error} cached={all.length > 0} retry={() => void inbox.refetch()} busy={inbox.isFetching} />}
      {checks.failed > 0 && <ErrorState variant="compact" severity="warning" title="Some feeds couldn’t refresh" description={`${checks.failed} ${checks.failed === 1 ? "publisher" : "publishers"} couldn’t be reached. Onde will try again during the next check.`} />}
      {mark.isError && <ErrorState variant="compact" title="Couldn’t update read status" description="Your change wasn’t saved." retry={mark.variables ? () => { if (mark.variables) mark.mutate(mark.variables); } : undefined} busy={mark.isPending} dismiss={() => mark.reset()} />}
      <ul className="notification-items">
        {all.map(({ episode, unread: isUnread }, index) => {
          const track = catalogTrack(episode, media.data);
          const active = current === track.id && playing;
          return <li key={episode.id} data-unread={isUnread}>
            <AnimatedPopoverItem index={index} className="notification-row">
              <Link className="notification-link" to={"/episodes/local/" + episode.id} onClick={() => { markRead(episode.id, isUnread); close(); }}>
                <Artwork src={mediaUrl(media.data, episode.artworkId)} fallback={mediaUrl(media.data, episode.podcastArtworkId)} />
                <span className="notification-copy">
                  <small>{episode.podcastTitle}</small>
                  <strong>{episode.title}</strong>
                  <span>{episode.publishedAt ? new Date(episode.publishedAt * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "New episode"}</span>
                </span>
              </Link>
              {episode.audioId && <IconButton size="compact" label={(active ? "Pause " : "Play ") + episode.title}
                disabled={!track.playbackUrl} onClick={() => { if (current === track.id) toggle(); else play(track); markRead(episode.id, isUnread); }}>
                {active ? <Pause /> : <Play />}
              </IconButton>}
              <IconButton size="compact" disabled={mark.isPending} label={"Mark " + episode.title + " as " + (isUnread ? "read" : "unread")}
                onClick={() => mark.mutate({ ids: [episode.id], read: isUnread })}>
                {isUnread ? <Circle className="notice-dot" /> : <Check />}
              </IconButton>
            </AnimatedPopoverItem>
          </li>;
        })}
      </ul>
      {ready && !all.length && !loading && !inbox.isError && !checks.checking && checks.failed === 0 && <EmptyState variant="compact" icon={<Bell />}
        title={!following.length ? "No subscriptions yet" : "You're all caught up"}
        description={!following.length ? "Follow a podcast to hear about new episodes." : "New releases from your subscribed podcasts appear here."}
        actions={following.length ? [] : [{ label: "Discover podcasts", to: "/discover", onClick: close }]} />}
    </div>
  </>;
}
