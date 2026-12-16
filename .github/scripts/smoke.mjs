import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { join } from "node:path";

// Exercise the bundled frontend without opening provider connections.
const browser = await chromium.launch(process.env.ONDE_BROWSER_PATH
  ? { executablePath: process.env.ONDE_BROWSER_PATH }
  : { channel: "msedge" });
try {
  for (const [width, height] of [[700, 500], [1280, 800]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://onde.test") return route.abort();
      const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^(?:index\.html|theme\.js|assets\/[\w.-]+)$/.test(path)) return route.abort();
      return route.fulfill({ path: join("dist", path) });
    });
    await page.goto("https://onde.test/");
    await page.getByRole("heading", { name: "Home", exact: true }).waitFor();
    assert.equal(await page.locator("audio").count(), 1);
    const audio = await page.locator("audio").elementHandle();
    await page.keyboard.press("Control+k");
    assert.ok(await page.getByRole("searchbox").evaluate(el => el === document.activeElement));
    await page.getByRole("link", { name: "Library", exact: true }).first().click();
    await page.getByRole("heading", { name: "Library", exact: true }).waitFor();
    assert.ok(await audio.evaluate(el => el.isConnected && document.querySelectorAll("audio").length === 1));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log("Shell passed at " + width + " x " + height);
    await page.close();
  }
} finally {
  await browser.close();
}
