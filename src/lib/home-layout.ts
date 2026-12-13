import type { ShowCardData } from "../components/podcast/DirectoryResults";

export function uniqueShows<T extends ShowCardData>(shows: T[]): T[] {
  return Array.from(new Map(shows.map(show => [show.localId, show])).values());
}

// Preserve the directory order, reserve a shelf when the list is short,
// and never present the same show in both featured and trending.
export function splitFeatured(shows: ShowCardData[]) {
  const unique = uniqueShows(shows);
  const count = Math.min(5, Math.max(1, unique.length - 3));
  return { featured: unique.slice(0, count), trending: unique.slice(count) };
}

export type HomeSection = "continue" | "new" | "suggested" | "trending" | "regional" | "subscriptions";
export function homeOrder(personal: boolean): HomeSection[] {
  return personal
    ? ["continue", "new", "suggested", "trending", "regional", "subscriptions"]
    : ["trending", "regional", "new", "suggested"];
}
