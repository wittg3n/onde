import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const launch = {
  channel:
    process.env.onde_BROWSER_CHANNEL ||
    (process.platform === "win32" ? "msedge" : "chrome"),
  headless: true,
  timeout: 30000,
};
const compact = { width: 700, height: 500 };
const expanded = { width: 1280, height: 800 };
let vite, browser, origin;

before(async () => {
  vite = await createServer({
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  await vite.listen();
  origin = "http://127.0.0.1:" + vite.httpServer.address().port;
  browser = await chromium.launch(launch);
});
after(async () => {
  try {
    await browser?.close();
  } finally {
    await vite?.close();
  }
});

async function openPage(t, path = "/", viewport = compact) {
  const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await page.context().close();
    assert.deepEqual(errors, []);
  });
  await page.goto(origin + path);
  await page.getByRole("main").waitFor();
  return page;
}

async function heading(page, name) {
  await page.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
}

test("direct links, keyboard navigation and the search history share one shell", async (t) => {
  const page = await openPage(t, "/library");
  await heading(page, "Library");
  await page.evaluate(() => {
    window.originalShell = [
      "audio",
      ".title-bar",
      ".top-tabs",
      ".player",
      "#catalog-search",
    ].map((s) => document.querySelector(s));
  });
  const field = page.getByRole("searchbox");
  const historyLength = await page.evaluate(() => history.length);
  await field.pressSequentially("The Daily");
  await heading(page, "Search");
  assert.equal(new URL(page.url()).searchParams.get("q"), "The Daily");
  assert.equal(await field.inputValue(), "The Daily");
  assert.equal(await field.evaluate((e) => document.activeElement === e), true);
  assert.equal(await page.evaluate(() => history.length), historyLength + 1);
  await page.getByRole("link", { name: "Explore The Daily" }).click();
  await heading(page, "The Daily");
  await page.getByRole("link", { name: /The next chapter for AI/ }).click();
  await heading(page, "The next chapter for AI");
  assert.equal(
    await page.getByRole("button", { name: "Play", exact: true }).isDisabled(),
    true,
  );
  await page.goBack();
  await heading(page, "The Daily");
  await page.goBack();
  await heading(page, "Search");
  assert.equal(await field.inputValue(), "The Daily");
  await page.goForward();
  await heading(page, "The Daily");
  await page.getByRole("button", { name: "More navigation" }).click();
  await page.getByRole("menuitem", { name: "Go back" }).click();
  await page.getByRole("button", { name: "Clear search" }).click();
  await heading(page, "Library");
  assert.equal(
    await page.evaluate(() =>
      window.originalShell.every((node) => node?.isConnected),
    ),
    true,
  );
  const discover = page
    .getByRole("navigation")
    .getByRole("link", { name: "Discover" });
  await discover.focus();
  await discover.press("Enter");
  await heading(page, "Discover");
  assert.equal(
    await page.getByRole("main").evaluate((e) => document.activeElement === e),
    true,
  );
  assert.equal(await discover.getAttribute("aria-current"), "page");
  await page.reload();
  await heading(page, "Discover");
  await page.goto(origin + "/search?q=" + encodeURIComponent("کافه & 音"));
  await page.getByText("No matches for “کافه & 音”.").waitFor();
  await field.press("Escape");
  assert.equal(new URL(page.url()).pathname, "/search");
  assert.equal(await field.inputValue(), "");
  for (const [path, title] of [
    ["/podcasts/constructor", "Podcast not found"],
    ["/episodes/absent", "Episode not found"],
    ["/missing/page", "Page not found"],
  ]) {
    await page.goto(origin + path);
    await heading(page, title);
  }
});

test("compact queue traps and returns focus; expanded layout reserves a queue column", async (t) => {
  const page = await openPage(t);
  const player = page.getByRole("contentinfo", { name: "Podcast player" });
  const toggle = page.locator("#queue-toggle");
  const main = page.getByRole("main");
  const rail = page.getByRole("navigation");
  await player.waitFor();
  assert.equal(await page.locator("audio").count(), 1);
  assert.equal(
    await player.getByRole("button", { name: "Resume playback" }).isDisabled(),
    true,
  );
  assert.equal(await page.locator(".sidebar").count(), 0);
  assert.ok((await rail.boundingBox()).y < (await main.boundingBox()).y);
  await page.keyboard.press("Control+k");
  assert.equal(
    await page
      .getByRole("searchbox")
      .evaluate((e) => document.activeElement === e),
    true,
  );
  assert.equal(
    await main.evaluate((e) => e.scrollWidth <= e.clientWidth),
    true,
  );
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await toggle.focus();
  await toggle.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Queue" });
  await sheet.waitFor();
  await sheet.getByText("Your queue is empty.").waitFor();
  const sheetBox = await sheet.boundingBox();
  const footerBox = await page.locator("footer.player").boundingBox();
  assert.ok(sheetBox.y + sheetBox.height <= footerBox.y + 2);
  await page.keyboard.press("Tab");
  assert.equal(
    await sheet.evaluate((e) => e.contains(document.activeElement)),
    true,
  );
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.waitForFunction(
    () => document.activeElement?.id === "queue-toggle",
  );
  await page.setViewportSize(expanded);
  const dock = page.getByRole("complementary", { name: "Playback queue" });
  await toggle.click();
  await dock.waitFor();
  assert.ok(
    (await main.boundingBox()).x + (await main.boundingBox()).width <=
      (await dock.boundingBox()).x + 1,
  );
  assert.ok((await player.boundingBox()).x < 20);
  await dock.getByRole("button", { name: "Close queue" }).click();
  await dock.waitFor({ state: "hidden" });
  assert.equal(
    await toggle.evaluate((e) => document.activeElement === e),
    true,
  );
  await page.setViewportSize(compact);
  await toggle.click();
  await sheet.waitFor();
  await page.setViewportSize(expanded);
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await dock.count(), 0);
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  assert.equal(
    await toggle.evaluate((e) =>
      getComputedStyle(e)
        .transitionDuration.split(",")
        .every((v) => parseFloat(v) === 0),
    ),
    true,
  );
});

test("the local profile, subscriptions, likes and theme survive a browser restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "onde-listener-test-"));
  let context;
  try {
    context = await chromium.launchPersistentContext(directory, {
      ...launch,
      viewport: compact,
    });
    const page = context.pages()[0];
    await page.goto(origin + "/profile");
    await page.getByRole("button", { name: "Edit name" }).click();
    await page.getByLabel("Display name").fill("Test Listener");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.goto(origin + "/podcasts/daily");
    await page.getByRole("button", { name: "Subscribe", exact: true }).click();
    await page
      .getByRole("button", { name: "Subscribed", exact: true })
      .waitFor();
    await page
      .getByRole("button", { name: "Like The next chapter for AI" })
      .click();
    await page
      .getByRole("button", { name: "Unlike The next chapter for AI" })
      .waitFor();
    await page.getByRole("button", { name: "More navigation" }).click();
    await page.getByRole("menuitem", { name: "Settings" }).click();
    await page.getByRole("radio", { name: "light" }).check();
    await context.close();
    context = await chromium.launchPersistentContext(directory, {
      ...launch,
      viewport: expanded,
    });
    const reopened = context.pages()[0];
    await reopened.goto(origin + "/profile");
    await reopened.getByRole("heading", { name: "Test Listener" }).waitFor();
    assert.equal(
      await reopened
        .locator("html")
        .evaluate((e) => e.classList.contains("dark")),
      false,
    );
    await reopened.getByRole("link", { name: "Library", exact: true }).click();
    await reopened.getByRole("link", { name: "Explore The Daily" }).waitFor();
    await reopened
      .getByRole("button", { name: "Unlike The next chapter for AI" })
      .click();
    await reopened
      .getByText("Tap the heart on an episode to keep it here.")
      .waitFor();
    await reopened
      .getByRole("link", { name: "Notifications", exact: true })
      .click();
    await reopened.getByRole("button", { name: /Unread 0/ }).click();
    await reopened.getByText("You're all caught up").waitFor();
  } finally {
    await context?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("real media keeps playing across routes, seeks, advances the queue and reports a decode error", async (t) => {
  const page = await openPage(t);
  // Supply a local, generated PCM file to the catalog in this isolated browser.
  // The shipped preview entries have no playable enclosure.
  await page.evaluate(async () => {
    const { episodeById } = await import("/src/mocks/catalog.ts");
    const rate = 8000,
      samples = rate * 60;
    const bytes = new Uint8Array(44 + samples);
    const view = new DataView(bytes.buffer);
    const tag = (offset, value) =>
      bytes.set(new TextEncoder().encode(value), offset);
    tag(0, "RIFF");
    view.setUint32(4, bytes.length - 8, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    tag(36, "data");
    view.setUint32(40, samples, true);
    bytes.fill(128, 44);
    const audio = new Blob([bytes], { type: "audio/wav" });
    episodeById["ai-chapter"].playbackUrl = URL.createObjectURL(audio);
    episodeById["second-chance"].playbackUrl = URL.createObjectURL(audio);
    episodeById["kingfisher"].playbackUrl = URL.createObjectURL(
      new Blob(["invalid"], { type: "audio/wav" }),
    );
    window.originalAudio = document.querySelector("audio");
  });
  async function findEpisode(title) {
    await page.getByRole("searchbox").fill(title);
    await page
      .getByRole("main")
      .getByRole("link", { name: new RegExp(title, "i") })
      .click();
    await heading(page, title);
  }
  await findEpisode("The next chapter for AI");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.waitForFunction(() => window.originalAudio.currentTime > 0.1);
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await heading(page, "Profile");
  const recent = page
    .locator(".recent-list a")
    .filter({ hasText: "The next chapter for AI" });
  assert.equal(await recent.getAttribute("href"), "/episodes/ai-chapter");
  assert.equal(await recent.locator(".caption").textContent(), "The Daily");
  for (const viewport of [expanded, compact]) {
    await page.setViewportSize(viewport);
    assert.ok(
      await page
        .getByRole("main")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
  }
  await page.waitForFunction(
    () =>
      window.originalAudio === document.querySelector("audio") &&
      window.originalAudio.currentTime > 0.35,
  );
  await page.getByRole("button", { name: "Skip forward 30 seconds" }).click();
  assert.ok((await page.locator("audio").evaluate((e) => e.currentTime)) >= 30);
  await page.getByRole("button", { name: "Pause playback" }).click();
  await page.waitForFunction(() => document.querySelector("audio").paused);
  await page.getByRole("button", { name: "Resume playback" }).click();
  await findEpisode("A second chance");
  await page.getByRole("button", { name: "Add to queue" }).click();
  await page.locator("#queue-toggle").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Play A second chance" })
    .waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("slider", { name: "Playback position" }).focus();
  await page.keyboard.press("End");
  const player = page.getByRole("contentinfo", { name: "Podcast player" });
  await player.getByRole("link", { name: "A second chance" }).waitFor();
  await page.waitForFunction(
    () =>
      !window.originalAudio.paused && window.originalAudio.currentTime > 0.15,
  );
  await findEpisode("The quiet kingfisher");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await player
    .getByRole("status")
    .filter({ hasText: /unavailable|couldn’t play/i })
    .waitFor();
  await page.getByRole("button", { name: "More navigation" }).click();
  await page.getByRole("menuitem", { name: "History", exact: true }).click();
  await heading(page, "History");
  assert.equal(await page.getByRole("main").getByRole("link").count(), 2);
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("heading", { name: "Continue Listening" }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "Play The next chapter for AI" })
      .count(),
    0,
  );
});

test("desktop fragment routes read cached records and recover from a failed local read", async (t) => {
  const page = await browser.newPage({ viewport: compact });
  t.after(() => page.context().close());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Only the IPC transport is substituted here. catalog::tests exercises the
  // corresponding native operations with real on-disk databases.
  await page.addInitScript(() => {
    const show = {
      id: "17",
      title: "City archive",
      creator: "Publisher",
      language: "en",
      category: "Design",
      description: "",
    };
    const episode = {
      id: "29",
      podcastId: "17",
      podcastTitle: show.title,
      title: "Bridge survey",
      description: "<em>Publisher notes</em>",
      durationSeconds: 120,
      publishedAt: null,
    };
    let firstRead = true;
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      invoke: async (command, args) => {
        if (command === "plugin:window|is_maximized") return false;
        if (command === "get_listening_state")
          return { subscriptions: [], activity: [] };
        if (command === "get_local_podcast")
          return args.id === show.id
            ? { podcast: show, episodes: [episode] }
            : null;
        if (command === "get_podcast_episode_page")
          return { episodes: [episode], nextCursor: null };
        if (command === "get_local_episode")
          return args.id === episode.id ? episode : null;
        if (command === "query_directory")
          return {
            page: { podcasts: [], episodes: [], categories: [] },
            warning: null,
            fetchedAt: 1000,
          };
        if (command !== "search_local_catalog")
          throw Error("Unexpected native command " + command);
        if (args.query === "" && firstRead) {
          firstRead = false;
          return new Promise((_, reject) => {
            window.finishRead = () =>
              reject("Catalog temporarily unavailable.");
          });
        }
        return {
          podcasts: args.query === "" ? [show] : [],
          episodes: args.query === "Bridge" ? [episode] : [],
        };
      },
    };
  });
  await page.goto(origin + "/#/library");
  await page.getByText("Reading the local catalog…").waitFor();
  await page.evaluate(() => window.finishRead());
  await page
    .getByRole("alert")
    .filter({ hasText: "Catalog temporarily unavailable." })
    .waitFor();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("link", { name: /City archive/ }).click();
  await heading(page, "City archive");
  await page.getByRole("link", { name: /Bridge survey/ }).click();
  await heading(page, "Bridge survey");
  assert.equal(new URL(page.url()).hash, "#/episodes/local/29");
  await page.reload();
  await heading(page, "Bridge survey");
  await page.getByText("<em>Publisher notes</em>").waitFor();
  await page.getByRole("searchbox").fill("Bridge");
  await page.getByRole("link", { name: /Bridge survey/ }).click();
  await heading(page, "Bridge survey");
  await page.goto(origin + "/#/episodes/local/999");
  await heading(page, "Episode not found");
  assert.deepEqual(errors, []);
});

test("directory filters, creator search, cached details and retry work across both window sizes", async (t) => {
  const page = await browser.newPage({
    viewport: compact,
    reducedMotion: "reduce",
  });
  t.after(() => page.context().close());
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.isTauri = true;
    const show = {
      localId: "17",
      title: "The city in sound",
      creator: "Field Recordings",
      category: "Arts",
    };
    const directoryEpisode = {
      directoryId: "92",
      localId: null,
      podcastDirectoryId: "71",
      podcastLocalId: null,
      title: "At the station",
      podcastTitle: show.title,
      description: "<b>Station notes</b>",
      durationSeconds: null,
      publishedAt: 100,
    };
    const localEpisode = {
      id: "29",
      podcastId: "17",
      title: directoryEpisode.title,
      podcastTitle: show.title,
      description: directoryEpisode.description,
      durationSeconds: null,
      publishedAt: 100,
    };
    const older = { ...localEpisode, id: "20", title: "Before sunrise" };
    const empty = { podcasts: [], episodes: [], categories: [] };
    const reply = (fields, warning = null) => ({
      page: { ...empty, ...fields },
      fetchedAt: 100,
      warning,
    });
    let searchFailed = false;
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      invoke: async (command, args) => {
        if (command === "plugin:window|is_maximized") return false;
        if (command === "get_listening_state")
          return { subscriptions: [], activity: [] };
        if (command === "get_local_podcast")
          return args.id === "17"
            ? {
                podcast: {
                  ...show,
                  id: "17",
                  directoryId: "71",
                  language: "en",
                  description: "",
                },
                episodes: [localEpisode, older],
              }
            : null;
        if (command === "get_local_episode")
          return args.id === "29" ? localEpisode : older;
        if (command === "get_podcast_episode_page")
          return { episodes: [localEpisode, older], nextCursor: null };
        if (command === "search_local_catalog")
          return { podcasts: [], episodes: [] };
        if (command !== "query_directory") throw Error("Unexpected command");
        const request = args.request;
        switch (request.kind) {
          case "categories":
            return reply({ categories: [{ id: 9, name: "Arts" }] });
          case "trending":
            return reply({
              podcasts:
                request.language === "fa" && request.category === 9
                  ? []
                  : [show],
            });
          case "recent":
            return reply({ episodes: [directoryEpisode] });
          case "feed":
            return reply({ podcasts: request.id === "71" ? [show] : [] });
          case "episodes":
            return reply({
              episodes: [{ ...directoryEpisode, localId: "29" }],
            });
          case "episode":
            return reply(
              { episodes: [directoryEpisode] },
              "Directory is offline.",
            );
          case "creator":
            return reply({
              episodes: request.query === "Ada" ? [directoryEpisode] : [],
            });
          case "search":
            if (!searchFailed) {
              searchFailed = true;
              return new Promise((_, reject) => {
                window.failSearch = () => reject("Directory is busy.");
              });
            }
            return reply({ podcasts: [show] });
          default:
            throw Error("Unexpected directory request");
        }
      },
    };
  });
  await page.goto(origin + "/#/discover");
  await heading(page, "Discover");
  const trending = page.getByRole("region", { name: "Trending podcasts" });
  await trending.getByRole("link", { name: /The city in sound/ }).waitFor();
  assert.equal(
    await page
      .getByRole("main")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
    true,
  );
  const category = page.getByLabel("Category", { exact: true });
  await category.selectOption("9");
  await page.getByLabel("Language", { exact: true }).fill("fa");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await trending
    .getByText("No trending podcasts match these filters.")
    .waitFor();
  assert.equal(new URL(page.url()).hash, "#/discover?cat=9&lang=fa");
  await page.reload();
  await trending
    .getByText("No trending podcasts match these filters.")
    .waitFor();
  assert.equal(await category.inputValue(), "9");
  await page.getByRole("link", { name: /At the station/ }).click();
  await heading(page, "At the station");
  await page
    .getByRole("status")
    .filter({ hasText: "Showing cached results." })
    .waitFor();
  await page.getByText("<b>Station notes</b>").waitFor();
  await page
    .getByRole("link", { name: "The city in sound", exact: true })
    .click();
  await heading(page, "The city in sound");
  assert.equal(new URL(page.url()).hash, "#/podcasts/local/17");
  assert.equal(
    await page.getByRole("link", { name: /At the station/ }).count(),
    1,
  );
  await page.getByRole("link", { name: /Before sunrise/ }).waitFor();
  await page.getByRole("link", { name: /At the station/ }).click();
  await heading(page, "At the station");
  assert.equal(new URL(page.url()).hash, "#/episodes/local/29");
  await page.setViewportSize(expanded);
  const field = page.getByRole("searchbox");
  await field.fill("Ada");
  await page
    .getByRole("status")
    .filter({ hasText: "Searching the directory." })
    .waitFor();
  await page.waitForFunction(() => typeof window.failSearch === "function");
  await page.evaluate(() => window.failSearch());
  await page
    .getByRole("alert")
    .filter({ hasText: "Directory is busy." })
    .waitFor();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("link", { name: /The city in sound/ }).waitFor();
  await page.getByRole("button", { name: "People" }).click();
  await page
    .getByRole("heading", { name: "Episodes by this person" })
    .waitFor();
  await page.getByRole("link", { name: /At the station/ }).waitFor();
  await field.fill("Nobody");
  await page.getByText("No episodes found for “Nobody”.").waitFor();
  assert.ok(page.url().includes("type=creator"));
  assert.equal(
    await page
      .getByRole("main")
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
    true,
  );
  await page.getByRole("button", { name: "Clear search" }).click();
  await heading(page, "At the station");
  assert.equal(await page.locator("audio").count(), 1);
  assert.deepEqual(errors, []);
});

test("the archive scrolls beyond 100 episodes, keeps its place during a retry and respects reduced motion", async (t) => {
  for (const viewport of [compact, expanded]) {
    const reduced = viewport.width === compact.width;
    const page = await browser.newPage({
      viewport,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    t.after(() => page.context().close());
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      const show = {
        id: "8",
        directoryId: null,
        artworkId: null,
        title: "Long archive",
        creator: "Publisher",
        description: "",
      };
      const episodes = Array.from({ length: 137 }, (_, i) => ({
        id: String(i + 1),
        podcastId: show.id,
        podcastTitle: show.title,
        title: "Recording " + (i + 1),
        publishedAt: 10000 - i,
        durationSeconds: 30,
        audioId: "7",
      }));
      window.archiveCalls = [];
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main" },
        },
        invoke: async (cmd, args) => {
          if (cmd === "plugin:window|is_maximized") return false;
          if (cmd === "get_listening_state")
            return { subscriptions: [], activity: [] };
          if (cmd === "get_local_podcast")
            return { podcast: show, episodes: [] };
          if (cmd === "get_media_origin") return location.origin + "/fixture/";
          if (cmd !== "get_podcast_episode_page")
            throw Error("Unexpected native command " + cmd);
          const start = Number(args.cursor ?? 0);
          window.archiveCalls.push(start);
          if (
            start === 0 ||
            (start === 32 && window.archiveCalls.length === 2)
          ) {
            await new Promise((resolve, reject) => {
              window.resumeArchive = () => {
                delete window.resumeArchive;
                start ? reject("Publisher is offline.") : resolve();
              };
            });
          }
          const end = Math.min(start + 32, episodes.length);
          const rows = episodes.slice(start, end);
          if (start > 0) rows.unshift(episodes[start - 1]);
          return {
            episodes: rows,
            nextCursor: end < episodes.length ? String(end) : null,
          };
        },
      };
    });
    await page.goto(origin + "/#/podcasts/local/8");
    const archive = page.getByRole("region", { name: "Episode archive" });
    const loading = archive.getByRole("status", { name: "Loading episodes" });
    await loading.waitFor();
    const animation = await loading
      .locator(".skeleton-lines")
      .first()
      .evaluate((e) => getComputedStyle(e).animationName);
    assert.equal(animation, reduced ? "none" : "archive-pulse");
    await page.waitForFunction(
      () => typeof window.resumeArchive === "function",
    );
    await page.evaluate(() => window.resumeArchive());
    const rows = archive.locator(".catalog-episodes li");
    await rows.nth(31).waitFor({ state: "attached" });
    const main = page.getByRole("main");
    const bottom = () =>
      main.evaluate((el) => {
        el.scrollTop = el.scrollHeight - el.clientHeight - 80;
      });
    await bottom();
    await archive
      .getByRole("status", { name: "Loading more episodes" })
      .waitFor();
    const position = await main.evaluate((el) => el.scrollTop);
    assert.ok(position > 0);
    assert.equal(await rows.count(), 32);
    assert.equal(
      await rows
        .last()
        .getByRole("button", { name: /^Play / })
        .isEnabled(),
      true,
    );
    await page.evaluate(() => window.resumeArchive());
    await archive.getByRole("alert").waitFor();
    assert.ok(
      Math.abs((await main.evaluate((el) => el.scrollTop)) - position) < 3,
    );
    const retry = archive.getByRole("button", {
      name: "Retry loading episodes",
    });
    await retry.focus();
    await retry.press("Enter");
    await rows.nth(63).waitFor({ state: "attached" });
    for (const count of [96, 128, 137]) {
      await bottom();
      await rows.nth(count - 1).waitFor({ state: "attached" });
    }
    await archive.getByText("All available episodes loaded").waitFor();
    assert.equal(await rows.count(), 137);
    assert.equal(
      new Set(await rows.locator("strong").allTextContents()).size,
      137,
    );
    assert.deepEqual(
      await page.evaluate(() => window.archiveCalls),
      [0, 32, 32, 64, 96, 128],
    );
    assert.equal(
      await main.evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    assert.deepEqual(errors, []);
  }
});

test("Home shelves scroll at both sizes and connect subscriptions to the release inbox", async (t) => {
  const page = await browser.newPage({
    viewport: compact,
    reducedMotion: "reduce",
  });
  t.after(() => page.context().close());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const covers = [
    "daily",
    "on-purpose",
    "hidden-brain",
    "throughline",
    "birdnote",
    "modern-love",
    "atlas-obscura",
    "ezra-klein",
  ];
  await page.route("**/shelf-art/*", (route) => {
    const index =
      Number(new URL(route.request().url()).pathname.split("/").pop()) - 1;
    return route.fulfill({
      path: join(
        "src",
        "assets",
        "artwork",
        covers[index % covers.length] + ".webp",
      ),
    });
  });
  await page.addInitScript(() => {
    const names = [
      "The Daily",
      "On Purpose",
      "Hidden Brain",
      "Throughline",
      "BirdNote",
      "Modern Love",
      "Atlas Obscura",
      "The Ezra Klein Show",
    ];
    const shows = Array.from({ length: 24 }, (_, i) => ({
      localId: String(i + 1),
      artworkId: String(i + 1),
      title:
        i === 0
          ? "The Daily — Dispatches and conversations from around the world"
          : names[i % names.length] +
            (i >= names.length ? " Archive " + (i + 1) : ""),
      creator:
        i === 0
          ? "The New York Times with the reporting team and contributors around the world"
          : ["The New York Times", "Jay Shetty", "Hidden Brain Media", "NPR"][
              i % 4
            ],
      category: ["News", "Culture", "Science", "History"][i % 4],
    }));
    const episode = {
      id: "80",
      podcastId: "1",
      podcastTitle: shows[0].title,
      title: "Today's dispatch",
      audioId: null,
      artworkId: null,
      podcastArtworkId: "1",
      durationSeconds: 120,
      publishedAt: 123000,
    };
    const read = () =>
      JSON.parse(
        localStorage.getItem("test-release-state") ??
          '{"following":false,"released":false,"read":false}',
      );
    const write = (data) =>
      localStorage.setItem("test-release-state", JSON.stringify(data));
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
      invoke: async (cmd, args) => {
        const state = read();
        switch (cmd) {
          case "plugin:window|is_maximized":
            return false;
          case "get_listening_state":
            return {
              subscriptions: state.following ? [shows[0]] : [],
              activity: [],
            };
          case "get_media_origin":
            return location.origin + "/shelf-art/";
          case "get_regional_podcasts":
            return {
              country: "FR",
              podcasts: shows.slice(4, 17),
              warning: null,
            };
          case "get_suggested_podcasts":
            return shows.slice(8).reverse();
          case "query_directory":
            return {
              page: { podcasts: shows, episodes: [], categories: [] },
              fetchedAt: 100,
              warning: null,
            };
          case "set_subscription":
            write({ following: args.value, released: false, read: false });
            return;
          case "refresh_subscription":
            if (state.following && args.force && !state.released) {
              write({ ...state, released: true });
              return 1;
            }
            return 0;
          case "get_release_notifications":
            return state.following && state.released
              ? [{ episode, unread: !state.read }]
              : [];
          case "mark_release_notifications":
            write({ ...state, read: args.read });
            return;
          case "get_local_episode":
            return episode;
          default:
            throw Error("Unexpected native command " + cmd);
        }
      },
    };
  });
  await page.goto(origin + "/#/");
  const trending = page.getByRole("region", { name: "Trending podcasts" });
  const rail = trending.locator(".shelf-scroll");
  await page.getByRole("heading", { name: "Popular in France" }).waitFor();
  assert.deepEqual(await page.locator("main section h2").allTextContents(), [
    "New Episodes",
    "Trending podcasts",
    "Suggested for you",
    "Popular in France",
    "Subscribed podcasts",
  ]);
  for (const viewport of [compact, { width: 1600, height: 900 }]) {
    await page.setViewportSize(viewport);
    await rail.evaluate((e) => {
      e.scrollLeft = 0;
    });
    await trending
      .getByRole("button", { name: "Scroll Trending podcasts right" })
      .waitFor();
    assert.equal(await trending.locator("li").count(), 24);
    const sizes = await rail.evaluate((e) => {
      const card = e.querySelector("li"),
        title = card.querySelector("strong"),
        creator = card.querySelector(".caption");
      return {
        fit: e.clientWidth / card.offsetWidth,
        scrollable: e.scrollWidth > e.clientWidth,
        titleLines:
          title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight),
        fullTitle: title.title === title.textContent,
        creatorFits:
          creator.scrollWidth > creator.clientWidth &&
          getComputedStyle(creator).textOverflow === "ellipsis",
        pageFits:
          document.documentElement.scrollWidth === innerWidth &&
          document.querySelector("main").scrollWidth <=
            document.querySelector("main").clientWidth,
      };
    });
    assert.ok(
      sizes.scrollable &&
        sizes.fullTitle &&
        sizes.creatorFits &&
        sizes.pageFits &&
        sizes.titleLines <= 2.1,
    );
    if (viewport.width > 1000) assert.ok(sizes.fit >= 5);
    await trending
      .getByRole("button", { name: "Scroll Trending podcasts right" })
      .click();
    assert.ok(await rail.evaluate((e) => e.scrollLeft > 0));
    await rail.focus();
    await rail.press("ArrowLeft");
    await page.waitForFunction(
      () => document.querySelector(".shelf-scroll").scrollLeft < 2,
    );
  }
  const card = trending.locator("li").first();
  await card.hover();
  await card.getByRole("button", { name: /^Subscribe to / }).click();
  const subscribed = page.getByRole("region", { name: "Subscribed podcasts" });
  await subscribed.getByRole("link", { name: /Dispatches/ }).waitFor();
  await page.getByRole("link", { name: "Notifications", exact: true }).click();
  await page.getByRole("heading", { name: "You're all caught up" }).waitFor();
  await page.getByRole("button", { name: "Check for new episodes" }).click();
  await page.getByRole("link", { name: "Notifications, 1 unread" }).waitFor();
  await page.getByRole("link", { name: /Today's dispatch/ }).click();
  await heading(page, "Today's dispatch");
  await page
    .getByRole("link", { name: "Notifications", exact: true })
    .waitFor();
  await page.reload();
  await page.getByRole("link", { name: /^Notifications/ }).click();
  await page
    .getByRole("button", { name: "Mark Today's dispatch as unread" })
    .click();
  await page.getByRole("button", { name: /Unread 1/ }).click();
  await page.getByRole("button", { name: "Mark all read" }).click();
  await page.getByRole("heading", { name: "You're all caught up" }).waitFor();
  await page.getByRole("link", { name: "Home", exact: true }).click();
  await subscribed.locator("li").hover();
  await subscribed.getByRole("button", { name: /^Unsubscribe/ }).click();
  await subscribed.getByRole("link", { name: "Find a podcast" }).waitFor();
  assert.deepEqual(errors, []);
});

test("Featured retries an expired English chart without losing saved shows", async (t) => {
  for (const viewport of [compact, expanded]) {
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    t.after(() => page.close());
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      let reads = 0;
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        invoke: async (cmd) => {
          switch (cmd) {
            case "get_listening_state": return { subscriptions: [], activity: [] };
            case "get_media_origin": return location.origin + "/art/";
            case "get_home_english_chart": {
              const stale = ++reads === 1;
              return {
                podcasts: [{ localId: stale ? "1" : "2", title: stale ? "Saved show" : "Updated show",
                  creator: "Example", category: "Science", artworkId: null }],
                warning: stale ? "Couldn't reach Charthaus." : null,
              };
            }
            case "get_home_chart_episodes": return { episodes: [], excludedIds: [] };
            case "get_regional_podcasts": return { country: "US", podcasts: [], warning: null };
            case "get_local_podcast": return null;
            case "get_release_notifications": return [];
            case "plugin:window|is_maximized": return false;
            default: return null;
          }
        },
      };
    });
    await page.goto(origin + "/#/");
    await page.getByRole("heading", { name: "Saved show" }).waitFor();
    await page.getByText(/couldn't reach Charthaus.*last available/i).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (viewport === compact) {
      await page.getByRole("button", { name: "Try again", exact: true }).press("Enter");
    } else {
      await page.evaluate(() => {
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("online"));
      });
    }
    await page.getByRole("heading", { name: "Updated show" }).waitFor();
    assert.equal(await page.getByText(/couldn't refresh featured/i).count(), 0);
    assert.deepEqual(errors, []);
  }
});
