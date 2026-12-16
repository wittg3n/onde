import { ErrorState } from "../ui/ErrorState";
import { ConnectionStatus } from "../ui/ConnectionStatus";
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
  ensureRestoredQueue,
  restoreListening,
  usePlayer,
} from "../../stores/player";
import { useReleaseChecks } from "../../lib/releases";
import { recordDetailNavigation } from "../../lib/detail-navigation";
import { RouteSkeleton } from "../podcast/PodcastSkeletons";
import { HomeStartupSkeleton } from "../podcast/HomeSkeleton";
import { registerPlaybackClose } from "../../lib/playback-lifecycle";
import { markStartup, RELEASE_SYNC_DELAY_MS } from "../../lib/startup";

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
  const isHome = pathname === "/";

  useLayoutEffect(() => {
    recordDetailNavigation(pathname, key, navigationType);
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
      <ConnectionStatus />
      {!ready && error && <ErrorState variant={isHome ? "inline" : "page"} title="Couldn’t load your library" error={error} retry={() => void restoreListening()} />}
      {ready || isHome ? (
        <Suspense
          fallback={
            pathname === "/" ? <HomeStartupSkeleton /> : (
              <RouteSkeleton title={title} />
            )
          }
        >
          <Outlet />
        </Suspense>
      ) : (
        !error && (pathname === "/" ? <HomeStartupSkeleton /> : (
          <RouteSkeleton title={title} />
        ))
      )}
    </main>
  );
}

function OperationErrors({ windowFailure, clearWindowFailure }: { windowFailure: string | null; clearWindowFailure: () => void }) {
  const ready = usePlayer(s => s.ready);
  const error = usePlayer(s => s.collectionError);
  const operation = usePlayer(s => s.collectionOperation);
  if (!(ready && error) && !windowFailure) return null;
  return <div className="onde-error-notices" aria-label="Action errors">
    {ready && error && <ErrorState variant="compact" title={operation === "subscribe" ? "Couldn’t update subscription" : operation === "like" ? "Couldn’t update liked episodes" : "Couldn’t save listening activity"}
      description={operation === "subscribe" || operation === "like" ? "Your change may not have been saved. Try the action again." : "Your latest listening position may not have been saved."}
      error={error} dismiss={() => usePlayer.setState({ collectionError: null, collectionOperation: null })} />}
    {windowFailure && <ErrorState variant="compact" title="Window action failed" description={`Onde couldn’t ${windowFailure.toLowerCase()} the window. Try again.`} dismiss={clearWindowFailure} />}
  </div>;
}

export function AppShell() {
  useLayoutEffect(() => { markStartup("shell-committed"); }, []);
  const ready = usePlayer(s => s.ready);
  const current = usePlayer(s => s.current);
  const [backgroundReady, setBackgroundReady] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      markStartup("background-enabled");
      setBackgroundReady(true);
    }, RELEASE_SYNC_DELAY_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  useReleaseChecks(ready && backgroundReady);
  const [windowFailure, setWindowFailure] = useState<string | null>(null);
  useEffect(() => registerPlaybackClose(() => setWindowFailure("Close")), []);
  const [compact, setCompact] = useState(compactLayout.matches);
  const [docked, setDocked] = useState(false);
  const [sheet, setSheet] = useState(false);
  const open = compact ? sheet : docked;
  const changeQueue = compact ? setSheet : setDocked;
  useEffect(() => {
    if (open && ready && current) ensureRestoredQueue();
  }, [open, ready, current]);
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
        <TitleBar onFailure={setWindowFailure} />
        <RoutedContent />
        <audio ref={bindAudioElement} preload="metadata" hidden />
        <QueuePanel open={open} compact={compact} change={changeQueue} />
        <AudioPlayer queueOpen={open} toggleQueue={() => changeQueue(!open)} />
        <OperationErrors windowFailure={windowFailure} clearWindowFailure={() => setWindowFailure(null)} />
      </div>
    </Tooltip.Provider>
  );
}
