export interface PlanLegendItem {
  label: string;
  color: string;
  shape?: "line" | "circle" | "diamond" | "square" | "cut";
}

/** Подготавливает SVG-план с заголовком и легендой, не теряя векторную чёткость. */
export function createAnnotatedPlanSvg(
  source: SVGSVGElement | null,
  title: string,
  legend: PlanLegendItem[],
): SVGSVGElement | null {
  if (!source) return null;
  const svg = source.cloneNode(true) as SVGSVGElement;
  const viewBox = source.viewBox.baseVal;
  const width = viewBox.width || 760;
  const drawingHeight = viewBox.height || 416;
  const footerHeight = title ? 86 : 62;
  const ns = "http://www.w3.org/2000/svg";
  const el = (name: string, attrs: Record<string, string>) => {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };

  svg.setAttribute("xmlns", ns);
  svg.setAttribute("viewBox", `0 0 ${width} ${drawingHeight + footerHeight}`);
  svg.setAttribute("width", String(Math.round(width * 2)));
  svg.setAttribute("height", String(Math.round((drawingHeight + footerHeight) * 2)));
  svg.setAttribute("style", "font-family: Arial, sans-serif; background: #fff");

  const background = el("rect", { x: "0", y: "0", width: String(width), height: String(drawingHeight + footerHeight), fill: "#ffffff" });
  svg.insertBefore(background, svg.firstChild);

  if (title) {
    const heading = el("text", { x: "16", y: String(drawingHeight + 20), fill: "#20282b", "font-size": "15", "font-weight": "700" });
    heading.textContent = title;
    svg.appendChild(heading);
    svg.appendChild(el("line", { x1: "16", y1: String(drawingHeight + 29), x2: String(width - 16), y2: String(drawingHeight + 29), stroke: "#dedfdc", "stroke-width": "1" }));
  }

  const columns = 4;
  const colWidth = (width - 32) / columns;
  legend.forEach((item, index) => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    const x = 16 + col * colWidth;
    const y = drawingHeight + (title ? 48 : 22) + row * 22;
    if (item.shape === "circle") {
      svg.appendChild(el("circle", { cx: String(x + 6), cy: String(y - 3), r: "4", fill: item.color, stroke: "#20282b", "stroke-width": "1" }));
    } else if (item.shape === "diamond") {
      svg.appendChild(el("polygon", { points: `${x + 6},${y - 9} ${x + 11},${y - 4} ${x + 6},${y + 1} ${x + 1},${y - 4}`, fill: item.color, stroke: "#ffffff", "stroke-width": "0.8" }));
    } else if (item.shape === "square" || item.shape === "cut") {
      svg.appendChild(el("rect", { x: String(x + 1), y: String(y - 9), width: "10", height: "10", fill: item.shape === "cut" ? "#fff8df" : item.color, stroke: item.shape === "cut" ? "#b98400" : item.color, "stroke-width": "1.5" }));
      if (item.shape === "cut") svg.appendChild(el("path", { d: `M ${x + 2} ${y} l 8 -8 M ${x + 6} ${y + 1} l 5 -5`, stroke: "#d8a400", "stroke-width": "1" }));
    } else {
      svg.appendChild(el("line", { x1: String(x), y1: String(y - 4), x2: String(x + 14), y2: String(y - 4), stroke: item.color, "stroke-width": "4", "stroke-linecap": "round" }));
    }
    const label = el("text", { x: String(x + 17), y: String(y), fill: "#30383c", "font-size": "10.5", "font-weight": "600" });
    label.textContent = item.label;
    svg.appendChild(label);
  });

  return svg;
}

/** Сохраняет план как компактный JPEG, доступный на телефонах и компьютерах. */
export async function downloadAnnotatedPlan(source: SVGSVGElement | null, filename: string, title: string, legend: PlanLegendItem[]) {
  const svg = createAnnotatedPlanSvg(source, title, legend);
  if (!svg) return;
  const xml = new XMLSerializer().serializeToString(svg);
  const svgBlob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${xml}`], { type: "image/svg+xml;charset=utf-8" });
  const svgUrl = URL.createObjectURL(svgBlob);
  const viewBox = svg.viewBox.baseVal;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round((viewBox.width || 760) * 2);
  canvas.height = Math.round((viewBox.height || 500) * 2);
  const context = canvas.getContext("2d");
  if (!context) {
    URL.revokeObjectURL(svgUrl);
    return;
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const image = new Image();
  const jpegBlob = await new Promise<Blob | null>((resolve) => {
    image.onload = () => {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(resolve, "image/jpeg", 0.9);
    };
    image.onerror = () => resolve(null);
    image.src = svgUrl;
  });
  URL.revokeObjectURL(svgUrl);
  if (!jpegBlob) return;
  const url = URL.createObjectURL(jpegBlob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename.replace(/\.svg$/i, ".jpg");
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Печатает только план с легендой на листе A4 landscape без шапки страницы. */
export function printAnnotatedPlan(source: SVGSVGElement | null, legend: PlanLegendItem[]) {
  if (!source || document.body.classList.contains("plan-print-active")) return;
  const svg = createAnnotatedPlanSvg(source, "", legend);
  if (!svg) return;

  const printRoot = document.createElement("div");
  printRoot.className = "plan-print-only";
  printRoot.appendChild(svg);
  document.body.appendChild(printRoot);

  const body = document.body;
  const originalTitle = document.title;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = originalTitle;
    body.classList.remove("plan-print-active");
    printRoot.remove();
    window.removeEventListener("afterprint", restore);
  };

  document.title = " ";
  body.classList.add("plan-print-active");
  window.addEventListener("afterprint", restore);
  window.print();
}
