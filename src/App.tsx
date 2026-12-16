import { ErrorState } from "./components/ui/ErrorState";
import { isTauri } from "@tauri-apps/api/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, type ComponentType } from "react";
import { createBrowserRouter, createHashRouter, Navigate, type RouteObject } from "react-router";
import { RouterProvider } from "react-router/dom";
import { AppShell } from "./components/layout/AppShell";
import { Home } from "./pages/Home";
import { ThemeProvider } from "./providers/theme";
import "./styles/globals.css";
import "./styles/desktop-layout.css";
import "./styles/header-popovers.css";
import "./styles/player-glass.css";
import "./styles/text-rendering.css";
import "./styles/header-popovers-glass.css";
// Bundled WebView assets have no server to rewrite nested document requests.
const createRouter = isTauri() ? createHashRouter : createBrowserRouter;
const queryClient = new QueryClient();
function screen(load: () => Promise<ComponentType>) {
  const Screen = lazy(async () => ({ default: await load() }));
  return <Screen />;
}

const catalog = () => import("./pages/Catalog");
const directory = () => import("./pages/Directory");
const local = () => import("./pages/LocalCatalog");
const collections = () => import("./pages/Collections");
function RouteFailure() {
  return <ErrorState variant="page" title="This page couldn’t open" description="Try reloading Onde, or return to Home. Reloading will interrupt playback." retry={() => window.location.reload()} retryLabel="Reload Onde" destination={{ to: "/", label: "Back to Home" }} />;
}
const router = createRouter([
  {
    path: "/",
    element: <AppShell />,
    errorElement: <RouteFailure />, 
    children: ([
      { index: true, element: <Home />, handle: "Home" },
      {
        path: "discover",
        element: screen(() =>
          isTauri()
            ? directory().then((m) => m.DirectoryDiscover)
            : catalog().then((m) => m.Discover),
        ),
        handle: "Discover",
      },
      {
        path: "search",
        element: screen(() =>
          isTauri()
            ? directory().then((m) => m.DirectorySearch)
            : catalog().then((m) => m.SearchPage),
        ),
        handle: "Search",
      },
      {
        path: "podcasts/:podcastId",
        element: screen(() => catalog().then((m) => m.PodcastDetail)),
        handle: "Podcast",
      },
      {
        path: "episodes/:episodeId",
        element: screen(() => catalog().then((m) => m.EpisodeDetail)),
        handle: "Episode",
      },
      {
        path: "podcasts/local/:id",
        element: screen(() => local().then((m) => m.LocalPodcastPage)),
        handle: "Podcast",
      },
      {
        path: "episodes/local/:id",
        element: screen(() => local().then((m) => m.LocalEpisodePage)),
        handle: "Episode",
      },
      {
        path: "podcasts/directory/:id",
        element: screen(() => directory().then((m) => m.DirectoryDetail)),
        handle: "Podcast",
      },
      {
        path: "episodes/directory/:id",
        element: screen(() => directory().then((m) => m.DirectoryEpisodePage)),
        handle: "Episode",
      },
      {
        path: "library",
        element: screen(() => collections().then((m) => m.Library)),
        handle: "Library",
      },
      {
        path: "history",
        element: screen(() => collections().then((m) => m.History)),
        handle: "History",
      },
      // Retired screen URLs redirect instead of opening standalone pages.
      ...["settings", "notifications", "profile"].map((path) => ({
        path,
        element: <Navigate to="/" replace />,
      })),
      {
        path: "*",
        element: screen(() => catalog().then((m) => m.UnavailablePage)),
        handle: "Page not found",
      },
    ] satisfies RouteObject[]).map(route => ({ ...route, errorElement: <RouteFailure /> })),
  },
]);

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
