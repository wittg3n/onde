import type { ReactNode } from "react";
import "../../styles/skeleton.css";

/** Decorative, non-focusable placeholder. Geometry comes from the real component. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`onde-skeleton ${className}`} />;
}

/** Announce loading once per region, not once per placeholder. */
export function SkeletonGroup({ label, className = "", children }: {
  label?: string; className?: string; children: ReactNode;
}) {
  return <>
    {label && <span className="sr-only" role="status">{label}</span>}
    <div className={`onde-skeleton-group ${className}`} aria-hidden="true">{children}</div>
  </>;
}
