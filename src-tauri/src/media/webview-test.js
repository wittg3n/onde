// Executed only by the opt-in native WebView test in this module.
(async () => {
  if (window.__ondeMediaCheckStarted) return;
  window.__ondeMediaCheckStarted = true;
  let step = "opening the Library";
  const wait = async (label, read) => {
    step = label;
    const until = Date.now() + 12000;
    while (Date.now() < until) {
      const value = read();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 70));
    }
    throw Error(label);
  };
  const textLink = (title) =>
    [...document.querySelectorAll("main a")].find((a) =>
      a.textContent.includes(title),
    );
  const button = (title) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent.trim() === title && !b.disabled,
    );
  const cover = async (selector, label) =>
    wait(
      label,
      () =>
        [...document.querySelectorAll(selector)].find(
          (i) => i.complete && i.naturalWidth > 0,
        )?.currentSrc,
    );
  const checkProfile = async (audio, episodeLink, titles, expectedArt) => {
    const time = audio.currentTime;
    document.querySelector('a[href="#/profile"]').click();
    const row = await wait("reading Recently played on Profile", () =>
      document.querySelector("main .recent-list a"),
    );
    const recentTitles = [
      ...document.querySelectorAll(".recent-list strong"),
    ].map((e) => e.textContent);
    if (
      JSON.stringify(recentTitles) !== JSON.stringify(titles) ||
      row.href !== episodeLink ||
      row.querySelector(".caption")?.textContent !== "Field recordings"
    )
      throw Error("Incorrect profile history or episode link");
    row.scrollIntoView({ block: "nearest" });
    await wait("decoding the recently played cover", () => {
      const img = row.querySelector("img");
      return img?.naturalWidth && img.currentSrc === expectedArt;
    });
    await wait(
      "continuing playback on Profile",
      () =>
        audio === document.querySelector("audio") &&
        !audio.paused &&
        audio.currentTime > time + 0.1,
    );
    row.click();
    await wait(
      "opening the recent episode",
      () => document.querySelector("main h1")?.textContent === titles[0],
    );
  };
  try {
    if (sessionStorage.getItem("check-restored-library")) {
      location.hash = "/library";
      await wait(
        "restoring the followed show and liked episode",
        () => document.querySelector(".show-tile") && textLink("At the river"),
      );
      document.querySelector('a[href="#/history"]').click();
      await wait(
        "restoring both recent episodes",
        () => textLink("At the river") && textLink("In the woods"),
      );
      document.querySelector('a[href="#/notifications"]').click();
      await wait("restoring the read notification", () =>
        document.querySelector('.inbox-list li[data-unread="false"]'),
      );
      if (document.querySelectorAll(".inbox-list li").length !== 1)
        throw Error("Notification duplicated on startup");
      window.__ondeMediaCheck = "passed";
      return;
    }
    location.hash = "/library";
    (
      await wait("finding the cached podcast", () =>
        textLink("Field recordings"),
      )
    ).click();
    const showArt = await cover(
      "main header img",
      "decoding the podcast artwork",
    );
    const first = await wait("finding the first episode", () =>
      textLink("At the river"),
    );
    await wait(
      "decoding the episode-specific cover",
      () => first.querySelector("img")?.naturalWidth,
    );
    const firstArt = first.querySelector("img").currentSrc;
    if (firstArt === showArt) throw Error("Episode-specific cover was lost");
    const second = await wait("finding the second episode", () =>
      textLink("In the woods"),
    );
    await wait(
      "inheriting the podcast cover",
      () => second.querySelector("img")?.currentSrc === showArt,
    );
    first.click();
    (
      await wait("liking a publisher episode", () => button("Like episode"))
    ).click();
    await wait("saving the like", () => button("Liked"));
    (await wait("enabling Play on the episode", () => button("Play"))).click();
    const audio = document.querySelector("audio");
    await wait(
      "decoding and playing the enclosure",
      () => !audio.paused && audio.currentTime > 0.1,
    );
    await cover("footer .player-art img", "showing the cover in the player");
    await checkProfile(audio, first.href, ["At the river"], firstArt);
    document
      .querySelector('button[aria-label="Skip forward 15 seconds"]')
      .click();
    await wait("seeking in the enclosure", () => audio.currentTime > 14);
    document.querySelector('a[href="#/library"]').click();
    (
      await wait("returning to the podcast", () => textLink("Field recordings"))
    ).click();
    (
      await wait("opening the next episode", () => textLink("In the woods"))
    ).click();
    (await wait("enabling Add to queue", () => button("Add to queue"))).click();
    if (audio !== document.querySelector("audio") || audio.paused)
      throw Error("Playback was interrupted by navigation");
    audio.currentTime = audio.duration - 0.15;
    await wait(
      "playing the next episode",
      () =>
        document.querySelector("footer h2")?.textContent === "In the woods" &&
        !audio.paused &&
        audio.currentTime > 0.15,
    );
    await checkProfile(
      audio,
      second.href,
      ["In the woods", "At the river"],
      showArt,
    );
    document.querySelector('button[aria-label="Pause playback"]').click();
    await wait("pausing playback", () => audio.paused);
    textLink("Field recordings").click();
    const pane = document.querySelector("main");
    const rows = () => [...pane.querySelectorAll(".episode-batch li a")];
    for (let count = 0; count < 10; count++) {
      await wait(
        "opening the publisher archive",
        () => rows().length || pane.querySelector(".archive-end"),
      );
      if (pane.querySelector(".archive-end")) break;
      const before = rows().length;
      pane.scrollTop = pane.scrollHeight;
      await wait(
        "paging beyond " + before + " episodes",
        () => rows().length > before || pane.querySelector(".archive-end"),
      );
    }
    if (
      new Set(rows().map((a) => a.href)).size !== 139 ||
      rows().length !== 139
    )
      throw Error("Incomplete or duplicated publisher archive");
    if (!textLink("Field tape 137"))
      throw Error("Linked publisher page was missed");
    (
      await wait("subscribing to the publisher", () => button("Subscribe"))
    ).click();
    await wait("saving the subscription", () => button("Subscribed"));
    document.querySelector('a[href="#/notifications"]').click();
    const refresh = await wait("finishing the baseline check", () =>
      document.querySelector(
        'button[aria-label="Check for new episodes"]:not(:disabled)',
      ),
    );
    if (document.querySelector(".inbox-list li"))
      throw Error("Back catalog appeared as new releases");
    refresh.click();
    await wait("receiving a new publisher episode", () =>
      textLink("A new field recording"),
    );
    await wait("updating the unread badge", () =>
      document.querySelector('a[aria-label="Notifications, 1 unread"]'),
    );
    button("Mark all read").click();
    await wait("saving the read status", () =>
      document.querySelector('.inbox-list li[data-unread="false"]'),
    );
    sessionStorage.setItem("check-restored-library", "1");
    location.reload();
  } catch (error) {
    const audio = document.querySelector("audio");
    window.__ondeMediaCheck =
      "failed " +
      step +
      " (" +
      error.message +
      "), media error " +
      (audio?.error?.code ?? "none") +
      ", heading " +
      (document.querySelector("main h1")?.textContent ?? "missing") +
      ", player " +
      (document.querySelector("footer [role=status]")?.textContent ??
        "missing");
  }
})();
