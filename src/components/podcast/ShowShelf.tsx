import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { IconButton } from "../ui/primitives";
import { DirectoryShows, type ShowCardData } from "./DirectoryResults";
import { PodcastCardsSkeleton } from "./PodcastSkeletons";

interface ShelfProps {
  title: string;
  shows: ShowCardData[];
  loading?: boolean;
  skeletonCount?: number;
  status?: ReactNode;
  empty?: ReactNode;
  link?: { to: string; label: string };
  action?: ReactNode;
  headingMeta?: ReactNode;
}

export function ShowShelf({ title, shows, loading, status, empty, link, action, headingMeta, skeletonCount = 12 }: ShelfProps) {
  const heading = useId();
  const list = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });
  useLayoutEffect(() => {
    const pane = list.current;
    if (!pane) { setEdges({ previous: false, next: false }); return; }
    const measure = () => {
      const previous = pane.scrollLeft > 2;
      const next = pane.scrollWidth - pane.clientWidth - pane.scrollLeft > 2;
      setEdges(old => old.previous === previous && old.next === next ? old : { previous, next });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    measure();
    pane.addEventListener("scroll", measure, { passive: true });
    return () => { observer.disconnect(); pane.removeEventListener("scroll", measure); };
  }, [shows.length]);

  function scroll(direction: number) {
    const pane = list.current;
    if (pane) pane.scrollBy({ left: direction * pane.clientWidth * .85, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  return <section className="show-shelf" aria-labelledby={heading}>
    <div className="section-heading"><h2 id={heading}>{title}{headingMeta}</h2><div className="shelf-actions">
      {action}
      {link && <Link className="section-link" to={link.to}>{link.label}</Link>}
      {(edges.previous || edges.next) && <>
        <IconButton size="compact" label={"Scroll " + title + " left"} disabled={!edges.previous} onClick={() => scroll(-1)}><ChevronLeft /></IconButton>
        <IconButton size="compact" label={"Scroll " + title + " right"} disabled={!edges.next} onClick={() => scroll(1)}><ChevronRight /></IconButton>
      </>}
    </div></div>
    {status}
    {shows.length ? <div ref={list} className="shelf-scroll" role="group" aria-labelledby={heading} tabIndex={0} onKeyDown={e => {
      if (e.target !== e.currentTarget || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
      e.preventDefault(); scroll(e.key === "ArrowRight" ? 1 : -1);
    }}><DirectoryShows shows={shows} /></div> : loading ?
      <PodcastCardsSkeleton count={skeletonCount} layout="shelf" label={`Loading ${title.toLowerCase()}…`} /> : empty}
  </section>;
}
