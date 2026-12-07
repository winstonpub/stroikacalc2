import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SidingCalculator from "../src/components/SidingCalculator";
import { DEFAULT_SIDING } from "../src/data/siding";
import { sanitizeTestFacade } from "../src/data/testFacade";
import { RoomContourMiniPreview } from "../src/components/RoomBuilderModal";

const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, String(value)),
  removeItem: (key: string) => void store.delete(key),
  clear: () => store.clear(),
  key: (index: number) => Array.from(store.keys())[index] ?? null,
  get length() { return store.size; },
};
(globalThis as unknown as { localStorage: typeof storage }).localStorage = storage;

const facade = (active: boolean, selected = 0) => ({
  points: [
    { x: 0, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: 3 },
    { x: 0, y: 3 },
  ],
  heights: [3, 4.2, 2.6, 3],
  selected,
  active,
});

function renderWithFacade(perimeter: ReturnType<typeof facade> | null) {
  store.clear();
  store.set("siding:openings-cleared", "1");
  store.set("siding:input", JSON.stringify({ ...DEFAULT_SIDING, sparePct: 0 }));
  store.set("siding:facade-shape", JSON.stringify(sanitizeTestFacade({ mode: "side-gable", sideGable: { shape: "none" } })));
  if (perimeter) store.set("siding:perimeter", JSON.stringify(perimeter));
  return renderToStaticMarkup(createElement(SidingCalculator));
}

test("the facade type block offers two primary buttons (Одна стена and Построить) with 5 sub-types for single wall", () => {
  const markup = renderWithFacade(null);
  const modeGroup = markup.match(/<div[^>]*data-testid="siding-facade-mode"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.equal((modeGroup.match(/<button\b/g) ?? []).length, 2, "only two buttons in Тип фасада");
  assert.match(modeGroup, /Одна стена/);
  assert.match(modeGroup, /Построить/);
  const single = markup.match(/<button[^>]*data-testid="siding-single-wall"[^>]*>([\s\S]*?)<\/button>/);
  const build = markup.match(/<button[^>]*data-testid="siding-build-facade"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(single && build);
  assert.match(single![0], /aria-pressed="true"/);
  assert.match(build![0], /aria-pressed="false"/);
  assert.ok(markup.includes('data-testid="siding-single-shape-switch"'), "5 shape buttons shown for Одна стена");
  for (const label of ["Без фронтона", "С фронтоном", "С ломаным фронтоном", "Фронтон", "Ломаный фронтон"]) {
    assert.ok(markup.includes(`>${label}<`), `single-wall mode offers ${label}`);
  }
  assert.ok(!markup.includes('data-testid="siding-wall-switcher"'), "no walls before a perimeter is saved");
  assert.ok(!markup.includes("siding-selected-wall-summary"));
  assert.ok(!markup.includes('data-testid="siding-perimeter-preview"'));
});

test("in Построить mode Форма стены sits below the perimeter editor and Размеры adapts to the wall shape", () => {
  const flatMarkup = renderWithFacade(facade(true, 0));
  assert.ok(flatMarkup.includes('data-testid="siding-wall-shape-switch"'));
  assert.ok(!flatMarkup.includes('data-testid="siding-single-shape-switch"'));
  assert.ok(!flatMarkup.includes('data-testid="siding-roof-color"'), "roof color is hidden in План view");
  assert.ok(!flatMarkup.includes('data-testid="siding-wall-gable-settings"'), "no gable settings for Без фронтона");

  const previewPos = flatMarkup.indexOf('data-testid="siding-perimeter-preview"');
  const shapePos = flatMarkup.indexOf('data-testid="siding-wall-shape-switch"');
  const dimsPos = flatMarkup.indexOf('data-testid="siding-wall-dimensions"');
  assert.ok(previewPos > 0 && previewPos < shapePos && shapePos < dimsPos, "order: perimeter preview → Форма стены → Размеры");

  const shapeSection = flatMarkup.slice(shapePos, dimsPos);
  assert.equal((shapeSection.match(/<button\b/g) ?? []).length, 3, "exactly 3 buttons under Построить");
  assert.ok(shapeSection.includes("Без фронтона") && shapeSection.includes("С фронтоном") && shapeSection.includes("С ломаным фронтоном"));
  assert.ok(!shapeSection.includes(">Фронтон<") && !shapeSection.includes(">Ломаный фронтон<"));

  const flatDims = flatMarkup.slice(dimsPos, flatMarkup.indexOf('data-testid="siding-openings-block"'));
  assert.ok(flatDims.includes("Длина фасада") && flatDims.includes("Высота фасада"));
  assert.ok(!flatDims.includes("Общая высота") && !flatDims.includes("Высота фронтона"));

  const gableMarkup = renderWithFacade({
    ...facade(true, 0),
    wallGables: [{ shape: "broken", height: 2.8, apexOffset: 0, breakHeight: 1.5, breakInset: 0.9 }],
  } as ReturnType<typeof facade>);
  assert.ok(gableMarkup.includes('data-testid="siding-wall-gable-settings"'));
  assert.ok(gableMarkup.includes("Общая высота"));
  assert.ok(gableMarkup.includes("Высота фасада"));
  assert.ok(gableMarkup.includes("Высота фронтона"));
  assert.ok(gableMarkup.includes("Высота излома"));
  assert.ok(gableMarkup.includes("Смещение вершины"));
});

test("a saved perimeter shows select and inclusion controls without height editors or extra subtitle", () => {
  const markup = renderWithFacade(facade(true, 1));
  assert.ok(markup.includes('data-testid="siding-wall-switcher"'));
  assert.ok(!markup.includes("выберите стену, чтобы открыть её фасад"), "extra hint text removed");
  assert.match(markup, /aria-pressed="true"[^>]*data-testid="siding-build-facade"|data-testid="siding-build-facade"[^>]*aria-pressed="true"/);
  for (let index = 0; index < 4; index++) {
    assert.ok(markup.includes(`data-testid="siding-wall-${index}"`), `wall button ${index}`);
    assert.ok(!markup.includes(`data-testid="siding-wall-height-${index}"`), `no height button on wall ${index}`);
    assert.ok(markup.includes(`data-testid="siding-wall-include-${index}"`), `inclusion button ${index}`);
    assert.match(markup, new RegExp(`aria-label="Не учитывать стену ${index + 1}"`));
  }
  assert.equal((markup.match(/data-testid="siding-wall-card-\d+"/g) ?? []).length, 4);
  assert.equal((markup.match(/data-testid="siding-wall-height-\d+"/g) ?? []).length, 0, "no inline height controls in switcher");
  assert.ok(!markup.includes("siding-selected-wall-summary"), "the selected-wall summary was removed");
  assert.ok(!markup.includes("Выбранная стена"));
  assert.match(markup, /Стена 2 · 3,00 × 4,20 м/);
  assert.match(markup, /viewBox="0 0 320 224"/, "the built preview is twice as high");
  assert.match(markup, /aria-label="Фасад 3,00 на 4,20 метров/);

  /* В блоке «План фасада»: «Смещение H профиля» над визуализацией, цвета элементов — под визуализацией. */
  const hPos = markup.indexOf("Смещение H профиля");
  const planPos = markup.indexOf('id="plan-panel-side1"');
  const legendPos = markup.indexOf('data-testid="siding-plan-legend"');
  assert.ok(hPos > 0 && hPos < planPos && planPos < legendPos, "H-profile above plan, legend below plan");
});

test("selected wall dimensions input shows the height stored for that wall", () => {
  const markup = renderWithFacade(facade(true, 1));
  assert.match(markup, /aria-label="Высота фасада"[^>]*value="4,2"|value="4,2"[^>]*aria-label="Высота фасада"/);
  const wall1Markup = renderWithFacade(facade(true, 0));
  assert.match(wall1Markup, /aria-label="Фасад 6,00 на 3,00 метров/);
});

test("inactive saved perimeter leaves the walls hidden until Построить is pressed", () => {
  const markup = renderWithFacade(facade(false));
  assert.ok(!markup.includes('data-testid="siding-wall-switcher"'));
  assert.ok(!markup.includes('data-testid="siding-perimeter-preview"'));
  const build = markup.match(/<button[^>]*data-testid="siding-build-facade"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(build);
  assert.match(build![1], /4 стен/, "build button remembers the saved perimeter");
  assert.match(build![0], /aria-pressed="false"/);
});

test("the active perimeter preview is below Build and labels walls by number instead of length", () => {
  const markup = renderWithFacade(facade(true, 1));
  const build = markup.indexOf('data-testid="siding-build-facade"');
  const preview = markup.indexOf('data-testid="siding-perimeter-preview"');
  const wallShape = markup.indexOf('data-testid="siding-wall-shape-switch"', preview);
  assert.ok(build < preview && preview < wallShape, "the preview sits above Форма стены");
  const thumbnail = markup.slice(preview, wallShape);
  const numbers = [...thumbnail.matchAll(/<text[^>]*data-wall-number="(\d+)"[^>]*>(\d+)<\/text>/g)];
  assert.deepEqual(numbers.map(([, number, text]) => [number, text]), [["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]]);
  assert.match(thumbnail, /data-selected-wall="2"/);
  assert.match(thumbnail, /aria-label="Открыть конструктор периметра фасада"/);
  assert.ok(!thumbnail.includes("×"), "no width/length dimensions in the numbered thumbnail");
  assert.match(renderWithFacade(facade(true, 3)), /data-selected-wall="4"/);
});

test("excluded walls remain selectable but are marked outside the calculation", () => {
  const markup = renderWithFacade({ ...facade(true, 1), included: [true, false, true, true] });
  assert.match(markup, /data-excluded-wall="2"/);
  assert.match(markup, /aria-label="Учитывать стену 2"/);
  assert.match(markup, /Не учитывается в расчёте/);
  assert.ok(!markup.includes("siding-selected-wall-summary"));
});

test("numbered previews label short walls and perimeters with more than ten walls", () => {
  const points = [
    { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 8, y: 4 },
    { x: 8, y: 3.8 }, { x: 7.8, y: 3.8 }, { x: 7.8, y: 4 }, { x: 4, y: 4 },
    { x: 4, y: 3.8 }, { x: 3.8, y: 3.8 }, { x: 3.8, y: 4 }, { x: 0, y: 4 },
  ];
  const markup = renderToStaticMarkup(createElement(RoomContourMiniPreview, {
    contour: { points, lockedEdges: points.map(() => false) },
    compact: true,
    edgeLabels: "number",
    onEdit: () => {},
  }));
  assert.deepEqual([...markup.matchAll(/data-wall-number="(\d+)"/g)].map(([, number]) => Number(number)), points.map((_, i) => i + 1));
});

test("ceiling thumbnails still show lengths by default", () => {
  const markup = renderToStaticMarkup(createElement(RoomContourMiniPreview, {
    contour: { points: facade(true).points, lockedEdges: [false, false, false, false] },
    compact: true,
    onEdit: () => {},
  }));
  assert.ok(!markup.includes("data-wall-number"));
  assert.deepEqual([...markup.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map(([, text]) => text), ["6", "3", "6", "3"]);
  assert.match(markup, /Размеры и план/);
  assert.match(markup, /6 × 3 м/);
});
