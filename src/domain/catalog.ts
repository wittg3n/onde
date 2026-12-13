export interface Podcast {
  id: string;
  title: string;
  creator: string;
  category: string;
  subtitle?: string;
  count: number;
}

export interface Episode {
  id: string;
  show: string;
  title: string;
  number?: number;
  duration: number;
  cover?: string;
  // A local playback source issued after acquiring the media. Raw publisher
  // URLs belong to the native catalog and download layer.
  playbackUrl?: string;
  publisher?: {
    directoryId?: string | null;
    podcastTitle: string;
    episodePath: string;
    artwork?: string;
    podcastArtwork?: string;
  };
}
