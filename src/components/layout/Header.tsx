import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MainNavigation } from "./MainNavigation";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { Input, IconButton } from "../ui/primitives";
import { Logo } from "@/components/ui/logo";
import { NotificationsPopover } from "./NotificationsPopover";
import { SettingsPopover } from "./SettingsPopover";

export function Header() {
  const { pathname, state } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const onSearchPage = pathname.replace(/\/$/, "") === "/search";
  const query = onSearchPage ? (params.get("q") ?? "") : "";
  const [openPanel, setOpenPanel] = useState<
    "notifications" | "settings" | null
  >(null);
  function changePanel(panel: "notifications" | "settings", open: boolean) {
    setOpenPanel((current) =>
      open ? panel : current === panel ? null : current,
    );
  }
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  function search(value: string) {
    if (!value && onSearchPage && state?.fromSearchBox) {
      void navigate(-1);
      return;
    }
    const next = new URLSearchParams(onSearchPage ? params : undefined);
    if (value) next.set("q", value);
    else next.delete("q");
    void navigate(
      { pathname: "/search", search: next.toString() },
      {
        replace: onSearchPage,
        state: onSearchPage ? state : { fromSearchBox: true },
        flushSync: true,
      },
    );
  }

  return (
    <div className="top-navigation">
      <Link to="/" className="top-brand" aria-label="Onde home">
        <span className="top-mark">
          <Logo />
        </span>
        <span className="brand-wordmark">nde.</span>
      </Link>
      <MainNavigation />
      <form
        className="search-box"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (!onSearchPage) search(query);
          document.getElementById("main-content")?.focus();
        }}
      >
        <Search aria-hidden="true" />
        <Input
          ref={input}
          id="catalog-search"
          type="search"
          value={query}
          autoComplete="off"
          onChange={(event) => search(event.target.value)}
          aria-label="Search podcasts, episodes, or creators"
          placeholder="Search podcasts, episodes..."
          onKeyDown={(event) => {
            if (event.key === "Escape" && onSearchPage) {
              event.preventDefault();
              search("");
            }
          }}
        />
        {query && (
          <IconButton
            label="Clear search"
            size="compact"
            onClick={() => {
              input.current?.focus();
              search("");
            }}
          >
            <X />
          </IconButton>
        )}
        {!query && <kbd className="search-shortcut">Ctrl K</kbd>}
      </form>
      <div className="header-drag-region" aria-hidden="true" />
      <div className="app-actions" role="group" aria-label="Quick actions">
        <NotificationsPopover
          open={openPanel === "notifications"}
          onOpenChange={(open) => changePanel("notifications", open)}
        />
        <SettingsPopover
          open={openPanel === "settings"}
          onOpenChange={(open) => changePanel("settings", open)}
        />
      </div>
    </div>
  );
}
