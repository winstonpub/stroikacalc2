import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SidingCalculator from "../src/components/SidingCalculator";
import { DEFAULT_SIDING, type FacadeOpening } from "../src/data/siding";
import { sanitizeTestFacade } from "../src/data/testFacade";

const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => void store.set(key, String(value)),
  removeItem: (key) => void store.delete(key),
  clear: () => store.clear(),
  key: (index) => Array.from(store.keys())[index] ?? null,
  get length() { return store.size; },
};

const windowOpening: FacadeOpening = { id: "w", kind: "window", trim: "j", width: 1.2, height: 1.2, x: 2.4, y: 3.1 };
const door: FacadeOpening = { id: "d", kind: "door", trim: "j", width: 0.9, height: 2.1, x: 4.6, y: 0 };

function render(shape: "none" | "gable" | "broken") {
  store.clear();
  store.set("siding:openings-cleared", "1");
  store.set("siding:input", JSON.stringify({ ...DEFAULT_SIDING, facadeLength: 6, facadeHeight: 3, sparePct: 0, openings: [windowOpening, door] }));
  store.set("siding:facade-shape", JSON.stringify(sanitizeTestFacade({ mode: "side-gable", sideGable: { shape } })));
  return renderToStaticMarkup(createElement(SidingCalculator));
}

test("the normal facade shows separate starter strips and a vertical slider for windows only", () => {
  const markup = render("none");
  assert.equal((markup.match(/data-testid="siding-start-\d+"/g) ?? []).length, 2);
  assert.equal((markup.match(/Положение по фасаду горизонтально/g) ?? []).length, 2);
  assert.equal((markup.match(/Положение по фасаду вертикально/g) ?? []).length, 1);
  assert.equal((markup.match(/aria-label="Положение окна по фасаду вертикально"/g) ?? []).length, 1);
  assert.ok(!markup.includes('aria-label="Положение двери по фасаду вертикально"'));
});

test("window and door dimensions use the same horizontal and vertical icons as the facade", () => {
  const markup = render("none");
  const windowStart = markup.indexOf('data-testid="siding-opening-card-0"');
  const doorStart = markup.indexOf('data-testid="siding-opening-card-1"');
  const end = markup.indexOf("Углы фасада", doorStart);
  assert.ok(windowStart >= 0 && doorStart > windowStart && end > doorStart);
  for (const opening of [markup.slice(windowStart, doorStart), markup.slice(doorStart, end)]) {
    assert.equal((opening.match(/lucide-move-horizontal/g) ?? []).length, 1);
    assert.equal((opening.match(/lucide-move-vertical/g) ?? []).length, 2);
  }
});

test("triangle and broken gables show windows on the roof and interrupt the starter strip at doors", () => {
  for (const shape of ["gable", "broken"] as const) {
    const markup = render(shape);
    assert.equal((markup.match(/data-testid="siding-start-\d+"/g) ?? []).length, 2, `${shape}: two separate starter strip segments`);
    assert.ok(markup.includes('aria-label="Положение окна по фасаду вертикально"'));
    assert.ok(markup.includes("Положение по фасаду горизонтально"));
    assert.ok(markup.includes("Положение по фасаду вертикально"));
    const windowPosition = markup.match(/aria-label="Положение окна по фасаду вертикально"[^>]*aria-valuetext="([^"]+)"/);
    assert.ok(windowPosition?.[1].includes("3,10 м"), `${shape}: window can sit above the 3 m wall`);
    const strips = [...markup.matchAll(/<line[^>]*data-testid="siding-start-\d+"[^>]*>/g)];
    assert.equal(strips.length, 2);
    const firstEnd = Number(strips[0][0].match(/x2="([^"]+)"/)?.[1]);
    const secondStart = Number(strips[1][0].match(/x1="([^"]+)"/)?.[1]);
    assert.ok(secondStart > firstEnd, `${shape}: no starter strip under the door`);
  }
});