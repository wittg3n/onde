import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

interface PlayerMarqueeProps {
  text: string;
  playing: boolean;
}

// Measure actual rendered text, including the active font and window size.
// CSS handles the animation; playback position updates do not restart it.
export function PlayerMarquee({ text, playing }: PlayerMarqueeProps) {
  const viewport = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  useLayoutEffect(() => {
    const outer = viewport.current;
    const inner = content.current;
    if (!outer || !inner) return;

    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const available = outer.clientWidth;
      const overflow = available > 0 ? inner.scrollWidth - available : 0;
      setDistance(overflow > 1 ? overflow : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(inner);
    // Font loading can change scrollWidth without resizing a truncated box.
    const fonts = document.fonts;
    fonts?.addEventListener("loadingdone", measure);
    void fonts?.ready.then(measure);
    return () => {
      disposed = true;
      observer.disconnect();
      fonts?.removeEventListener("loadingdone", measure);
    };
  }, [text]);

  const speed = 28; // CSS pixels per second during each travel segment.
  const duration = Math.max(5, (2 * distance) / (speed * 0.7));
  const style = {
    "--player-marquee-distance": `${distance}px`,
    "--player-marquee-duration": `${duration}s`,
  } as CSSProperties;

  return (
    <span
      ref={viewport}
      className="player-marquee"
      dir="auto"
      data-scrolling={playing && distance > 0 ? "true" : "false"}
      style={style}
      title={text}
    >
      <span ref={content} className="player-marquee-text">{text}</span>
    </span>
  );
}
