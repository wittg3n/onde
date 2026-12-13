import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Tooltip } from "radix-ui";
import {
  Outlet,
  useLocation,
  useMatches,
  useNavigationType,
} from "react-router";
import { TitleBar } from "./TitleBar";
import { QueuePanel } from "../queue/QueuePanel";
import { AudioPlayer } from "../player/AudioPlayer";
import {
  bindAudioElement,
  restoreListening,
  usePlayer,
} from "../../stores/player";
import { useReleaseChecks } from "../../lib/releases";

const compactLayout = window.matchMedia("(max-width: 850px)");

function RoutedContent() {
  const { pathname, key } = useLocation();
  const navigationType = useNavigationType();
  const title = String(useMatches().at(-1)?.handle ?? "onde");
  const main = useRef<HTMLElement>(null);
  const positions = useRef(new Map<string, number>());
  const previous = useRef({ pathname, key });
  const ready = usePlayer((s) => s.ready);
  const error = usePlayer((s) => s.collectionError);

  useLayoutEffect(() => {
    document.title = title === "Home" ? "onde" : title + " · onde";
    const pane = main.current;
    const last = previous.current;
    previous.current = { pathname, key };
    if (!pane || key === last.key) return;
    pane.scrollTop =
      navigationType === "POP" ? (positions.current.get(key) ?? 0) : 0;
    if (navigationType === "REPLACE") positions.current.delete(last.key);
    if (
      pathname !== last.pathname &&
      document.activeElement?.id !== "catalog-search"
    ) {
      pane.focus({ preventScroll: true });
    }
  }, [key, pathname, navigationType, title]);

  return (
    <main
      ref={main}
      id="main-content"
      tabIndex={-1}
      aria-label={title}
      className="content"
      onScroll={(event) =>
        positions.current.set(key, event.currentTarget.scrollTop)
      }
    >
      {error && (
        <div className="catalog-status">
          <p className="caption" role="alert">
            {error}
          </p>
          <button
            className="section-link"
            onClick={() =>
              ready
                ? usePlayer.setState({ collectionError: null })
                : void restoreListening()
            }
          >
            {ready ? "Dismiss" : "Try again"}
          </button>
        </div>
      )}
      {ready ? (
        <Suspense
          fallback={
            <p className="empty" role="status">
              Opening {title.toLowerCase()}…
            </p>
          }
        >
          <Outlet />
        </Suspense>
      ) : (
        !error && (
          <p className="empty" role="status">
            Loading your library…
          </p>
        )
      )}
    </main>
  );
}

export function AppShell() {
  useEffect(() => {
    void restoreListening();
  }, []);
  useReleaseChecks(true);
  const [compact, setCompact] = useState(compactLayout.matches);
  const [docked, setDocked] = useState(false);
  const [sheet, setSheet] = useState(false);
  const open = compact ? sheet : docked;
  const changeQueue = compact ? setSheet : setDocked;
  useEffect(() => {
    const resize = () => {
      setCompact(compactLayout.matches);
      setSheet(false);
    };
    compactLayout.addEventListener("change", resize);
    return () => compactLayout.removeEventListener("change", resize);
  }, []);
  return (
    <Tooltip.Provider delayDuration={350}>
      <div className="app-shell" data-docked={!compact && docked}>
        <TitleBar />
        <RoutedContent />
        <audio ref={bindAudioElement} preload="metadata" hidden />
        <QueuePanel open={open} compact={compact} change={changeQueue} />
        <AudioPlayer queueOpen={open} toggleQueue={() => changeQueue(!open)} />
      </div>
    </Tooltip.Provider>
  );
}
