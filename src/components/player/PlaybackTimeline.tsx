import { timestamp } from "../../lib/utils";
import { Slider } from "../ui/primitives";

interface PlaybackTimelineProps {
  elapsed: number;
  duration: number;
  seek: (time: number) => void;
  label: string;
}

export function PlaybackTimeline({ elapsed, duration, seek, label }: PlaybackTimelineProps) {
  return <div className="timeline">
    <time>{timestamp(elapsed)}</time>
    <Slider label={label} value={elapsed} max={Math.max(1, duration)} disabled={duration <= 0} change={seek}
      describe={timestamp(elapsed) + " of " + timestamp(duration)} />
    <time>{timestamp(duration)}</time>
  </div>;
}
