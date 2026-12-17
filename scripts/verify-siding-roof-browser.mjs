import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

// Run after npm run build, with Playwright and Chromium installed.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");

const origin = "http://127.0.0.1:5213";
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "5213", "--strictPort"], { stdio: "ignore" });
let browser;

async function assertVisibleSiding(svg) {
  const pixels = await svg.evaluate(async (element) => {
    const walls = [...element.querySelectorAll("[data-siding-3d-face]")];
    const bounds = element.querySelector("[data-siding-3d-model]").getBBox();
    const x0 = Math.floor(bounds.x) - 2;
    const y0 = Math.floor(bounds.y) - 2;
    const width = Math.ceil(bounds.width) + 6;
    const height = Math.ceil(bounds.height) + 6;
    const rasterize = async (withRoof) => {
      const copy = element.cloneNode(true);
      copy.setAttribute("width", String(width));
      copy.setAttribute("height", String(height));
      copy.setAttribute("viewBox", `${x0} ${y0} ${width} ${height}`);
      if (!withRoof) copy.querySelector("[data-siding-3d-roof]").remove();
      const image = new Image();
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    };
    const [roof, bare] = await Promise.all([rasterize(true), rasterize(false)]);
    let wallSamples = 0;
    let roofSamples = 0;
    let coveredWall = 0;
    for (let y = 2; y < height; y += 3) {
      for (let x = 2; x < width; x += 3) {
        const pixel = (y * width + x) * 4;
        const changed = [0, 1, 2, 3].some((channel) => Math.abs(roof[pixel + channel] - bare[pixel + channel]) > 14);
        const inWall = walls.some((wall) => [[-2, 0], [2, 0], [0, -2], [0, 2]].every(([dx, dy]) =>
          wall.isPointInFill(new DOMPoint(x0 + x + dx + 0.5, y0 + y + dy + 0.5)),
        ));
        if (inWall) {
          wallSamples++;
          if (changed) coveredWall++;
        } else if (changed && roof[pixel + 3] === 255) {
          roofSamples++;
        }
      }
    }
    return { wallSamples, roofSamples, coveredWall };
  });
  assert.ok(pixels.wallSamples > 100 && pixels.roofSamples > 100, "test samples both the walls and the opaque roof");
  assert.equal(pixels.coveredWall, 0, "roof does not paint over the visible siding of the rectangular house");
}

async function withPerimeter(page, perimeter) {
  await page.evaluate((value) => {
    localStorage.clear();
    localStorage.setItem("siding:openings-cleared", "1");
    localStorage.setItem("siding:build-view", "3d");
    localStorage.setItem("siding:perimeter", JSON.stringify(value));
  }, perimeter);
  await page.reload();
  await page.getByTestId("siding-perimeter-3d-svg").waitFor();
  return page.getByTestId("siding-perimeter-3d-svg");
}

try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    ready = await fetch(origin).then((response) => response.ok).catch(() => false);
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, "preview server started");
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  await context.route("**/*", (route) => route.request().url().startsWith(origin)
    ? route.continue()
    : route.fulfill({ status: 200, contentType: "text/plain", body: "" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/siding`);
  await page.getByTestId("siding-facade-mode").waitFor();

  const gable = (height, apexOffset) => ({ shape: "gable", height, apexOffset, breakHeight: 1.4, breakInset: 0.8 });
  const broken = (height) => ({ shape: "broken", height, apexOffset: 0, breakHeight: height * 0.6, breakInset: height * 0.2 });
  const flat = { shape: "none", height: 2.4, apexOffset: 0, breakHeight: 1.4, breakInset: 0.8 };

  /* Пример из запроса: дом 3×6, стены 1 и 3 (3 м) с фронтонами (смещёнными к стене 2),
     стена 2 — 6 м и 5 м высотой, стена 4 — 6 м и 3 м. Ожидается односкатная кровля. */
  const shed = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 0, y: 3 }],
    heights: [3, 3, 5, 3],
    included: [true, true, true, true],
    wallGables: [flat, gable(2, -0.5), flat, gable(2, 0.5)],
    selected: 1,
    active: true,
  });
  assert.equal(await shed.getAttribute("data-roof-kind"), "shed", "смещённые к одной стороне фронтоны дают односкатную кровлю");
  const shedRoofFaces = await page.locator("[data-siding-3d-roof] polygon, [data-siding-3d-roof-back] polygon").count();
  assert.ok(shedRoofFaces >= 2, `односкатная кровля собрана из плоских граней (${shedRoofFaces})`);

  await assertVisibleSiding(shed);

  /* Классический двускатный вариант: два противоположных фронтона по центру, стены одной высоты */
  const gableRoof = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 0, y: 3 }],
    heights: [3, 3, 3, 3],
    wallGables: [flat, gable(2, 0), flat, gable(2, 0)],
    selected: 1,
    active: true,
  });
  assert.equal(await gableRoof.getAttribute("data-roof-kind"), "gable", "одинаковые фронтоны по центру дают двускатную кровлю");

  /* Ломаные (мансардные) фронтоны */
  const mansard = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 0, y: 3 }],
    heights: [3, 3, 3, 3],
    wallGables: [flat, broken(2.4), flat, broken(2.4)],
    selected: 1,
    active: true,
  });
  assert.equal(await mansard.getAttribute("data-roof-kind"), "mansard", "ломаные фронтоны дают мансардную кровлю");

  /* Один фронтон → полувальмовая кровля */
  const halfHip = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 0, y: 3 }],
    heights: [3, 3, 3, 3],
    wallGables: [flat, gable(2, 0), flat, flat],
    selected: 1,
    active: true,
  });
  assert.equal(await halfHip.getAttribute("data-roof-kind"), "half-hip", "один фронтон даёт полувальмовую кровлю");

  /* Прямоугольник без фронтонов с равной высотой → вальмовая кровля */
  const hip = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 0, y: 3 }],
    heights: [3, 3, 3, 3],
    selected: 0,
    active: true,
  });
  assert.equal(await hip.getAttribute("data-roof-kind"), "hip", "равные стены без фронтонов дают вальмовую кровлю");

  /* Г-образный контур → многоскатная кровля к внутренней вершине */
  const multi = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 6 }, { x: 0, y: 6 }],
    heights: [3, 3, 3, 3, 3, 3],
    wallGables: [gable(2, 0), flat, flat, flat, flat, flat],
    selected: 0,
    active: true,
  });
  assert.equal(await multi.getAttribute("data-roof-kind"), "multi", "Г-образный дом даёт многоскатную кровлю");
  assert.ok(await multi.locator("[data-siding-3d-roof] polygon").count() > 0);

  const asymmetric = await withPerimeter(page, {
    points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 10 }, { x: 0, y: 10 }],
    heights: [3, 3, 3, 3],
    wallGables: [gable(2, 0), flat, gable(1.8, 0.45), flat],
    selected: 0,
    active: true,
  });
  const apex = page.getByRole("textbox", { name: "Слева до вершины, метры", exact: true });
  await apex.fill("0");
  await apex.press("Enter");
  assert.equal(await apex.inputValue(), "0,00");
  const join = await asymmetric.evaluate((svg) => {
    const first = svg.querySelector('[data-siding-3d-face="1"]').points;
    const side = svg.querySelector('[data-siding-3d-face="2"]').points;
    const a = first.getItem(2);
    const b = side.getItem(side.numberOfItems - 1);
    return Math.hypot(a.x - b.x, a.y - b.y);
  });
  assert.ok(join < 0.001, "the end gable and side siding share the raised corner exactly");
  await assertVisibleSiding(asymmetric);
  await page.getByTestId("siding-wall-1").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="siding-perimeter-3d-svg"]').dataset.yaw === "25");
  await assertVisibleSiding(asymmetric);

  /* Индивидуальная раскладка H-профиля: меняется только у выбранной стены */
  await page.evaluate((value) => {
    localStorage.clear();
    localStorage.setItem("siding:openings-cleared", "1");
    localStorage.setItem("siding:build-view", "plan");
    localStorage.setItem("siding:perimeter", JSON.stringify({
      points: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }],
      heights: [3, 3, 3, 3],
      included: [true, true, true, true],
      selected: 0,
      active: true,
    }));
  });
  await page.reload();
  await page.getByTestId("siding-wall-switcher").waitFor();
  const planSvg = page.locator("#plan-panel-side1 svg").first();
  const control = page.locator('[data-testid="facade-plan-card"]').getByText("Смещение H профиля").locator("..");

  /* По умолчанию у каждой стены «Самый выгодный» — автоподбор самой дешёвой раскладки для 5 м */
  const optimalSeams = await planSvg.getAttribute("data-seams");
  assert.ok(["3000", "1000,4000"].includes(optimalSeams), `по умолчанию действует «Самый выгодный» (${optimalSeams})`);
  assert.equal(await page.getByTestId("siding-h-placement-badge").innerText(), "Стена 1");

  /* «Симметрично» только для стены 1 */
  await control.getByRole("button", { name: "Симметрично", exact: true }).click();
  assert.equal(await planSvg.getAttribute("data-seams"), "1000,4000", "стена 1 получила «Симметрично»");

  /* Стена 3 сохраняет «Самый выгодный» */
  await page.getByTestId("siding-wall-2").click();
  assert.equal(await page.getByTestId("siding-h-placement-badge").innerText(), "Стена 3");
  assert.equal(await planSvg.getAttribute("data-seams"), optimalSeams, "стена 3 осталась на «Самый выгодный»");

  /* После перезагрузки раскладки сохраняются */
  await page.getByTestId("siding-wall-0").click();
  await page.reload();
  await page.getByTestId("siding-wall-switcher").waitFor();
  assert.equal(await page.locator("#plan-panel-side1 svg").first().getAttribute("data-seams"), "1000,4000", "раскладка стены 1 сохранена");
  await page.getByTestId("siding-wall-2").click();
  assert.equal(await page.locator("#plan-panel-side1 svg").first().getAttribute("data-seams"), optimalSeams, "раскладка стены 3 сохранена");

  /* Смета считается по раскладкам каждой стены: у стены с «Слева» один стык вместо двух */
  await page.getByTestId("siding-wall-0").click();
  const withSymmetric = await page
    .getByTestId("siding-facade-specification")
    .locator('[data-material-key="h"]')
    .first()
    .locator("td")
    .nth(2)
    .innerText();
  await page.getByTestId("siding-wall-2").click();
  await control.getByRole("button", { name: "Слева", exact: true }).click();
  await page.getByTestId("siding-wall-0").click();
  const withLeft = await page
    .getByTestId("siding-facade-specification")
    .locator('[data-material-key="h"]')
    .first()
    .locator("td")
    .nth(2)
    .innerText();
  assert.notEqual(withSymmetric, withLeft, "смета учитывает раскладку каждой стены");
  await page.getByTestId("siding-wall-2").click();
  assert.equal(await planSvg.getAttribute("data-seams"), "3000", "стена 3 получила «Слева»");

  assert.deepEqual(errors, []);
  console.log("Roof variants, shifted apex joins, opaque roof without covered siding, and per-wall placements passed.");
} finally {
  await browser?.close();
  server.kill();
}
