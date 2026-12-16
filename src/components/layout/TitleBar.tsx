import { useEffect, useState, type MouseEvent } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Header } from "./Header";

export function TitleBar({ onFailure }: { onFailure?: (label: string) => void }) {
  const native = isTauri();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!native) return;
    const appWindow = getCurrentWindow();
    let active = true;
    const syncMaximized = async () => {
      try {
        const current = await appWindow.isMaximized();
        if (active) setMaximized(current);
      } catch { /* A background resize query should not interrupt the user. */ }
    };
    window.addEventListener("resize", syncMaximized);
    void syncMaximized();
    return () => {
      active = false;
      window.removeEventListener("resize", syncMaximized);
    };
  }, [native]);

  function handleTitleBarMouseDown(event: MouseEvent<HTMLElement>) {
    if (!native || event.button !== 0 || event.defaultPrevented) return;

    const target = event.target;
    // React portal events bubble through the component tree, not the DOM.
    if (!(target instanceof Element) || !event.currentTarget.contains(target)) {
      return;
    }

    // Keep interactive elements and the entire search form non-draggable.
    // Empty gaps inside navigation and action groups remain draggable.
    if (target.closest(
      'a, button, input, textarea, select, label, form, [contenteditable="true"], ' +
      '[role="button"], [role="link"], [role="menuitem"], [role="dialog"], ' +
      '[data-no-drag]'
    )) return;

    event.preventDefault();
    const appWindow = getCurrentWindow();
    const action = event.detail === 2
      ? appWindow.toggleMaximize()
      : appWindow.startDragging();
    void action.catch(() => { if (event.detail === 2) onFailure?.("resize"); });
  }

  const controls = [
    {
      id: "minimize",
      label: "Minimize",
      path: "M1 6.5h10",
      action: () => getCurrentWindow().minimize(),
    },
    {
      id: "maximize",
      label: maximized ? "Restore down" : "Maximize",
      path: maximized
        ? "M3.5 3.5v-2h7v7h-2 M1.5 3.5h7v7h-7z"
        : "M1.5 1.5h9v9h-9z",
      action: () => getCurrentWindow().toggleMaximize(),
    },
    {
      id: "close",
      label: "Close",
      path: "M1.5 1.5l9 9m0-9l-9 9",
      action: () => getCurrentWindow().close(),
    },
  ];

  return (
    <header
      className="title-bar"
      onMouseDown={handleTitleBarMouseDown}
      data-maximized={maximized}
    >
      <Header />
      <span className="window-controls-divider" aria-hidden="true" />
      <div
        className="window-controls"
        role="group"
        aria-label="Window controls"
      >
        {controls.map(({ id, label, path, action }) => (
          <button
            className={
              id === "close" ? "window-control window-close" : "window-control"
            }
            type="button"
            key={id}
            aria-label={label}
            title={label}
            disabled={!native}
            onClick={() => { void action().catch(() => onFailure?.(label)); }}
          >
            <svg
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path d={path} />
            </svg>
          </button>
        ))}
      </div>
    </header>
  );
}
