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

test("the facade type block always offers Построить", () => {
  const markup = renderWithFacade(null);
  const build = markup.match(/<button[^>]*data-testid="siding-build-facade"[^>]*>([\s\S]*?)<\/button>/);
  assert.ok(build, "Построить button exists");
  assert.match(build![1], /Построить/);
  assert.match(build![0], /aria-pressed="false"/);
  assert.ok(!markup.includes('data-testid="siding-wall-switcher"'), "no walls before a perimeter is saved");
  assert.ok(!markup.includes("siding-selected-wall-summary"));
  assert.ok(!markup.includes('data-testid="siding-perimeter-preview"'));
});

test("a saved perimeter shows one wall button and one own Высота button per wall", () => {
  const markup = renderWithFacade(facade(true, 1));
  assert.ok(markup.includes('data-testid="siding-wall-switcher"'));
  assert.match(markup, /aria-pressed="true"[^>]*data-testid="siding-build-facade"|data-testid="siding-build-facade"[^>]*aria-pressed="true"/);
  for (let index = 0; index < 4; index++) {
    assert.ok(markup.includes(`data-testid="siding-wall-${index}"`), `wall button ${index}`);
    assert.ok(markup.includes(`data-testid="siding-wall-height-${index}"`), `height button ${index}`);
    assert.match(markup, new RegExp(`aria-label="Высота стены ${index + 1}"`));
  }
  assert.equal((markup.match(/data-testid="siding-wall-card-\d+"/g) ?? []).length, 4);
  assert.equal((markup.match(/data-testid="siding-wall-height-\d+"/g) ?? []).length, 4, "every wall has its own height control");
  assert.ok(markup.includes("Стена 2 из 4"));
  assert.match(markup, /длина 3,00 м · высота 4,20 м/);
  assert.match(markup, /aria-label="Фасад 3,00 на 4,20 метров/);
  const heightButton = markup.match(/<button[^>]*data-testid="siding-wall-height-1"[^>]*>/)?.[0] ?? "";
  assert.ok(heightButton, "height button 2 markup");
  assert.match(heightButton, /aria-expanded="false"/);
});

test("each height button shows the height stored for its own wall", () => {
  const markup = renderWithFacade(facade(true, 0));
  const buttons = [...markup.matchAll(/data-testid="siding-wall-height-(\d+)"[\s\S]*?<\/button>/g)];
  assert.equal(buttons.length, 4);
  const expected = ["3,00 м", "4,20 м", "2,60 м", "3,00 м"];
  buttons.forEach((match, index) => {
    assert.ok(match[0].includes(expected[index]), `wall ${index + 1} shows ${expected[index]}`);
  });
  assert.match(markup, /aria-label="Фасад 6,00 на 3,00 метров/);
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
  const summary = markup.indexOf('data-testid="siding-selected-wall-summary"');
  assert.ok(build < preview && preview < summary, "the preview sits directly under the facade type controls");
  const thumbnail = markup.slice(preview, summary);
  const numbers = [...thumbnail.matchAll(/<text[^>]*data-wall-number="(\d+)"[^>]*>(\d+)<\/text>/g)];
  assert.deepEqual(numbers.map(([, number, text]) => [number, text]), [["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]]);
  assert.match(thumbnail, /data-selected-wall="2"/);
  assert.match(thumbnail, /aria-label="Открыть конструктор периметра фасада"/);
  assert.ok(!thumbnail.includes("×"), "no width/length dimensions in the numbered thumbnail");
  assert.match(renderWithFacade(facade(true, 3)), /data-selected-wall="4"/);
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
