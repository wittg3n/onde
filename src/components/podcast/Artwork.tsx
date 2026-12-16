import { useState } from "react";
import { Podcast } from "lucide-react";
import { episodeArt } from "../../lib/episode-media";
import type { Episode } from "../../domain/catalog";

export function Artwork({ src, fallback, className = "" }: { src?: string; fallback?: string; className?: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  const url = [src, fallback].find(candidate => candidate && !failed.includes(candidate));
  return <span aria-hidden="true" className={"media-cover " + className}>
    {url ? <img alt="" src={url} loading="lazy" decoding="async" onError={() => setFailed(old => [...old, url])} /> : <Podcast />}
  </span>;
}

export function TrackArtwork({ track, className }: { track: Episode; className?: string }) {
  return <Artwork src={episodeArt(track)} fallback={track.publisher?.podcastArtwork} className={className} />;
}
