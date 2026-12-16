// Presentation policy only: native errors are not an API contract. Never expose
// arbitrary server messages, credentials, URLs or stack traces to the UI.
export type ErrorKind = "offline" | "configuration" | "clock" | "rate-limit" | "not-found" | "storage" | "newer-version" | "stale-cursor" | "conflict" | "invalid-response" | "unavailable" | "unknown";
export type ErrorCopy = { kind: ErrorKind; title: string; description: string };

export function classifyError(error: unknown): ErrorKind {
  const value = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  const text = value.toLowerCase();
  if (/podcast_index_api_(key|secret)|rejected the credentials|credential store/.test(text)) return "configuration";
  if (/system clock could not|clock could not be used/.test(text)) return "clock";
  if (/too many requests|rate.limit/.test(text)) return "rate-limit";
  if (/could not find this resource|no longer available|not found/.test(text)) return "not-found";
  if (/episode list has changed/.test(text)) return "stale-cursor";
  if (/conflicting catalog identifiers/.test(text)) return "conflict";
  if (/created by a newer version/.test(text)) return "newer-version";
  if (/database|local storage|catalog storage|sqlite|disk full|permission denied|app.s storage|local catalog is busy/.test(text)) return "storage";
  if (/unexpected (catalog|charthaus chart) response|unreadable episode feed|size limit|exceeded.*size|response schema|different language chart/.test(text)) return "invalid-response";
  if (/offline|network is unreachable/.test(text)) return "offline";
  if (/check your connection/.test(text)) return "unavailable";
  if (/temporarily unavailable|couldn.t reach|couldn.t load|interrupted/.test(text)) return "unavailable";
  return "unknown";
}

export function errorCopy(error: unknown, title: string, cached = false): ErrorCopy {
  const kind = classifyError(error);
  // Cached results are still usable; do not imply that they are fresh.
  const cachedNote = cached ? " Showing the last available results." : "";
  const descriptions: Record<ErrorKind, string> = {
    offline: "Check your internet connection and try again.",
    configuration: "The directory service is not configured correctly. Check the app configuration before retrying.",
    clock: "Check your device’s date and time, then try again.",
    "rate-limit": "The service is busy. Wait a little before trying again.",
    "not-found": "This item may have been removed or moved. Try another item.",
    "stale-cursor": "The publisher’s episode list has changed. Refresh the archive or reopen the podcast.",
    conflict: "The catalog couldn’t reconcile the incoming data. Your saved catalog was not replaced by this refresh.",
    "newer-version": "Update Onde to a compatible version. Do not delete the local catalog.",
    storage: "Onde couldn’t access its local data. Check available disk space and permissions before retrying.",
    "invalid-response": "The service sent data Onde couldn’t read. Try again later.",
    unavailable: "Check your connection or try again in a moment. The service may be temporarily unavailable.",
    unknown: "Something went wrong. Try again in a moment.",
  };
  const text = typeof error === "string" ? error.toLowerCase() : error instanceof Error ? error.message.toLowerCase() : "";
  if (text === "couldn't reach charthaus." || text === "couldn't reach apple podcasts.") {
    const service = text.includes("charthaus") ? "Charthaus" : "Apple Podcasts";
    return { kind, title, description: `Onde couldn't reach ${service}. Check your connection or proxy settings.` + cachedNote };
  }
  const detail = kind === "configuration" && text.includes("credential store")
    ? "Configure the encrypted Podcast Index credentials for this Windows account, then quit and reopen Onde."
    : kind === "configuration" && text.includes("rejected the credentials")
      ? "Podcast Index rejected the credentials. Check the API key, secret and system date and time."
      : descriptions[kind];
  return { kind, title, description: detail + cachedNote };
}

// A MediaError does not expose the upstream HTTP status. Never guess a 502,
// codec or publisher permission problem from a rejected play() alone.
export function playbackError(code?: number, name?: string, offline = false): string {
  if (offline) return "You’re offline. Reconnect to play audio.";
  if (code === 2) return "Audio couldn’t be downloaded.";
  if (code === 3) return "Audio couldn’t be decoded.";
  if (code === 4) return "Audio source unavailable or unsupported.";
  if (name === "NotAllowedError") return "Playback was blocked. Press Play again.";
  return "Couldn’t play this audio.";
}
