import type { Episode, Podcast } from "../domain/catalog";

export const podcasts: Podcast[] = [
  { id: "on-purpose", title: "On Purpose", creator: "Jay Shetty", category: "Wellness", subtitle: "Jay Shetty", count: 1 },
  { id: "plant-room", title: "The Plant Room", creator: "The Plant Room", category: "Sustainable living", count: 1 },
  { id: "creative-process", title: "The Creative Process", creator: "The Creative Process", category: "Craft and creativity", count: 1 },
  { id: "atlas-obscura", title: "Atlas Obscura", creator: "Atlas Obscura", category: "Travel", subtitle: "Stories from the edges of the world", count: 1 },
  { id: "daily", title: "The Daily", creator: "The New York Times", category: "News", count: 1 },
  { id: "modern-love", title: "Modern Love", creator: "The New York Times", category: "Relationships", count: 1 },
  { id: "ezra-klein", title: "The Ezra Klein Show", creator: "The New York Times", category: "Ideas", count: 1 },
  { id: "hidden-brain", title: "Hidden Brain", creator: "NPR", category: "Psychology", count: 1 },
  { id: "birdnote", title: "BirdNote", creator: "BirdNote", category: "Nature", count: 1 },
  { id: "throughline", title: "Throughline", creator: "NPR", category: "History", count: 1 },
  { id: "lost", title: "Lost Civilizations", creator: "Eleanor Blake", category: "History", count: 36 },
  { id: "sea", title: "Sea Routes", creator: "Marina Cole", category: "Culture", count: 18 },
  { id: "nature", title: "Nature’s Archive", creator: "Ada Fields", category: "Science", count: 42 },
  { id: "night", title: "The Night Sky", creator: "Leo Hart", category: "Astronomy", count: 28 },
  { id: "world", title: "The World Today", creator: "World Desk", category: "Current affairs", count: 142 },
  { id: "mind", title: "Mind & Life", creator: "Clara Ellis", category: "Psychology", count: 22 },
  { id: "city", title: "Urbanism", creator: "Theo Lane", category: "Design", count: 16 },
  { id: "mars", title: "Space & Beyond", creator: "Iris Bell", category: "Space", count: 12 },
];

export const episodes: Episode[] = [
  { id: "ai-chapter", title: "The next chapter for AI", show: "daily", number: 1, duration: 2160 },
  { id: "second-chance", title: "A second chance", show: "modern-love", number: 1, duration: 1680 },
  { id: "attention", title: "Where our attention goes", show: "ezra-klein", number: 1, duration: 2940 },
  { id: "changing-minds", title: "Changing our minds", show: "hidden-brain", number: 1, duration: 2880 },
  { id: "kingfisher", title: "The quiet kingfisher", show: "birdnote", number: 1, duration: 120 },
  { id: "forests", title: "A history of the forest", show: "throughline", number: 1, duration: 2760 },
  { id: "make-time", title: "Making time for what matters", show: "on-purpose", number: 1, duration: 2520 },
  { id: "grow", title: "A garden on the windowsill", show: "plant-room", number: 1, duration: 1380 },
  { id: "first-draft", title: "The first draft", show: "creative-process", number: 1, duration: 1920 },
  { id: "coast", title: "Along the lost coast", show: "atlas-obscura", number: 1, duration: 960 },
  { id: "energy", title: "The Next Energy Shift", show: "world", number: 142, duration: 2530 },
  { id: "habit", title: "The Science of Habit", show: "mind", number: 6, duration: 1300 },
  { id: "trees", title: "The Language of Trees", show: "nature", number: 3, duration: 1975, cover: "tree" },
  { id: "transition", title: "A City in Transition", show: "city", number: 7, duration: 2228 },
  { id: "memory", title: "How Memory Works", show: "mind", number: 9, duration: 1860, cover: "brain" },
  { id: "stories", title: "Stories from Mars", show: "mars", number: 4, duration: 2412 },
  { id: "sand", title: "Beneath the Dunes", show: "lost", number: 36, duration: 2070 },
  { id: "tides", title: "Following the Tides", show: "sea", number: 18, duration: 1620 },
  { id: "stars", title: "Reading the Winter Sky", show: "night", number: 28, duration: 1980 },
];

export const showById = Object.fromEntries(podcasts.map(p => [p.id, p])) as Record<string, Podcast>;
export const episodeById = Object.fromEntries(episodes.map(e => [e.id, e])) as Record<string, Episode>;

const artwork = import.meta.glob<string>("../assets/artwork/*.webp", { eager: true, import: "default", query: "?no-inline" });
export const cover = (id: string) => artwork["../assets/artwork/" + id + ".webp"];
