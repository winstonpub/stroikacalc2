import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

// Run after npm run build, with Playwright and Chromium installed.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");

const origin = "http://127.0.0.1:5204";
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "5204", "--strictPort"], { stdio: "ignore" });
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
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  await context.route("**/*", (route) => route.request().url().startsWith(origin)
    ? route.continue()
    : route.fulfill({ status: 200, contentType: "text/plain", body: "" }));
  await context.addInitScript(() => {
    window.print = () => { window.__printCalls = (window.__printCalls ?? 0) + 1; };
    const points = [
      { x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 3 },
      { x: 3, y: 3 }, { x: 3, y: 6 }, { x: 0, y: 6 },
    ];
    if (!localStorage.getItem("siding:perimeter")) {
      localStorage.setItem("siding:perimeter", JSON.stringify({ points, heights: [3, 3, 3, 3, 3, 3], selected: 2, active: true }));
    }
    localStorage.setItem("siding:openings-cleared", "1");
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/siding`);
  await page.getByTestId("siding-wall-switcher").waitFor();
  const plan = page.locator("#plan-panel-side1 svg").first();
  const specification = page.getByTestId("siding-facade-specification");
  const qty = async (key) => {
    const rows = specification.locator(`[data-material-key="${key}"]`);
    let sum = 0;
    for (const row of await rows.all()) {
      const text = await row.locator("td").nth(2).innerText();
      sum += Number(text.replace(/\D/g, ""));
    }
    return sum;
  };
  const picker = (side, name) => page.getByText(side, { exact: true }).locator("..").getByRole("button", { name, exact: true });

  assert.equal(await page.getByTestId("siding-perimeter-preview").locator("svg").first().getAttribute("viewBox"), "0 0 320 224");
  assert.equal(await page.getByTestId("siding-selected-wall-summary").count(), 0);
  assert.equal(await picker("Левая сторона фасада", "Внутр. угол").getAttribute("aria-pressed"), "true");
  assert.equal(await picker("Правая сторона фасада", "Наруж. угол").getAttribute("aria-pressed"), "true");
  assert.ok(await picker("Левая сторона фасада", "Внутр. угол").isDisabled());
  assert.equal(await qty("inner"), 1, "concave corner is counted once");
  assert.equal(await qty("outer"), 5, "convex corners are counted once");

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator("#calc").scrollIntoViewIfNeeded();
  const layout = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const svg = box("#plan-panel-side1 svg");
    const drawing = box("#plan-panel-side1 svg > rect");
    const walls = box('[data-testid="siding-wall-switcher"]');
    return { svgTop: svg.top, svgBottom: svg.bottom, drawingTop: drawing.top, drawingBottom: drawing.bottom, wallsBottom: walls.bottom };
  });
  assert.ok(layout.svgTop >= layout.wallsBottom, "facade drawing is below the wall controls");
  assert.ok(layout.drawingTop >= layout.svgTop && layout.drawingBottom <= layout.svgBottom, "drawing stays inside its SVG");
  assert.ok(layout.svgBottom <= 768, "the entire facade diagram fits a short desktop viewport");

  await page.getByTestId("siding-wall-include-3").click();
  assert.equal(await picker("Левая сторона фасада", "J профиль").getAttribute("aria-pressed"), "true");
  assert.equal(await qty("inner"), 0, "corner next to an excluded wall is not bought");
  assert.equal(await qty("j"), 2, "both exposed wall ends receive J profiles");
  assert.equal(await page.getByTestId("siding-wall-include-3").getAttribute("aria-pressed"), "false");
  await page.getByTestId("siding-wall-include-3").click();
  assert.equal(await qty("inner"), 1);

  await page.getByTestId("siding-wall-0").click();
  await page.getByRole("button", { name: "Окно", exact: true }).click();
  assert.equal(await qty("j"), 1, "the first wall's window contributes to the shared total");
  await page.getByTestId("siding-wall-1").click();
  assert.equal(await page.getByRole("button", { name: "Удалить проём 1" }).count(), 0, "openings belong to their wall");
  assert.equal(await qty("j"), 1, "another wall's window remains in the total");
  await page.getByRole("button", { name: "Окно", exact: true }).click();
  assert.equal(await qty("j"), 2);

  // В блоке «План фасада» нет редактирования высоты у стен и нет подсказки «выберите стену…».
  assert.equal(await page.locator('[data-testid^="siding-wall-height-"]').count(), 0, "wall height buttons removed");
  assert.ok(!(await page.getByTestId("siding-wall-switcher").innerText()).includes("выберите стену, чтобы открыть её фасад"));

  // «Смещение H профиля» над визуализацией, цвета элементов — под визуализацией.
  const planOrder = await page.evaluate(() => {
    const hCtrl = Array.from(document.querySelectorAll('[data-testid="facade-plan-card"] span')).find((n) => n.textContent?.includes("Смещение H профиля"))?.getBoundingClientRect();
    const viz = document.querySelector("#plan-panel-side1")?.getBoundingClientRect();
    const legend = document.querySelector('[data-testid="siding-plan-legend"]')?.getBoundingClientRect();
    return { hBottom: hCtrl?.bottom ?? 0, vizTop: viz?.top ?? 0, vizBottom: viz?.bottom ?? 0, legendTop: legend?.top ?? 0 };
  });
  assert.ok(planOrder.hBottom <= planOrder.vizTop + 8, "Смещение H профиля sits above the visualization");
  assert.ok(planOrder.legendTop >= planOrder.vizBottom - 2, "element colors legend sits below the visualization");

  // «Форма стены» под блоком периметра, а «Размеры» — под «Форма стены».
  const leftOrder = await page.evaluate(() => {
    const preview = document.querySelector('[data-testid="siding-perimeter-preview"]')?.getBoundingClientRect();
    const shape = document.querySelector('[data-testid="siding-wall-shape-switch"]')?.getBoundingClientRect();
    const dims = document.querySelector('[data-testid="siding-wall-dimensions"]')?.getBoundingClientRect();
    return { previewBottom: preview?.bottom ?? 0, shapeTop: shape?.top ?? 0, shapeBottom: shape?.bottom ?? 0, dimsTop: dims?.top ?? 0 };
  });
  assert.ok(leftOrder.shapeTop >= leftOrder.previewBottom - 2, "Форма стены is below the perimeter block");
  assert.ok(leftOrder.dimsTop >= leftOrder.shapeBottom - 2, "Размеры is below Форма стены");

  // Редактирование высоты выбранной стены в блоке «Размеры» под «Форма стены».
  const height = page.getByTestId("siding-wall-dimensions").getByRole("textbox", { name: "Высота фасада" });
  await height.fill("4,20");
  await height.press("Enter");
  assert.equal(await qty("outer"), 7, "tall shared corners use enough 3 m profiles");
  await page.reload();
  await page.getByTestId("siding-wall-switcher").waitFor();
  assert.equal(await page.getByTestId("siding-wall-dimensions").getByRole("textbox", { name: "Высота фасада" }).inputValue(), "4,2");
  assert.equal(await qty("j"), 2, "openings on both walls survive reload");

  // Проём у левого края плана: нужен для проверки, что стена в 3D не отражена.
  const leftDistance = page.getByRole("textbox", { name: "Слева от края, метры" }).first();
  await leftDistance.fill("0,20");
  await leftDistance.press("Enter");

  // Переключатель «План»/«3D» под «Построить»: показывается ровно один блок предпросмотра.
  const buildViewGroup = page.getByTestId("siding-build-view");
  await buildViewGroup.waitFor({ state: "visible" });
  const viewButton = (name) => buildViewGroup.getByRole("button", { name, exact: true });
  const card3d = page.getByTestId("siding-perimeter-3d-card");
  const svg3d = page.getByTestId("siding-perimeter-3d-svg");
  assert.equal(await viewButton("План").getAttribute("aria-pressed"), "true");
  assert.equal(await viewButton("3D").getAttribute("aria-pressed"), "false");
  assert.equal(await card3d.count(), 0, "3D is hidden while the plan is open");
  assert.equal(await page.getByTestId("facade-plan-card").count(), 1, "the plan card is shown in План mode");
  // «Цвет крыши» НЕ показывается в режиме «План», только в «3D».
  assert.equal(await page.getByTestId("siding-roof-color").count(), 0, "roof colour is hidden while План is active");

  // 3D занимает место плана: стены, проёмы, крыша и общий размер как на «Грильято».
  await viewButton("3D").click();
  assert.equal(await viewButton("3D").getAttribute("aria-pressed"), "true");
  await card3d.waitFor({ state: "visible" });
  assert.equal(await page.getByTestId("facade-plan-card").count(), 0, "the plan card is hidden in 3D mode");

  // «Цвет крыши» появляется только в режиме «3D» — блок как «Пол» на «Грильято», но без кнопок покрытия.
  const roofColor = page.getByTestId("siding-roof-color");
  await roofColor.waitFor({ state: "visible" });
  assert.match(await roofColor.innerText(), /Цвет крыши/i);
  assert.equal(await roofColor.getByRole("radio").count(), 6, "six roof colours");
  await roofColor.getByRole("radio", { name: "Цвет крыши: Коричневый" }).click();
  assert.match(await roofColor.innerText(), /Коричневый/i);
  const roofSwitch = roofColor.getByRole("switch", { name: "Показывать крышу", exact: true });
  assert.ok(await roofSwitch.isChecked(), "roof is shown by default");
  const facadeBeforeToggle = await svg3d.locator("[data-siding-3d-face]").first().getAttribute("points");
  await roofSwitch.press("Space");
  assert.equal(await svg3d.locator("[data-siding-3d-roof]").count(), 0);
  assert.equal(await svg3d.locator("[data-siding-3d-face]").first().getAttribute("points"), facadeBeforeToggle);
  await card3d.getByRole("button", { name: "Открыть 3D-вид на весь экран" }).click();
  assert.equal(await page.getByTestId("siding-perimeter-3d-fullscreen").locator("[data-siding-3d-roof]").count(), 0);
  await page.keyboard.press("Escape");
  await page.reload();
  assert.equal(await roofSwitch.isChecked(), false, "roof visibility is saved across reloads");
  await roofSwitch.press("Space");
  assert.ok((await svg3d.getAttribute("class")).includes("ceiling-3d-fit"), "3D uses the Grilyato sizing class");
  assert.ok((await svg3d.boundingBox()).height <= 440.5, "3D is no taller than the Grilyato card");
  // Компактность карточки окна/двери и возможность сворачивать её.
  const openingCard = page.getByTestId("siding-opening-card-0");
  for (const [label, icon] of [["Ширина", "move-horizontal"], ["Высота", "move-vertical"], ["От земли", "move-vertical"]]) {
    assert.equal(await openingCard.locator("label").filter({ hasText: label }).locator(`svg.lucide-${icon}`).count(), 1);
  }
  const openBox = await openingCard.boundingBox();
  assert.ok(openBox.height < 260, `opening card should be compact (got ${Math.round(openBox.height)} px)`);
  await page.getByRole("button", { name: "Свернуть проём 1" }).click();
  const collapsedBox = await openingCard.boundingBox();
  assert.ok(collapsedBox.height < 60, `collapsed opening card should stay slim (got ${Math.round(collapsedBox.height)} px)`);
  await page.getByRole("button", { name: "Развернуть проём 1" }).click();

  assert.ok((await page.locator("[data-siding-3d-roof] polygon").count()) >= 1, "the complete house has a roof");
  assert.equal(await page.locator("[data-siding-3d-roof]").first().getAttribute("data-roof-color"), "brown", "the roof stores the chosen colour");
  const roofFill = await page.locator("[data-siding-3d-roof] polygon").first().getAttribute("fill");
  assert.ok(["#86563d", "#69412f"].includes(roofFill), `roof polygon uses brown palette (got ${roofFill})`);
  assert.ok(await page.locator("[data-siding-3d-wall]").count() > 0, "3D draws the perimeter walls");
  const garden = page.getByTestId("siding-3d-garden");
  assert.ok(Number(await garden.getAttribute("data-grass-count")) >= 40, "the garden has many grass tufts");
  assert.ok(Number(await garden.getAttribute("data-bush-count")) >= 2, "the garden has volumetric bushes");
  assert.ok(Number(await garden.getAttribute("data-flower-count")) >= 2, "the garden has volumetric flowers");
  assert.equal(await garden.locator("[data-siding-3d-bush] ellipse").count() > 0, true, "bushes use shaded 3D layers");
  assert.equal(await garden.locator("[data-siding-3d-flower] ellipse").count() > 0, true, "flowers use shaded 3D petals");
  assert.ok(await page.locator("[data-siding-3d-opening]").count() > 0, "3D shows wall openings");
  assert.ok(await page.getByTestId("siding-wall-switcher").isVisible(), "walls stay selectable in 3D mode");
  assert.ok(await page.evaluate(() => {
    const cutting = document.querySelector('[data-testid="cutting-plan-card"]');
    const card = document.querySelector('[data-testid="siding-perimeter-3d-card"]');
    return Boolean(cutting && card && (card.compareDocumentPosition(cutting) & Node.DOCUMENT_POSITION_FOLLOWING));
  }), "the 3D card takes the plan slot above Раскрой панелей");

  // Точность цветов элементов в 3D (окно в J-профиле, околооконная, H-профиль, финишная, белый угол).
  const trimFillBefore = await page.locator('[data-siding-3d-wall="2"] [data-opening-trim-part="outer"]').first().getAttribute("fill");
  assert.equal(trimFillBefore, "#8a6047", "window J-profile renders in brown, not hardcoded white");
  await page.getByRole("radio", { name: "J профиль: Зелёный", exact: true }).click();
  assert.equal(
    await page.locator('[data-siding-3d-wall="2"] [data-opening-trim-part="outer"]').first().getAttribute("fill"),
    "#8fb38a",
    "window J-profile follows selected green colour",
  );
  await page.getByRole("radio", { name: "J профиль: Коричневый", exact: true }).click();
  await page.getByRole("radio", { name: "Финишная планка: Белый", exact: true }).click();
  assert.equal(
    await page.locator('[data-siding-3d-wall="2"] [data-siding-3d-finish="white"]').getAttribute("fill"),
    "#f9f9f6",
    "white finish strip renders genuinely white, not muddy gray",
  );
  await page.getByRole("radio", { name: "Финишная планка: Коричневый", exact: true }).click();

  // Автоповорот 3D-миниатюры на выбранную стену + H-профиль на 6-метровой стене 1.
  const yawWall2 = Number(await svg3d.getAttribute("data-yaw"));
  await page.getByTestId("siding-wall-0").click();
  await page.waitForFunction((yaw) => Number(document.querySelector('[data-testid="siding-perimeter-3d-svg"]').dataset.yaw) !== yaw, yawWall2);
  const yawWall1 = Number(await svg3d.getAttribute("data-yaw"));
  assert.notEqual(yawWall1, yawWall2, "selecting another side rotates the 3D miniature");
  assert.equal(await page.locator('[data-siding-3d-wall="1"]').count(), 1, "wall 1 turned toward the camera");
  await page.getByRole("radio", { name: "H профиль: Зелёный", exact: true }).click();
  assert.equal(
    await page.locator('[data-siding-3d-wall="1"] [data-siding-3d-h-profile="green"]').first().getAttribute("fill"),
    "#8fb38a",
    "H-profile on wall 1 uses its own selected colour",
  );
  await page.getByRole("radio", { name: "H профиль: Коричневый", exact: true }).click();

  // Фронтоны для выбранной стены в режиме «Построить» + адаптация 3D и сметы.
  const wallShapeGroup = page.getByTestId("siding-wall-shape-switch");
  assert.equal(await wallShapeGroup.getByRole("button").count(), 3, "only 3 wall shapes in Построить");
  const jBeforeGable = await qty("j");
  await wallShapeGroup.getByRole("button", { name: "С фронтоном", exact: true }).click();
  await page.getByTestId("siding-wall-gable-settings").waitFor({ state: "visible" });
  assert.equal(await page.locator('[data-siding-3d-wall="1"]').getAttribute("data-siding-3d-gable"), "gable");
  assert.ok((await page.locator('[data-siding-3d-wall="1"] [data-siding-3d-slope-j]').count()) >= 2, "gable slopes get J-profile in 3D");
  assert.ok((await qty("j")) > jBeforeGable, "gable slopes increase J-profile count in totals");
  await wallShapeGroup.getByRole("button", { name: "С ломаным фронтоном", exact: true }).click();
  assert.equal(await page.locator('[data-siding-3d-wall="1"]').getAttribute("data-siding-3d-gable"), "broken");
  assert.equal(await page.locator('[data-siding-3d-wall="1"] [data-siding-3d-slope-j]').count(), 4, "broken gable has 4 sloped J-profile segments");
  await wallShapeGroup.getByRole("button", { name: "Без фронтона", exact: true }).click();
  assert.equal(await page.getByTestId("siding-wall-gable-settings").count(), 0);
  await page.getByTestId("siding-wall-1").click();

  // Стена в 3D не отражена по горизонтали: проём у левого края плана стоит у того же конца стены.
  const mirror = await page.evaluate(() => {
    const wall = document.querySelector('[data-siding-3d-wall="2"]');
    const face = wall.querySelector('[data-siding-3d-face="2"]');
    const opening = wall.querySelector('[data-siding-3d-opening] [data-opening-body="true"]');
    const xs = (points) => points.trim().split(/\s+/).map((point) => Number(point.split(",")[0]));
    const faceX = xs(face.getAttribute("points"));
    const openX = xs(opening.getAttribute("points"));
    return { openCenter: openX.reduce((sum, x) => sum + x, 0) / openX.length, start: faceX[0], end: faceX[1] };
  });
  assert.ok(
    Math.abs(mirror.openCenter - mirror.end) < Math.abs(mirror.openCenter - mirror.start),
    "the opening sits at the facade plan's left edge, not mirrored",
  );

  const visibleWalls = await page.locator("[data-siding-3d-wall]").evaluateAll((nodes) => nodes.map((node) => Number(node.getAttribute("data-siding-3d-wall")) - 1));
  await page.getByTestId(`siding-wall-include-${visibleWalls[0]}`).click();
  assert.equal(await page.locator("[data-siding-3d-wall]").count(), visibleWalls.length - 1, "an excluded wall disappears from 3D");
  assert.equal(await page.locator("[data-siding-3d-roof]").count(), 0, "the roof is hidden for an incomplete perimeter");
  await page.getByTestId(`siding-wall-include-${visibleWalls[0]}`).click();
  assert.ok((await page.locator("[data-siding-3d-roof] polygon").count()) >= 1);

  // Fullscreen uses the viewport itself, with controls overlaid so they don't clip or shift the house.
  const fullscreenButton = page.getByTestId("siding-perimeter-3d-fullscreen-button");
  await fullscreenButton.waitFor({ state: "visible" });
  assert.match(await fullscreenButton.innerText(), /На весь экран/);
  assert.ok(!(await card3d.innerText()).includes("высота до"));
  await fullscreenButton.click();
  const fullscreen = page.getByTestId("siding-perimeter-3d-fullscreen");
  await fullscreen.waitFor({ state: "visible" });
  assert.equal(await fullscreen.getAttribute("role"), "dialog");
  assert.equal(await fullscreen.getAttribute("aria-modal"), "true");
  assert.equal(await page.locator("body").evaluate((body) => body.style.overflow), "hidden");
  assert.match(await fullscreen.innerText(), /3D-осмотр · снаружи/i);
  assert.equal(await fullscreen.getByRole("button", { name: /Из угла|По центру|Камера/ }).count(), 0, "no camera buttons");
  const fullscreenSvg = fullscreen.getByTestId("siding-perimeter-3d-fullscreen-svg");
  const assertFullscreenFrame = async () => {
    const layout = await fullscreenSvg.evaluate((svg) => {
      const viewport = svg.getBoundingClientRect();
      const model = svg.querySelector("[data-siding-3d-model]").getBoundingClientRect();
      const controls = [...svg.parentElement.children].at(-1).getBoundingClientRect();
      const viewBox = svg.viewBox.baseVal;
      return {
        inset: [viewport.left, viewport.top, innerWidth - viewport.right, innerHeight - viewport.bottom],
        overflow: getComputedStyle(svg).overflow,
        model: [model.left, model.top, model.right, model.bottom],
        safe: [0, controls.bottom, innerWidth, innerHeight],
        controls: controls.bottom,
        viewBox: [viewBox.x, viewBox.y, viewBox.width, viewBox.height],
        width: innerWidth,
        height: innerHeight,
      };
    });
    assert.ok(layout.inset.every((value) => Math.abs(value) < 1), "the 3D surface fills the viewport");
    assert.equal(layout.overflow, "visible", "the drawing has no inset clipping boundary");
    assert.ok(layout.model[0] >= -2 && layout.model[2] <= layout.width + 2, "default zoom fits the house horizontally");
    assert.ok(layout.model[1] >= layout.controls - 2 && layout.model[3] <= layout.height + 2,
      `default zoom fits the house below the controls (model ${layout.model.map(Math.round)}, controls ${layout.controls}, viewport ${layout.width}x${layout.height})`);
    assert.ok(Math.abs((layout.model[0] + layout.model[2]) / 2 - (layout.width + 70) / 2) < 40,
      `the house is centered in the free viewing area (center ${Math.round((layout.model[0] + layout.model[2]) / 2)}, target ${(layout.width + 70) / 2})`);
  };
  await assertFullscreenFrame();
  await page.setViewportSize({ width: 390, height: 640 });
  await page.waitForFunction(() => {
    const box = document.querySelector('[data-testid="siding-perimeter-3d-fullscreen-svg"]').viewBox.baseVal;
    return Math.abs(box.width / box.height - innerWidth / innerHeight) < 0.001;
  });
  await assertFullscreenFrame();
  await page.setViewportSize({ width: 1024, height: 768 });
  assert.equal(await fullscreen.locator("[data-siding-3d-wall]").count(), 4);
  const autoRotate = fullscreen.getByTestId("siding-3d-auto-rotate");
  assert.equal(await autoRotate.getAttribute("aria-pressed"), "false");
  await autoRotate.click();
  assert.equal(await autoRotate.getAttribute("aria-pressed"), "true");
  await autoRotate.click();
  assert.equal(await autoRotate.getAttribute("aria-pressed"), "false");
  await fullscreen.getByTestId("siding-3d-fullscreen-close").click();
  assert.equal(await fullscreen.count(), 0);
  assert.notEqual(await page.locator("body").evaluate((body) => body.style.overflow), "hidden");
  await fullscreenButton.click();
  await page.keyboard.press("Escape");
  assert.equal(await fullscreen.count(), 0, "Escape closes the fullscreen view");
  await fullscreenButton.click();
  await fullscreen.waitFor({ state: "visible" });
  await fullscreen.click({ position: { x: 4, y: 4 } });
  assert.equal(await fullscreen.count(), 0, "clicking the scene background closes the fullscreen view");

  await viewButton("План").click();
  assert.equal(await page.getByTestId("facade-plan-card").count(), 1, "switching back restores the plan card");
  assert.equal(await card3d.count(), 0, "the 3D block is hidden in План mode");

  // В блоке «Тип фасада» только 2 кнопки: «Одна стена» и «Построить».
  assert.equal(await page.getByTestId("siding-facade-mode").getByRole("button").count(), 2);
  await page.getByTestId("siding-single-wall").click();
  assert.equal(await card3d.count(), 0, "3D of the built house is shown only in Построить mode");
  assert.equal(await buildViewGroup.count(), 0, "the view switch appears only after Построить");
  assert.equal(await page.getByTestId("siding-single-shape-switch").getByRole("button").count(), 5, "5 shape buttons under Одна стена");
  await page.getByTestId("siding-build-facade").click();
  await buildViewGroup.waitFor({ state: "visible" });
  await page.getByTestId("room-builder-modal").getByRole("button", { name: "Отмена", exact: true }).click();
  await page.getByTestId("room-builder-modal").waitFor({ state: "hidden" });

  await page.setViewportSize({ width: 390, height: 844 });
  await plan.scrollIntoViewIfNeeded();
  const mobile = await plan.boundingBox();
  assert.ok(mobile.x >= 0 && mobile.x + mobile.width <= 390, "facade diagram fits a phone screen");

  // «Все стены»: выключено — цвет меняется только на открытой стене, включено — на всех.
  const outerRows = () => specification.locator('[data-material-key="outer"]').count();
  const allWalls = page.getByTestId("siding-colors-all-walls");
  const outerColor = (name) => page.getByRole("radio", { name: `Угол наружный: ${name}`, exact: true });
  assert.equal(await allWalls.getAttribute("aria-checked"), "false");
  await page.getByTestId("siding-wall-0").click();
  assert.equal(await outerColor("Белый").getAttribute("aria-checked"), "false");
  await outerColor("Белый").click();
  assert.ok(await outerRows() > 1, "one wall changed colour, so the corners are bought in two colours");
  await page.getByTestId("siding-wall-4").click();
  assert.equal(await outerColor("Белый").getAttribute("aria-checked"), "false", "other walls keep their own colour");
  await allWalls.click();
  assert.equal(await allWalls.getAttribute("aria-checked"), "true");
  await outerColor("Белый").click();
  assert.equal(await outerRows(), 1, "with «Все стены» every wall received the colour");
  for (const wall of [0, 2, 5]) {
    await page.getByTestId(`siding-wall-${wall}`).click();
    assert.equal(await outerColor("Белый").getAttribute("aria-checked"), "true", `wall ${wall + 1} was recoloured`);
  }
  await allWalls.click();

  // Печать: по листу на каждую стену (схема + её раскрой), последним — «Итого материалы».
  await page.getByTestId("siding-wall-include-5").click();
  await page.getByRole("button", { name: "Печать", exact: true }).click();
  assert.equal(await page.evaluate(() => window.__printCalls), 1);
  const sheets = await page.evaluate(() => Array.from(document.querySelectorAll(".siding-print-root .sp-page")).map((sheet) => ({
    title: sheet.querySelector("h1")?.textContent ?? "",
    schemes: sheet.querySelectorAll(".sp-scheme svg").length,
    hasCutting: Boolean(sheet.querySelector(".sp-cuts")),
    hasTable: Boolean(sheet.querySelector(".sp-prices")),
    cuttingTitle: sheet.querySelector(".sp-cuts h2")?.textContent ?? "",
  })));
  assert.equal(sheets.length, 6, "five counted walls + one totals sheet");
  assert.deepEqual(sheets.slice(0, 5).map((sheet) => sheet.title.split(" · ")[0]), ["Стена 1", "Стена 2", "Стена 3", "Стена 4", "Стена 5"]);
  assert.match(sheets[1].title, /3,00 × 4,20 м/);
  sheets.slice(0, 5).forEach((sheet, index) => {
    assert.equal(sheet.schemes, 1, `wall ${index + 1} has its own scheme`);
    assert.ok(sheet.hasCutting && !sheet.hasTable, `wall ${index + 1} sheet carries only its scheme and cutting`);
    assert.equal(sheet.cuttingTitle, `Раскрой панелей · стена ${index + 1}`);
  });
  assert.equal(sheets[5].title, "Итого материалы");
  assert.ok(sheets[5].hasTable && sheets[5].schemes === 0 && !sheets[5].hasCutting, "totals sit alone on the last sheet");
  const duplicateIds = await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll(".siding-print-root [id]"), (node) => node.id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  });
  assert.deepEqual(duplicateIds, [], "SVG ids are unique on every printed sheet");
  const totalsText = await page.evaluate(() => document.querySelector(".siding-print-root .sp-page:last-child")?.textContent ?? "");
  assert.match(totalsText, /не учитываются: 6/);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  assert.equal(await page.locator(".siding-print-root").count(), 0, "the print sheets are removed after printing");
  await page.getByTestId("siding-wall-include-5").click();

  for (let index = 0; index < 6; index++) await page.getByTestId(`siding-wall-include-${index}`).click();
  assert.equal(await specification.locator("tbody [data-material-key]").count(), 0, "excluded walls leave an empty specification");
  assert.match(await specification.locator("tbody").innerText(), /Нет учитываемых стен/);
  await page.getByTestId("siding-build-view").getByRole("button", { name: "3D", exact: true }).click();
  assert.match(await card3d.innerText(), /Нет учитываемых стен/);
  assert.deepEqual(errors, []);
  console.log("Built siding: layout, automatic trims, wall toggles, totals, openings, height, «Все стены» colours, per-wall print sheets, the План/3D switch, roof colour, unmirrored walls, perimeter 3D with fullscreen exterior view, and persistence passed.");
} finally {
  await browser?.close();
  server.kill();
}