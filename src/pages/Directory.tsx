import { isTauri } from "@tauri-apps/api/core";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router";
import {
  DirectoryEpisodes,
  DirectoryShows,
  DirectoryStatus,
  TrendingShows,
} from "../components/podcast/DirectoryResults";
import { Button, Input } from "../components/ui/primitives";
import { useDirectory } from "../lib/directory";
import { LocalCatalogResults } from "./LocalCatalog";
import { CatalogEpisodeHeader } from "../components/podcast/CatalogMedia";

export function DirectoryDiscover() {
  const [params, setParams] = useSearchParams();
  const categoryId = params.get("cat") || "";
  const language = params.get("lang") || "";
  const validCategory =
    !categoryId ||
    (/^[1-9]\d{0,9}$/.test(categoryId) && Number(categoryId) <= 4294967295);
  const categories = useDirectory({ kind: "categories" });
  const recent = useDirectory({ kind: "recent" });
  const choices = categories.data?.page.categories ?? [];
  return (
    <>
      <div className="section-heading">
        <h1>Discover</h1>
      </div>
      <section aria-label="Trending podcasts">
        <h2>Trending podcasts</h2>
        <form
          key={params.toString()}
          className="directory-filters"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const next = new URLSearchParams(params);
            for (const key of ["cat", "lang"]) {
              const value = String(fields.get(key) ?? "")
                .trim()
                .toLowerCase();
              if (value) next.set(key, value);
              else next.delete(key);
            }
            if (next.toString() !== params.toString()) setParams(next);
          }}
        >
          <div className="filter-field">
            <label htmlFor="directory-category">Category</label>
            <select
              id="directory-category"
              name="cat"
              defaultValue={categoryId}
            >
              <option value="">All categories</option>
              {categoryId && (
                <option value={categoryId}>
                  {choices.find((c) => String(c.id) === categoryId)?.name ??
                    "Category " + categoryId}
                </option>
              )}
              {choices
                .filter((c) => String(c.id) !== categoryId)
                .map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <div className="filter-field">
            <label htmlFor="directory-language">Language</label>
            <Input
              id="directory-language"
              name="lang"
              list="directory-languages"
              defaultValue={language}
              maxLength={35}
              pattern="[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*"
              title="Language code such as en, fr or fa"
              placeholder="All languages"
            />
          </div>
          <datalist id="directory-languages">
            <option value="en">English</option>
            <option value="fr">French</option>
            <option value="fa">Persian</option>
            <option value="es">Spanish</option>
            <option value="de">German</option>
          </datalist>
          <Button
            type="submit"
            size="text"
            variant="control"
            className="detail-action"
          >
            Apply filters
          </Button>
        </form>
        <DirectoryStatus result={categories} loading="Loading categories." />
        {validCategory ? (
          <TrendingShows
            category={categoryId ? Number(categoryId) : undefined}
            language={language || undefined}
          />
        ) : (
          <p className="empty" role="alert">
            Choose a valid category and apply the filters.
          </p>
        )}
      </section>
      <section aria-label="Recent episodes">
        <h2>Recent episodes</h2>
        <DirectoryStatus result={recent} loading="Loading recent episodes." />
        {recent.data &&
          (recent.data.page.episodes.length ? (
            <DirectoryEpisodes episodes={recent.data.page.episodes} />
          ) : (
            <p className="empty">No recent episodes available.</p>
          ))}
      </section>
    </>
  );
}

export function DirectorySearch() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const query = params.get("q")?.trim() ?? "";
  const people = params.get("type") === "creator";
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const ready = !!query && settled === query;
  const result = useDirectory(
    { kind: people ? "creator" : "search", query: settled },
    ready,
  );
  const page = ready ? result.data?.page : undefined;

  function changeMode(creator: boolean) {
    const next = new URLSearchParams(params);
    if (creator) next.set("type", "creator");
    else next.delete("type");
    setParams(next, { replace: true, state });
  }

  return (
    <>
      <div className="section-heading">
        <h1>Search</h1>
      </div>
      <div
        role="group"
        aria-label="Search directory by"
        className="directory-modes"
      >
        <Button
          size="text"
          aria-pressed={!people}
          onClick={() => changeMode(false)}
        >
          Podcasts
        </Button>
        <Button
          size="text"
          aria-pressed={people}
          onClick={() => changeMode(true)}
        >
          People
        </Button>
      </div>
      {!query ? (
        <p className="catalog-note">
          Enter{" "}
          {people
            ? "a creator’s name to find their episodes."
            : "a podcast name or topic."}
        </p>
      ) : (
        <>
          <section aria-label="Directory results">
            <h2>{people ? "Episodes by this person" : "Podcast results"}</h2>
            {ready ? (
              <DirectoryStatus
                result={result}
                loading="Searching the directory."
              />
            ) : (
              <p className="empty" role="status">
                Searching the directory.
              </p>
            )}
            {page &&
              (people ? (
                page.episodes.length ? (
                  <DirectoryEpisodes episodes={page.episodes} />
                ) : (
                  <p className="empty">No episodes found for “{query}”.</p>
                )
              ) : page.podcasts.length ? (
                <DirectoryShows shows={page.podcasts} />
              ) : (
                <p className="empty">No podcasts found for “{query}”.</p>
              ))}
          </section>
          {ready && <LocalCatalogResults query={query} />}
        </>
      )}
    </>
  );
}

export function DirectoryDetail({ episode = false }: { episode?: boolean }) {
  const { id = "" } = useParams();
  const result = useDirectory({ kind: episode ? "episode" : "feed", id });
  const item = result.data?.page.episodes[0];
  const localId = episode
    ? item?.localId
    : result.data?.page.podcasts[0]?.localId;
  if (localId)
    return (
      <Navigate
        replace
        to={(episode ? "/episodes/local/" : "/podcasts/local/") + localId}
      />
    );
  return (
    <section>
      <Link
        className="detail-back"
        to={
          item ? "/podcasts/directory/" + item.podcastDirectoryId : "/discover"
        }
      >
        <ArrowLeft />
        {item ? item.podcastTitle || "Podcast" : "Discover"}
      </Link>
      {item ? (
        <CatalogEpisodeHeader item={item} />
      ) : (
        <div className="section-heading">
          <h1>
            {result.data
              ? episode
                ? "Episode not found"
                : "Podcast not found"
              : episode
                ? "Episode"
                : "Podcast"}
          </h1>
        </div>
      )}
      {isTauri() ? (
        <DirectoryStatus result={result} loading="Reading the directory." />
      ) : (
        <p className="catalog-note">
          Open onde on the desktop to browse the directory.
        </p>
      )}
      {item?.description && (
        <p className="catalog-description">{item.description}</p>
      )}
    </section>
  );
}

export function DirectoryEpisodePage() {
  return <DirectoryDetail episode />;
}
