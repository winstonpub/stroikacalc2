import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

// Run after npm run build, with Playwright and Chromium installed.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const origin = "http://127.0.0.1:5203";
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "5203", "--strictPort"], { stdio: "ignore" });
let browser;

try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    ready = await fetch(origin).then((response) => response.ok).catch(() => false);
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, "preview server started");
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  await context.route("**/*", (route) => route.request().url().startsWith(origin)
    ? route.continue()
    : route.fulfill({ status: 200, contentType: "text/plain", body: "" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/siding`);
  const preview = page.getByTestId("siding-perimeter-preview");
  const build = page.getByTestId("siding-build-facade");
  assert.equal(await preview.count(), 0);

  await build.click();
  const modal = page.getByTestId("room-builder-modal");
  await modal.waitFor({ state: "visible" });
  const stage = modal.locator("svg.touch-none");
  const bounds = await stage.boundingBox();
  const w = Number(await stage.getAttribute("width"));
  const h = Number(await stage.getAttribute("height"));
  const scale = Math.max(38, Math.min(68, Math.min((w - 70) / 12, (h - 70) / 8)));
  for (const [x, y] of [[2, 2], [8, 2], [8, 5], [2, 5], [2, 2]]) {
    await page.mouse.click(bounds.x + (x + 0.9) * scale, bounds.y + (y + 0.9) * scale);
  }
  await modal.getByTestId("room-builder-apply").click();
  await modal.waitFor({ state: "hidden" });
  await preview.waitFor({ state: "visible" });
  assert.deepEqual(await preview.locator("text[data-wall-number]").allTextContents(), ["1", "2", "3", "4"]);
  assert.equal(await preview.locator("[data-selected-wall]").getAttribute("data-selected-wall"), "1");
  assert.ok(!(await preview.innerText()).includes("×"));
  const buttonBox = await build.boundingBox();
  const previewBox = await preview.boundingBox();
  assert.ok(previewBox.y >= buttonBox.y + buttonBox.height, "preview is below Build");

  await page.getByTestId("siding-wall-2").click();
  assert.equal(await preview.locator("[data-selected-wall]").getAttribute("data-selected-wall"), "3");
  await page.reload();
  await preview.waitFor({ state: "visible" });
  assert.equal(await preview.locator("[data-selected-wall]").getAttribute("data-selected-wall"), "3");
  await preview.getByRole("button", { name: "Открыть конструктор периметра фасада", exact: true }).click();
  await modal.waitFor({ state: "visible" });
  assert.equal(await modal.locator('[data-testid^="room-edge-badge-"]').count(), 4);
  await modal.getByRole("button", { name: "Отмена", exact: true }).click();
  await modal.waitFor({ state: "hidden" });

  await page.getByRole("button", { name: "Без фронтона", exact: true }).click();
  assert.equal(await preview.count(), 0);
  await build.click();
  await modal.waitFor({ state: "visible" });
  await modal.getByRole("button", { name: "Отмена", exact: true }).click();
  await modal.waitFor({ state: "hidden" });
  await preview.waitFor({ state: "visible" });
  assert.deepEqual(await preview.locator("text[data-wall-number]").allTextContents(), ["1", "2", "3", "4"]);

  await page.setViewportSize({ width: 390, height: 844 });
  await preview.scrollIntoViewIfNeeded();
  const mobile = await preview.boundingBox();
  assert.ok(mobile.x >= 0 && mobile.x + mobile.width <= 390, "preview fits a mobile viewport");
  assert.deepEqual(await preview.locator("text[data-wall-number]").allTextContents(), ["1", "2", "3", "4"]);
  assert.deepEqual(errors, []);
  console.log("Perimeter preview: creation, numbering, selection, persistence, editing, mode switch and mobile layout passed.");
} finally {
  await browser?.close();
  server.kill();
}