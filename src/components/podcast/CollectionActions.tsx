import { Check, Heart, Plus } from "lucide-react";
import type { Episode } from "../../domain/catalog";
import type { DirectoryPodcast } from "../../lib/directory";
import { trackIds, usePlayer } from "../../stores/player";
import { Button, IconButton } from "../ui/primitives";

export function SubscribeButton({ show, compact = false }: { show: DirectoryPodcast; compact?: boolean }) {
  const subscribed = usePlayer(s => s.subscriptions.includes(show.localId));
  const busy = usePlayer(s => !s.ready || s.pendingActions.includes("show:" + show.localId));
  const subscribe = usePlayer(s => s.subscribe);
  const props = { "aria-pressed": subscribed, disabled: busy, onClick: () => subscribe(show.localId, show) };
  const label = (subscribed ? "Unsubscribe from " : "Subscribe to ") + show.title;
  const icon = subscribed ? <Check /> : <Plus />;
  return compact ? <IconButton {...props} className="subscribe" variant="control" size="compact" label={label}>{icon}</IconButton> :
    <Button {...props} size="text" variant="control" className="detail-action" title={label}>{icon}{subscribed ? "Subscribed" : "Subscribe"}</Button>;
}

export function LikeButton({ episode, compact = false }: { episode: Episode; compact?: boolean }) {
  const liked = usePlayer(s => trackIds(episode).some(id => s.favorites.includes(id)));
  const busy = usePlayer(s => !s.ready || s.pendingActions.includes("like:" + episode.id));
  const favorite = usePlayer(s => s.favorite);
  const label = (liked ? "Unlike " : "Like ") + episode.title;
  const props = { "aria-pressed": liked, disabled: busy, onClick: () => favorite(episode) };
  const icon = <Heart fill={liked ? "currentColor" : "none"} />;
  return compact ? <IconButton {...props} size="compact" label={label} className="like-action">{icon}</IconButton> :
    <Button {...props} size="text" className="detail-action like-action" title={label}>{icon}{liked ? "Liked" : "Like episode"}</Button>;
}
