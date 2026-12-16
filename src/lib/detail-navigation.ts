import type { NavigateFunction } from "react-router";

type Entry = { index: number; pathname: string; key: string };
type NavigationAction = "POP" | "PUSH" | "REPLACE";
const isDetail = (path: string) => /^\/(?:podcasts|episodes)\//.test(path);

// Track committed router entries (HashRouter and BrowserRouter use the same
// history index). Preserve real POP navigation for scroll restoration.
export class DetailHistory {
  private entries = new Map<number, string>();
  private current?: Entry;
  private departed = new Set<string>();

  record(entry: Entry, action: NavigationAction) {
    const previous = this.current;
    if (previous?.key === entry.key && previous.index === entry.index && previous.pathname === entry.pathname) return;

    if (action === "PUSH") {
      for (const index of this.entries.keys()) {
        if (index >= entry.index) this.entries.delete(index);
      }
    }

    if (previous && action === "POP" && entry.index < previous.index && isDetail(entry.pathname)) {
      if (isDetail(previous.pathname)) this.departed.add(previous.pathname);
      else this.departed.clear();
    } else if (!(previous && action === "REPLACE" && entry.index === previous.index && isDetail(previous.pathname) && isDetail(entry.pathname))) {
      // A new visit, forward navigation or leaving details starts a fresh trail.
      this.departed.clear();
    }
    this.entries.set(entry.index, entry.pathname);
    this.current = entry;
  }

  backDelta(index: number, pathname: string): number | undefined {
    if (index <= 0) return undefined;
    if (this.current?.index !== index || this.current.pathname !== pathname) return -1;
    for (let target = index - 1; target >= 0; target--) {
      const path = this.entries.get(target);
      // Unknown entries (e.g. after a reload) retain the router's normal Back.
      if (!path || !isDetail(path) || (path !== pathname && !this.departed.has(path))) return target - index;
    }
    return undefined;
  }

  parentDelta(index: number, pathname: string, parentPath: string): number | undefined {
    if (index > 0 && this.current?.index === index && this.current.pathname === pathname && this.entries.get(index - 1) === parentPath) return -1;
    return undefined;
  }
}

const detailHistory = new DetailHistory();

function routerIndex(): number | undefined {
  const index = window.history.state?.idx;
  return typeof index === "number" && Number.isSafeInteger(index) && index >= 0 ? index : undefined;
}

export function recordDetailNavigation(pathname: string, key: string, action: NavigationAction) {
  const index = routerIndex();
  if (index !== undefined) detailHistory.record({ index, pathname, key }, action);
}

export function backFromDetails(navigate: NavigateFunction, pathname: string, fallback = "/discover") {
  const index = routerIndex();
  const delta = index === undefined ? undefined : detailHistory.backDelta(index, pathname);
  if (delta !== undefined) void navigate(delta);
  else void navigate(fallback === pathname ? "/discover" : fallback, { replace: true });
}

// Clicking the episode's parent title should reuse the preceding podcast
// entry if it already exists, not push another copy of that page.
export function previousParentDelta(pathname: string, parentPath: string) {
  const index = routerIndex();
  return index === undefined ? undefined : detailHistory.parentDelta(index, pathname, parentPath);
}
