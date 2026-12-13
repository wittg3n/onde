import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, Headphones } from "lucide-react";
import { Link } from "react-router";
import type { ShowCardData } from "./DirectoryResults";
import { Artwork } from "./CatalogMedia";
import { cover, showById } from "../../mocks/catalog";
import { mediaUrl, useMediaOrigin } from "../../lib/episode-media";
import { useLocalCatalog } from "../../lib/local-catalog";
import "../../styles/featured-carousel.css";
import "../../styles/featured-carousel-timer.css";

const SLIDE_DURATION = 6000;

type Props = { shows: ShowCardData[]; loading?: boolean };

function descriptionText(value?: string) {
  if (!value) return "";
  const template = document.createElement("template");
  template.innerHTML = value;
  template.content.querySelectorAll("script, style").forEach(node => node.remove());
  return (template.content.textContent ?? "").replace(/\s+/g, " ").trim();
}

function FeaturedSlide({ show, origin }: { show: ShowCardData; origin?: string }) {
  const art = show.preview ? cover(show.localId) : mediaUrl(origin, show.artworkId);
  const path = (show.preview ? "/podcasts/" : "/podcasts/local/") + encodeURIComponent(show.localId);
  return <>
    <div className="featured-atmosphere" aria-hidden="true">
      <Artwork src={art} />
    </div>
    <div className="featured-copy">
      <span className="featured-eyebrow"><Headphones aria-hidden="true" /> Featured podcast</span>
      <h2 title={show.title}>{show.title}</h2>
      {show.preview ? <p className="featured-description">{showById[show.localId]?.subtitle || show.category || "Podcast"}</p> : <LocalDescription id={show.localId} category={show.category} />}
      {show.creator && <p className="featured-creator" title={show.creator}>By {show.creator}</p>}
      <Link className="featured-cta" to={path}>Explore podcast <ArrowUpRight aria-hidden="true" /></Link>
    </div>
    <Link to={path} className="featured-cover-link" aria-label={`Explore ${show.title}`} tabIndex={-1}>
      <Artwork src={art} className="featured-cover" />
    </Link>
  </>;
}

function LocalDescription({ id, category }: { id: string; category: string }) {
  const result = useLocalCatalog("get_local_podcast", id);
  const description = descriptionText(result.data?.podcast.description);
  return <p className="featured-description">{description || category || "Podcast"}</p>;
}

export function FeaturedCarousel({ shows, loading = false }: Props) {
  const slides = Array.from(new Map(shows.map(show => [show.localId, show])).values()).slice(0, 5);
  const [activeId, setActiveId] = useState<string>();
  const [direction, setDirection] = useState(1);
  const reduced = useReducedMotion();
  const timerFillRef = useRef<HTMLSpanElement>(null);
  const timerAnimationRef = useRef<Animation | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [restart, setRestart] = useState(0);
  const media = useMediaOrigin(slides.some(show => !show.preview && !!show.artworkId));
  const index = Math.max(0, slides.findIndex(show => show.localId === activeId));
  const active = slides[index];
  const activeKey = active?.localId;
  const nextId = slides.length > 1
    ? slides[(index + 1) % slides.length].localId
    : undefined;
  const paused = hovered || focused || hidden;

  useEffect(() => {
    const syncVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", syncVisibility);
    syncVisibility();
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  // Animate only the fill transform using the Web Animations API.
  // A single animation owns both the visible progress and slide timing.
  useLayoutEffect(() => {
    const fill = timerFillRef.current;
    if (!fill || !nextId || reduced) return;

    const animation = fill.animate(
      [
        { transform: "translate3d(-100%, 0, 0)" },
        { transform: "translate3d(0%, 0, 0)" },
      ],
      { duration: SLIDE_DURATION, easing: "linear", fill: "both" },
    );
    animation.pause();
    animation.currentTime = 0;
    timerAnimationRef.current = animation;
    animation.onfinish = () => {
      if (timerAnimationRef.current !== animation) return;
      setDirection(1);
      setActiveId(nextId);
    };

    return () => {
      animation.onfinish = null;
      animation.cancel();
      if (timerAnimationRef.current === animation) {
        timerAnimationRef.current = null;
      }
    };
  }, [activeKey, nextId, reduced, restart]);

  // Pausing never creates a new animation or resets elapsed time.
  useLayoutEffect(() => {
    const animation = timerAnimationRef.current;
    if (!animation || animation.playState === "finished") return;
    if (paused) animation.pause();
    else animation.play();
  }, [paused, activeKey, nextId, reduced, restart]);

  function go(next: number, movement: number) {
    if (slides.length < 2) return;
    setRestart((value) => value + 1);
    setDirection(movement);
    setActiveId(slides[(next + slides.length) % slides.length].localId);
  }

  if (!active) return loading ? <div className="featured-carousel featured-loading" role="status" aria-label="Loading featured podcasts">
    <div className="featured-skeleton-copy"><span /><span /><span /></div><div className="featured-skeleton-cover" />
  </div> : null;

  return (
    <section className="featured-carousel" aria-label="Featured podcasts" aria-roledescription="carousel"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={(event) => {
        setFocused(event.target.matches(":focus-visible"));
      }}
      onBlurCapture={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
        }
      }}
      onKeyDown={event => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        setFocused(true);
        const step = event.key === "ArrowRight" ? 1 : -1;
        go(index + step, step);
      }}>
      <div className="featured-viewport">
        <AnimatePresence initial={false} mode="wait" custom={direction}>
          <motion.div key={active.localId} className="featured-slide" role="group" aria-roledescription="slide"
            aria-label={`${index + 1} of ${slides.length}`}
            custom={direction}
            variants={{
              enter: (d: number) => ({ opacity: 0, x: reduced ? 0 : d * 18 }),
              center: { opacity: 1, x: 0 },
              exit: (d: number) => ({ opacity: 0, x: reduced ? 0 : d * -12 }),
            }}
            initial="enter" animate="center" exit="exit"
            transition={{ duration: reduced ? 0 : 0.18, ease: "easeOut" }}>
            <FeaturedSlide show={active} origin={media.data} />
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="featured-footer">
        <div className="featured-pagination" role="group" aria-label="Choose a featured podcast">
          {slides.map((show, i) => <button key={show.localId} type="button" aria-label={`Slide ${i + 1}: ${show.title}`}
            aria-current={i === index ? "true" : undefined} onClick={() => go(i, i >= index ? 1 : -1)}>
              {i === index && slides.length > 1 && !reduced ? (
                <span className="featured-timer-track" aria-hidden="true">
                  <span ref={timerFillRef} className="featured-timer-fill" />
                </span>
              ) : <span aria-hidden="true" />}
            </button>)}
        </div>

      </div>
    </section>
  );
}
