import { ErrorState } from "../components/ui/ErrorState";
import { Skeleton } from "../components/ui/Skeleton";
import { PodcastCardsSkeleton } from "../components/podcast/PodcastSkeletons";
import { EmptyState } from "../components/ui/EmptyState";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, ChevronRight, Compass, Globe, Search, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useSearchParams } from "react-router";
import {
  DirectoryShows,
  DirectoryStatus,
  type ShowCardData,
} from "../components/podcast/DirectoryResults";
import { useDirectory } from "../lib/directory";
import { podcasts } from "../mocks/catalog";
import "../styles/discover.css";

type Topic = { id: string; name: string };
const PAGE_SIZE = 8;
const FEATURED_TOPICS = ["Technology", "Science", "Comedy", "Business", "History"];
const LANGUAGES = [
  ["en", "English"], ["ar", "Arabic"], ["zh", "Chinese"],
  ["nl", "Dutch"], ["fr", "French"], ["de", "German"],
  ["hi", "Hindi"], ["it", "Italian"], ["ja", "Japanese"],
  ["ko", "Korean"], ["fa", "Persian"], ["pl", "Polish"],
  ["pt", "Portuguese"], ["ru", "Russian"], ["es", "Spanish"],
  ["tr", "Turkish"], ["uk", "Ukrainian"],
] as const;
const LANGUAGE_CODE = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i;
const validLanguage = (value: string) => !value || (value.length <= 35 && LANGUAGE_CODE.test(value));
const validCategory = (value: string) => !value || (/^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295);

function languageName(code: string) {
  if (!code) return "All languages";
  const known = LANGUAGES.find(([value]) => value === code)?.[1];
  if (known) return known;
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || code; }
  catch { return code; }
}

// Keep URL filters as the single source of truth (including deep links).
function useDiscoverFilters() {
  const [params, setParams] = useSearchParams();
  const category = params.get("cat") || "";
  const language = (params.get("lang") || "").trim().toLowerCase();
  function update(cat: string, lang: string) {
    const next = new URLSearchParams(params);
    if (cat) next.set("cat", cat); else next.delete("cat");
    if (lang) next.set("lang", lang); else next.delete("lang");
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }
  return { category, language, update };
}

type FilterChoice = { value: string; label: string };

// A searchable picker is a popover, not an ARIA menu: the search input must
// accept normal typing without menu typeahead stealing focus or key presses.
function FilterMenu({ label, text, value, choices, onChange, icon, active = false,
  searchCodes = false, widerMenu = false, allowCustomLanguage = false }: {
  label: string; text: string; value: string; choices: FilterChoice[];
  onChange: (value: string) => void; icon?: ReactNode; active?: boolean;
  searchCodes?: boolean; widerMenu?: boolean; allowCustomLanguage?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customMode, setCustomMode] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const code = draft.trim().toLowerCase();
  const canApply = !!code && validLanguage(code);
  const invalidCode = !!code && !canApply;
  useEffect(() => {
    if (open) (customMode ? codeRef : inputRef).current?.focus({ preventScroll: true });
  }, [open, customMode]);
  const listRef = useRef<HTMLDivElement>(null);
  const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const needle = normalize(query);
  const filtered = choices.filter(choice => !needle || normalize(choice.label).includes(needle)
    || (searchCodes && !!choice.value && normalize(choice.value).startsWith(needle)));
  const searchLabel = searchCodes ? "Search languages" : "Search topics";

  function changeOpen(next: boolean) {
    setQuery("");
    setCustomMode(false);
    setDraft("");
    setOpen(next);
  }
  function select(next: string) {
    changeOpen(false);
    onChange(next);
  }
  function changeQuery(next: string) {
    setQuery(next);
    if (listRef.current) listRef.current.scrollTop = 0;
  }
  function startCustom() {
    // Preserve an already selected custom code, or a code typed in search.
    const typed = query.trim().toLowerCase();
    const looksLikeCode = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(typed);
    setDraft(looksLikeCode && validLanguage(typed) ? typed
      : value && !LANGUAGES.some(([key]) => key === value) ? value : "");
    setCustomMode(true);
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (customMode || event.nativeEvent.isComposing || event.keyCode === 229) return;
    const fromInput = event.target === inputRef.current;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-picker-option]"));
    const index = options.findIndex(option => option === document.activeElement);
    if (event.key === "Enter" && fromInput && needle && filtered.length) {
      event.preventDefault();
      select(filtered[0].value);
      return;
    }
    if (!fromInput && index < 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!options.length) return;
      if (event.key === "ArrowUp" && index === 0) {
        inputRef.current?.focus();
        return;
      }
      const next = event.key === "ArrowDown"
        ? Math.min(index + 1, options.length - 1)
        : fromInput ? options.length - 1 : Math.max(0, index - 1);
      options[next]?.focus({ preventScroll: true });
      options[next]?.scrollIntoView({ block: "nearest" });
    } else if (!fromInput && (event.key === "Home" || event.key === "End")) {
      event.preventDefault();
      const target = options[event.key === "Home" ? 0 : options.length - 1];
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={changeOpen} modal={false}>
      <Popover.Trigger type="button" className="discover-filter-trigger" data-filter-active={active}
        aria-label={`${label}: ${text}`}>
        {icon}
        <span className="discover-filter-value">{text}</span>
        <ChevronDown className="discover-filter-chevron" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="discover-filter-menu" data-wider-menu={widerMenu}
          align="start" sideOffset={7} collisionPadding={12} hideWhenDetached aria-label={label}
          onOpenAutoFocus={event => {
            event.preventDefault();
            inputRef.current?.focus({ preventScroll: true });
          }} onKeyDown={navigate}>
          {customMode ? (
            <div className="discover-custom-view">
              <button type="button" className="discover-custom-back" onClick={() => setCustomMode(false)}>
                <ArrowLeft aria-hidden="true" /><span>Languages</span>
              </button>
              <form className="discover-custom-language" onSubmit={event => {
                event.preventDefault();
                if (canApply) select(code);
              }}>
                <label className="discover-custom-label">
                  <span>Language code</span>
                  <span className="discover-menu-search discover-custom-input" data-invalid={invalidCode}>
                    <Globe aria-hidden="true" />
                    <input ref={codeRef} value={draft} onChange={event => setDraft(event.target.value)}
                      placeholder="e.g. sv" maxLength={35} autoComplete="off" autoCapitalize="none"
                      spellCheck={false} aria-describedby={hintId} aria-invalid={invalidCode || undefined} />
                  </span>
                </label>
                <p id={hintId} className="discover-custom-hint" aria-live="polite">
                  {invalidCode ? "Enter a valid code, e.g. sv or en-GB." : "Use a code like sv or en-GB."}
                </p>
                <button type="submit" className="discover-custom-apply" disabled={!canApply}>
                  <span>Apply language</span><Check aria-hidden="true" />
                </button>
              </form>
            </div>
          ) : <>
          <div className="discover-menu-search">
            <Search aria-hidden="true" />
            <input ref={inputRef} type="text" inputMode="search" value={query}
              onChange={event => changeQuery(event.target.value)} aria-label={searchLabel}
              placeholder={`${searchLabel}…`} autoComplete="off" spellCheck={false} />
            {query && <button type="button" className="discover-menu-clear" aria-label="Clear search"
              onClick={() => { changeQuery(""); inputRef.current?.focus(); }}><X aria-hidden="true" /></button>}
          </div>
          <div className="discover-menu-list" ref={listRef} role="group" aria-label={label + " options"}>
            {filtered.map(choice => (
              <button type="button" key={choice.value || "__all"} data-picker-option
                aria-pressed={choice.value === value} className="discover-menu-option"
                onClick={() => select(choice.value)}>
                <span>{choice.label}</span>
                {choice.value === value && <Check className="discover-menu-check" aria-hidden="true" />}
              </button>
            ))}
            {!filtered.length && <EmptyState variant="inline" icon={<Search />} title="No matches found" />}
          </div>
          {allowCustomLanguage && (
            <div className="discover-menu-footer">
              <button type="button" className="discover-menu-option discover-menu-custom" data-picker-option
                onClick={startCustom}>
                <Globe aria-hidden="true" /><span>Other language…</span><ChevronRight aria-hidden="true" />
              </button>
            </div>
          )}
          </>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function LanguagePicker({ value, change }: { value: string; change: (value: string) => void }) {
  const known = LANGUAGES.some(([code]) => code === value);
  const choices: FilterChoice[] = [{ value: "", label: "All languages" },
    ...LANGUAGES.map(([code, name]) => ({ value: code, label: name })),
    ...(value && !known ? [{ value, label: languageName(value) }] : [])];
  return (
    <div className="discover-language">
      <FilterMenu label="Language" text={languageName(value)} value={value} choices={choices}
        active={!!value} searchCodes icon={<Globe className="discover-filter-icon" aria-hidden="true" />}
        onChange={change} allowCustomLanguage />
    </div>
  );
}

function DiscoverFrame({ topics, category, language, update, status, children, preview = false }: {
  topics: Topic[]; category: string; language: string;
  update: (category: string, language: string) => void;
  status?: ReactNode; children: ReactNode; preview?: boolean;
}) {
  // Use real directory categories, not hardcoded provider identifiers.
  const sorted = [...topics].sort((a, b) => a.name.localeCompare(b.name));
  const preferred = FEATURED_TOPICS.flatMap(name => {
    const topic = sorted.find(item => item.name.toLowerCase() === name.toLowerCase());
    return topic ? [topic] : [];
  });
  const quick = [...preferred, ...sorted.filter(item => !preferred.some(p => p.id === item.id))].slice(0, 5);
  const more = sorted.filter(item => !quick.some(p => p.id === item.id));
  const selectedIsMore = !!category && !quick.some(item => item.id === category);
  const selected = sorted.find(item => item.id === category);
  const selectedName = selected?.name ?? (category ? `Topic ${category}` : "All topics");
  const unknown = category && !selected ? [{ value: category, label: selectedName }] : [];
  const allTopics: FilterChoice[] = [{ value: "", label: "All topics" },
    ...unknown, ...sorted.map(item => ({ value: item.id, label: item.name }))];
  const moreTopics: FilterChoice[] = [{ value: "", label: "All topics" },
    ...unknown, ...more.map(item => ({ value: item.id, label: item.name }))];
  const showReset = !!category || (!preview && !!language);
  return (
    <div className="discover-page">
      <header className="discover-header">
        <h1>Discover</h1>
        <p>{preview ? "Explore the preview catalog." : "Find your next favorite podcast by topic or language."}</p>
      </header>
      <section className="discover-browse" aria-label="Discovery filters">
        <div className="discover-toolbar" data-preview={preview}>
          <div className="discover-topics-wide" role="group" aria-label="Podcast topics">
            <button type="button" className="discover-topic" aria-pressed={!category}
              onClick={() => update("", language)}>All topics</button>
            {quick.map(topic => (
              <button key={topic.id} type="button" className="discover-topic" aria-pressed={category === topic.id}
                onClick={() => update(topic.id, language)}>{topic.name}</button>
            ))}
            {(more.length > 0 || selectedIsMore) && (
              <div className="discover-more-topics">
                <FilterMenu label="More topics" text={selectedIsMore ? selectedName : "More topics"}
                  value={selectedIsMore ? category : "__quick"} choices={moreTopics}
                  active={selectedIsMore} widerMenu onChange={next => update(next, language)} />
              </div>
            )}
          </div>
          <div className="discover-topics-compact">
            <FilterMenu label="Topic" text={selectedName} value={category} choices={allTopics}
              active={!!category} icon={<Compass className="discover-filter-icon" aria-hidden="true" />}
              onChange={next => update(next, language)} />
          </div>
          {!preview && <LanguagePicker value={language} change={next => update(category, next)} />}
          {showReset && <button className="discover-clear" type="button" aria-label="Clear all filters"
            onClick={() => update("", "")}><X aria-hidden="true" /><span>Clear</span></button>}
        </div>
        {status}
      </section>
      {children}
    </div>
  );
}

function BrowseResults({ title, shows, loading = false, status, unavailable = false, reset, filtered }: {
  title: string; shows: ShowCardData[]; loading?: boolean; status?: ReactNode;
  unavailable?: boolean; reset: () => void; filtered: boolean;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const unique = Array.from(new Map(shows.map(show => [show.localId, show])).values());
  const visible = unique.slice(0, limit);
  return (
    <section className="discover-results" aria-labelledby="discover-results-heading">
      <div className="discover-results-heading">
        <h2 id="discover-results-heading">{title}</h2>
        {loading ? <Skeleton className="sk-count" /> :
          unique.length > 0 && <span className="discover-count" role="status">{visible.length} of {unique.length} shown</span>}
      </div>
      {status}
      {loading ? (
        <PodcastCardsSkeleton count={PAGE_SIZE} />
      ) : visible.length > 0 ? (
        <>
          <DirectoryShows shows={visible} />
          {visible.length < unique.length && (
            <div className="discover-more-results">
              <button type="button" className="discover-small-button" onClick={() => setLimit(n => n + PAGE_SIZE)}>Show more <ChevronDown aria-hidden="true" /></button>
            </div>
          )}
        </>
      ) : !unavailable && (
        <EmptyState icon={<Compass />} title="No podcasts found"
          description={filtered ? "Try a different topic or language." : "There are no shows to display right now."}
          actions={filtered ? [{ label: "Clear filters", onClick: reset }] : [{ label: "Back to Home", to: "/" }]} />
      )}
    </section>
  );
}

function NativeResults({ category, language, title, reset }: { category: string; language: string; title: string; reset: () => void }) {
  const valid = validCategory(category) && validLanguage(language);
  const result = useDirectory({ kind: "trending", category: category && valid ? Number(category) : undefined, language: language && valid ? language : undefined }, valid);
  const filtered = !!category || !!language;
  const loading = valid && result.isPending && !result.isError;
  const status = !valid ? <ErrorState title="Invalid filters" description="Choose a supported topic or language." retry={reset} retryLabel="Reset filters" />
    : result.isError || result.data?.warning ? <DirectoryStatus result={result} loading="Loading podcasts." /> : undefined;
  return <BrowseResults title={title} shows={valid ? result.data?.page.podcasts ?? [] : []}
    loading={loading} status={status} unavailable={!valid || (!!result.isError && !result.data) || (!!result.data?.warning && !result.data.page.podcasts.length)}
    filtered={filtered} reset={reset} />;
}

export function DirectoryDiscover() {
  const { category, language, update } = useDiscoverFilters();
  const categories = useDirectory({ kind: "categories" });
  const topics = (categories.data?.page.categories ?? []).map(topic => ({ id: String(topic.id), name: topic.name }));
  const selected = topics.find(topic => topic.id === category);
  const title = selected ? `Trending in ${selected.name}` : "Trending podcasts";
  const status = categories.isError || categories.data?.warning ? <DirectoryStatus result={categories} loading="Loading topics." />
    : categories.isPending ? <p className="discover-topic-status" role="status">Loading topics…</p> : undefined;
  return <DiscoverFrame topics={topics} category={category} language={language} update={update} status={status}>
    <NativeResults key={JSON.stringify([category, language])} category={category} language={language} title={title} reset={() => update("", "")} />
  </DiscoverFrame>;
}

// The browser preview uses the same layout and cards, but does not invent languages or rankings.
const previewTopics = [...new Set(podcasts.map(show => show.category))].sort().map((name, i) => ({ id: String(i + 1), name }));
const previewShows: ShowCardData[] = podcasts.map(show => ({ ...show, localId: show.id, artworkId: null, preview: true }));
export function PreviewDiscover() {
  const { category, update } = useDiscoverFilters();
  const selected = previewTopics.find(topic => topic.id === category);
  const shows = selected ? previewShows.filter(show => show.category === selected.name) : category ? [] : previewShows;
  return <DiscoverFrame preview topics={previewTopics} category={category} language="" update={update}>
    <BrowseResults key={category} title={selected?.name || "Preview catalog"} shows={shows} filtered={!!category} reset={() => update("", "")} />
  </DiscoverFrame>;
}
