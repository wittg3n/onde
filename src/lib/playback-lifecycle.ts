import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { cancelPlaybackClose, preparePlaybackClose } from "../stores/player";

// Rust owns native window close/hide. This listener runs only for a real Quit.
// Keep the write deadline shorter than the native four-second watchdog.
const CLOSE_WRITE_LIMIT_MS = 2500;
const QUIT_EVENT = "onde-quit-requested";

export function registerPlaybackClose(onFailure: () => void) {
  if (!isTauri()) return () => {};
  let disposed = false;
  let quitting = false;
  let unlisten: (() => void) | undefined;

  void listen(QUIT_EVENT, async () => {
    if (disposed || quitting) return;
    quitting = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        preparePlaybackClose(),
        new Promise<void>(resolve => { timer = setTimeout(resolve, CLOSE_WRITE_LIMIT_MS); }),
      ]);
    } catch (error) {
      console.warn("[onde] Final playback checkpoint failed.", error);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    try {
      await invoke("finish_application_quit");
    } catch (error) {
      // Native watchdog still exits if the actual quit was requested.
      // An unexpected/spurious event must not permanently lock the player.
      console.warn("[onde] Could not acknowledge quit.", error);
      quitting = false;
      cancelPlaybackClose();
      if (!disposed) onFailure();
    }
  }).then(remove => {
    if (disposed) remove();
    else unlisten = remove;
  }).catch(error => {
    console.warn("[onde] Could not register the application quit listener.", error);
  });
  return () => { disposed = true; unlisten?.(); };
}
