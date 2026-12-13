import { ArrowLeft, Check, CirclePlus, ListPlus, Pause, Play } from "lucide-react";
import { LikeButton } from "../components/podcast/CollectionActions";
import { Link, useParams, useSearchParams } from "react-router";
import { EpisodeList, PodcastGrid } from "../components/podcast/Cards";
import { Button } from "../components/ui/primitives";
import { cover, episodes, episodeById, podcasts, showById } from "../mocks/catalog";
import { usePlayer } from "../stores/player";

export function UnavailablePage({ title = "Page not found" }: { title?: string }) {
  return <section><div className="section-heading"><h1>{title}</h1></div>
    <Link className="section-link" to="/discover"><ArrowLeft />Back to Discover</Link></section>;
}

export function Discover() {
  return <section><div className="section-heading"><h1>Discover</h1></div>
    <p className="catalog-note">Browse the preview catalog.</p><PodcastGrid items={podcasts} /></section>;
}

export function SearchPage() {
  const [params] = useSearchParams();
  const query = params.get("q")?.trim() ?? "";
  const term = query.toLocaleLowerCase();
  const shows = term ? podcasts.filter(show => [show.title, show.creator, show.category]
    .some(field => field.toLocaleLowerCase().includes(term))) : [];
  const showIds = new Set(shows.map(show => show.id));
  const matches = term ? episodes.filter(episode => showIds.has(episode.show) || episode.title.toLocaleLowerCase().includes(term)) : [];
  return <>
    <div className="section-heading"><h1>Search</h1></div>
    <p className="catalog-note" role="status">{!query ? "Search the catalog by podcast, episode or creator." :
      shows.length || matches.length ? `${shows.length} preview podcasts · ${matches.length} preview episodes` :
        `No matches for “${query}”.`}</p>
    {!!shows.length && <section><h2>Podcasts</h2><PodcastGrid items={shows} /></section>}
    {!!matches.length && <section><h2>Episodes</h2><EpisodeList items={matches} /></section>}
  </>;
}

export function PodcastDetail() {
  const { podcastId = "" } = useParams();
  const subscribed = usePlayer(s => s.subscriptions.includes(podcastId));
  const subscribe = usePlayer(s => s.subscribe);
  if (!Object.hasOwn(showById, podcastId)) return <UnavailablePage title="Podcast not found" />;
  const show = showById[podcastId];
  const items = episodes.filter(episode => episode.show === podcastId);
  return <>
    <Link to="/discover" className="detail-back"><ArrowLeft />Discover</Link>
    <header className="catalog-detail">
      <img src={cover(show.id)} alt="" />
      <div><h1>{show.title}</h1><p className="caption">{show.creator} · {show.category}</p>
        <Button size="text" variant="control" className="detail-action" aria-pressed={subscribed} onClick={() => subscribe(show.id)}>
          {subscribed ? <Check /> : <CirclePlus />}{subscribed ? "Subscribed" : "Subscribe"}
        </Button></div>
    </header>
    <section><h2>Episodes</h2>{items.length ? <EpisodeList items={items} /> : <p className="empty">No episodes available.</p>}</section>
  </>;
}

export function EpisodeDetail() {
  const { episodeId = "" } = useParams();
  const { current, playing, play, toggle, enqueue, queue } = usePlayer();
  if (!Object.hasOwn(episodeById, episodeId)) return <UnavailablePage title="Episode not found" />;
  const episode = episodeById[episodeId];
  const show = showById[episode.show];
  const active = current === episode.id && playing;
  return <>
    <Link to={"/podcasts/" + encodeURIComponent(show.id)} className="detail-back"><ArrowLeft />{show.title}</Link>
    <section className="catalog-detail"><img src={cover(episode.cover ?? show.id)} alt="" />
      <div><h1>{episode.title}</h1><p className="caption">Episode {episode.number} · {Math.ceil(episode.duration / 60)} min</p>
        <div className="detail-actions">
          <Button size="text" variant="control" className="detail-action" disabled={!episode.playbackUrl}
            aria-describedby={episode.playbackUrl ? undefined : "audio-availability"}
            onClick={() => current === episode.id ? toggle() : play(episode.id)}>
            {active ? <Pause /> : <Play />}{active ? "Pause" : "Play"}
          </Button>
          <LikeButton episode={episode} />
          {episode.playbackUrl && <Button size="text" className="detail-action" disabled={current === episode.id || queue.includes(episode.id)}
            onClick={() => enqueue(episode.id)}><ListPlus />{queue.includes(episode.id) ? "Queued" : "Add to queue"}</Button>}
        </div></div>
    </section>
    {!episode.playbackUrl && <p className="catalog-note" id="audio-availability">Audio is unavailable for this preview episode.</p>}
  </>;
}
